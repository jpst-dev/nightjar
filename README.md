# Nightjar

Voice and screen sharing for a small group of friends, on Windows. A Tauri 2 desktop app, a Rust backend and a
LiveKit media server, self-hosted on one PC and reached by the group through Tailscale.

The app's interface is in Brazilian Portuguese.

![A call in the Jogando room, watching a live screen share](docs/screenshots/share.webp)

| | |
|---|---|
| ![A call with four people and the speaking rings](docs/screenshots/call.webp) | ![The geral text channel with a mention](docs/screenshots/chat.webp) |

_Screenshots use sample accounts and a sample game scene, with the real app and server._

## Features

- **Voice rooms** with live presence, per-person volume (0–200 %), mute and deafen, and a speaking ring.
- **Clean voice**: an adaptive noise gate, strong noise suppression with RNNoise, and a 5-second mic test.
- **Push-to-talk and global mute/deafen keys** that work while a game is in front.
- **Screen sharing** at 30 or 60 fps, up to 1080p, in AV1 or H.264, with the shared window's sound only, full screen
  and a detached view. An encoder watchdog switches codec instead of leaving viewers on a black screen.
- **Chat**: text channels, a chat in every voice room, images, mentions with notifications and SSRF-safe link previews.
- **Admin**: invites with an expiry and a use limit, voice moderation, profiles and server identity.
- **Operations**: signed self-updates, daily SQLite backups, migrations.

## Stack

| Part | Tech |
|---|---|
| Desktop app (`app/`) | Tauri 2, React, TypeScript, livekit-client, Vitest |
| Backend (`backend/`) | Rust, axum, sqlx + SQLite, Argon2id, WebSocket events |
| Media | LiveKit (SFU), with webhooks and a periodic reconcile as the source of truth for presence |
| API types (`api-types/`) | Generated from Rust with `ts-rs` |
| Network | Tailscale (`tailscale serve` for TLS); the backend only listens on `127.0.0.1` |

## How it was built

Every stage started from a written spec and plan and ended with a results report: see
[`docs/superpowers/specs/`](docs/superpowers/specs/) and [`docs/plans/`](docs/plans/), starting with the
[roadmap](docs/plans/2026-11-07-roadmap.md). The first stage was a throwaway spike ([`spikes/`](spikes/)) that measured
LiveKit, Tailscale and WebView2 on real hardware before any product code.

## Running it

- App: see [`app/README.md`](app/README.md) (`npm run dev`, `npm run check`, `npm run tauri build`).
- Backend and the local stack: see [`backend/README.md`](backend/README.md).
- LiveKit config: [`deploy/livekit/livekit.yaml`](deploy/livekit/livekit.yaml).
