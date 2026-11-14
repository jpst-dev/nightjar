# Builds, signs and publishes a Nightjar release (plan 5a, the updater).
#   powershell -ExecutionPolicy Bypass -File deploy\release.ps1 -Version X.Y.Z [-BuildOnly] [-KeyPath <file>]
# Two parts:
#   1. Build (anyone, also an agent, no key): checks, sets the version in the four files under app/,
#      builds the NSIS installer with the Windows profile path remapped out of the binaries, and stops if
#      Microsoft Defender flags the installer.
#      -BuildOnly stops here (and skips the "on main", gh login and last-release checks).
#   2. Sign and publish (the user only): first of all (before the version is set and the build),
#      asks whether the server already accepts the app's API version (the server goes first); after
#      the build, signs with the key's password typed at the prompt (up to three tries), writes
#      latest.json, publishes to jpst-dev/nightjar-releases only after a "y", then offers to commit
#      and tag here. Never pushes.
# Any failure or "N" after the version files were changed prints them and the restore command.
# See backend/README.md, "Releasing the app".
param(
    [Parameter(Mandatory = $true)][string]$Version,
    [switch]$BuildOnly,
    [string]$KeyPath = (Join-Path $env:USERPROFILE '.tauri\nightjar-updater.key')
)
$ErrorActionPreference = 'Stop'

$root = Split-Path $PSScriptRoot -Parent
$appDir = Join-Path $root 'app'
$releasesRepo = 'jpst-dev/nightjar-releases'
$endpoint = "https://github.com/$releasesRepo/releases/latest/download/latest.json"
$versionFiles = @('app/package.json', 'app/package-lock.json', 'app/src-tauri/tauri.conf.json', 'app/src-tauri/Cargo.toml')
# Cargo rewrites patio's version in Cargo.lock during the build.
$restoreCommand = 'git checkout -- ' + ($versionFiles -join ' ') + ' app/src-tauri/Cargo.lock'

function Step([string]$text) { Write-Output "== $text" }
function Assert-Exit([string]$what) {
    if ($LASTEXITCODE -ne 0) { throw "$what failed (exit code $LASTEXITCODE)" }
}
function Confirm-Yes([string]$question) {
    $answer = Read-Host "$question (y/N)"
    return ($answer.Trim() -eq 'y')
}
# Counts case-insensitive occurrences of $needle in the exe (read as Latin-1), encoded as UTF-8 or UTF-16LE.
function Get-TextCount([string]$latin1, [string]$needle, [System.Text.Encoding]$encoding) {
    $latin = [System.Text.Encoding]::GetEncoding(28591)
    $pattern = $latin.GetString($encoding.GetBytes($needle))
    $count = 0
    $at = $latin1.IndexOf($pattern, [System.StringComparison]::OrdinalIgnoreCase)
    while ($at -ge 0) {
        $count++
        $at = $latin1.IndexOf($pattern, $at + $pattern.Length, [System.StringComparison]::OrdinalIgnoreCase)
    }
    return $count
}
# After the version files were changed: what changed and how to go back (or, once published, to commit).
function Write-RecoveryHint([bool]$published) {
    Write-Output ''
    Write-Output 'The version files were changed by this run:'
    git -C $root status --porcelain | ForEach-Object { Write-Output "  $_" }
    if ($published) {
        Write-Output "The release is already published: do not restore them. Commit and tag here (from $root):"
        Write-Output "  git commit -am `"chore(release): $Version`""
        Write-Output "  git tag v$Version"
    } else {
        Write-Output "A new run stops at 'The working tree is not clean' until they are restored. From ${root}:"
        Write-Output "  $restoreCommand"
    }
}
# Signs the installer; up to $tries password prompts (signing only reads the installer, so a retry is safe).
# The password goes only into the child's environment, cleared after each try.
function Invoke-Signing([string]$installer, [string]$keyPath, [string]$version, [int]$tries = 3) {
    for ($try = 1; $try -le $tries; $try++) {
        $secure = Read-Host 'Password of the signing key' -AsSecureString
        $plain = [System.Net.NetworkCredential]::new('', $secure).Password
        $secure.Dispose()
        if (-not $plain) { Write-Warning "Empty password (try $try of $tries)."; continue }
        $code = $null
        try {
            $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $plain
            Push-Location $appDir
            try {
                npm run tauri signer sign -- -f $keyPath --app-version $version $installer
                $code = $LASTEXITCODE
            } finally { Pop-Location }
        } finally {
            Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -ErrorAction SilentlyContinue
            $plain = $null
        }
        if ($code -eq 0) { return }
        Write-Warning "tauri signer sign failed (exit code $code; try $try of $tries). A wrong password is the usual cause."
    }
    throw "Signing failed $tries times; nothing signed."
}

if ($Version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw "Version must be x.y.z (got '$Version')" }
$tag = "v$Version"
# deploy/test-build.ps1 sets it for "Nightjar Teste" builds only: the app would show the TESTE tag.
if ($env:VITE_NIGHTJAR_TEST_BUILD) { throw 'VITE_NIGHTJAR_TEST_BUILD is set in this shell; a release never carries the test tag.' }
# Vite also reads app/.env* files (git-ignored *.local ones included).
$envFiles = @(Get-ChildItem (Join-Path $PSScriptRoot '..\app') -Filter '.env*' -File -Force -ErrorAction SilentlyContinue |
    Where-Object { Select-String -Path $_.FullName -Pattern '^\s*VITE_NIGHTJAR_TEST_BUILD\s*=' -Quiet })
if ($envFiles.Count -gt 0) { throw ('VITE_NIGHTJAR_TEST_BUILD is set in ' + ($envFiles.Name -join ', ') + '; a release never carries the test tag.') }

# Environment changed by this script; restored in the finally below.
$savedEnv = @{}
foreach ($name in 'CARGO_TARGET_DIR', 'CARGO_ENCODED_RUSTFLAGS', 'TAURI_SIGNING_PRIVATE_KEY_PASSWORD') {
    $savedEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
# git and gh write UTF-8. Windows PowerShell 5.1 decodes native output with the console code page (850 on a
# pt-BR system), which turns a non-ASCII profile path into a wrong CARGO_TARGET_DIR (os error 5). Restored below.
$savedOutputEncoding = [Console]::OutputEncoding
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false

$versionChanged = $false
$published = $false
try {
    # ---------------------------------------------------------------- 1. Build
    Step "checks for $tag"
    $branch = (git -C $root rev-parse --abbrev-ref HEAD); Assert-Exit 'git rev-parse'
    if ($BuildOnly) {
        Write-Output "branch: $branch (-BuildOnly: the 'on main' check is skipped)"
    } elseif ($branch -ne 'main') {
        throw "Not on main (on '$branch'). Releases are built from main."
    }
    $dirty = @(git -C $root status --porcelain); Assert-Exit 'git status'
    if ($dirty.Count -gt 0) { throw ("The working tree is not clean:`n  " + ($dirty -join "`n  ")) }

    $current = $null
    if ($BuildOnly) {
        Write-Output '-BuildOnly: gh auth status and the last release tag are not checked'
    } else {
        gh auth status | Out-Null; Assert-Exit 'gh auth status'
        $tags = @(gh release list --repo $releasesRepo --limit 200 --json tagName --jq '.[].tagName'); Assert-Exit 'gh release list'
        $released = @($tags | Where-Object { $_ -match '^v\d+\.\d+\.\d+$' } | ForEach-Object { [version]$_.Substring(1) } | Sort-Object)
        if ($released.Count -gt 0) {
            $current = $released[-1].ToString()
            Write-Output "last release in ${releasesRepo}: v$current"
        } else {
            Write-Output "no vX.Y.Z release in $releasesRepo yet"
        }

        # The server goes first. Asked before anything changes, so a "N" leaves the tree clean.
        $apiLine = Select-String -Path (Join-Path $appDir 'src\boot.ts') -Pattern '^export const APP_API_VERSION = (\d+);' | Select-Object -First 1
        if (-not $apiLine) { throw 'APP_API_VERSION not found in app/src/boot.ts' }
        $apiVersion = $apiLine.Matches[0].Groups[1].Value
        Write-Output "APP_API_VERSION of this app: $apiVersion"
        if (-not (Confirm-Yes "Is the server already accepting API version ${apiVersion}?")) {
            throw "Stopped before any change: deploy a server that accepts API version $apiVersion first, then run again."
        }
    }

    Step "setting the version to $Version"
    $versionChanged = $true
    Push-Location $appDir
    try {
        if ($current) { node scripts/release/set-version.mjs $Version --current $current }
        else { node scripts/release/set-version.mjs $Version }
        Assert-Exit 'set-version.mjs'
    } finally { Pop-Location }

    # A worktree shares the main checkout's cargo cache (Windows App Control blocks build scripts in a
    # fresh one, os error 4551). In the main checkout this is the default target dir anyway.
    if (-not $env:CARGO_TARGET_DIR) {
        $commonDir = (git -C $root rev-parse --path-format=absolute --git-common-dir); Assert-Exit 'git rev-parse --git-common-dir'
        $env:CARGO_TARGET_DIR = Join-Path (Split-Path $commonDir -Parent) 'app\src-tauri\target'
    }
    Write-Output "CARGO_TARGET_DIR: $env:CARGO_TARGET_DIR"
    # The installer is public: keep the Windows profile path (the user name) out of the binaries.
    # CARGO_ENCODED_RUSTFLAGS, not RUSTFLAGS: the profile path can have a space. One flag, no separator.
    $env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$env:USERPROFILE=~"

    Step 'building the NSIS installer'
    $buildStart = Get-Date
    Push-Location $appDir
    try {
        npm run tauri build -- --bundles nsis
        Assert-Exit 'npm run tauri build'
    } finally { Pop-Location }

    $releaseDir = Join-Path $env:CARGO_TARGET_DIR 'release'
    $installer = Join-Path $releaseDir "bundle\nsis\Nightjar_${Version}_x64-setup.exe"
    if (-not (Test-Path $installer)) { throw "Installer not found: $installer" }
    if ((Get-Item $installer).LastWriteTime -lt $buildStart) { throw "Installer was not written by this build: $installer" }

    # The installer carries patio.exe compressed; search the built exe for the profile path.
    $exe = Join-Path $releaseDir 'patio.exe'
    $bytes = [System.IO.File]::ReadAllBytes($exe)
    $latin1 = [System.Text.Encoding]::GetEncoding(28591).GetString($bytes)
    $leaf = Split-Path $env:USERPROFILE -Leaf
    $needles = @('Users\', $leaf) + @($leaf -split '\s+' | Where-Object { $_.Length -ge 4 })
    $needles = @($needles | Select-Object -Unique)
    $found = 0
    foreach ($needle in $needles) {
        $utf8 = Get-TextCount $latin1 $needle ([System.Text.Encoding]::UTF8)
        $utf16 = Get-TextCount $latin1 $needle ([System.Text.Encoding]::Unicode)
        Write-Output ("profile-path check, patio.exe: '{0}' UTF-8 {1}, UTF-16LE {2}" -f $needle, $utf8, $utf16)
        $found += $utf8 + $utf16
    }
    if ($found -gt 0) { throw "patio.exe still carries the Windows profile path ($found matches); do not publish it." }

    # Never hand out an installer this PC's Defender blocks (0.2.0 was flagged Trojan:Win32/Bearfoos.A!ml, a
    # machine-learning false positive on an unsigned build). Before the hash: a blocked file cannot be read.
    Step 'Microsoft Defender scan of the installer'
    node (Join-Path $appDir 'scripts\release\defender-scan.mjs') $installer
    switch ($LASTEXITCODE) {
        0 { }
        3 { throw ('Microsoft Defender flags the installer (above); not published. If it is a false positive, submit it at ' +
                'https://www.microsoft.com/en-us/wdsi/filesubmission and publish only a build that scans clean.') }
        4 { throw 'The Microsoft Defender scan failed (above); not published.' }
        5 { Write-Warning "Microsoft Defender's command-line tool was not found: the installer was not scanned." }
        default {
            if (-not (Test-Path $installer)) {
                throw "The installer is gone after the build: Defender's real-time protection likely quarantined it (see Protection history)."
            }
            throw "defender-scan.mjs failed (exit code $LASTEXITCODE)"
        }
    }

    $item = Get-Item $installer
    $hash = (Get-FileHash $installer -Algorithm SHA256).Hash
    Write-Output "installer: $installer"
    Write-Output ("size: {0} bytes" -f $item.Length)
    Write-Output "SHA-256: $hash"

    if ($BuildOnly) {
        $changed = @(git -C $root status --porcelain); Assert-Exit 'git status'
        Write-Output '-BuildOnly: stopped after the build. Changed files:'
        $changed | ForEach-Object { Write-Output "  $_" }
        Write-Output "Restore them with: $restoreCommand"
        $versionChanged = $false
        return
    }

    # ---------------------------------------------------------------- 2. Sign
    # (The server question was asked in the opening checks, before anything changed.)
    Step 'signing'
    if (-not (Test-Path $KeyPath)) { throw "Signing key not found: $KeyPath" }
    if ($env:TAURI_SIGNING_PRIVATE_KEY) { throw 'TAURI_SIGNING_PRIVATE_KEY is set in this shell; remove it so only -KeyPath signs.' }
    $sig = "$installer.sig"
    if (Test-Path $sig) { Remove-Item $sig }
    Invoke-Signing $installer $KeyPath $Version
    if (-not (Test-Path $sig)) { throw "Signature not found: $sig" }
    Write-Output "signature: $sig"

    # ---------------------------------------------------------------- 3. latest.json and publish
    $latest = Join-Path (Split-Path $installer -Parent) 'latest.json'
    if (Test-Path $latest) { Remove-Item $latest }
    $assetUrl = "https://github.com/$releasesRepo/releases/download/$tag/Nightjar_${Version}_x64-setup.exe"
    Push-Location $appDir
    try {
        node scripts/release/latest-json.mjs --version $Version --sig $sig --url $assetUrl --out $latest
        Assert-Exit 'latest-json.mjs'
    } finally { Pop-Location }

    Write-Output ''
    Write-Output "About to publish to ${releasesRepo}:"
    Write-Output "  tag:   $tag"
    Write-Output "  title: Nightjar $Version"
    foreach ($file in $installer, $sig, $latest) {
        Write-Output ("  file:  {0} ({1} bytes)" -f $file, (Get-Item $file).Length)
    }
    Write-Output 'latest.json:'
    Get-Content $latest | ForEach-Object { Write-Output "  $_" }
    if (-not (Confirm-Yes "Publish to ${releasesRepo}?")) {
        throw 'Not published. The signed files stay in the bundle folder.'
    }
    gh release create $tag --repo $releasesRepo $installer $sig $latest --title "Nightjar $Version" --notes "Nightjar $Version" --latest
    Assert-Exit 'gh release create'
    $published = $true

    # GitHub's download redirect can lag a little behind the release.
    $served = $null
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) "nightjar-latest-$Version.json"
    for ($try = 1; $try -le 6; $try++) {
        try {
            Invoke-WebRequest -Uri $endpoint -OutFile $tmp -UseBasicParsing
            $served = (Get-Content $tmp -Raw | ConvertFrom-Json).version
            if ($served -eq $Version) { break }
        } catch {
            $served = "error: $($_.Exception.Message)"
        }
        Start-Sleep -Seconds 5
    }
    if (Test-Path $tmp) { Remove-Item $tmp }
    if ($served -eq $Version) {
        Write-Output "endpoint ok: $endpoint answers version $served"
    } else {
        Write-Warning "Published, but $endpoint answers '$served' instead of $Version. Check the release on GitHub."
    }

    # ---------------------------------------------------------------- 4. Commit and tag here
    if (Confirm-Yes "Commit and tag $tag here?") {
        git -C $root commit -am "chore(release): $Version"; Assert-Exit 'git commit'
        git -C $root tag $tag; Assert-Exit 'git tag'
        Write-Output "Committed and tagged $tag. Not pushed: push the branch and the tag yourself when ready."
    } else {
        Write-Output ('Not committed. The version files are still changed: ' + ($versionFiles -join ', ') + ' (and app/src-tauri/Cargo.lock).')
    }
} catch {
    # Any failure or "N" after set-version: say what changed and how to recover, then fail as before.
    if ($versionChanged) {
        try { Write-RecoveryHint $published } catch { Write-Warning "Could not list the changed files: $($_.Exception.Message)" }
    }
    throw
} finally {
    foreach ($name in $savedEnv.Keys) {
        [Environment]::SetEnvironmentVariable($name, $savedEnv[$name], 'Process')
    }
    [Console]::OutputEncoding = $savedOutputEncoding
}
