# Call load check for the release app: while the app is running (in a call, sharing/watching),
# samples the app process plus all its descendants (msedgewebview2.exe tree) every 2 s and
# prints min / median / max of CPU (% of the WHOLE cpu) and private working set (MB).
# Uses the same CIM classes as measure-idle-ram.ps1 (Win32_PerfFormattedData_*): English
# performance-counter paths do not exist on this pt-BR system.
#
#   pwsh app/scripts/measure-call-load.ps1 [-Seconds 60] [-IntervalSeconds 2]
#        [-ProcessName patio] [-AttachPid <pid>]
#   Measures an already-running app (start it yourself, join the call, start the share);
#   nothing is launched or stopped. -AttachPid picks a specific root process instead of
#   the (single) process named -ProcessName.
param(
  [int]$Seconds = 60,
  [int]$IntervalSeconds = 2,
  [string]$ProcessName = 'patio',
  [int]$AttachPid = 0
)
$ErrorActionPreference = 'Stop'
$inv = [cultureinfo]::InvariantCulture
$cores = [int](Get-CimInstance Win32_ComputerSystem).NumberOfLogicalProcessors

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
# PercentProcessorTime is per process in % of ONE core (can exceed 100): sum, then / cores.
function Get-TreeLoad([int]$RootId) {
  $ids = Get-TreeIds $RootId
  $perf = @(Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $ids -contains [int]$_.IDProcess })
  $cpu = ($perf | Measure-Object PercentProcessorTime -Sum).Sum
  $mem = ($perf | Measure-Object WorkingSetPrivate -Sum).Sum
  return [pscustomobject]@{ Cpu = [double]$cpu / $cores; Mb = [double]$mem / 1MB; Count = $perf.Count }
}

function Get-Stats([double[]]$Values) {
  $s = $Values | Sort-Object
  $n = $s.Count
  $median = if ($n % 2) { $s[($n - 1) / 2] } else { ($s[$n / 2 - 1] + $s[$n / 2]) / 2 }
  return [pscustomobject]@{ Min = $s[0]; Median = $median; Max = $s[$n - 1] }
}

function Format-Num([double]$v) { [string]::Format($inv, '{0:F1}', $v) }

if ($AttachPid -gt 0) {
  $rootId = $AttachPid
} else {
  $running = @(Get-Process -Name $ProcessName -ErrorAction SilentlyContinue)
  if ($running.Count -eq 0) { throw "No '$ProcessName' process is running; start the app first." }
  if ($running.Count -gt 1) { throw "More than one '$ProcessName' process (pid $($running.Id -join ', ')); close the extra ones or pass -AttachPid." }
  $rootId = $running[0].Id
}

# Throwaway read: the first PercentProcessorTime sample after a cold start can be 0/stale.
$null = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process
Start-Sleep -Seconds 1
$cpuSamples = [System.Collections.Generic.List[double]]::new()
$memSamples = [System.Collections.Generic.List[double]]::new()
$exited = $false
Write-Host "Measuring pid $rootId for $Seconds s ($cores logical cores)..."
$end = (Get-Date).AddSeconds($Seconds)
do {
  if (-not (Get-Process -Id $rootId -ErrorAction SilentlyContinue)) { $exited = $true; break }
  $r = Get-TreeLoad $rootId
  # The root may have exited while we were sampling: discard that sample.
  if (-not (Get-Process -Id $rootId -ErrorAction SilentlyContinue)) { $exited = $true; break }
  if ($r.Count -eq 0) { Write-Warning "sample matched 0 processes for pid $rootId; ignoring it"; Start-Sleep -Seconds $IntervalSeconds; continue }
  $cpuSamples.Add($r.Cpu)
  $memSamples.Add($r.Mb)
  Write-Host ("{0}  cpu {1} %  ram {2} MB  ({3} processes)" -f (Get-Date).ToString('HH:mm:ss'), (Format-Num $r.Cpu), (Format-Num $r.Mb), $r.Count)
  $left = ($end - (Get-Date)).TotalSeconds
  if ($left -gt 0) { Start-Sleep -Seconds ([math]::Min($IntervalSeconds, [math]::Ceiling($left))) }
} while ((Get-Date) -lt $end)

if ($exited) {
  Write-Host "FAIL: app exited during measurement (pid $rootId, $($cpuSamples.Count) valid samples before exit)"
  exit 1
}
if ($cpuSamples.Count -lt 1) { Write-Host "FAIL: no samples matched the app's processes (pid $rootId)"; exit 1 }
$c = Get-Stats $cpuSamples.ToArray()
$m = Get-Stats $memSamples.ToArray()
Write-Host ''
Write-Host ("samples={0} cores={1}" -f $cpuSamples.Count, $cores)
Write-Host ("cpu  (% of whole CPU): min={0} median={1} max={2}" -f (Format-Num $c.Min), (Format-Num $c.Median), (Format-Num $c.Max))
Write-Host ("ram  (private MB):     min={0} median={1} max={2}" -f (Format-Num $m.Min), (Format-Num $m.Median), (Format-Num $m.Max))
exit 0
