# Start with Windows (audit item 3) — design

Status: approved (orquestrador, provisional, 2026-11-14), except the points marked "user", which the user
decided on 2026-11-14. App only: no backend change, no migration, no server deploy.

## The user's decisions (user, 2026-11-14)

- On by default.
- An autostarted Nightjar starts hidden in the tray and never takes the focus.
- An option in Configurações turns it off.
- The one approved dependency change: the `Win32_System_Registry` feature on the existing `windows-sys =0.61.2`.
  No plugin, no other crate or feature.

## How it works

### The Run value

- Key `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`, value name `Nightjar` (the product name), type `REG_SZ`.
- Data: the quoted path of the running exe plus the flag: `"C:\Users\…\AppData\Local\Nightjar\patio.exe" --autostart`.
  A Windows path never holds a `"`, so the quotes are enough.
- The name is the product name on purpose: Tauri's NSIS uninstaller already deletes
  `HKCU\…\Run\${PRODUCTNAME}` on a real uninstall and keeps it on an update (`$UpdateMode <> 1`; read in the
  bundled template of `@tauri-apps/cli` 2.12.4). No hook of ours is needed. The test build's product name is
  "Nightjar Teste", so its uninstaller never touches the real value.

### Where it is allowed

Registering, repairing and the Configurações switch work only in an installed release build of the real app.
The gate is the updater's, without its env var:

| Build | Reason (logged once as `autostart: {reason}`) |
| --- | --- |
| test build (`TEST_IDENTIFIER`, "Nightjar Teste") | `test build` |
| any other identifier than `dev.jpst.voiceapp` (the update harness's installed "Nightjar UpdTest") | `other build` |
| `tauri dev` | `dev build` |
| not installed (no `uninstall.exe` beside the exe: `target\release\patio.exe` run by a harness) | `not installed` |

No new env var: every harness runs a build that is not installed, except `update-check.ps1`, whose installed
"Nightjar UpdTest" is stopped by the identifier row. A guard test pins the gate (like the updater's).
Outside the gate nothing reads or writes the registry, and the switch shows as unavailable.

### The truth is the registry

- The switch reads the registry each time Configurações opens. Nothing goes into `settings.v1`.
- On = the Run value exists **and** Windows has not disabled it. Task Manager › Inicializar (and Configurações ›
  Aplicativos › Inicialização) do not delete the Run value: they write
  `HKCU\…\Explorer\StartupApproved\Run\Nightjar` (`REG_BINARY`), whose first byte is odd when disabled
  (`03 …`) and even when enabled (`02 …`, `06 …`). So "disabled there" reads as off here, and the app never
  turns it back on by itself.
- Turning it on in Configurações writes the marker `on`, the Run value, and deletes the StartupApproved value
  (absent = enabled). Turning it off writes the marker `off` and deletes both values.

### The default, once, and the marker

The default must be applied once per install, or a user who turned it off would get it back on every start. A
marker file `autostart.v1` in the app's local data dir (`%LOCALAPPDATA%\dev.jpst.voiceapp`) holds `on` or `off`:
whether the Run value should exist. Only the app writes it, always **before** the registry change it describes.

Why it holds `on`/`off` and not just "done": a manual reinstall over an existing install runs the old uninstaller
without `/UPDATE`, which deletes the Run value. With `on` in the marker, the next start writes it back. Task
Manager never deletes the value (it disables it in StartupApproved), so it is not confused with this.

At every start of an allowed build:

| Marker | Run value | Action |
| --- | --- | --- |
| absent (first start with this feature) | absent | marker `on`; only if that worked, write the Run value (the default) |
| `on` | absent | write the Run value (a reinstall's uninstaller deleted it) |
| `off` or unreadable | absent | nothing (off) |
| any | our command | nothing; marker `on` if it said otherwise |
| any | another command | marker `on`, then rewrite the value with the current command (repair) |

- "Our command": the same exe path compared without case, quotes or slash direction (an unquoted path ends at the
  first space; a closing quote must be followed by a space), then the same arguments, exactly (`--autostart` is
  compared byte for byte at start-up). The value is read as `REG_SZ` or, unexpanded (`RRF_NOEXPAND`), as
  `REG_EXPAND_SZ` (a path written with `%LOCALAPPDATA%` then compares as another command and is rewritten as
  `REG_SZ`). Any other type fails the
  read: the start-up pass logs it and the switch shows the read failure.
- An unreadable marker counts as `off`: a broken file never turns autostart on over the user.
- If the marker cannot be written, the registry is not changed (the default is not applied; the switch reports a
  failure). Failure = nothing changes, never a lost "off".
- **Existing installs** (0.2.3 and older) have no marker: on the first start after the update that brings this,
  autostart turns on, as on a fresh install. This is what "on by default" means for them (provisional; the
  release notes should say it).
- An uninstall that deletes the app data (the uninstaller's checkbox) deletes the marker: a reinstall is a fresh
  install and gets the default again. An uninstall that keeps it keeps the user's choice.

### Exe path changes

The exe path is fixed by the install folder, so an update keeps it. If a reinstall moves it, the repair row above
rewrites the value on the next manual start. The repair keeps a Task Manager disable (that flag is keyed by the
value name, not the data).

### Starting hidden

- The main window is built in `lib.rs` (`create: false`), so `tauri.conf.json` keeps `"visible"` unset; the builder
  gets `.visible(false).focused(false)` when the app starts hidden. Nothing flashes: the window is never shown. The
  `focused(false)` matters even hidden: otherwise wry calls WebView2's `MoveFocus(PROGRAMMATIC)` at creation. When
  the window is shown later (`tray::show_main`), its `set_focus` gives the window `WM_SETFOCUS`, on which wry moves
  the focus into the webview.
- The page loads and logs in as usual in the hidden window; `watchWindowHidden` asks the window state at start, so
  share video and the canto behave as in the tray.
- The flag is honored in any build (it is the registry write that is gated), so a test-like build can be checked
  with `patio.exe --autostart` and no registry.
- Without a tray icon (its creation failed and was logged), a hidden window would be unreachable: the window is
  shown without activation instead (`.focused(false)`, tao's `SW_SHOWNOACTIVATE`).
- **After an update.** The updater relaunches the app with the same arguments, so an instance that autostarted
  would come back hidden even when the user clicked "Atualizar" in the open window. The updater's exit hook
  (`before_exit`) writes `show-after-update` (the time, in seconds) in the local data dir when the main window is
  visible. The next start deletes it and, when it is at most 10 minutes old, ignores the flag. An autostarted
  instance that updated itself at logon while hidden writes nothing and comes back hidden.

| `--autostart` | fresh `show-after-update` | tray icon | Window |
| --- | --- | --- | --- |
| no | any | any | shown, as today |
| yes | yes | any | shown, as today |
| yes | no | yes | hidden in the tray |
| yes | no | no | shown without activation |

### A launch while it runs

Single instance hands a second launch to the running instance:

- a manual launch (no `--autostart`) shows and focuses the window (`tray::show_main`, as today);
- a second launch with `--autostart` (Windows starting the Run value while Nightjar already runs) does nothing.

### Configurações

In "Janela", under "Fechar a janela deixa o Nightjar na bandeja", only in Tauri:

- label **"Iniciar com o Windows"**; hint **"Abre escondido na bandeja quando você entra no Windows."**
- outside an installed Nightjar (dev, harness, "Nightjar Teste"): the row is dimmed and the switch disabled, hint
  **"Só no Nightjar instalado."**, linked to the switch with `aria-describedby` (a disabled switch leaves the Tab
  order; screen readers still read the hint with it).
- while the answer is not in, and while a change is in flight: the switch is disabled (not dimmed).
- a failed change: **"Não foi possível mudar. Tente de novo."**, and the switch shows what the registry holds.
- a failed read: **"Não foi possível saber se o Nightjar inicia com o Windows."** (never a "change" text); the
  switch shows off and stays usable.

All texts are provisional (orquestrador, 2026-11-14).

## Code

- `app/src-tauri/src/autostart.rs`: the pure decisions (command line, gate, startup action, launch mode, second
  launch, StartupApproved byte, freshness), a small `Store` trait over the registry (`Hkcu` is the real one, rooted
  at `HKCU` or, in its one registry test, at a throwaway `HKCU\Software\NightjarTest-<random>` that the test
  deletes), and the commands `autostart_status` / `autostart_set`.
- `lib.rs`: the single-instance callback, the startup pass, `.visible` / `.focused` on the main window.
- `updater.rs`: `before_exit` writes `show-after-update`; `is_installed` is shared.
- App: `lib/autostart.ts` (commands; outside Tauri unavailable), `ui/autostart-model.ts` (store), and the row
  (`AutostartSetting` / `AutostartRow`) in `ui/VoiceSettings.tsx`, beside the `Toggle` it uses.

## Known items

- The StartupApproved value (written only by Windows when the user disables it there) is left behind by an
  uninstall. Harmless: Windows ignores it without a Run value, and a reinstall that keeps the app data honors it
  as the user's old "off".
- A reinstall into another folder repairs the value on the next start of the new exe (the installer's "run" box, or
  a manual start); until then Windows runs the stale command at logon, which fails silently.
- A third-party startup cleaner (Autoruns, CCleaner) that deletes the Run value sees it come back on the next start
  while the marker says `on`. Only the switch and Task Manager / Configurações do Windows turn it off for good.
- Unit tests never touch the real Run key; the real thing is checked live (results, "For the live test").
