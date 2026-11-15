# First close-to-tray notice (audit N10) — design

Status: approved (orquestrador, provisional, 2026-11-14). Waits for the user's review.

## Problem

The window's X hides Nightjar to the tray (`closeToTray`, default on). Nothing says so: a new friend may think the
app quit, or that it vanished while they are still in the call (audit `docs/plans/2026-11-14-ux-audit.md`, N10).

## Intent

The first time ever that closing the window hides Nightjar instead of quitting, tell the person once:

- it is still running in the tray (and still in the call, when they are in one);
- how to quit (tray icon › Sair);
- that Configurações can change it.

It never shows again.

## Decisions

### D1. Channel: a Windows toast from Rust

- Options:
  - (a) a toast through the existing notification plugin;
  - (b) an in-app notice shown before hiding;
  - (c) a tray balloon.
- Chosen: (a).
  - (b) would hold the X back, a click that should hide at once, or would be shown after the hide, where nobody sees it.
  - (c) is not in Tauri's tray API. It would need `Shell_NotifyIconW` on a tray icon that tao owns.
  - A toast is what Windows shows for a running background app. It uses the plugin Nightjar already ships (no new
    dependency, no new crate feature, no capability, no CSP change).
- Checked in `tauri-plugin-notification` 2.8.1 (`src/desktop.rs`): on Windows no channel id is needed (channels
  are a mobile concept). A click is only reported to the registered handlers (`on_action`). The plugin itself
  shows, focuses or opens nothing. It sets the toast's AppUserModelID only outside `target\debug` and
  `target\release`.
- The toast is silent: it has no `sound`, and the plugin then writes `<audio silent="true"/>`. The person has just
  closed the window themselves, maybe in a call with a headset on: a sound adds nothing.
- Privacy: the text says only "você continua na chamada". It never names the room or the people.

### D2. A click on the toast does nothing

- The toast carries no `channel_id` extra. The click handler (`notify::on_click`) then ignores it (`channel_of` is
  `None`), and Windows dismisses the toast.
- The person just chose to close the window, so reopening it on a click would undo that. The tray's "Abrir" and a
  second launch still bring it back.
- No focus call can come from this toast. A guard test pins the rules:
  - `tray_notice.rs` has no `.extra(`, no `show_main`, no `set_focus` and no `.sound(`;
  - the click handler still needs the channel id.

### D3. Storage: a marker file on the Rust side

- `tray-notice.v1` in the app's local data dir (`app_local_data_dir`), next to `autostart.v1`.
- It is global (not per server) and per identifier:
  - the test build ("Nightjar Teste") has its own data dir and its own notice;
  - a reinstall keeps it, because the NSIS uninstaller leaves the data dir.
- Why not `settings.v1`: the decision belongs to the close path, which runs in Rust (`tray::on_window_event`). It
  must not depend on a page that may be hung, or on a round trip after the window is already hidden.
- The file's content is `shown`.
- The marker is written before the toast is shown:
  - when it cannot be written, no toast shows, so it can never repeat on every close;
  - a toast that fails after the write is not retried: "never again" wins over "at least once".
- A marker that exists but cannot be read counts as shown, for the same reason.
- Existing installs have no marker, so each person sees the notice once, on their first close after the update. That
  is accepted: the app cannot tell who already knows.

### D4. When it shows (the decision table)

`tray::on_window_event` handles the close first: it hides the window, or starts the quit. Then it passes
`tray_notice::Close { action, hidden, quitting }` on. A close **counts** only when all three hold:

- `action` is `Hide`;
- `hidden` is true: `window.hide()` succeeded;
- `quitting` is false: no quit was pending before this close. A pending quit is the tray's "Sair", or an earlier X
  with closeToTray off.

`tray_notice::decide` then runs these checks, in this order (review fix, 2026-11-14). The first one that matches
wins:

| # | Check | Result |
|---|---|---|
| 1 | The close does not count (`Exit`; the hide failed; a quit is pending) | nothing; the process's "decided" is not spent |
| 2 | Dry run (`NIGHTJAR_NOTIFY_DRY_RUN=1`) | log `notify (dry run): tray notice`, no file touched (every counted close) |
| 3 | An earlier counted close in this process | nothing (the marker is not read) |
| 4 | Not an installed build (`tauri dev`, a harness's `target\release`) | log `tray notice: not installed` (once per process) |
| 5 | Marker exists, or cannot be read | nothing |
| 6 | Marker absent | write the marker; if that fails, log `tray notice: marker not written: …` and stop. Otherwise queue the toast and log `tray notice: toast queued` (or `toast failed: …`) |
Notes on the table:

- **Installed** is the updater's test: the NSIS uninstaller sits next to the exe (`updater::is_installed`), and
  `tauri dev` never counts.
  - A harness's `target\release\patio.exe` and `tauri dev` share the real identifier, and so the real data dir. They
    never consume the user's notice and never show a real toast.
  - The installed test build does show it, which makes it the live test.
- **Dry run** is the mention toasts' variable. It logs on every hide, so an agent's check can see the wiring. It
  reads and writes no file.
- **Once per process:** after the first counted close, the process stops reading the marker. A missing data dir
  reads as unreadable, so it never shows.
- **Focus Assist / Do Not Disturb (accepted):**
  - Windows may hold the toast back or put it straight into the Action Center.
  - The marker is spent anyway, because the app cannot see that.
  - The notice stays in the Action Center, and the tray icon and its menu still say the rest.
- **Autostart:** a hidden autostart (`--autostart`) builds the window with `visible(false)` and never goes through
  `CloseRequested`, so it never shows the notice. Only a close does. Other hides do not either: the updater's exit,
  for example.
- **Every close counts the same:** the X (`WinButton`), Alt+F4 and the taskbar's "Fechar janela" all arrive as
  `CloseRequested`.
- **Start-up race (accepted):** until the page sends `closeToTray`, Rust holds its default (on). An X in that
  moment hides even when the setting is off, and the notice is then still true.

### D5. Texts (pt-BR)

`{name}` is the product name: "Nightjar", or "Nightjar Teste" for the test build, as in the tray's own texts.

- Title: `O {name} continua aberto na bandeja`
- Body, not in a call: `Fechar a janela não encerra o app. Para sair, clique com o botão direito no ícone perto do
  relógio e escolha Sair. Dá para mudar isso em Configurações → Voz e áudio.`
- Body, in a call (the tray's state is `Call` or `Muted`): `Você continua na chamada. Para sair, clique com o
  botão direito no ícone perto do relógio e escolha Sair. Dá para mudar isso em Configurações → Voz e áudio.`

"→" follows the app's own Configurações paths. The switch is "Fechar a janela deixa o Nightjar na bandeja" under
"Janela". Both bodies are under the 300-character cut that `toast_field` applies.

## Out of scope

- No page change and no new setting. The switch in Configurações already exists.
- No reset of the notice. Deleting `tray-notice.v1` is the only way, a harness or support step.
