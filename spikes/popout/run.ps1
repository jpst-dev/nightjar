# Throwaway spike launcher: RAM sampler (10 min) + app in dev mode.
# Logs go to spikes/popout/out/ (git-ignored). Close the app window to finish.
$here = $PSScriptRoot
$out = Join-Path $here 'out'
New-Item -ItemType Directory -Force $out | Out-Null
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$env:SPIKE_LOG_OUT = Join-Path $out "log-$stamp.txt"
$env:CARGO_TARGET_DIR = Join-Path $here 'src-tauri\target'
Remove-Item Env:VITE_SPIKE_AUTORUN -ErrorAction SilentlyContinue
Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$here\measure-ram.ps1`" -Out `"$out\ram-$stamp.csv`" -Seconds 600"
Push-Location $here
try { npm run tauri dev } finally { Pop-Location }
