# Throwaway spike: samples the private working set of the spike app + its WebView2
# processes every 2 s into a CSV (timestamps align with the page log).
param([Parameter(Mandatory)][string]$Out, [int]$Seconds = 120)
"time,app_mb,webview_mb,webview_count" | Set-Content $Out
$end = (Get-Date).AddSeconds($Seconds)
while ((Get-Date) -lt $end) {
  $procs = Get-CimInstance Win32_PerfFormattedData_PerfProc_Process
  # Dev build exe is app.exe (same crate name as spike 1), so match by path.
  $appIds = @(Get-CimInstance Win32_Process -Filter "Name='app.exe'" | Where-Object { $_.ExecutablePath -like '*\spikes\popout\*' } | ForEach-Object { $_.ProcessId })
  $app = $procs | Where-Object { $appIds -contains $_.IDProcess }
  if ($app) {
    # WebView2 tree: msedgewebview2 whose ancestor chain reaches the app process.
    $wv = Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'"
    $byId = @{}; $wv | ForEach-Object { $byId[$_.ProcessId] = $_ }
    $mine = $wv | Where-Object {
      $p = $_; $hops = 0
      while ($p -and $hops -lt 6) { if ($appIds -contains $p.ParentProcessId) { return $true }; $p = $byId[$p.ParentProcessId]; $hops++ }
      $false
    }
    $mineIds = @($mine | ForEach-Object { $_.ProcessId })
    $wvMb = ($procs | Where-Object { $mineIds -contains $_.IDProcess } | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB
    $appMb = ($app | Measure-Object WorkingSetPrivate -Sum).Sum / 1MB
    # Invariant culture: on this pt-BR system -f would write decimal commas into the CSV.
    [string]::Format([cultureinfo]::InvariantCulture, "{0},{1:F1},{2:F1},{3}", (Get-Date).ToUniversalTime().ToString('o'), $appMb, $wvMb, $mineIds.Count) | Add-Content $Out
  }
  Start-Sleep -Seconds 2
}
