# Picks a source in WebView2's native getDisplayMedia picker via Windows UI Automation.
# WebView2 ignores --auto-select-desktop-capture-source (and with the flag present its picker
# wedges: no list, no input), so client A is launched without it and this script drives the
# picker. Start it in the background, then click "capturar" with cdp.mjs. Only the window of the
# Tauri process tree started by share-clients.ps1 (client A) is inspected or touched.
#
#   pwsh app/scripts/pick-source.ps1 -Title "Patio share target"    # "Janela" tab, source whose name contains the title
#   pwsh app/scripts/pick-source.ps1 -Screen [-Title "Tela 1"]      # "Tela Inteira" tab (default: first screen)
#   pwsh app/scripts/pick-source.ps1 -Audio ...                     # also turns on the picker's "share audio" checkbox
#   pwsh app/scripts/pick-source.ps1 -Dump                          # print the picker's UIA tree
# Names are pt-BR (Janela / Tela Inteira / Tela N / Compartilhar) with English fallbacks.
param(
  [string]$Title = '',
  [switch]$Screen,
  [switch]$Dump,
  [switch]$Audio,
  [int]$TimeoutSeconds = 15
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]
function By-Class($c) { [System.Windows.Automation.PropertyCondition]::new($ae::ClassNameProperty, $c) }

# PIDs of client A's tree (root recorded in the harness pid file + all descendants).
$pidFile = Join-Path $env:TEMP 'patio-share-harness\pids.json'
if (-not (Test-Path $pidFile)) { throw 'harness not started (no pid file)' }
$root = (Get-Content $pidFile -Raw | ConvertFrom-Json | Where-Object { $_.name -eq 'clientA-tauri' } | Select-Object -First 1).pid
$all = Get-CimInstance Win32_Process
$tree = [System.Collections.Generic.HashSet[int]]::new()
$queue = [System.Collections.Generic.Queue[int]]::new()
$queue.Enqueue([int]$root)
while ($queue.Count) {
  $c = $queue.Dequeue()
  if ($tree.Add($c)) { $all | Where-Object { $_.ParentProcessId -eq $c } | ForEach-Object { $queue.Enqueue([int]$_.ProcessId) } }
}

function Find-Dialog {
  foreach ($w in $ae::RootElement.FindAll($scope::Children, (By-Class 'Tauri Window'))) {
    if (-not $tree.Contains([int]$w.Current.ProcessId)) { continue }   # never touch other windows
    $d = $w.FindFirst($scope::Descendants, (By-Class 'DesktopMediaPickerDialogView'))
    if ($d) { return @{ window = $w; dialog = $d } }
  }
}
function Pattern($e, $p) { try { $e.GetCurrentPattern($p) } catch { $null } }
function Press($e) {
  $inv = Pattern $e ([System.Windows.Automation.InvokePattern]::Pattern)
  if ($inv) { $inv.Invoke(); return }
  $tog = Pattern $e ([System.Windows.Automation.TogglePattern]::Pattern)
  if ($tog) { $tog.Toggle(); return }
  $sel = Pattern $e ([System.Windows.Automation.SelectionItemPattern]::Pattern)
  if ($sel) { $sel.Select(); return }
  throw "no Invoke/SelectionItem pattern on '$($e.Current.Name)'"
}

$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$found = $null
while (-not $found -and (Get-Date) -lt $deadline) {
  $found = Find-Dialog
  if (-not $found) { Start-Sleep -Milliseconds 500 }
}
if (-not $found) { throw 'picker dialog not found' }
$win = $found.window; $dlg = $found.dialog

if ($Dump) {
  foreach ($e in $dlg.FindAll($scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition)) {
    if ($e.Current.Name) { '{0,-22} {1}' -f $e.Current.ControlType.ProgrammaticName, $e.Current.Name }
  }
  return
}

# 1. Tab.
$tabNames = if ($Screen) { @('Tela Inteira', 'Tela inteira', 'Entire screen', 'Entire Screen') } else { @('Janela', 'Window') }
$tab = $dlg.FindAll($scope::Descendants, (By-Class 'TabbedPaneTab')) | Where-Object { $tabNames -contains $_.Current.Name } | Select-Object -First 1
if (-not $tab) { throw "tab not found ($($tabNames -join '/'))" }
Press $tab

# 2. The list populates asynchronously: re-query until a source matching the title appears.
$item = $null
while (-not $item -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 500
  $item = $dlg.FindAll($scope::Descendants, (By-Class 'DesktopMediaSourceView')) |
    Where-Object { $_.Current.Name -like "*$Title*" -and -not $_.Current.IsOffscreen } | Select-Object -First 1
}
if (-not $item) { throw "source containing '$Title' not found in the picker" }
Write-Host "selecting: $($item.Current.Name)"
Press $item

# 2b. Optional audio checkbox (shown after a window or screen is selected; off by default).
if ($Audio) {
  $chk = $null
  while (-not $chk -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $chk = $dlg.FindAll($scope::Descendants, [System.Windows.Automation.Condition]::TrueCondition) |
      Where-Object { $_.Current.Name -match '[áa]udio|audio' -and $_.Current.ControlType.ProgrammaticName -eq 'ControlType.Button' } | Select-Object -First 1
  }
  if (-not $chk) { throw 'audio checkbox not found in the picker' }
  Write-Host "audio: $($chk.Current.Name)"
  Press $chk
}

# 3. Share button.
$btn = $null
while (-not $btn -and (Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 600
  $b = $win.FindAll($scope::Descendants, (By-Class 'MdTextButton')) | Where-Object { $_.Current.Name -match '^(Compartilhar|Share)' } | Select-Object -First 1
  # UIA IsEnabled is not refreshed by Chromium views after the selection, so it is not checked.
  if ($b) { $btn = $b }
}
if (-not $btn) { throw 'share button never enabled' }
Press $btn
Write-Host 'picked'
