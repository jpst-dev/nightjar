# Update probe (plan 5a, task 1) — throwaway

Answers one question before the real updater is built: does Windows let an installed Tauri app
download and run its own update installer? Never reused in the product (copy nothing from here
without going back through design). Identifier `dev.jpst.updateprobe`, name "Nightjar Update Probe".

On start, `setup` spawns a task: `updater_builder().on_before_exit(..).build()`, `check()`,
`download()`, `install(bytes)` as separate calls. Each step is logged with a timestamp to
`%TEMP%\nightjar-update-probe.log` and shown on the page (which also shows the app version).

## Build (from `spikes/update-probe`, PowerShell)

The Tauri CLI comes from the product app (same version). Use the shared cargo target dir
(Windows App Control blocks build scripts in a fresh cache, `os error 4551`):

    $env:CARGO_TARGET_DIR = 'C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target'
    # Installers go to a PUBLIC repo: keep the Windows profile path out of the binaries.
    $env:CARGO_ENCODED_RUSTFLAGS = "--remap-path-prefix=$env:USERPROFILE=~"
    # --config takes a file path (inline JSON is mangled by cmd): cfg-0.0.1.json = {"version":"0.0.1"}
    ..\..\app\node_modules\.bin\tauri.cmd build --bundles nsis --config cfg-0.0.1.json
    ..\..\app\node_modules\.bin\tauri.cmd build --bundles nsis --config cfg-0.0.2.json
    Remove-Item Env:CARGO_ENCODED_RUSTFLAGS
    # then check: no "Teixeira" / "Users\" (UTF-8 or UTF-16LE) left in release\update-probe.exe

Before building, replace `PROBE_PUBKEY_PLACEHOLDER` in `src-tauri/tauri.conf.json` with the probe's
public key. `createUpdaterArtifacts` is not set: the plain NSIS installer is the update.

## Sign and write latest.json (controller)

    ..\..\app\node_modules\.bin\tauri.cmd signer generate --ci --password= -w probe.key.local
    ..\..\app\node_modules\.bin\tauri.cmd signer sign -f probe.key.local --password= <installer-0.0.2.exe>

`latest.json` (`platforms.windows-x86_64.url` points at the installer of the `probe-0.0.2` release):

    { "version": "0.0.2", "pub_date": "<RFC 3339>",
      "platforms": { "windows-x86_64": { "signature": "<contents of the .sig>", "url": "<release asset URL>" } } }

`probe.key*`, `*.sig` and `latest.json` are git-ignored (`.gitignore` here).

## Clean up

    gh release delete probe-0.0.2 --repo jpst-dev/nightjar-releases --cleanup-tag

Then uninstall the probe on every PC that ran it.
