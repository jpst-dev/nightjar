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

- `pwsh scripts/share-clients.ps1 -Start [-App tauri|exe] [-Capture "<title>"] [-TargetQuery "?still=1"] [-FakeUi]`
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
- `pwsh scripts/measure-call-load.ps1 [-Seconds 60]` prints min/median/max CPU (% of the whole CPU) and private RAM of the running
  app (`patio`) and its WebView2 tree during a call/share (M2). `scripts/measure-idle-ram.ps1` is the idle check.
- `--use-fake-ui-for-media-stream` is opt-in (`-FakeUi`): it makes `getDisplayMedia` return a fake screen.
- `node scripts/cdp.mjs <port> [--target <url substring>] eval "<js>" | click "<selector>" | screenshot <out.png> | wait "<js>" [ms] | targets`
  (`click` sends real mouse events, so user-activation APIs work).
- Example: `node scripts/cdp.mjs 9222 eval "window.__probe.slice(-3)"`. Results of the media-source probe:
  `docs/plans/2026-11-09-plan-3b-results.md`.
