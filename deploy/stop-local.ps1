# Stops the local stack started by deploy\start-local.ps1: only LiveKit and backend
# processes whose executable lives in this checkout. Lists them before stopping.
#   powershell -ExecutionPolicy Bypass -File deploy\stop-local.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$targets = @(
    (Join-Path $root 'spikes\media-path\livekit\bin\livekit-server.exe'),
    (Join-Path $root 'backend\target\debug\backend.exe')
)

$procs = Get-CimInstance Win32_Process |
    Where-Object { $_.ExecutablePath -and ($targets -contains $_.ExecutablePath) }
if (-not $procs) { Write-Output 'nothing to stop (no LiveKit/backend from this checkout running)'; exit 0 }

foreach ($p in $procs) {
    Write-Output "stopping pid $($p.ProcessId): $($p.CommandLine)"
    Stop-Process -Id $p.ProcessId -Confirm:$false
}
Start-Sleep -Seconds 1
foreach ($port in 7880, 3100) {
    $n = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue).Count
    Write-Output "port ${port}: $n listener(s)"
}
