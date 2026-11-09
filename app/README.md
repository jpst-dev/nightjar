# Pátio app

Tauri 2 + React + TypeScript desktop client (Windows, WebView2). "Pátio" is a provisional name.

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
