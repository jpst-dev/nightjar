# Starts the local stack from this checkout: LiveKit (own window) + backend (this window).
# Run from any folder in a normal PowerShell window:
#   powershell -ExecutionPolicy Bypass -File deploy\start-local.ps1
# Needs the git-ignored files from the plan 2 E2E (see backend/README.md, "Local stack"):
#   backend\livekit.local.ps1 (LIVEKIT_KEYS) and backend\config.e2e.local.toml.
# Stop: Ctrl+C here stops the backend; close the LiveKit window to stop LiveKit.
param(
    [string]$Config = 'backend\config.e2e.local.toml'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root

# Same binary the firewall rules allow (plan 5 moves it out of the repo).
$livekitExe = Join-Path $root 'spikes\media-path\livekit\bin\livekit-server.exe'
$livekitYaml = Join-Path $root 'deploy\livekit\livekit.yaml'
$keysScript = Join-Path $root 'backend\livekit.local.ps1'
$configPath = Join-Path $root $Config

foreach ($f in @($livekitExe, $livekitYaml, $keysScript, $configPath)) {
    if (-not (Test-Path $f)) { throw "missing: $f" }
}
foreach ($port in 7880, 3100) {
    if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
        throw "port $port is already in use (another LiveKit/backend running?)"
    }
}

$nodeIp = (tailscale ip -4 | Select-Object -First 1).Trim()
if ($nodeIp -notmatch '^100\.') { throw "Tailscale IPv4 not found (got '$nodeIp'). Is Tailscale signed in?" }

# Sets LIVEKIT_KEYS in this process; the LiveKit window inherits it. Never printed.
. $keysScript
if (-not $env:LIVEKIT_KEYS) { throw 'LIVEKIT_KEYS not set by backend\livekit.local.ps1' }

Write-Output "starting LiveKit (node IP $nodeIp) in a new window"
$lkCommand = "`$host.UI.RawUI.WindowTitle = 'LiveKit'; & '$livekitExe' --config '$livekitYaml' --node-ip $nodeIp"
$lk = Start-Process powershell -ArgumentList '-NoExit', '-NoProfile', '-Command', $lkCommand -PassThru
Write-Output "LiveKit window pid $($lk.Id)"

$deadline = (Get-Date).AddSeconds(30)
do {
    Start-Sleep -Milliseconds 500
    $ok = (curl.exe -s http://127.0.0.1:7880) -eq 'OK'
} until ($ok -or (Get-Date) -gt $deadline)
if (-not $ok) { throw 'LiveKit did not answer on 127.0.0.1:7880 within 30 s (see its window)' }
Write-Output 'LiveKit OK on 127.0.0.1:7880'

Write-Output "starting backend with $Config (Ctrl+C to stop)"
$host.UI.RawUI.WindowTitle = 'backend'
cargo run --manifest-path backend\Cargo.toml -- --config $configPath
