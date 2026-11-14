# Automation harness for screen-share checks: a capture target window plus two clients
# that expose CDP ports. Client B (Edge) auto-picks the capture source; client A (WebView2) does not
# honour that flag, so its picker is driven by pick-source.ps1 (UI Automation).
#
#   pwsh app/scripts/share-clients.ps1 -Start [-App tauri|exe] [-Capture "<source title>"]
#                                      [-ExePath <patio.exe>] [-TargetQuery "?still=1"] [-RealMedia]
#                                      [-MicFileA <wav>] [-MicFileB <wav>] [-TargetSize <WxH>] [-KeepMicNudge]
#   pwsh app/scripts/share-clients.ps1 -Stop
#
# -RealMedia drops the fake media device: it also replaces getDisplayMedia's loopback audio with a beep, so
# share-audio checks need it (real mics are used: mute them).
# -MicFileA / -MicFileB play a WAV (looped) as client A's / B's fake microphone instead of the fake device's
# beep (make-test-audio.ps1 writes speech.wav and noise.wav); not with -RealMedia.
# -TargetSize sizes the capture target window (e.g. 2560x1080; default 1000x600) and places it at 0,0. Chromium may
# shrink a window that does not fit the monitor, so the script prints the real window size (CSS px and physical px).
# -Start marks the one-time "Testar microfone" nudge done in both clients (micNudge.v1 = "done" over CDP).
# -KeepMicNudge leaves it alone; the nudge then shows only on a profile that never logged in, so delete
# edge-profile and webview2-profile in the scratch dir first.
# Client A inherits this script's environment (e.g. NIGHTJAR_PTT_ALLOW_INJECTED=1 for push-to-talk checks).
# Client A: Tauri (npm run tauri dev, or -App exe = built exe), CDP port 9222.
# Client B: Edge on http://localhost:1420 (vite), temp --user-data-dir, CDP port 9223.
# Capture target: Edge --app window titled "Patio share target" (app/scripts/share-target.html).
# -Stop closes only the process trees recorded in the scratch dir; never other Edge windows. It first asks client A
# to quit through the app's own path (quit-requested -> leave call -> quit_now -> app.exit(0), over CDP 9222), waits up
# to 5 s and kills only what is left: killing WebView2 loses recent localStorage writes. Without CDP it just kills.
# -Start gives the shell back: no long-lived child is started with Start-Process -Redirect*, which makes it inherit
# this script's output handles and keeps a caller reading them waiting until that child dies. cmd writes the logs.
# -Start refuses while any 'patio' process runs: quit the installed Nightjar from the tray (Sair) first.
# -Start also refuses a saved Edge profile that holds an account. Both Edge profiles keep the test login and settings
# between runs, and every Edge here starts with sync and implicit sign-in off.
param(
  [switch]$Start,
  [switch]$Stop,
  [ValidateSet('tauri', 'exe')][string]$App = 'tauri',
  [string]$Capture = 'Patio share target',
  [switch]$FakeUi,
  [switch]$RealMedia,
  [string]$ExePath = (Join-Path $PSScriptRoot '..\src-tauri\target\release\patio.exe'),
  [string]$TargetQuery = '',
  [string]$MicFileA = '',
  [string]$MicFileB = '',
  [ValidatePattern('^\d+x\d+$')][string]$TargetSize = '',
  [switch]$KeepMicNudge
)
$ErrorActionPreference = 'Stop'
# Agent checks never play a real call sound (Rust command and the vite build read these).
$env:NIGHTJAR_SOUNDS_DRY_RUN = '1'; $env:VITE_NIGHTJAR_SOUNDS_DRY_RUN = '1'
# Agent checks never open the Windows Settings window (open_mic_settings only logs).
$env:NIGHTJAR_MIC_SETTINGS_DRY_RUN = '1'
# Harness runs never update the app (plan 5a); only update-check.ps1's runs leave it on.
$env:NIGHTJAR_UPDATER_OFF = '1'
$appDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$scratch = Join-Path $env:TEMP 'patio-share-harness'
$pidFile = Join-Path $scratch 'pids.json'
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
if (-not (Test-Path $edge)) { $edge = 'C:\Program Files\Microsoft\Edge\Application\msedge.exe' }
$targetProfile = Join-Path $scratch 'target-profile'
$clientBProfile = Join-Path $scratch 'edge-profile'
# Without these a new Edge profile signs in with the Windows account and turns sync on.
$edgeNoAccount = @('--disable-sync', '--disable-features=msImplicitSignin')

# The flags do not sign out a profile that already holds an account, so that profile is refused.
function Assert-NoEdgeAccount([string]$profileDir) {
  $preferences = Join-Path $profileDir 'Default\Preferences'
  $localState = Join-Path $profileDir 'Local State'
  $hasAccount = $false
  if (Test-Path $preferences) {
    $hasAccount = @((Get-Content $preferences -Raw | ConvertFrom-Json -Depth 100).account_info | Where-Object { $_.email }).Count -gt 0
  }
  if (-not $hasAccount -and (Test-Path $localState)) {
    $hasAccount = [bool](Get-Content $localState -Raw | ConvertFrom-Json -Depth 100).profile.info_cache.Default.user_name
  }
  if ($hasAccount) {
    throw "The Edge profile '$profileDir' holds a signed-in account. Nothing was started. " +
      'Check which account it is, delete this profile folder, then run -Start again.'
  }
}

# Returns true when client A ended by itself after being asked to quit.
function Request-ClientAQuit($clientA) {
  if (-not $clientA) { return $false }
  try {
    $proc = Get-Process -Id $clientA.pid -ErrorAction Stop
    $js = "void window.__TAURI_INTERNALS__.invoke('plugin:event|emit', { event: 'quit-requested', payload: null })"
    $cdp = Start-Process node -WindowStyle Hidden -PassThru -ArgumentList "`"$(Join-Path $PSScriptRoot 'cdp.mjs')`" 9222 eval `"$js`""
    if (-not $cdp.WaitForExit(3000)) { $cdp.Kill(); return $false }
    if ($cdp.ExitCode -ne 0) { return $false }
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    if (-not $proc.WaitForExit(5000)) {
      Write-Host "$($clientA.name) (pid $($clientA.pid)) did not quit within 5 s: killing it"
      return $false
    }
    Write-Host "$($clientA.name) (pid $($clientA.pid)) quit by itself in $($clock.ElapsedMilliseconds) ms"
    return $true
  } catch {
    return $false
  }
}

function Stop-Recorded {
  if (-not (Test-Path $pidFile)) { Write-Host 'nothing recorded'; return }
  $recorded = @(Get-Content $pidFile -Raw | ConvertFrom-Json)
  $clientA = $recorded | Where-Object { $_.name -eq 'clientA-tauri' } | Select-Object -First 1
  $clientAQuit = Request-ClientAQuit $clientA
  foreach ($p in $recorded) {
    if ($clientAQuit -and $p.pid -eq $clientA.pid) { continue }
    # taskkill /T closes the whole tree that process started (npm -> cargo -> patio -> webview2).
    & taskkill.exe /PID $p.pid /T /F 2>&1 | Out-Null
    Write-Host "stopped $($p.name) (pid $($p.pid))"
  }
  Remove-Item $pidFile -Force
}

# The app shows the nudge while micNudge.v1 is "pending" (app/src/ui/mic-nudge.ts), read when the home mounts; a nudge
# already on screen (a saved login) goes away only with a reload. Template literals keep the JS free of quotes for the
# native call.
function Set-MicNudgeDone([int]$port) {
  $cdp = Join-Path $PSScriptRoot 'cdp.mjs'
  $js = '(() => { localStorage.setItem(`micNudge.v1`, `done`); if (!document.querySelector(`.home-nudge`)) return `seeded`; ' +
    'setTimeout(() => location.reload(), 0); return `reloading`; })()'
  $back = 'document.readyState === `complete` && localStorage.getItem(`micNudge.v1`) === `done` && ' +
    '!document.querySelector(`.home-nudge`)'
  # Cosmetic: a few tries, then only a warning. It never stops the harness.
  for ($try = 1; $try -le 3; $try++) {
    try {
      $raw = & node $cdp $port eval $js 2>$null
      if ($LASTEXITCODE -eq 0) {
        if ((($raw | Select-Object -Last 1) | ConvertFrom-Json) -ne 'reloading') { return }
        & node $cdp $port wait $back 15000 2>$null | Out-Null
        if ($LASTEXITCODE -eq 0) { return }
      }
    } catch { }
    Start-Sleep -Seconds 1
  }
  Write-Warning "could not mark the mic nudge done on CDP port $port after 3 tries: it may show in the shots"
}

if ($Stop) { Stop-Recorded; if (-not $Start) { return } }
if (-not $Start) { Write-Host 'use -Start or -Stop'; return }
# Fail fast: Nightjar is single instance (keyed on the identifier, so dev, exe and installed builds
# alike), so with another one running (e.g. the installed Nightjar in the tray) client A would exit
# at once and bring that other window to the front.
$running = @(Get-Process -Name 'patio' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  throw "A 'patio' process is already running (pid $($running.Id -join ', ')); close it first " +
    '(the installed Nightjar: tray icon -> Sair).'
}
if ($MicFileB) {
  if ($RealMedia) { throw '-MicFileB needs the fake media device: do not combine it with -RealMedia' }
  $MicFileB = (Resolve-Path $MicFileB).Path
}
if ($MicFileA) {
  if ($RealMedia) { throw '-MicFileA needs the fake media device: do not combine it with -RealMedia' }
  $MicFileA = (Resolve-Path $MicFileA).Path
}

if (Test-Path $pidFile) { throw "harness already started ($pidFile exists); run -Stop first" }
Assert-NoEdgeAccount $targetProfile
Assert-NoEdgeAccount $clientBProfile
New-Item -ItemType Directory -Force $scratch | Out-Null
$started = @()
function Track($name, $proc) {
  $script:started += [pscustomobject]@{ name = $name; pid = $proc.Id }
  # Written immediately so -Stop works even if this script is killed mid-start.
  ConvertTo-Json -InputObject @($script:started) | Set-Content $pidFile
}

# Flags for both clients (Global Constraints).
$flags = @(  # common flags
  # Grants mic/camera without a prompt. Without it, getUserMedia in client A waits forever on
  # WebView2's own permission popup for the dev origin (http://localhost:1420 has no stored grant),
  # which CDP cannot answer. Unlike fake UI it leaves getDisplayMedia's real picker alone.
  '--auto-accept-camera-and-microphone-capture'
)
# --use-fake-ui-for-media-stream auto-grants mic/camera, but it also makes getDisplayMedia return
# Chromium's FAKE screen ("screen:-3:0") instead of honouring auto-select, so it is opt-in.
if (-not $RealMedia) { $flags += '--use-fake-device-for-media-stream' }
if ($FakeUi) { $flags += '--use-fake-ui-for-media-stream' }

try {
  # 1. Capture target window.
  $targetUrl = ([System.Uri](Join-Path $PSScriptRoot 'share-target.html')).AbsoluteUri + $TargetQuery
  $targetWindow = @('--window-size=1000,600', '--window-position=1500,300')
  if ($TargetSize) {
    $w, $h = $TargetSize -split 'x'
    $targetWindow = @("--window-size=$w,$h", '--window-position=0,0')
  }
  $p = Start-Process $edge -PassThru -ArgumentList (@(
    "--user-data-dir=$targetProfile", '--no-first-run', '--no-default-browser-check') + $edgeNoAccount + $targetWindow + @(
    '--remote-debugging-port=9224', "--app=$targetUrl"))
  Track 'target' $p

  # 2. Client A (Tauri) with CDP on 9222.
  $flagsA = $flags
  if ($MicFileA) { $flagsA += "--use-file-for-fake-audio-capture=`"$MicFileA`"" }
  $env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = (@('--remote-debugging-port=9222') + $flagsA) -join ' '
  # Own WebView2 profile: test sessions and permission grants never touch the app's real profile.
  $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $scratch 'webview2-profile'
  if ($App -eq 'tauri') {
    $p = Start-Process cmd -WindowStyle Hidden -WorkingDirectory $appDir -PassThru `
      -ArgumentList "/c npm run tauri dev > `"$(Join-Path $scratch 'tauri.out.log')`" 2> `"$(Join-Path $scratch 'tauri.err.log')`""
  } else {
    $p = Start-Process $ExePath -PassThru
  }
  Track 'clientA-tauri' $p
  Remove-Item Env:\WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS, Env:\WEBVIEW2_USER_DATA_FOLDER

  # 3. vite on 1420: tauri dev starts its own; for -App exe start it here.
  if ($App -eq 'exe') {
    $p = Start-Process cmd -WindowStyle Hidden -WorkingDirectory $appDir -PassThru `
      -ArgumentList "/c npm run dev > `"$(Join-Path $scratch 'vite.out.log')`" 2> `"$(Join-Path $scratch 'vite.err.log')`""
    Track 'vite' $p
  }
  $deadline = (Get-Date).AddSeconds(240)
  while (-not (Test-NetConnection localhost -Port 1420 -InformationLevel Quiet -WarningAction SilentlyContinue)) {
    if ((Get-Date) -gt $deadline) { throw 'vite did not come up on 1420' }
    Start-Sleep -Seconds 2
  }

  # 4. Client B (Edge) with CDP on 9223.
  $flagsB = $flags
  if ($MicFileB) { $flagsB += "--use-file-for-fake-audio-capture=`"$MicFileB`"" }
  $p = Start-Process $edge -PassThru -ArgumentList (@(
    "--user-data-dir=$clientBProfile", '--no-first-run', '--no-default-browser-check',
    '--remote-debugging-port=9223', "--auto-select-desktop-capture-source=`"$Capture`"") + $edgeNoAccount + $flagsB + @('http://localhost:1420'))
  Track 'clientB-edge' $p
  # 5. Wait until both CDP endpoints answer with a real page (Tauri's first build can take a while).
  foreach ($port in 9222, 9223) {
    $ready = $false
    while (-not $ready) {
      if ((Get-Date) -gt $deadline.AddSeconds(240)) { throw "CDP port $port did not come up" }
      try {
        $pages = Invoke-RestMethod "http://127.0.0.1:$port/json" -TimeoutSec 2
        $ready = [bool]($pages | Where-Object { $_.type -eq 'page' -and $_.url -like 'http*' })
      } catch { }
      if (-not $ready) { Start-Sleep -Seconds 2 }
    }
  }
  # 5b. The one-time mic nudge, unless -KeepMicNudge.
  if (-not $KeepMicNudge) { foreach ($port in 9222, 9223) { Set-MicNudgeDone $port } }

  # 6. Real target window size (the monitor may be narrower than -TargetSize).
  if ($TargetSize) {
    $js = '({ outer: [outerWidth, outerHeight], inner: [innerWidth, innerHeight], ' +
      'dpr: devicePixelRatio, screen: [screen.width, screen.height] })'
    $raw = & node (Join-Path $PSScriptRoot 'cdp.mjs') 9224 --target share-target eval $js
    if ($LASTEXITCODE -ne 0) { throw 'could not read the capture target window size (CDP 9224)' }
    $size = ($raw | Select-Object -Last 1) | ConvertFrom-Json
    $px = { param($v) "$([math]::Round($v[0] * $size.dpr))x$([math]::Round($v[1] * $size.dpr))" }
    $script:targetReport = "Capture target: requested $TargetSize; window $($size.outer -join 'x') css " +
      "($(& $px $size.outer) px), content $($size.inner -join 'x') css ($(& $px $size.inner) px), " +
      "devicePixelRatio $($size.dpr), screen $($size.screen -join 'x') css ($(& $px $size.screen) px)"
  }
} finally {
  ConvertTo-Json -InputObject @($started) | Set-Content $pidFile
}

Write-Host 'Client A (Tauri/WebView2): CDP port 9222'
Write-Host 'Client B (Edge):           CDP port 9223'
Write-Host "Capture source: '$Capture'"
Write-Host "Mic nudge: $(if ($KeepMicNudge) { 'kept' } else { 'marked done' })"
if ($TargetSize) {
  Write-Host $targetReport
  $tw = [int]($TargetSize -split 'x')[0]
  if ([math]::Round($size.outer[0] * $size.dpr) -lt $tw) {
    Write-Host "Capture target is narrower than $TargetSize (monitor too small?): the check uses the real size above"
  }
}
Write-Host "Logs: $scratch"
