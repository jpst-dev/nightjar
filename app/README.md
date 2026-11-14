# Nightjar app

Tauri 2 + React + TypeScript desktop client (Windows, WebView2). The product name is "Nightjar" (decided 2026-11-09); the binary and crate keep the internal name `patio`.

## Commands (run in `app/`)

- `npm install`
- `npm run dev` — Vite on http://localhost:1420 (strict port)
- `npm run tauri dev` — desktop window with hot reload
- `npm run check` — `tsc --noEmit` + `vitest run` (use before every commit)
- `npm test` — vitest in watch mode
- `npm run build` — typecheck + production frontend build into `dist/`
- `npm run tauri build -- --debug` — debug desktop build (Rust output in `src-tauri/target`)
- `npm run tauri build -- --bundles nsis` — release build plus the installer
  (`src-tauri/target/release/bundle/nsis/Nightjar_0.1.0_x64-setup.exe`; plain `tauri build` gives only `patio.exe`)

## Voice extras (plan 3c)

- **Noise suppression** (Configurações → Voz e áudio): `Desligada` / `Padrão` (the browser's) / `Forte` (RNNoise in an
  AudioWorklet, `src/voice/denoise.ts`; browser suppression off). RNNoise loads only while "Forte" is active, once per
  Mic; a load that fails or takes more than 3 s falls back to "Padrão" with a notice. The wasm needs
  `'wasm-unsafe-eval'` in the CSP (`src-tauri/tauri.conf.json`).
- **Push-to-talk** (`Apertar para falar`, off by default): Windows low-level keyboard/mouse hooks in
  `src-tauri/src/ptt.rs`, installed only while a key is bound **and you are in a call** (connecting included; leaving,
  disconnecting, logout or quit removes them), or while `Definir tecla` waits (in or out of a call). Callbacks only enqueue and
  always call `CallNextHookEx` (input is never swallowed). Closed = silence in the gate worklet, never a LiveKit mute;
  mute wins. A dropped hook is re-installed by itself; if that fails, Voz e áudio shows a notice with `Tentar de novo`.
  The key is chosen only while Nightjar's window is in front. **Injected input (`SendInput`) is ignored** unless the app
  was started with `NIGHTJAR_PTT_ALLOW_INJECTED=1` — harness only, never for real use. So a key sent by software
  (Stream Deck, AutoHotkey, a mouse/keyboard vendor tool) does not work as the push-to-talk key: held, it opens the mic
  once, ~0.5 s in (the idle check takes it for a dropped hook), once per binding, then never again. A waiting
  `Definir tecla` ends when the window is hidden (X to the tray) or after 30 s.
- **Tray**: the X hides the window to the tray (`Fechar a janela deixa o Nightjar na bandeja`, on by default); tray menu
  `Abrir Nightjar` / `Silenciar microfone` (only in a call) / `Sair` (leaves the call first, exits within ~2 s if the
  leave hangs). A second launch shows the running window (single instance).

## Server address

The app has no built-in server. The user types the server address on the login
screen (e.g. `https://host.tailnet.ts.net`); it is normalized and saved in the
app settings (WebView2 local storage, keyed by the stable identifier
`dev.jpst.voiceapp`). REST and the WebSocket (`wss://`) both derive from it.

## Layout

- `src/theme/` — palette "Noite" tokens and base styles
- `src/copy.ts` — all UI strings (pt-BR)
- `@api/*` resolves to `../api-types/*` (ts-rs generated types, do not edit)

## Automated checks (screen-share harness)

Scripts in `scripts/` start a capture target plus two clients with CDP ports, so share checks run without
manual clicks. Needs Windows, Edge, Node (no npm dependencies) and PowerShell 7 (`pwsh`).

**Quit the installed Nightjar from the tray (`Sair`) first.** Nightjar is single instance, keyed on the identifier, so
a dev or harness start while another `patio` runs (e.g. the installed app hidden in the tray) exits at once and brings
the user's real window to the front. `share-clients.ps1 -Start` (like `measure-idle-ram.ps1`) refuses while any `patio`
process exists, and while the harness pid file exists `ptt-input.ps1` sends to a `patio` window only if the harness
started it.

- `pwsh scripts/share-clients.ps1 -Start [-App tauri|exe] [-Capture "<title>"] [-TargetQuery "?still=1"] [-FakeUi]
  [-MicFileA <wav>] [-MicFileB <wav>] [-TargetSize <WxH>] [-KeepMicNudge]`
  opens the target window "Patio share target" (`scripts/share-target.html`; `?still=1` draws once,
  `?tone=440` plays a sine; CDP on 9224), client A = Tauri/WebView2 (`npm run tauri dev`, or `-App exe` for the
  built exe; CDP on 9222) and client B = Edge on `http://localhost:1420` (CDP on 9223, auto-selects the source).
  `-Stop` closes only what was started (PIDs in
  `%TEMP%\patio-share-harness\pids.json`).
- WebView2 ignores `--auto-select-desktop-capture-source` (and its picker wedges when the flag is present), so
  client A starts without it: start `pwsh scripts/pick-source.ps1 -Title "Patio share target"` (window) or
  `-Screen -Title "Tela 1"` (entire screen; pt-BR names) in the background, then click "capturar". It drives the
  picker through UI Automation and only touches the window of client A's process tree. `-Audio` also ticks the
  picker's "share audio" box. For share audio, click the target window once (`node scripts/cdp.mjs 9224 click canvas`) before
  starting the share, or the page's `AudioContext` is still suspended and the track is silent.
- Both clients get `--auto-accept-camera-and-microphone-capture`: without it, client A's `getUserMedia` waits on
  WebView2's own permission popup for the dev origin (`http://localhost:1420` has no stored grant), which CDP
  cannot answer. It does not touch `getDisplayMedia` (the real picker still opens). Client A uses its own
  WebView2 profile (`%TEMP%\patio-share-harness\webview2-profile`), never the app's real one.
- `share-clients.ps1` and `ui-shots.ps1` mark the one-time "Testar microfone" nudge done in every client
  (`micNudge.v1 = "done"` over CDP; a page already showing it is reloaded), so shots do not carry it. A failed seed is
  retried, then only warns. `-KeepMicNudge` leaves the key alone for a check of the nudge: `ui-shots.ps1` profiles are
  always new; for `share-clients.ps1` delete `edge-profile` and `webview2-profile` in `%TEMP%\patio-share-harness` first.
- `share-clients.ps1` and `ui-shots.ps1` set `NIGHTJAR_SOUNDS_DRY_RUN=1` and `VITE_NIGHTJAR_SOUNDS_DRY_RUN=1` for what they start, so a check never plays a real call sound.
- `pwsh scripts/measure-call-load.ps1 [-Seconds 60]` prints min/median/max CPU (% of the whole CPU) and private RAM of the running
  app (`patio`) and its WebView2 tree during a call/share (M2). `scripts/measure-idle-ram.ps1` is the idle check.
- `-MicFileA` / `-MicFileB` play a WAV (looped) as client A's / B's fake microphone
  (`--use-file-for-fake-audio-capture`); not with `-RealMedia`. Client A inherits the script's environment (e.g.
  `NIGHTJAR_PTT_ALLOW_INJECTED=1`). `-TargetSize 2560x1080` sizes the capture target (at 0,0; default 1000x600) and
  prints its real size, since the monitor may be narrower.
- `pwsh scripts/make-test-audio.ps1 [-OutDir <dir>] [-Seconds 10]` writes `speech.wav` (Windows text-to-speech) and
  `noise.wav` (keyboard-like clicks over white noise), 48 kHz mono, for `-MicFileA`/`-MicFileB` (default dir
  `%TEMP%\patio-share-harness`).
- `pwsh scripts/ptt-input.ps1 -Foreground patio -UserConfirmedNoGame -Hold F13 -Ms 1500` injects keys/mouse buttons
  with `SendInput` for push-to-talk checks. It is real input for the PC, so it **refuses by default**: it sends only
  with `-UserConfirmedNoGame`, with `patio` or `notepad` owning the foreground (a `patio` started by the harness while
  its pid file exists), with no anti-cheat process or service running, and after 2 s without user input (rechecked
  before every send, the foreground last; releases of its own presses always go out). Each run needs the user's ok in
  chat, never with a game open (`CLAUDE.md`). Prefer F13–F24; `-Down` (a key left down) takes only F13–F24. The app must
  be started with `NIGHTJAR_PTT_ALLOW_INJECTED=1` to see the injected input.
- `--use-fake-ui-for-media-stream` is opt-in (`-FakeUi`): it makes `getDisplayMedia` return a fake screen.
- `node scripts/cdp.mjs <port> [--target <url substring>] eval "<js>" | click "<selector>" | screenshot <out.png> | wait "<js>" [ms] | targets`
  (`click` sends real mouse events, so user-activation APIs work).
- Example: `node scripts/cdp.mjs 9222 eval "window.__probe.slice(-3)"`. Results of the media-source probe:
  `docs/plans/2026-11-09-plan-3b-results.md`.
