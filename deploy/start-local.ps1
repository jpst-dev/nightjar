# Starts the local stack from this checkout: LiveKit (own window) + backend (this window).
# Run in a normal PowerShell window, outside any Claude session:
#   powershell -ExecutionPolicy Bypass -File deploy\start-local.ps1
# Default: the definitive database (backend\config.local.toml, data\main).
# Test database (e2e.ps1, agent checks): add -Config backend\config.e2e.local.toml.
# Never run both at once against this LiveKit (reconcile deletes the other's rooms).
# Needs the git-ignored files (see backend/README.md, "Local stack"):
#   backend\livekit.local.ps1 (LIVEKIT_KEYS) and the chosen backend\config*.local.toml,
# and a built backend: cargo build --manifest-path backend\Cargo.toml
# Stop: Ctrl+C here stops the backend; close the LiveKit window (or run
# deploy\stop-local.ps1) to stop LiveKit.
param(
    [string]$Config = 'backend\config.local.toml'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

# Same binary the firewall rules allow (plan 5 moves it out of the repo).
$livekitExe = Join-Path $root 'spikes\media-path\livekit\bin\livekit-server.exe'
$livekitYaml = Join-Path $root 'deploy\livekit\livekit.yaml'
$keysScript = Join-Path $root 'backend\livekit.local.ps1'
$configPath = Join-Path $root $Config
$backendExe = Join-Path $root 'backend\target\debug\backend.exe'

$missing = @($livekitExe, $livekitYaml, $keysScript, $configPath, $backendExe) | Where-Object { -not (Test-Path $_) }
if ($missing) {
    Write-Warning ("Missing, nothing started:`n  " + ($missing -join "`n  "))
    if ($missing -contains $backendExe) { Write-Warning 'Build the backend first: cargo build --manifest-path backend\Cargo.toml' }
    exit 1
}

# Never start a second copy: report who holds the ports and stop.
$busy = foreach ($port in 7880, 3100) {
    $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) {
        $p = Get-Process -Id $c.OwningProcess -ErrorAction SilentlyContinue
        "port $port is in use by $($p.ProcessName) (pid $($c.OwningProcess))"
    }
}
if ($busy) {
    Write-Warning (($busy -join "`n") + "`nNothing started. Stop the running stack first (deploy\stop-local.ps1).")
    exit 1
}

$nodeIp = (tailscale ip -4 | Select-Object -First 1).Trim()
if ($nodeIp -notmatch '^100\.') {
    Write-Warning "Tailscale IPv4 not found (got '$nodeIp'). Is Tailscale signed in? Nothing started."
    exit 1
}

# Sets LIVEKIT_KEYS in this process; the LiveKit window inherits it. Never printed.
. $keysScript
if (-not $env:LIVEKIT_KEYS) { Write-Warning 'LIVEKIT_KEYS not set by backend\livekit.local.ps1. Nothing started.'; exit 1 }

Write-Output "starting LiveKit (node IP $nodeIp) in a new window"
$lkCommand = "`$host.UI.RawUI.WindowTitle = 'LiveKit'; & '$livekitExe' --config '$livekitYaml' --node-ip $nodeIp"
$lk = Start-Process powershell -ArgumentList '-NoExit', '-NoProfile', '-Command', $lkCommand -PassThru
Write-Output "LiveKit window pid $($lk.Id)"

$deadline = (Get-Date).AddSeconds(30)
do {
    Start-Sleep -Milliseconds 500
    $ok = (curl.exe -s http://127.0.0.1:7880) -eq 'OK'
} until ($ok -or (Get-Date) -gt $deadline)
if (-not $ok) { Write-Warning 'LiveKit did not answer on 127.0.0.1:7880 within 30 s (see its window). Backend not started.'; exit 1 }
Write-Output 'LiveKit OK on 127.0.0.1:7880'

$dataDir = (Select-String -Path $configPath -Pattern '^\s*data_dir\s*=\s*"([^"]+)"' | Select-Object -First 1).Matches[0].Groups[1].Value
$which = if ($Config -match 'e2e') { 'TEST database' } else { 'DEFINITIVE database' }
Write-Output "database: $which ($dataDir)"
Write-Output "starting backend with $Config (Ctrl+C to stop)"
$host.UI.RawUI.WindowTitle = 'backend'
& $backendExe --config $configPath
$code = $LASTEXITCODE
if ($code -ne 0) {
    # Keep the window open so the error above can be read. LiveKit keeps running.
    Write-Warning "backend exited with code $code. LiveKit is still running (deploy\stop-local.ps1 stops it)."
    Read-Host 'Press Enter to close'
    exit $code
}
