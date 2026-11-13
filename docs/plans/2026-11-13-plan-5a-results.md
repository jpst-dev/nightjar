# Plan 5a — Updater: results

Plan: `docs/plans/2026-11-13-plan-5a-updater.md`. Spec: "Updater (plan 5a; user-approved 2026-11-13)".

## Task 1 — probe

Throwaway app in `spikes/update-probe/` (identifier `dev.jpst.updateprobe`, `tauri =2.12.5`,
`tauri-plugin-updater =2.14.1`, NSIS, `installMode: "passive"`, no `createUpdaterArtifacts`). User oks (a) test key,
(b) prerelease, (c) installs: 2026-11-13, "a, b e c ok".

Builds (both with `CARGO_ENCODED_RUSTFLAGS=--remap-path-prefix=$env:USERPROFILE=~`):

| File | Bytes | SHA-256 |
|---|---|---|
| `nightjar-update-probe_0.0.1_x64-setup.exe` | 3 029 261 | `1A0B48F0…E73790B` |
| `nightjar-update-probe_0.0.2_x64-setup.exe` | 3 030 590 | `FE2B4B6F…F108A4357` |

- **Profile path in the binary.** The first build carried the Windows profile path 644 times. After the remap,
  `update-probe.exe` has 0 matches for `teixeira`, `Users\`, `JOOTEI`, `discord-clone` and `outlook`, in both UTF-8
  and UTF-16LE. It has 644 `~\.cargo` (the same paths, remapped). The remap works with this toolchain, so Task 8's
  build step is de-risked.
- **Prerelease.** `probe-0.0.2` in `jpst-dev/nightjar-releases`, with the installer, `.sig` and `latest.json`.
  - The probe's endpoint answered 200.
  - `releases/latest/download/latest.json` answered 404: a prerelease does not become "latest".

### User's PC (2026-11-13)

User: installed 0.0.1, opened it, "Abriu e reabriu na 0.0.2 bem rapido, quase não consigo ler o que estava escrito".
No Windows dialog reported. The installer reached this PC through the Claude app, not a browser download, so it
probably carried no download mark. The friend's PC is the real SmartScreen test.

`%TEMP%\nightjar-update-probe.log` (Unix seconds):

```
1794548043.622 probe: started, version 0.0.1
1794548044.010 probe: check -> 0.0.2
1794548044.407 probe: downloaded 3030590 bytes
1794548044.411 probe: before exit hook
1794548046.432 probe: started, version 0.0.2
1794548046.559 probe: no update
```

From opening to the new version running: 2.8 s. The check took 0.39 s, the download 0.40 s, and the gap between
the hook and the restart 2.0 s.

Install folder `%LOCALAPPDATA%\Nightjar Update Probe\`: `uninstall.exe` (79 294 bytes) and `update-probe.exe`.
`uninstall.exe` sits next to the exe, so Task 2's `is_installed` test stands as written.

What the probe showed:
- An installer built without `createUpdaterArtifacts`, signed afterwards with `tauri signer sign`, works as the
  update.
- The `on_before_exit` hook runs before the exit.
- `download` and `install` work as separate calls.
- The passive installer reopens the app by itself.

Note for the UI (Task 4): the whole update at launch takes about 3 s, so "Atualizando para a versão X…" is on screen
only briefly. That matches the spec; no change.

### Friend's PC

Pending.

GATE: pending (friend's PC)

## Task 2 — Rust: the plugin, the configuration and the four commands (2026-11-13)

- `tauri-plugin-updater =2.14.1` plus `serde_json =1.0.154` as a direct dependency (user-approved, 2026-11-13):
  `tauri::generate_context!()` emits `::serde_json::Value` paths as soon as `tauri.conf.json` has a `plugins` block.
  The version was already in `Cargo.lock` through tauri, so it adds no crate. `Cargo.lock`: 455 → 504 packages
  (the plugin and its dependencies).
- `cargo test`: 113 passed (5 new in `updater.rs`). `cargo fmt --check` and
  `cargo clippy --all-targets -- -D warnings`: clean.
- `npm run tauri build -- --bundles nsis`, with no `TAURI_SIGNING_PRIVATE_KEY` set: built without asking for a key
  (`bundle.createUpdaterArtifacts` unset). The app was not started.

| Installer | Bytes |
|---|---|
| Before (the current installer) | 2 073 286 |
| With the updater (default features: `rustls-tls`, `system-proxy`, `zip`) | 2 929 695 |
| Growth | +856 409 (+41 %) |

`patio.exe` is 7 504 896 bytes. The < 15 MB target stands. Task 9 measures the TLS backends.
