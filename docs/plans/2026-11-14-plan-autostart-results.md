# Results: start with Windows (audit item 3)

Plan `docs/plans/2026-11-14-plan-autostart.md`; spec `docs/superpowers/specs/2026-11-14-autostart-design.md`
(approved: orquestrador, provisional, 2026-11-14; the user's decisions of 2026-11-14 marked there). Branch
`feature/autostart` from `main` `0732301`. App only: no backend change, no migration, no server deploy.

## Commits

- `ff1bb72` docs: start-with-Windows design (audit item 3)
- `af96538` docs: start-with-Windows plan
- `5495580` feat(app): start with Windows from the HKCU Run key (Rust side)
- `0523277` feat(app): "Iniciar com o Windows" switch in Configurações
- `a688988` fix(app): autostart gate on the real identifier only (see "Decisions", gate)
- this file

## Decisions (orquestrador, provisional, 2026-11-14, unless marked user)

- On by default; starts hidden in the tray, never takes the focus; a switch in Configurações (user).
- `Win32_System_Registry` on `windows-sys =0.61.2`, nothing else (user). `RegGetValueW` / `RegSetKeyValueW` /
  `RegDeleteKeyValueW` need no other feature (`RegCreateKeyExW` would have needed `Win32_Security`).
- Run value `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Nightjar` = `"<exe>" --autostart`. The name is the
  product name because Tauri's NSIS uninstaller already deletes `Run\${PRODUCTNAME}` on a real uninstall and keeps it
  on an update (read in the template bundled in `@tauri-apps/cli` 2.12.4). No hook added.
- Gate: the real identifier `dev.jpst.voiceapp` only, installed (`uninstall.exe` beside the exe), not `tauri dev`;
  logged once as `autostart: test build` / `other build` / `dev build` / `not installed`. No new env var. Found while
  writing the live-test list: `update-check.ps1` installs and runs "Nightjar UpdTest" (`dev.jpst.voiceapp.updtest`),
  which a `TEST_IDENTIFIER`-only gate would have let write the real `Run\Nightjar`; the identifier row (and a guard
  test over the three configs) stops it.
- Truth = the registry: on = value present and not disabled in `Explorer\StartupApproved\Run` (first byte odd).
  Task Manager only disables, so a Task Manager "off" stays off. The switch deletes the StartupApproved value both ways.
- Marker `%LOCALAPPDATA%\dev.jpst.voiceapp\autostart.v1` (`on`/`off`), always written before the registry change. It
  applies the default once (existing installs turn on at their first start after the update, like a fresh install),
  and brings the value back after a manual reinstall's uninstaller (run without `/UPDATE`) deleted it.
- Hidden start: `.visible(false)` on the builder (`tauri.conf.json` untouched, guard test); without a tray icon,
  `.focused(false)` instead. A second launch with `--autostart` does nothing; a manual one shows the window as today.
- The updater relaunches with the same arguments: its exit hook writes `show-after-update` when the window is visible,
  and a start within 10 minutes ignores the flag.

## RED lines (verbatim)

Rust, `cargo test --lib autostart` with the stubs (`unimplemented!()`):

```
test result: FAILED. 4 passed; 20 failed; 0 ignored; 0 measured; 128 filtered out; finished in 0.00s
thread 'autostart::tests::lib_wires_the_launch_mode_and_the_second_launch' (29068) panicked at src\autostart.rs:978:9:
assertion failed: src.contains("autostart::second_launch_shows(&args)")
```

The 4 that passed were guard tests on existing facts (config, real-store path, the gate-less status).

App, `npx vitest run src/ui/autostart-model.test.ts`, then `src/ui/autostart-row.test.tsx`:

```
      Tests  9 failed (9)
 ❯ src/ui/autostart-row.test.tsx (5 tests | 5 failed) 8ms
Error: Element type is invalid: expected a string (for built-in components) or a class/function (for composite
```

## Check lines (verbatim)

From `app/src-tauri`, `CARGO_TARGET_DIR` = the main checkout's `app\src-tauri\target`:

```
test result: ok. 153 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.08s        (cargo clippy --all-targets -- -D warnings)
cargo fmt --check exit 0
```

From `app/`:

```
 Test Files  119 passed (119)
      Tests  1807 passed (1807)                                               (npm run check)
✓ built in 294ms                                                              (npm run build; the >500 kB chunk warning is the existing one)
```

The registry test ran only under `HKCU\Software\NightjarTest-<pid>-<nanos>` and removed it: after the runs,
`Get-ChildItem HKCU:\Software` lists 0 `NightjarTest-*` keys. The real Run key was never written; the app was not run.

## Known items

- The StartupApproved value Windows writes when the user disables Nightjar there survives an uninstall (harmless).
- A reinstall into another folder repairs the value only at the new exe's first start.
- A third-party startup cleaner that deletes the Run value sees it come back while the marker says `on`.
- `updater.rs`'s "our code never ends the process" list now has `autostart.rs`; `input_idle.rs` was already missing
  from it (pre-existing, left as is).
- Texts are provisional: "Iniciar com o Windows", "Abre escondido na bandeja quando você entra no Windows.",
  "Só no Nightjar instalado.", "Não foi possível mudar. Tente de novo."
- Release notes: existing installs turn autostart on at their first start after this update.

## For the live test (an installed build; the orchestrator runs it later)

Before: quit the installed Nightjar from the tray (Sair). Note the Run value
(`reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v Nightjar`) and StartupApproved, to restore them.

1. Flag only, any build: `target\release\patio.exe --autostart` (with `NIGHTJAR_UPDATER_OFF=1`). No window flashes,
   the tray icon shows, the focus stays where it was; tray "Abrir" shows the window; the page is logged in. Log:
   `autostart: not installed`, `autostart: starting hidden`.
2. Same, then start `patio.exe` again without the flag: the window shows and comes to the front. Start it again with
   `--autostart`: nothing happens.
3. Installed build (real identifier), first start: `autostart.v1` = `on`, the Run value is `"<install dir>\patio.exe"
   --autostart`, log `autostart: Run value written`; Configurações › Janela shows the switch on.
4. Switch off: the Run value is gone, the marker says `off`; restart the app: still off. Switch on: value back.
5. Task Manager › Inicializar › Nightjar › Desabilitar; reopen Configurações: off. Restart the app: still off, the
   value is kept. Switch on: Task Manager shows it enabled again.
6. Sign out and in (or reboot): Nightjar starts in the tray, no window, no focus taken.
7. Edit the Run value to another path; restart the app: repaired to the current exe.
8. "Nightjar Teste" installed: the switch is dimmed with "Só no Nightjar instalado.", log `autostart: test build`,
   the real Run value untouched. Same for `update-check.ps1`'s "Nightjar UpdTest" (`autostart: other build`).
9. Update with the window open, started with `--autostart` (a real release; the update harness's build never
   registers but honors the flag): the app comes back shown. An update at a hidden start comes back hidden.
10. Uninstall (not update): the Run value is gone.

After: restore the Run value and StartupApproved noted before; leave the definitive stack as found.
