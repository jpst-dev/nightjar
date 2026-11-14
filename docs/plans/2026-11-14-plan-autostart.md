# Plan: start with Windows (audit item 3)

Spec: `docs/superpowers/specs/2026-11-14-autostart-design.md`. Approved (orquestrador, provisional, 2026-11-14).
Branch `feature/autostart` from `main` `0732301`. App only. Results:
`docs/plans/2026-11-14-plan-autostart-results.md`.

Dependency change (user-approved 2026-11-14): `Win32_System_Registry` on `windows-sys =0.61.2`. Nothing else.

Checks, from `app/src-tauri` with `CARGO_TARGET_DIR` = the main checkout's `app\src-tauri\target`: `cargo test`,
`cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`. From `app/`: `npm run check`, `npm run build`.
No app run, no real Run key, no servers.

## Task 1 — `autostart.rs`: pure decisions (TDD)

RED first, then the code:

- `command_line(exe)` → `"<exe>" --autostart` (an `OsString`; paths with spaces and non-ASCII).
- `off_reason(is_dev, installed, identifier)` → `test build` / `other build` (not `dev.jpst.voiceapp`) /
  `dev build` / `not installed` / `None`, in that order.
- `startup_plan(marker, value, command)` → `{ marker: Option<Mark>, write_value: bool }`, the spec's table.
- `Mark::parse` (`on`, `off`, anything else = `off`) and `Mark::text`.
- `approved_disabled(bytes)`: first byte odd = disabled; absent or empty = enabled.
- `launch_mode(flag, shown_before_update, has_tray)` → `Normal` / `Hidden` / `Unfocused`.
- `has_flag(args)` and `second_launch_shows(args)`.
- `show_marker_fresh(written, now)`: at most 600 s old, at most 60 s in the future.
- Guard tests: `RUN_VALUE` equals `productName` in `tauri.conf.json`; the test config's product name differs;
  `tauri.conf.json` has no `"visible"` on the main window; Tauri's uninstaller key and our value name agree
  (`RUN_KEY`); the gate uses the updater's `TEST_IDENTIFIER` and `is_installed`.

## Task 2 — the registry behind `Store` (TDD)

- `trait Store { get_string, get_bytes, set_string, delete }` on `(key, name)`; absent = `Ok(None)`, deleting an
  absent value is `Ok(())`.
- `Hkcu { root }`: `RegCreateKeyExW` / `RegOpenKeyExW` / `RegQueryValueExW` / `RegSetValueExW` /
  `RegDeleteValueW` under `HKEY_CURRENT_USER\<root>\<key>` (`root` empty for the real thing).
- One test against the real registry, only under `HKCU\Software\NightjarTest-<pid>-<nanos>`, removed with
  `RegDeleteTreeW` + `RegDeleteKeyW` at the end (also on a failed assertion: a drop guard).
- `read_state(store)`, `apply_startup(store, marker_io, command)`, `set(store, marker_io, command, on)` against a fake
  `Store` and a fake marker: every row of the startup table, the switch's order (marker first; a failed marker
  write changes nothing), StartupApproved deleted on both switch directions.

## Task 3 — wiring in Rust

- `Cargo.toml`: the feature.
- `lib.rs`: `mod autostart`; single-instance callback shows only when `second_launch_shows`; in `setup`, after the
  tray and before the window: `autostart::on_startup(app)` (the gate, the startup pass, logs), then the window
  builder gets `.visible(false)` for `Hidden` and `.focused(false)` for `Unfocused`. Commands `autostart_status`,
  `autostart_set` registered.
- `tray.rs`: `pub fn has_icon(app)`.
- `updater.rs`: `before_exit` calls `autostart::remember_shown(app)`; `is_installed` becomes `pub(crate)`; the
  "never ends the process" list gets `autostart.rs`.

## Task 4 — Configurações (TDD for the store)

- `lib/autostart.ts`: `autostartNative()`; outside Tauri `{ available: false, on: false }` and `set` rejects.
- `ui/autostart-model.ts`: `createAutostart(native)` with `view()` (`loading` / `unavailable` / `ready { on, busy,
  failed }`), `subscribe`, `load()`, `toggle()`. Tests: load → ready/unavailable; status failure → unavailable;
  toggle → busy then the returned state; set failure → `failed` and the state re-read; a toggle while busy is
  ignored.
- `ui/AutostartToggle.tsx` in the "Janela" section of `VoiceSettings.tsx`, under close-to-tray. `Toggle` gets an
  optional `disabled`. Copy in `copy.ts` (`voiceSettings.autostart*`). Static-markup tests for the three views.

## Task 5 — checks and results

All checks green, verbatim RED and check lines in the results file, plus "For the live test".
