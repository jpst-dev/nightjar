# discord-clone — project notes

Lightweight voice + screen-share app (Discord/TeamSpeak-like) for a small friend
group on Windows. Success = voice calls and screen share that work well.

## Where things are
- Spec (approved): `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`
- Roadmap and plans: `docs/plans/` (roadmap: `docs/plans/2026-11-07-roadmap.md`)
- Throwaway experiments: `spikes/` — never reuse spike code in the product without
  going back through design.

## Decided stack
- Desktop: Tauri 2 (Windows only, WebView2, default origin `http://tauri.localhost`)
  + React + TypeScript.
- Backend: Rust, single binary + config + SQLite + uploads folder, listens on
  127.0.0.1; TLS by `tailscale serve` (home) / Caddy (VPS).
- Media: LiveKit server (SFU), native Windows binary; LiveKit is the source of
  truth for voice presence (webhooks + periodic `ListParticipants` reconcile).
- API types: generated from Rust with `ts-rs`; generated files are committed.
- Hosting now: user's home PC, friends via Tailscale.

## Conventions
- UI text in Portuguese (pt-BR), no i18n framework in v1. Code, identifiers,
  logs and commits in English.
- Windows + PowerShell. On this pt-BR system, localized tools differ: e.g.
  `Get-Counter` English paths fail — use CIM classes (`Win32_PerfFormattedData_*`).
- Execution: plan 1 (spike) native; plans 2–5 via subagent-driven development.
- Open decisions (ask the user, don't decide): Windows service mechanism.
- Decided: fps (30/60) is picked only when a share starts; no mid-share switch in v1.
- Decided: v1 screen share uses software encoding (hardware MF encoder stalls on
  the user's AMD RX 9070 XT). Codec is a user setting: default AV1/libaom,
  H.264/OpenH264 as the alternative (user, 2026-11-08, from real use; the game
  measurement was not run — see plan 1 results, "Task 6").
- Decided: share audio isolation via `windowAudio: 'window'` for window shares;
  WASAPI process loopback only as fallback. Share audio is published without voice
  processing (raw, stereo); voice keeps processing + DTX.
