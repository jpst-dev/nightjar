# Headless clients for UI checks: screenshots with no window at all, so nothing takes the focus on the PC.
#
#   pwsh app/scripts/ui-shots.ps1 -Start [-Clients 1|2] [-Size 1280x800|960x600] [-ReducedMotion]
#   pwsh app/scripts/ui-shots.ps1 -Stop
#   node app/scripts/cdp.mjs <port> screenshot <out.png>
#
# Client A answers CDP on port 9231, client B on 9232: Edge --headless=new on http://localhost:1420, each with its
# own temporary profile (every -Start begins logged out). Fake mic and camera; getDisplayMedia returns Chromium's
# fake screen with no picker.
# -Start starts vite only if port 1420 is free, records what it started and returns to the shell.
# -Stop closes only the process trees recorded in the scratch dir: never other Edge windows, an installed Nightjar
# or a vite this script did not start.
param(
  [switch]$Start,
  [switch]$Stop,
  [ValidateSet(1, 2)][int]$Clients = 1,
  [ValidateSet('1280x800', '960x600')][string]$Size = '1280x800',
  [switch]$ReducedMotion
)
$ErrorActionPreference = 'Stop'
# Agent checks never play a real call sound (Rust command and the vite build read these).
$env:NIGHTJAR_SOUNDS_DRY_RUN = '1'; $env:VITE_NIGHTJAR_SOUNDS_DRY_RUN = '1'
# Harness runs never update the app (plan 5a); only update-check.ps1's runs leave it on.
$env:NIGHTJAR_UPDATER_OFF = '1'
$appDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$scratch = Join-Path $env:TEMP 'patio-ui-shots'
$pidFile = Join-Path $scratch 'pids.json'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }

function Test-Listening($port) {
  [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

function Stop-Recorded {
  if (Test-Path $pidFile) {
    foreach ($p in (Get-Content $pidFile -Raw | ConvertFrom-Json)) {
      # The start time tells a recorded process from another one that got its pid later.
      $proc = Get-Process -Id $p.pid -ErrorAction SilentlyContinue
      if ($proc -and $proc.StartTime.Ticks -eq $p.startTicks) {
        & taskkill.exe /PID $p.pid /T /F 2>&1 | Out-Null
        Write-Host "stopped $($p.name) (pid $($p.pid))"
      } else {
        Write-Host "$($p.name) (pid $($p.pid)) was already gone"
      }
    }
    Remove-Item $pidFile -Force
  } else {
    Write-Host 'nothing recorded'
  }
  Remove-Item (Join-Path $scratch 'profile-*') -Recurse -Force -ErrorAction SilentlyContinue
}

if ($Stop) { Stop-Recorded; if (-not $Start) { return } }
if (-not $Start) { Write-Host 'use -Start or -Stop'; return }

if (Test-Path $pidFile) { throw "already started ($pidFile exists); run -Stop first" }
$ports = @(9231, 9232)[0..($Clients - 1)]
foreach ($port in $ports) {
  if (Test-Listening $port) { throw "CDP port $port is already in use; nothing started" }
}
New-Item -ItemType Directory -Force $scratch | Out-Null
Remove-Item (Join-Path $scratch 'profile-*') -Recurse -Force -ErrorAction SilentlyContinue

$started = @()
function Track($name, $proc) {
  $script:started += [pscustomobject]@{ name = $name; pid = $proc.Id; startTicks = $proc.StartTime.Ticks }
  # Written immediately so -Stop works even if this script is killed mid-start.
  ConvertTo-Json -InputObject @($script:started) | Set-Content $pidFile
}

$width, $height = $Size -split 'x' | ForEach-Object { [int]$_ }
# --window-size counts Edge's own frame and the bar for the fake-UI flag even with nothing drawn; -Size is the page,
# like the app's window.
$frameWidth, $frameHeight = 30, 142
$flags = @(
  '--headless=new', "--window-size=$($width + $frameWidth),$($height + $frameHeight)", '--no-first-run', '--no-default-browser-check',
  '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
  # Otherwise the new profile signs in with the Windows account and, about 3 s later, sync's notice takes 34 px of the page.
  '--disable-sync', '--disable-features=msImplicitSignin'
)
if ($ReducedMotion) { $flags += '--force-prefers-reduced-motion' }

try {
  $viteStarted = $false
  if (-not (Test-Listening 1420)) {
    # Redirected by cmd: Start-Process -Redirect* lets vite inherit a caller's pipe, and a piped -Start never returns.
    $p = Start-Process cmd -WindowStyle Hidden -WorkingDirectory $appDir -PassThru `
      -ArgumentList '/c', "npm run dev > `"$scratch\vite.out.log`" 2> `"$scratch\vite.err.log`""
    Track 'vite' $p
    $viteStarted = $true
  } else {
    Write-Warning 'vite is already running on 1420 and is left alone: it may not have VITE_NIGHTJAR_SOUNDS_DRY_RUN, so call sounds may play.'
  }
  $deadline = (Get-Date).AddSeconds(60)
  while (-not (Test-Listening 1420)) {
    if ((Get-Date) -gt $deadline) { throw "vite did not come up on 1420 (see $scratch\vite.err.log)" }
    Start-Sleep -Milliseconds 500
  }

  $run = Get-Date -Format 'yyyyMMdd-HHmmss'
  foreach ($port in $ports) {
    $userData = Join-Path $scratch "profile-$run-$port"
    $p = Start-Process $edge -WindowStyle Hidden -PassThru -ArgumentList (@(
      "--user-data-dir=`"$userData`"", "--remote-debugging-port=$port") + $flags + @('http://localhost:1420'))
    Track "client-$port" $p
  }

  foreach ($port in $ports) {
    $ready = $false
    while (-not $ready) {
      if ((Get-Date) -gt $deadline) { throw "CDP port $port did not come up" }
      try {
        $pages = Invoke-RestMethod "http://127.0.0.1:$port/json" -TimeoutSec 2
        $ready = [bool]($pages | Where-Object { $_.type -eq 'page' -and $_.url -like 'http*' })
      } catch { }
      if (-not $ready) { Start-Sleep -Milliseconds 500 }
    }
    $page = (& node (Join-Path $PSScriptRoot 'cdp.mjs') $port eval '`${innerWidth}x${innerHeight}`' | ConvertFrom-Json)
    if ($page -ne $Size) { throw "client on port $port has a $page page instead of $Size" }
  }
} catch {
  Stop-Recorded
  throw
}

Write-Host "Client A: CDP port 9231$(if ($Clients -eq 2) { '; client B: CDP port 9232' })"
Write-Host "Size $Size, reduced motion: $([bool]$ReducedMotion), vite: $(if ($viteStarted) { 'started here' } else { 'already running, left alone' })"
Write-Host "Stop: pwsh app/scripts/ui-shots.ps1 -Stop (logs: $scratch)"
