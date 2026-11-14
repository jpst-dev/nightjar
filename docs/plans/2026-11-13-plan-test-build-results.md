# Test Build and the Narrow People Column — Results

Plan: `docs/plans/2026-11-13-plan-test-build.md`; spec: `docs/superpowers/specs/2026-11-13-test-build-design.md`. Branch
`feature/test-build` from `main` `f86da38`. App and scripts only: no backend change, no migration, no server deploy.

## Commits

| Commit | Task |
|---|---|
| `c4eecfe` | Design and plan |
| `806b144` | 1. `tauri.test.conf.json` and the updater off in the test build |
| `a998402` | 2. Tray texts and the window title read the product name |
| `dd59c2e` | 3. The `TESTE · <commit>` tag and the `release.ps1` guard |
| `c131fb4` | 4. `deploy/test-build.ps1`, `.gitignore`, README "Test builds" |
| `8ee22a3` | 5. The narrow people column under the stage head |
| `9c69d34` | Found in the visual check: narrow stage banners fit the free part |
| `a58460d` | Review fixes |
| (next) | This file |

## Decisions taken during the work

- Stage banners (an error, the update notice, "Reiniciar") reserve the column's room below 1096 px when the column is
  under the head: with the higher column their action buttons would sit under it. Not in the plan; added while
  writing Task 5.
- The visual check found the banner spilling out on both sides (a centred item at most 560 px wide in a 434 px free
  part): its width now follows the margin (`min(560px, calc(100% - 220px))`). Test first (it failed on
  `.shell.with-people .stage-banner { width } not found`), then the fix.

## Review (fresh reviewer, whole branch at `9c69d34`'s parent)

No Critical. Important: the banner width (already fixed in `9c69d34`, which the reviewer had not seen) and the
banner rule also applying with a chat open. Minors and what was done:

- Banners reserve room only under the head (`.shell.people-under-head .stage-banner`); with a chat the column starts at
  177 px, below the banners' row, and they keep their width. The test now checks the geometry, not a string.
- `people-under-head` follows exactly when the stage renders its head (`stageChat === null && panel === null`, not
  `shownId`).
- A second lock on the feed: `tauri.test.conf.json` sets the updater endpoint to `https://127.0.0.1:9/...`; the guard
  test pins it.
- `test-build.ps1` reads the version from `tauri.conf.json` (Tauri names the installer from it).
- The README no longer claims full parity with `release.ps1` (no `patio.exe` profile-path search in a test build).
- `release.ps1` also refuses `VITE_NIGHTJAR_TEST_BUILD` in an `app/.env*` file (tried with a probe file: refused).
- The column test compares the tops in px and bounds the gap above (≤ 12 px).

Checked by the reviewer and fine: every updater command goes through the gate; the NSIS running-app check uses the
full install path (Restart Manager), so installing, updating or uninstalling one app never closes the other although
both ship `patio.exe`; single instance, WebView2 data, toasts, the uninstall key and the install folder follow the
identifier or product name.

## Checks

- `npm run check` (app): 99 files, 1450 tests passed; `tsc` clean.
- `cargo test --lib`: 123 passed; `cargo clippy --all-targets -- -D warnings` and `cargo fmt --check` clean.
- `test-build.ps1`: refuses a dirty tree; with `npm` missing mid-run it restores `VITE_NIGHTJAR_TEST_BUILD`,
  `CARGO_TARGET_DIR` and `CARGO_ENCODED_RUSTFLAGS`. A full run built the installer and Defender found nothing.
- `release.ps1` refuses with the variable in the shell and in `app/.env.probe.local`.

## Visual check (2026-11-13, test stack, headless Edge on vite, 960x600 by CDP emulation)

The user closed Nightjar first. The definitive backend was stopped, the test backend ran hidden, and the definitive
backend was started again at the end (`listening on 127.0.0.1:3100`). LiveKit and `tailscale serve` untouched.

| Case | Result |
|---|---|
| In a call, no chat | column 89–590; head 32–81; the people toggle and the chat button are hit at their centre |
| Out of a call (home) | column 89; head 32–80; toggle hit |
| My room's chat open / a text channel's chat | column 177 (unchanged); band to 95; the X 129–169 |
| A probe banner, in a call, no chat (after the fix) | banner 286–720, column at 730; "Reiniciar" hit |
| 1280x800 | column beside (1050–1270, top 32); banner 560 px, margin 0: unchanged |

Shots in the session scratchpad (`shots-tb\`), not in the repo. The tag itself shows only in Tauri (the strip is not
rendered in a browser): unit tests plus the user's M1.

## Pending

- M1 (the user): install `deploy\test-builds\Nightjar-Teste_0.2.2_<commit>_x64-setup.exe`, log in, see the tag, the
  tray name ("Nightjar Teste"), the column at a narrow width; Nightjar keeps working beside it.
- Merge into `main` (the user's ok). The test installer is built from the branch's last commit.
