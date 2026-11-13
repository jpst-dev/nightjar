# Idle RAM check for the release app: starts it, waits, then samples the private
# working set of the app process plus all its descendants (msedgewebview2.exe tree)
# and prints min / median / max against a limit. Stops only the tree it started.
#
#   pwsh app/scripts/measure-idle-ram.ps1 [-ExePath <exe>] [-WarmupSeconds 60]
#        [-DurationSeconds 60] [-IntervalSeconds 2] [-LimitMb 150]
#   -AttachPid <pid>  measure an already-running process tree instead of launching
#                     (used to test the script; the process is not stopped).
param(
  [string]$ExePath = (Join-Path $PSScriptRoot '..\src-tauri\target\release\patio.exe'),
  [int]$WarmupSeconds = 60,
  [int]$DurationSeconds = 60,
  [int]$IntervalSeconds = 2,
  [double]$LimitMb = 150,
  [int]$AttachPid = 0
)
$ErrorActionPreference = 'Stop'
$inv = [cultureinfo]::InvariantCulture

# Root plus every descendant, walking Win32_Process.ParentProcessId.
function Get-TreeIds([int]$RootId) {
  $all = Get-CimInstance Win32_Process
  $kids = @{}
  foreach ($p in $all) {
    if (-not $kids.ContainsKey([int]$p.ParentProcessId)) { $kids[[int]$p.ParentProcessId] = [System.Collections.Generic.List[int]]::new() }
    $kids[[int]$p.ParentProcessId].Add([int]$p.ProcessId)
  }
  $seen = [System.Collections.Generic.HashSet[int]]::new()
  $queue = [System.Collections.Generic.Queue[int]]::new()
  $queue.Enqueue($RootId)
  while ($queue.Count -gt 0) {
    $id = $queue.Dequeue()
    if (-not $seen.Add($id)) { continue }
    if ($kids.ContainsKey($id)) { foreach ($k in $kids[$id]) { $queue.Enqueue($k) } }
  }
  return @($seen)
}

# Perf instance names are "name#n", so map by IDProcess, never by name.
function Get-TreeMb([int]$RootId) {
  $ids = Get-TreeIds $RootId
  $perf = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains [int]$_.IDProcess }
  $sum = ($perf | Measure-Object WorkingSetPrivate -Sum).Sum
  return [pscustomobject]@{ Mb = [double]$sum / 1MB; Count = @($perf).Count }
}

function Get-Stats([double[]]$Values) {
  $s = $Values | Sort-Object
  $n = $s.Count
  $median = if ($n % 2) { $s[($n - 1) / 2] } else { ($s[$n / 2 - 1] + $s[$n / 2]) / 2 }
  return [pscustomobject]@{ Min = $s[0]; Median = $median; Max = $s[$n - 1] }
}

function Format-Mb([double]$v) { [string]::Format($inv, '{0:F1}', $v) }

$exitCode = 0
$started = $null
if ($AttachPid -gt 0) {
  $rootId = $AttachPid
} else {
  if (-not (Test-Path $ExePath)) { throw "Exe not found: $ExePath" }
  # Fail fast: an already-running instance would make the numbers meaningless.
  $name = [IO.Path]::GetFileNameWithoutExtension($ExePath)
  $running = @(Get-Process -Name $name -ErrorAction SilentlyContinue)
  if ($running.Count -gt 0) { throw "A '$name' process is already running (pid $($running.Id -join ', ')); close it first." }
  # A measurement never updates the app (plan 5a), not even when -ExePath points at an installed build.
  $env:NIGHTJAR_UPDATER_OFF = '1'
  $started = Start-Process -FilePath (Resolve-Path $ExePath) -PassThru
  $rootId = $started.Id
}

# try opens right after the start so Ctrl+C or an error during warmup still kills the tree.
try {
  if ($started) {
    Write-Host "Started $ExePath (pid $rootId); warming up for $WarmupSeconds s..."
    Start-Sleep -Seconds $WarmupSeconds
  }
  $samples = [System.Collections.Generic.List[double]]::new()
  $exited = $false
  $end = (Get-Date).AddSeconds($DurationSeconds)
  do {
    if (-not (Get-Process -Id $rootId -ErrorAction SilentlyContinue)) { $exited = $true; break }
    $r = Get-TreeMb $rootId
    # The root may have exited while we were sampling: discard that sample.
    if (-not (Get-Process -Id $rootId -ErrorAction SilentlyContinue)) { $exited = $true; break }
    $samples.Add($r.Mb)
    Write-Host ("{0}  {1} MB  ({2} processes)" -f (Get-Date).ToString('HH:mm:ss'), (Format-Mb $r.Mb), $r.Count)
    $left = ($end - (Get-Date)).TotalSeconds
    if ($left -gt 0) { Start-Sleep -Seconds ([math]::Min($IntervalSeconds, [math]::Ceiling($left))) }
  } while ((Get-Date) -lt $end)

  if ($exited) {
    Write-Host "FAIL: app exited during measurement (pid $rootId, $($samples.Count) valid samples before exit)"
    $exitCode = 1
  } elseif ($samples.Count -lt 1) {
    Write-Host 'FAIL: no samples collected'
    $exitCode = 1
  } else {
    $st = Get-Stats $samples.ToArray()
    $verdict = if ($st.Median -lt $LimitMb) { 'PASS' } else { 'FAIL' }
    Write-Host ''
    Write-Host ("samples={0} min={1} MB median={2} MB max={3} MB limit={4} MB -> {5} (verdict on median)" -f $samples.Count, (Format-Mb $st.Min), (Format-Mb $st.Median), (Format-Mb $st.Max), $LimitMb, $verdict)
    if ($st.Max -ge $LimitMb) { Write-Host "WARN: max over limit ($(Format-Mb $st.Max) MB >= $LimitMb MB)" }
    if ($verdict -eq 'FAIL') { $exitCode = 1 }
  }
} finally {
  if ($started) {
    # Kill only the tree we started.
    foreach ($id in (Get-TreeIds $started.Id | Sort-Object -Descending)) { Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }
  }
}
exit $exitCode
