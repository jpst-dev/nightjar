# Samples CPU and GPU (video encode + 3D) load into measure-<Label>.csv.
# Uses CIM classes because Get-Counter paths are localized (fail on pt-BR Windows).
# Usage: .\measure.ps1 -Label 30fps [-IntervalSeconds 10] [-Samples 12]
param(
  [Parameter(Mandatory)] [string] $Label,
  [int] $IntervalSeconds = 10,
  [int] $Samples = 12
)
$ErrorActionPreference = 'Stop'
$out = Join-Path $PSScriptRoot "measure-$Label.csv"

function Get-GpuSum([string] $pattern, [string] $exclude) {
  $engines = Get-CimInstance Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine |
    Where-Object { $_.Name -match $pattern -and (-not $exclude -or $_.Name -notmatch $exclude) }
  [int](($engines | Measure-Object -Property UtilizationPercentage -Sum).Sum)
}

$rows = for ($i = 0; $i -lt $Samples; $i++) {
  if ($i -gt 0) { Start-Sleep -Seconds $IntervalSeconds }
  $cpu = (Get-CimInstance Win32_PerfFormattedData_PerfOS_Processor -Filter "Name='_Total'").PercentProcessorTime
  $row = [pscustomobject]@{
    timestamp     = (Get-Date).ToString('s')
    cpu_pct       = $cpu
    gpu_video_pct = Get-GpuSum 'engtype_Video' 'Decode'
    gpu_3d_pct    = Get-GpuSum 'engtype_3D$' $null
  }
  $row | Format-Table -HideTableHeaders | Out-String | Write-Host -NoNewline
  $row
}
$rows | Export-Csv $out -NoTypeInformation -Encoding utf8
Write-Output "wrote $out"
