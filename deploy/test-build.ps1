# Builds a "Nightjar Teste" installer from the current commit (spec 2026-11-13-test-build-design.md).
#   powershell -ExecutionPolicy Bypass -File deploy\test-build.ps1
# The test app installs beside the real Nightjar: its own name, identifier (dev.jpst.voiceapp.test), install
# folder, WebView2 profile and single instance; its updater is off; the title strip shows "TESTE . <commit>".
# Anyone may run it, an agent too: no signing key, nothing published, the version files untouched.
# Only the user installs it. Never hand it to the friends: it is an unsigned build (see 0.2.0's Defender flag).
# Output: deploy\test-builds\Nightjar-Teste_<version>_<commit>_x64-setup.exe (git-ignored).
# Afterwards target\release\patio.exe is the test build; harness scripts that run it need a normal build first.
$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$appDir = Join-Path $root 'app'
$outDir = Join-Path $PSScriptRoot 'test-builds'

function Step([string]$text) { Write-Output "== $text" }
function Assert-Exit([string]$what) {
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}

# Environment changed by this script; restored in the finally below, also when the build fails.
$savedEnv = @{}
foreach ($name in 'CARGO_TARGET_DIR', 'CARGO_ENCODED_RUSTFLAGS', 'VITE_NIGHTJAR_TEST_BUILD') {
    $savedEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
# git writes UTF-8; Windows PowerShell 5.1 would decode it with the console code page (as in release.ps1).
$savedOutputEncoding = [Console]::OutputEncoding
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

try {
    Step 'checks'
    $dirty = @(git -C $root status --porcelain); Assert-Exit 'git status'
    if ($dirty.Count -gt 0) { throw ("The working tree is not clean:`n  " + ($dirty -join "`n  ")) }
    $commit = (git -C $root rev-parse --short=7 HEAD); Assert-Exit 'git rev-parse'
    $branch = (git -C $root rev-parse --abbrev-ref HEAD); Assert-Exit 'git rev-parse --abbrev-ref'
    # Tauri names the installer from tauri.conf.json's version (set-version.mjs keeps it equal to package.json's).
    $version = (Get-Content (Join-Path $appDir 'src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).version
    Write-Output "commit: $commit ($branch), version: $version"

    # As release.ps1: a worktree shares the main checkout's cargo cache (Windows App Control blocks build scripts
    # in a fresh one, os error 4551), and the Windows profile path is remapped out of the binaries.
    if (-not $env:CARGO_TARGET_DIR) {
        $commonDir = (git -C $root rev-parse --path-format=absolute --git-common-dir); Assert-Exit 'git rev-parse --git-common-dir'
        $env:CARGO_TARGET_DIR = Join-Path (Split-Path $commonDir -Parent) 'app\src-tauri\target'
    }
    Write-Output "CARGO_TARGET_DIR: $env:CARGO_TARGET_DIR"
    $env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$env:USERPROFILE=~"
    $env:VITE_NIGHTJAR_TEST_BUILD = $commit

    Step 'building the Nightjar Teste installer'
    $buildStart = Get-Date
    Push-Location $appDir
    try {
        # --config takes a file (inline JSON is mangled by tauri.cmd), merged over tauri.conf.json.
        npm run tauri build -- --bundles nsis --config src-tauri/tauri.test.conf.json
        Assert-Exit 'npm run tauri build'
    } finally { Pop-Location }

    $built = Join-Path $env:CARGO_TARGET_DIR "release\bundle\nsis\Nightjar Teste_${version}_x64-setup.exe"
    if (-not (Test-Path $built)) { throw "Installer not found: $built" }
    if ((Get-Item $built).LastWriteTime -lt $buildStart) { throw "Installer was not written by this build: $built" }

    # This PC's Defender must not flag it (as release.ps1). Before the hash: a blocked file cannot be read.
    Step 'Microsoft Defender scan of the installer'
    node (Join-Path $appDir 'scripts\release\defender-scan.mjs') $built
    switch ($LASTEXITCODE) {
        0 { }
        3 { throw 'Microsoft Defender flags the installer (above).' }
        4 { throw 'The Microsoft Defender scan failed (above).' }
        5 { Write-Warning "Microsoft Defender's command-line tool was not found: the installer was not scanned." }
        default {
            if (-not (Test-Path $built)) {
                throw "The installer is gone after the build: Defender's real-time protection likely quarantined it (see Protection history)."
            }
            throw "defender-scan.mjs failed (exit code $LASTEXITCODE)"
        }
    }

    # Out of the shared bundle folder, so no test installer sits next to the real ones.
    New-Item -ItemType Directory -Force $outDir | Out-Null
    $installer = Join-Path $outDir "Nightjar-Teste_${version}_${commit}_x64-setup.exe"
    Move-Item $built $installer -Force
    $hash = (Get-FileHash $installer -Algorithm SHA256).Hash
    Write-Output ''
    Write-Output "installer: $installer"
    Write-Output ("size: {0} bytes" -f (Get-Item $installer).Length)
    Write-Output "SHA-256: $hash"
    Write-Output 'Install it yourself (it goes beside Nightjar, as "Nightjar Teste"); uninstall from Windows Apps.'
    Write-Output 'Note: target\release\patio.exe is now the test build.'
} finally {
    foreach ($name in $savedEnv.Keys) { [Environment]::SetEnvironmentVariable($name, $savedEnv[$name], 'Process') }
    [Console]::OutputEncoding = $savedOutputEncoding
}
