# Builds the updater's end-to-end check (plan 5a): the test app "Nightjar UpdTest"
# (src-tauri/tauri.updtest.conf.json: its own identifier, install folder, WebView2 profile and single-instance key,
# endpoint http://127.0.0.1:8787/latest.json) as 0.0.1 and 0.0.2, signs 0.0.2 with the throwaway test key and writes
# the manifests into a scratch folder. It starts nothing: it prints the paths and the commands for the run.
#
#   pwsh app/scripts/update-check.ps1 [-OutDir <dir>] [-KeyPath <updtest.key.local>]
#
# The test key (git-ignored) is made once, with no password, and its .pub goes into tauri.updtest.conf.json:
#   app\node_modules\.bin\tauri.cmd signer generate --ci --password= -w app\src-tauri\updtest.key.local
# Out folder:
#   installers\Nightjar-UpdTest_0.0.1_x64-setup.exe, ..._0.0.2_x64-setup.exe (+ .sig)
#   serve\           what serve-dir.mjs serves: the 0.0.2 installer and latest.json (0.0.2)
#   manifests\       latest-0.0.2.json, latest-0.0.1.json (same as the installed 0.0.1: no update) and
#                    latest-0.0.2-other-key.json (signed by a second throwaway key made here: must not install)
# Never a public build: CARGO_ENCODED_RUSTFLAGS must not be set. The built installers are moved out of the
# shared bundle folder, so no UpdTest installer is left next to the real ones.
# Quit the real Nightjar from the tray (Sair) first: both builds ship patio.exe.
# It leaves the UpdTest build in target\release\patio.exe: rebuild the real configuration afterwards.
param(
  [string]$OutDir = (Join-Path $env:TEMP 'nightjar-updtest'),
  [string]$KeyPath = (Join-Path $PSScriptRoot '..\src-tauri\updtest.key.local')
)
$ErrorActionPreference = 'Stop'
$appDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$root = (Resolve-Path (Join-Path $appDir '..')).Path
$tauri = Join-Path $appDir 'node_modules\.bin\tauri.cmd'
$conf = 'src-tauri/tauri.updtest.conf.json'
$port = 8787
$versions = @('0.0.1', '0.0.2')

function Assert-Exit([string]$what) {
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}

function Write-Manifest([string]$path, [string]$version, [string]$sigFile, [string]$url) {
  $manifest = [ordered]@{
    version   = $version
    pub_date  = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')
    platforms = [ordered]@{ 'windows-x86_64' = [ordered]@{ signature = (Get-Content $sigFile -Raw).Trim(); url = $url } }
  }
  $manifest | ConvertTo-Json -Depth 5 | Set-Content -Encoding utf8NoBOM $path
}

if ($env:CARGO_ENCODED_RUSTFLAGS) { throw 'CARGO_ENCODED_RUSTFLAGS is set: unset it (this is a test build, never a public one).' }
if (-not (Test-Path $tauri)) { throw "Tauri CLI not found: $tauri (run npm install in app)" }
if (-not (Test-Path $KeyPath)) { throw "Test key not found: $KeyPath (see the header for how to make it)" }
$pub = (Get-Content "$KeyPath.pub" -Raw).Trim()
$confPub = (Get-Content (Join-Path $appDir $conf) -Raw | ConvertFrom-Json).plugins.updater.pubkey
if ($pub -ne $confPub) { throw "The pubkey in $conf is not $KeyPath.pub: put the .pub's text there." }

$savedTarget = $env:CARGO_TARGET_DIR
try {
  # A worktree shares the main checkout's cargo cache (Windows App Control blocks build scripts in a fresh one,
  # os error 4551). In the main checkout this is the default target dir anyway.
  if (-not $env:CARGO_TARGET_DIR) {
    $commonDir = (git -C $root rev-parse --path-format=absolute --git-common-dir); Assert-Exit 'git rev-parse --git-common-dir'
    $env:CARGO_TARGET_DIR = Join-Path (Split-Path $commonDir -Parent) 'app\src-tauri\target'
  }
  Write-Output "CARGO_TARGET_DIR: $env:CARGO_TARGET_DIR"
  $nsisDir = Join-Path $env:CARGO_TARGET_DIR 'release\bundle\nsis'

  if (Test-Path $OutDir) { Remove-Item $OutDir -Recurse -Force }
  $installers = New-Item -ItemType Directory -Force (Join-Path $OutDir 'installers')
  $serve = New-Item -ItemType Directory -Force (Join-Path $OutDir 'serve')
  $manifests = New-Item -ItemType Directory -Force (Join-Path $OutDir 'manifests')
  $work = New-Item -ItemType Directory -Force (Join-Path $OutDir 'work')

  foreach ($v in $versions) {
    Write-Output "== building Nightjar UpdTest $v"
    $versionConf = Join-Path $work "version-$v.json"
    Set-Content -Encoding utf8NoBOM $versionConf "{ `"version`": `"$v`" }"
    $start = Get-Date
    Push-Location $appDir
    try {
      # --config takes files: inline JSON is mangled by tauri.cmd. Merged in order.
      & $tauri build --bundles nsis --config $conf --config $versionConf
      Assert-Exit "tauri build $v"
    } finally { Pop-Location }
    $built = Join-Path $nsisDir "Nightjar UpdTest_${v}_x64-setup.exe"
    if (-not (Test-Path $built)) { throw "Installer not found: $built" }
    if ((Get-Item $built).LastWriteTime -lt $start) { throw "Installer was not written by this build: $built" }
    Move-Item $built (Join-Path $installers "Nightjar-UpdTest_${v}_x64-setup.exe") -Force
  }

  Write-Output '== signing 0.0.2 and writing the manifests'
  $new = Join-Path $installers 'Nightjar-UpdTest_0.0.2_x64-setup.exe'
  & $tauri signer sign -f $KeyPath --password= --app-version 0.0.2 $new
  Assert-Exit 'tauri signer sign'
  $url = "http://127.0.0.1:$port/Nightjar-UpdTest_0.0.2_x64-setup.exe"
  Write-Manifest (Join-Path $manifests 'latest-0.0.2.json') '0.0.2' "$new.sig" $url
  Write-Manifest (Join-Path $manifests 'latest-0.0.1.json') '0.0.1' "$new.sig" $url

  # A second throwaway key (only in this folder): a valid signature, but not from the key the app trusts.
  $otherKey = Join-Path $work 'other.key'
  & $tauri signer generate --ci --password= -w $otherKey | Out-Null
  Assert-Exit 'tauri signer generate (other key)'
  $otherCopy = Join-Path $work 'Nightjar-UpdTest_0.0.2_x64-setup.exe'
  Copy-Item $new $otherCopy
  & $tauri signer sign -f $otherKey --password= --app-version 0.0.2 $otherCopy
  Assert-Exit 'tauri signer sign (other key)'
  Write-Manifest (Join-Path $manifests 'latest-0.0.2-other-key.json') '0.0.2' "$otherCopy.sig" $url

  Copy-Item $new $serve
  Copy-Item (Join-Path $manifests 'latest-0.0.2.json') (Join-Path $serve 'latest.json')
} finally {
  $env:CARGO_TARGET_DIR = $savedTarget
}

Write-Output ''
Write-Output 'Built (nothing was started):'
Get-ChildItem $installers, $serve, $manifests -File | ForEach-Object { Write-Output ("  {0}  {1} bytes" -f $_.FullName, $_.Length) }
Write-Output ''
Write-Output 'For the run:'
Write-Output "  server:  node `"$(Join-Path $PSScriptRoot 'release\serve-dir.mjs')`" `"$serve`" $port [delayMs]"
Write-Output "           (an empty serve folder = no manifest; copy a file from manifests\ to serve\latest.json to switch)"
Write-Output "  install: & `"$(Join-Path $installers 'Nightjar-UpdTest_0.0.1_x64-setup.exe')`" /S"
Write-Output "  app:     `"$env:LOCALAPPDATA\Nightjar UpdTest\patio.exe`", with NIGHTJAR_UPDATER_OFF unset, the three"
Write-Output '           NIGHTJAR_*_DRY_RUN=1 and WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<port>'
Write-Output "  remove:  & `"$env:LOCALAPPDATA\Nightjar UpdTest\uninstall.exe`" /S; then delete $OutDir"
