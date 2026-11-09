# Plan 2 — Minimal Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Rust backend that a client can register on (invite / first user = admin), log in to, list and manage voice channels on, get a LiveKit token for a voice channel from, and receive live voice presence from over one WebSocket with an API-version handshake.

**Architecture:** One binary crate in `backend/` (axum + tokio + SQLite via sqlx), listening on `127.0.0.1` only. REST under `/api`, one WebSocket at `/ws`, LiveKit webhooks at `/livekit/webhook`. All LiveKit access goes through a `MediaServer` trait (token, room naming, list/delete participants and rooms) so tests use a fake and the SFU stays swappable (spec, "Approaches"). Voice presence is in-memory, fed by webhooks and corrected by a periodic `ListParticipants` reconcile; changes fan out to WebSocket clients through a broadcast hub. API/WS types are generated to TypeScript with `ts-rs` into `api-types/` (committed) and a test fails when they are stale.

**Tech Stack:** Rust 1.99.1 (stable, MSVC; checked with `rustc --version`). Exact versions below are the latest stable on crates.io as of 2026-11-08, and they are what Task 1 Step 1 asks the user to approve:

| Crate | Version | Features / notes |
|---|---|---|
| axum | 0.8.9 | `ws` (uses tower 0.5, http 1, tokio-tungstenite 0.29) |
| tokio | 1.54.1 | `macros`, `rt-multi-thread`, `net`, `time`, `signal`, `sync` |
| tower-http | 0.7.1 | `cors`, `trace` (depends on tower 0.5 / http 1, the same as axum 0.8.9) |
| sqlx | 0.9.0 | `default-features = false`, `runtime-tokio`, `sqlite-bundled`, `migrate`, `macros` (see below) |
| argon2 | 0.6.0 | defaults (checked in source: `Algorithm::default()` = Argon2id; `Params::DEFAULT` = m 19456 KiB, t 2, p 1, so the plan's values are unchanged) |
| sha2 | 0.11.1 | |
| rand | 0.10.3 | the OS RNG is `rand::rngs::SysRng` in 0.10 (`OsRng` is gone) |
| hex | 0.4.3 | session token encoding |
| serde / serde_json | 1.0.229 / 1.0.154 | serde `derive` |
| toml | 1.2.1 | |
| livekit-api | 0.10.1 | default features (`services`, `access-token`, `webhooks`) and **no TLS feature** (see below) |
| ts-rs | 12.0.1 | default (`serde-compat`) |
| tracing / tracing-subscriber | 0.1.44 / 0.3.23 | subscriber `env-filter`, `fmt` |
| anyhow | 1.0.104 | |
| async-trait | 0.1.92 | only if needed to keep `MediaServer` dyn-compatible |
| *dev:* reqwest | 0.13.5 | `default-features = false`, `json` (tests use plain http) |
| *dev:* tokio-tungstenite | 0.29.0 | the same line as axum 0.8.9 (0.30.0 exists; 0.29 avoids a second tungstenite) |
| *dev:* tempfile | 3.27.0 | |

- **sqlx 0.9.0 instead of 0.8 (0.8.6 is the last 0.8):** 0.9.0 is the current stable line (MSRV 1.94, below our 1.99.1). Starting a new crate on the old line means a breaking migration later for no gain. We use only the runtime query API (no `query!` macros, no offline cache, no `DATABASE_URL` at build time), so the 0.9 changes to the macros and `sqlx.toml` don't touch us. The `macros` feature is enabled **only** because `sqlx::migrate!()` (which embeds the migrations in the binary) is gated on `macros` + `migrate` in 0.9.0. `query!`/`query_as!` stay unused. `sqlite-bundled` instead of `sqlite` because in 0.9 `sqlite` also pulls in `load-extension`, `deserialize` and `unlock-notify`.
- **livekit-api without TLS:** in 0.10.1 `reqwest` is `optional, default-features = false` and every TLS path (`native-tls*`, `rustls-tls-*`) is a separate opt-in feature; the defaults include none. So `services` talks plain HTTP to `api_url = http://127.0.0.1:7880` with no TLS stack compiled in. Checked by reading the 0.10.1 manifest and source, **not yet compiled**. Task 1 Step 4 confirms it with `cargo tree -e features -i livekit-api` (no `rustls`/`native-tls` in the tree). Signatures seen in the 0.10.1 source: `WebhookReceiver::receive(&self, body: &str, auth_token: &str)`, `RoomClient::with_api_key(host, api_key, api_secret)`, `list_rooms(names: Vec<String>)`, `list_participants(..)`, `delete_room(&str)`; tokens come from the `livekit-token` 0.4.0 crate (re-exported via `access-token`).

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` (sections "Backend (Rust)", "Group model", "Voice presence", "Screen share" → quality choice, "Security"). Roadmap row 2: `docs/plans/2026-11-07-roadmap.md`. Spike results: `docs/plans/2026-11-07-plan-1-spike-results.md`.

## Global Constraints

- **Workspace:** work only in the worktree `C:\Users\João Teixeira\Documents\www\discord-clone-plan-2`, branch `plan-2/minimal-backend` (created from `spike/media-path` @ `5081115`). Never commit, switch branch or edit files in `C:\Users\João Teixeira\Documents\www\discord-clone` (the spike session's checkout). Merge order: `spike/media-path` into `main` first, then this branch.
- **Do not edit** `spikes/`, the spike docs (`docs/plans/2026-11-07-plan-1-*`) or the roadmap (`docs/plans/2026-11-07-roadmap.md`): the spike session still changes them. When this plan needs a roadmap change, tell the user what to change instead.
- **Do not touch `spikes/` or the running spike servers** (another session is using them): no edits under `spikes/`, no stopping/restarting `livekit-server.exe` or the token server, no `tailscale serve` changes, no firewall changes. The spike holds `127.0.0.1:3000`, `127.0.0.1:7880`, TCP 7881, UDP 7882 and serve ports 443/8443. Every test binds `127.0.0.1:0` and uses the fake `MediaServer`; the backend's dev default port is **3100**.
- Spike code is not reused (CLAUDE.md). LiveKit settings in `deploy/livekit/livekit.yaml` come from the spec's Hosting section, not copied as code.
- Windows + PowerShell; every command in this plan is PowerShell. Code, identifiers, logs, commits in English. Error `message` strings returned by the API are English codes; pt-BR copy is the app's job (plan 3).
- Listen on `127.0.0.1` only (spec). TLS is the proxy's job.
- Passwords: Argon2id (argon2 crate defaults: m=19456 KiB, t=2, p=1), hashed in `spawn_blocking`.
- LiveKit tokens: identity = user id (decimal string), name = username, room = `voice-<channel_id>`, `room_join`, `can_subscribe`, `can_publish`, `can_publish_sources = ["microphone", "screen_share", "screen_share_audio"]`, `can_publish_data = false`, TTL from config (default 600 s).
- Webhooks accepted only with a valid signature (`Authorization` header verified with the LiveKit key/secret over the raw body).
- WebSocket handshake: first client frame carries `api_version`; server supports `API_VERSION_MIN..=API_VERSION_MAX` = `1..=1`.
- Origins allowed by CORS: from config, default `["http://tauri.localhost", "http://localhost:1420"]`.
- `ts-rs` output committed in `api-types/`; stale output fails `cargo test`.
- **SQLite transactions (added in Task 4 review, user decision 2026-11-08):** every transaction that reads and then writes starts with `BEGIN IMMEDIATE` (`pool.begin_with("BEGIN IMMEDIATE")` or the sqlx 0.9 equivalent). A deferred transaction that upgrades from read to write fails in WAL with `SQLITE_BUSY_SNAPSHOT`, without waiting for `busy_timeout`, when another connection wrote in between, and the client gets a 500.
- **JSON bodies (added in Task 4 review, user decision 2026-11-08):** every route with a JSON body uses the crate's `ApiJson<T>` extractor, not `axum::Json` directly. A malformed or invalid body → 400 `{"code":"invalid_body"}`.
- **Known, accepted for v1 (user decision 2026-11-08): account lockout as DoS.** The per-account login limit (default 5 failures / 5 min) can be triggered by anyone who can reach the server on the tailnet, against any username, including the admin's: 5 wrong passwords lock that account out for the window. This is accepted for a small trusted group; do not add CAPTCHAs, per-account allow-lists or similar in this plan.
- **Ask the user before:** adding any dependency not listed in Tech Stack, every commit, anything that needs the spike servers stopped (Task 10).
- **PENDING SPIKE (plan 1, Task 5 game measurement):** screen-share **codec** (`h264` = OpenH264 vs `av1` = libaom) and the **fps / resolution / bitrate ceiling and default**. These are config values only (`[screen_share]`, Task 2), validated but never hard-coded; the backend just pushes them to clients. Defaults below are placeholders taken from the spike's settings. Search the code for `PENDING-SPIKE` to find every place.

## Review Focus

1. **App crash / lost webhook → ghost user.** A participant that LiveKit no longer lists must disappear from presence at the next reconcile even if `participant_left` never arrived (Task 7 test `reconcile_removes_ghost`).
2. **Webhooks out of order or duplicated** (e.g. `participant_left` before `participant_joined`, the same `joined` twice). Presence must stay consistent and must not emit duplicate events (Task 7 test `duplicate_and_out_of_order_webhooks`). Events are tied to the LiveKit participant sid, so a stale `left` after a rejoin or a late `joined` after a `left` is ignored (`stale_left_after_rejoin_ignored`, `late_joined_after_left_ignored`). Reconcile doesn't overwrite a channel that changed while it was fetching (`reconcile_skips_channel_changed_during_fetch`). Clients receive presence events in the order presence changed (Task 8 `events_preserve_presence_order`).
3. **A slow or stalled WebSocket client** must not block or delay others. When its broadcast receiver lags, the server closes it with a "resync" close code so the client reconnects and gets a fresh snapshot (Task 8 loop tests `lagging_client_is_closed_for_resync` and `send_timeout_drops_client` with a fake sink; integration test `slow_client_does_not_block_others`).
4. **Two registrations racing for "first user"** must produce exactly one admin (Task 4 test `concurrent_first_registration_one_admin`). Also, an invite with one use left can't be redeemed twice.
5. **Rate limiting behind the proxy.** Every request arrives from `127.0.0.1`, so the per-IP limit must read the client IP from `X-Forwarded-For` (last hop) when `trust_forwarded_for = true`. Otherwise the whole group shares one bucket and one friend's typos lock everyone out (Task 5 test `per_ip_limit_uses_forwarded_for`).

---

## File structure

```
backend/
  Cargo.toml
  config.example.toml         # every key, commented; PENDING-SPIKE keys marked
  migrations/0001_init.sql
  src/
    main.rs                   # CLI: --config <path>; builds AppState, spawns reconcile loop, serves
    lib.rs                    # pub mod ...; pub fn build_app(state: AppState) -> axum::Router
    config.rs                 # Config structs + load + validate
    db.rs                     # pool open + migrate (WAL, foreign_keys on)
    error.rs                  # ApiError -> HTTP status + JSON {code}
    state.rs                  # AppState (pool, config, media, hub, presence, limiter, reg_lock)
    auth/mod.rs               # register/login/logout/me handlers
    auth/password.rs          # hash/verify (Argon2id, spawn_blocking)
    auth/session.rs           # create/lookup/delete sessions; AuthUser extractor
    auth/rate_limit.rs        # in-memory failure counters per IP / per account
    invites.rs                # admin invite handlers + redeem logic
    channels.rs               # channel CRUD handlers + repo
    media/mod.rs              # MediaServer trait, room naming, ParticipantInfo
    media/livekit.rs          # LiveKitMedia: real impl over livekit-api
    media/fake.rs             # FakeMediaServer (always compiled, pub, #[doc(hidden)])
    presence.rs               # Presence state machine (pure): sids, generations, apply/replace -> Vec<PresenceChange>
    webhook.rs                # POST /livekit/webhook
    reconcile.rs              # periodic reconcile task
    ws/mod.rs                 # /ws upgrade, hello handshake, per-client loop
    ws/hub.rs                 # broadcast hub of ServerEvent
    api.rs                    # all ts-rs exported request/response/event types
  tests/
    common/mod.rs             # TestApp: temp dir DB, fake media, spawned server, helpers
    auth.rs  invites.rs  channels.rs  voice_token.rs  webhook.rs  ws.rs  api_types.rs
api-types/                    # generated *.ts (committed), index.ts re-exports
deploy/livekit/livekit.yaml   # product LiveKit config incl. webhook URL (used only in Task 10)
```

Add `backend/config.local.toml` and `backend/data/` to `.gitignore` (`*.local.*` already covers the first; add `backend/data/`).

## Data model (`migrations/0001_init.sql`)

```sql
-- AUTOINCREMENT on users.id and channels.id: ids are never reused, so a deleted
-- channel's LiveKit room `voice-<id>` and still-valid tokens (identity = user id)
-- can never point at a new channel or user.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL            -- unix seconds, everywhere
);
CREATE TABLE sessions (
  token_hash BLOB PRIMARY KEY,           -- sha256(raw token); raw token never stored
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE invites (
  code TEXT PRIMARY KEY,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_uses INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE channels (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('voice', 'text')),  -- 'text' used from plan 4
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
```

## HTTP API (all JSON; errors are `{"code": "<snake_case>"}`)

| Method, path | Auth | Body → Response | Errors |
|---|---|---|---|
| `GET /health` | — | → `ok` (text) | |
| `GET /api/setup` | — | → `{needs_first_user: bool}` | |
| `POST /api/auth/register` | — | `{username, password, invite_code: string\|null}` → `201 {token, user}` | `400 invalid_username`, `invalid_password`, `reserved_username`; `403 invite_required`, `invite_invalid`; `409 username_taken`; `429 rate_limited` |
| `POST /api/auth/login` | — | `{username, password}` → `{token, user}` | `401 invalid_credentials`; `429 rate_limited` (+ `Retry-After`) |
| `POST /api/auth/logout` | user | → `204` | |
| `GET /api/me` | user | → `User` | `401 unauthorized` |
| `GET /api/users` | user | → `User[]` | |
| `POST /api/invites` | admin | `{max_uses?: 1..=50, expires_in_hours?: 1..=720}` → `201 Invite` | `400 invalid_invite_params`; `403 forbidden` |
| `GET /api/invites` | admin | → `Invite[]` (not revoked, not expired, uses < max_uses) | |
| `DELETE /api/invites/{code}` | admin | → `204` | `404 not_found` |
| `GET /api/channels` | user | → `Channel[]` ordered by `position, id` | |
| `POST /api/channels` | admin | `{kind, name}` → `201 Channel` | `400 invalid_name` |
| `PATCH /api/channels/{id}` | admin | `{name}` → `Channel` | `404`, `400` |
| `DELETE /api/channels/{id}` | admin | → `204`; voice → `MediaServer::delete_room` | `404` |
| `POST /api/channels/{id}/voice-token` | user | → `{url, token, room}` | `404 not_found`; `400 not_voice_channel` |
| `POST /livekit/webhook` | signature | LiveKit event → `200` | `401 invalid_signature` |

Auth = `Authorization: Bearer <token>`; missing/unknown/expired → `401 unauthorized`; member on admin route → `403 forbidden`.
Rules: username 3–32 chars of `[A-Za-z0-9_.-]`, unique case-insensitively; reserved (case-insensitive): `todos` (spec mentions `@todos`), `admin`, `system`. Password 8–128 chars. Channel name 1–40 chars after trim, no control characters. Invite code: 10 chars from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no 0/O/1/I), `rand::rngs::SysRng` (rand 0.10's OS RNG). Session token: 32 random bytes, hex. Sessions last `auth.session_ttl_days` (default 180) — fixed expiry, no sliding.

## WebSocket protocol (`/ws`, JSON text frames, `type`-tagged)

Client → server, first frame within 10 s: `{"type":"hello","api_version":1,"token":"<session>"}` (browsers can't set headers on WS, so the token goes here).
Server → client:
- `hello_ok {api_version, user: User, users: User[], channels: Channel[], voice: VoiceChannelPresence[], share: ShareSettings}`.
- `version_mismatch {server_min, server_max}`, then close 4000. Client shows "update required" if its version < min, "server outdated" if > max.
- `unauthorized`, then close 4001. Hello timeout or bad first frame: close 4002. Lagging (Review Focus 3): close 4003 ("resync").
- Events after hello: `voice_joined {channel_id, user_id}` (the client resolves the user from `hello_ok.users` + `user_joined`), `voice_left {channel_id, user_id}`, `screen_share_started {channel_id, user_id}`, `screen_share_stopped {channel_id, user_id}`, `channel_created {channel}`, `channel_updated {channel}`, `channel_deleted {channel_id}`, `user_joined {user}`.
- Server sends a WS Ping every 20 s and closes the connection if no frame of any kind arrives for 60 s.
- Every send to the socket has a timeout (`server.ws_send_timeout_ms`, default 10 000): if a send doesn't finish in time, the server drops the connection. Otherwise a blocked send would stall the client's loop and keep the 60 s idle deadline from firing.
- Presence events are sent in the order presence changed (see Task 7, "event order").

`ShareSettings` (from config, **PENDING-SPIKE**): `{codec: "h264"|"av1", default_fps: 30|60, max_fps: 30|60, max_height: number, bitrate_kbps_30: number, bitrate_kbps_60: number}`. "Pushed on config change" = config is read at startup; a restart drops all sockets, clients reconnect and get the new `hello_ok`. No hot reload in v1.

---

### Task 1: Crate skeleton, config, DB, health

**Files:**
- Create: `backend/Cargo.toml`, `backend/src/{main.rs,lib.rs,config.rs,db.rs,error.rs,state.rs}`, `backend/migrations/0001_init.sql`, `backend/config.example.toml`, `backend/tests/common/mod.rs`, `backend/tests/health.rs`
- Modify: `.gitignore` (add `backend/data/`)

**Interfaces:**
- Produces:
  - `config::Config { server: ServerConfig, auth: AuthConfig, livekit: LiveKitConfig, screen_share: ShareConfig }`, `Config::load(path: &Path) -> anyhow::Result<Config>`, `Config::validate(&self) -> Result<(), String>`. Fields and defaults as in `config.example.toml`:
    ```toml
    [server]
    bind = "127.0.0.1:3100"
    data_dir = "./data"                       # sqlite: <data_dir>/app.db
    allowed_origins = ["http://tauri.localhost", "http://localhost:1420"]
    trust_forwarded_for = true                # true when behind tailscale serve / Caddy

    [auth]
    session_ttl_days = 180
    invite_default_hours = 168
    login_window_secs = 300
    max_failures_per_ip = 20
    max_failures_per_account = 5

    [livekit]
    public_url = "wss://<host>.<tailnet>.ts.net:8443"   # handed to clients
    api_url = "http://127.0.0.1:7880"                   # backend -> RoomService
    api_key = "devkey"
    api_secret = ""                                     # required; keep config in a *.local.toml
    token_ttl_secs = 600
    reconcile_interval_secs = 30

    # PENDING-SPIKE (plan 1, Task 5): codec and fps/resolution/bitrate ceiling.
    [screen_share]
    codec = "h264"          # "h264" (OpenH264) | "av1" (libaom)
    default_fps = 30
    max_fps = 60
    max_height = 1080
    bitrate_kbps_30 = 5000
    bitrate_kbps_60 = 8000
    ```
    `validate` rejects: `bind` not on a loopback IP, empty `api_secret`, fps not in {30, 60}, `default_fps > max_fps`, `codec` not in {h264, av1}, `max_height` not in 360..=2160, bitrates 0, `reconcile_interval_secs < 5`.
  - `db::open(data_dir: &Path) -> anyhow::Result<SqlitePool>` (creates dir, `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5s`, runs `sqlx::migrate!()`).
  - `error::ApiError { status: StatusCode, code: &'static str }` + `IntoResponse` → JSON `{"code": ...}`; helpers `ApiError::bad_request(code)`, `unauthorized()`, `forbidden()`, `not_found()`, `conflict(code)`, `internal()` (logs the source).
  - `state::AppState` (`Clone`, `Arc` inside): `pool`, `config: Arc<Config>`, `media: Arc<dyn MediaServer>` (trait stub from Task 6a — create `media/mod.rs` with the trait now, impls later; until Task 6b, `main.rs` builds a `FakeMediaServer` and logs `warn!("LiveKit not wired yet")`, and 6b replaces it with `LiveKitMedia`), `hub`, `presence: Arc<std::sync::Mutex<Presence>>` (a std mutex: it is never held across an `.await`, see Task 7), `limiter`, `registration_lock: Arc<tokio::sync::Mutex<()>>`. Add fields as later tasks need them.
  - `lib::build_app(state: AppState) -> Router` with `GET /health` and CORS layer from `allowed_origins` (methods GET/POST/PATCH/DELETE, headers `authorization`, `content-type`).
  - `tests/common::TestApp::spawn() -> TestApp { addr, client: reqwest::Client, media: Arc<FakeMediaServer>, _dir: TempDir }` with `url(path) -> String`, and `TestApp::spawn_with(|cfg: &mut Config| ...)` for config overrides. Binds `127.0.0.1:0`.

- [ ] **Step 1: Ask the user to approve the dependency list in Tech Stack** (one question, all crates, with the **exact versions and features from the Tech Stack table**, and the sqlx 0.9.0 reason). Before asking, re-check that each version is still the latest stable; if one changed, show both versions. Do not proceed without approval. Pin with `=x.y.z` only if the user asks; otherwise use `"x.y.z"` (caret) and commit `Cargo.lock`.
- [ ] **Step 2: Write failing tests** — `tests/health.rs::health_ok` (`GET /health` → 200, body `ok`); `cors_allows_tauri_origin` (OPTIONS preflight with `Origin: http://tauri.localhost` → `access-control-allow-origin: http://tauri.localhost`; with `Origin: http://evil.test` → header absent); unit tests in `config.rs`: `example_config_is_valid` (parse `config.example.toml` with a non-empty secret patched in), `rejects_non_loopback_bind` (`0.0.0.0:3100`), `rejects_default_fps_above_max` (default 60, max 30), `rejects_unknown_codec` (`"vp9"`).
- [ ] **Step 3: Run** `cargo test --manifest-path backend/Cargo.toml` → compile errors / FAIL.
- [ ] **Step 4: Implement** the files above; `main.rs` parses `--config <path>` (default `config.local.toml`), validates, opens DB, `tracing_subscriber` with `RUST_LOG` (default `info`), binds and serves with graceful shutdown on Ctrl+C.
- [ ] **Step 5: Run** `cargo test --manifest-path backend/Cargo.toml` → PASS; `cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings` → no warnings; `cargo fmt --manifest-path backend/Cargo.toml --check` → clean; `cargo tree --manifest-path backend/Cargo.toml -e features -i livekit-api` and `cargo tree --manifest-path backend/Cargo.toml -i rustls` / `-i native-tls` → no TLS crate in the tree (Tech Stack, "livekit-api without TLS"). If one appears, show where it comes from and ask before changing features.
- [ ] **Step 6: Manual check** (does not touch spike ports): copy `config.example.toml` to `backend/config.local.toml`, set `api_secret = "dev-only"`, run `cargo run --manifest-path backend/Cargo.toml -- --config backend/config.local.toml`, then `curl.exe -s http://127.0.0.1:3100/health` → `ok`. Stop it.
- [ ] **Step 7: Ask, then commit** `feat(backend): skeleton, config, sqlite, health`.

### Task 2: API types and `ts-rs` export check

**Files:**
- Create: `backend/src/api.rs`, `backend/tests/api_types.rs`, `api-types/` (generated)

**Interfaces:**
- Produces (all `#[derive(Serialize, Deserialize, TS, Clone, Debug)]`; ids are `i64` exported as `number` via `#[ts(type = "number")]`):
  - `User { id: i64, username: String, is_admin: bool }`
  - `AuthResponse { token: String, user: User }`, `RegisterRequest { username, password, invite_code: Option<String> }`, `LoginRequest { username, password }`, `SetupStatus { needs_first_user: bool }`
  - `Invite { code: String, created_at: i64, expires_at: i64, max_uses: i64, uses: i64 }`, `CreateInviteRequest { max_uses: Option<i64>, expires_in_hours: Option<i64> }`
  - `ChannelKind` (`#[serde(rename_all = "snake_case")]` `Voice | Text`), `Channel { id, kind: ChannelKind, name, position: i64 }`, `CreateChannelRequest { kind, name }`, `UpdateChannelRequest { name }`
  - `VoiceToken { url: String, token: String, room: String }`
  - `VoiceParticipant { user_id: i64, screen_sharing: bool }`, `VoiceChannelPresence { channel_id: i64, participants: Vec<VoiceParticipant> }`
  - `ShareCodec` (`H264 | Av1`, snake_case), `ShareSettings { codec, default_fps: u16, max_fps: u16, max_height: u16, bitrate_kbps_30: u32, bitrate_kbps_60: u32 }` — doc comment `PENDING-SPIKE`.
  - `ClientMessage` (`#[serde(tag = "type", rename_all = "snake_case")]`): `Hello { api_version: u32, token: String }`
  - `ServerMessage` (same tagging): `HelloOk { api_version, user, users, channels, voice, share }`, `VersionMismatch { server_min, server_max }`, `Unauthorized`, `VoiceJoined { channel_id, user_id }` (only the id, no `User`: presence events are built without a DB lookup, see Task 7), `VoiceLeft { channel_id, user_id }`, `ScreenShareStarted { channel_id, user_id }`, `ScreenShareStopped { channel_id, user_id }`, `ChannelCreated { channel }`, `ChannelUpdated { channel }`, `ChannelDeleted { channel_id }`, `UserJoined { user }`
  - `ErrorBody { code: String }`
  - `pub const API_VERSION_MIN: u32 = 1; pub const API_VERSION_MAX: u32 = 1;`
  - `pub fn export_all(dir: &Path) -> std::io::Result<()>` — calls `T::export_all_to(dir)` for each root type (check the exact method name in the chosen ts-rs version; it writes dependencies too) and writes `index.ts` with `export * from "./<Type>";` for every generated file, sorted.

- [ ] **Step 1: Write failing tests** in `tests/api_types.rs`:
  - `api_types_are_up_to_date`: export into a `tempfile::TempDir`; compare the set of file names and each file's contents (normalize `\r\n` → `\n`) with `../api-types/`. If env `UPDATE_API_TYPES=1`, instead delete `api-types/*.ts` and export there, then pass. On mismatch, fail with: `api-types/ is stale: run $env:UPDATE_API_TYPES=1; cargo test --test api_types`.
  - `server_message_wire_format`: `serde_json::to_value(ServerMessage::VoiceLeft { channel_id: 3, user_id: 7 })` == `{"type":"voice_left","channel_id":3,"user_id":7}`; `ClientMessage` parses `{"type":"hello","api_version":1,"token":"x"}`.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --test api_types` → FAIL.
- [ ] **Step 3: Implement** `api.rs`, then generate: `$env:UPDATE_API_TYPES=1; cargo test --manifest-path backend/Cargo.toml --test api_types; Remove-Item Env:UPDATE_API_TYPES`.
- [ ] **Step 4: Run** the tests without the env var → PASS. Inspect `api-types/ServerMessage.ts` once: a discriminated union on `type`.
- [ ] **Step 5: Ask, then commit** `feat(backend): api types with ts-rs export check`.

### Task 3: Passwords and sessions

**Files:**
- Create: `backend/src/auth/{mod.rs,password.rs,session.rs}`

**Interfaces:**
- Produces:
  - `password::hash(password: String) -> Result<String, ApiError>` (async, `spawn_blocking`, Argon2id defaults, PHC string)
  - `password::verify(password: String, hash: String) -> Result<bool, ApiError>` (async, `spawn_blocking`)
  - `password::verify_dummy(password: String)` (async; verifies against a fixed hash computed once in a `OnceLock`, so unknown usernames cost the same time)
  - `session::create(pool, user_id: i64, ttl_days: i64) -> Result<String, ApiError>` (returns raw token)
  - `session::lookup(pool, raw_token: &str) -> Result<Option<User>, ApiError>` (ignores expired)
  - `session::delete(pool, raw_token: &str)`
  - `session::prune_expired(pool, now: i64) -> Result<u64, ApiError>` (`DELETE FROM sessions WHERE expires_at <= ?`, all users; returns rows deleted). Called on every successful login (Task 4).
  - `session::AuthUser(pub User)`: axum extractor from `Authorization: Bearer`, rejection `ApiError::unauthorized()`; `session::AdminUser(pub User)`: same plus `is_admin` else `forbidden()`.
  - `fn now() -> i64` (unix seconds) in `lib.rs` or `util`; use it everywhere.
  - **Added in review (user-approved, 2026-11-08): bounded Argon2 concurrency.** A static `tokio::sync::Semaphore` in `password.rs` with 4 permits (`MAX_CONCURRENT_ARGON2 = 4`), acquired before `spawn_blocking` in `hash` and `verify` (so `verify_dummy` too) and held until the blocking work ends. Reason: each operation uses ~19 MiB, and the Task 5 rate limiter checks before verifying, so a burst of concurrent logins would all pass and could use GBs of RAM on the home PC. Test: `argon2_concurrency_is_bounded` (~12 parallel `verify` calls; peak in flight ≤ 4 and > 1, measured with a `#[cfg(test)]` in-flight counter). Optional: warm the dummy hash at startup in `main.rs`.

- [ ] **Step 1: Write failing unit tests**: `hash_then_verify_true`, `verify_wrong_password_false`, `hash_is_argon2id` (starts with `$argon2id$`), `session_roundtrip` (create → lookup returns user → delete → lookup `None`), `expired_session_is_rejected` (insert with `expires_at = now() - 1` → `None`), `token_is_stored_hashed` (raw token not found in `sessions.token_hash`; `sha256(raw)` is), `prune_expired_deletes_only_expired` (one expired + one valid session → returns 1; the valid one still looks up). Use `sqlx::SqlitePool` on a temp dir via `db::open`.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml auth::` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Ask, then commit** `feat(backend): argon2id passwords and sessions`.

### Task 4: Register (first user = admin), login, logout, me, users

**Files:**
- Modify: `backend/src/auth/mod.rs`, `backend/src/lib.rs` (routes)
- Create: `backend/src/invites.rs` (only `redeem` here; admin handlers in Task 5)
- Test: `backend/tests/auth.rs`

**Interfaces:**
- Consumes: Task 3 functions.
- Produces:
  - Routes `GET /api/setup`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/me`, `GET /api/users` (table above).
  - `invites::redeem(tx: &mut SqliteConnection, code: &str, now: i64) -> Result<(), ApiError>`: one `UPDATE invites SET uses = uses + 1 WHERE code = ? AND revoked = 0 AND expires_at > ? AND uses < max_uses`; 0 rows → `forbidden` with code `invite_invalid`.
  - Registration order: validate username/password → **hash the password (`password::hash`, `spawn_blocking`) before taking the lock**, so concurrent registrations don't queue behind each other's Argon2 → then, under `state.registration_lock`, in one transaction: count users; if 0 → admin, invite ignored; else `invite_code` required (`invite_required`) and redeemed; insert user; commit; then `hub.send(ServerMessage::UserJoined)` (hub from Task 8; until then, put a no-op `Hub` with `send` in `ws/hub.rs`).
  - Login: on success, `session::prune_expired(pool, now())` runs before `session::create` (a prune error is logged; login still succeeds).

- [ ] **Step 1: Write failing tests** in `tests/auth.rs`:
  - `first_user_becomes_admin_without_invite` (setup → `needs_first_user: true`; register → 201, `user.is_admin == true`; setup → `false`)
  - `second_user_needs_invite` (→ 403 `invite_required`)
  - `concurrent_first_registration_one_admin` (two `register` calls via `tokio::join!` with different names, no invite: exactly one 201 admin, the other 403 `invite_required`)
  - `username_rules` (`"ab"` → `invalid_username`; `"Todos"` → `reserved_username`; `"joão"` → `invalid_username`; duplicate `"Ana"` after `"ana"` → 409 `username_taken`)
  - `password_rules` (7 chars → `invalid_password`; 129 chars → `invalid_password`)
  - `login_ok_and_me` (login → token; `GET /api/me` with Bearer → same user)
  - `login_wrong_password_401` and `login_unknown_user_401` (both `invalid_credentials`, same body)
  - `logout_invalidates_token` (logout → 204; `GET /api/me` → 401)
  - `login_prunes_expired_sessions` (insert an expired session row for the user via the test's pool handle; login → that row is gone, the new session works)
  - `users_list_requires_auth` (no token → 401; with token → array with both users)
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --test auth` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Ask, then commit** `feat(backend): register, login, sessions api`.

### Task 5: Invites (admin) and login rate limiting

**Files:**
- Modify: `backend/src/invites.rs`, `backend/src/auth/mod.rs`
- Create: `backend/src/auth/rate_limit.rs`
- Test: `backend/tests/invites.rs`, `backend/tests/rate_limit.rs`

**Interfaces:**
- Produces:
  - Routes `POST/GET /api/invites`, `DELETE /api/invites/{code}` (admin). Defaults: `max_uses = 1`, `expires_in_hours = auth.invite_default_hours`. Out of range → 400 `invalid_invite_params`.
  - `rate_limit::Limiter::new(window: Duration, max_per_ip: u32, max_per_account: u32)`; `check(&self, ip: IpAddr, account: Option<&str>) -> Result<(), Duration>` (Err = retry after); `record_failure(&self, ip, account: Option<&str>)`; `record_success(&self, account: &str)` (clears that account's counter). Fixed window per key, `std::sync::Mutex<HashMap>`; entries older than the window are pruned on access. Account keys lowercased.
  - `client_ip(headers: &HeaderMap, peer: SocketAddr, trust_forwarded_for: bool) -> IpAddr`: when trusted and `X-Forwarded-For` parses, use its **last** comma-separated entry; else `peer.ip()`. (Requires serving with `into_make_service_with_connect_info::<SocketAddr>()`.)
  - Login: check before verifying (→ 429 `rate_limited` with `Retry-After` seconds); failure → `record_failure(ip, Some(username))`. Register: failed invite redemption → `record_failure(ip, None)`; checked before redeeming.

- [ ] **Step 1: Write failing tests**:
  - `invites.rs`: `admin_creates_invite_member_cannot` (member → 403), `invite_code_format` (10 chars from the alphabet), `invite_single_use` (two registrations with the same code: second → 403 `invite_invalid`), `concurrent_redeem_last_use` (`max_uses = 1`, two parallel registrations → exactly one 201), `expired_invite_rejected` (insert row with `expires_at` in the past via the test's pool handle), `revoked_invite_rejected`, `list_shows_only_usable`.
  - `rate_limit.rs` (config `max_failures_per_account = 3`, `max_failures_per_ip = 5`): `account_locked_after_failures` (3 wrong → 4th, even with the right password, → 429 with `Retry-After`), `success_resets_account_counter` (2 wrong, 1 right, 2 wrong → still 401 not 429), `per_ip_limit_uses_forwarded_for` (5 failures for different usernames with `X-Forwarded-For: 100.1.1.1` → 6th from that IP 429; same request with `X-Forwarded-For: 100.2.2.2` → 401), `forwarded_for_ignored_when_untrusted` (`trust_forwarded_for = false`: the 6th failure is 429 whatever the header says), `invite_guessing_counts` (5 registrations with bad codes from one IP → 6th 429). Unit test in `rate_limit.rs`: `window_expiry` with a 50 ms window.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --test invites --test rate_limit` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the full suite → PASS.
- [ ] **Step 5: Ask, then commit** `feat(backend): invites and login rate limiting`.

### Task 6a: Channels, MediaServer trait, fake, voice-token route

**Files:**
- Create: `backend/src/channels.rs`, `backend/src/media/fake.rs`
- Modify: `backend/src/media/mod.rs`
- Test: `backend/tests/channels.rs`, `backend/tests/voice_token.rs`

**Interfaces:**
- Produces:
  - ```rust
    pub struct ParticipantInfo { pub identity: String, pub sid: String, pub screen_sharing: bool }
    pub struct TokenRequest { pub identity: String, pub name: String, pub room: String }
    #[async_trait::async_trait] // or native async-fn-in-trait + boxed futures; must be dyn-compatible
    pub trait MediaServer: Send + Sync {
        fn public_url(&self) -> &str;
        fn issue_token(&self, req: &TokenRequest) -> anyhow::Result<String>;
        async fn list_rooms(&self) -> anyhow::Result<Vec<String>>;                 // active room names
        async fn list_participants(&self, room: &str) -> anyhow::Result<Vec<ParticipantInfo>>;
        async fn delete_room(&self, room: &str) -> anyhow::Result<()>;
        fn verify_webhook(&self, body: &str, auth_header: &str) -> anyhow::Result<WebhookEvent>;
    }
    pub fn room_name(channel_id: i64) -> String;          // "voice-{id}"
    pub fn channel_id_from_room(room: &str) -> Option<i64>;
    pub enum WebhookEvent {                                // our own type, not the proto
        // `sid` = LiveKit participant sid (`ParticipantInfo.sid`, "PA_..."): one per connection.
        ParticipantJoined { room: String, identity: String, sid: String },
        ParticipantLeft { room: String, identity: String, sid: String },          // also connection_aborted
        TrackPublished { room: String, identity: String, sid: String, screen_share: bool },
        TrackUnpublished { room: String, identity: String, sid: String, screen_share: bool },
        RoomFinished { room: String },
        Other,
    }
    ```
    If `async_trait` is needed it is a new crate → include it in the Step 1 approval of Task 1 (listed there as conditional).
    `screen_share` = track source is `SCREEN_SHARE` (video; `SCREEN_SHARE_AUDIO` does not count). `ParticipantInfo.screen_sharing` = any published track with that source.
  - **`FakeMediaServer` — decided: always compiled.** `pub mod fake` in `media/mod.rs` with `#[doc(hidden)]`; no `test-util` feature and no self-dev-dependency. Integration tests use `backend::media::fake::FakeMediaServer` directly. Cost: a few hundred lines of test helper in the release binary, unused at runtime after Task 6b. It is never constructed by `main.rs` after Task 6b. Contents: in-memory `rooms: Mutex<HashMap<String, Vec<ParticipantInfo>>>`, `set_room(room, participants)`, `set_fail_list(bool)` (makes `list_rooms`/`list_participants` return `Err`), `pause_list_participants() -> ListPause` (the next `list_participants` call signals `ListPause::started` and waits for `ListPause::release()`, both `tokio::sync::Notify`; used by Task 7's generation test), `deleted_rooms()`, `issued_tokens()` (records `TokenRequest`), `issue_token` returns `"fake.<identity>.<room>"`, `verify_webhook` accepts `auth_header == "valid"` and parses a tiny test JSON (`{"event": "...", "room": "...", "identity": "...", "sid": "...", "screen_share": bool}`), else `Err`.
  - `channels::list(pool) -> Vec<Channel>`, `channels::get(pool, id) -> Option<Channel>`; routes from the HTTP table; create appends `position = max + 1`; every mutation sends the matching `ServerMessage::Channel*` to the hub; voice delete also calls `media.delete_room(room_name(id))` (failure logged, not returned — the channel is gone anyway). Task 7 adds the `presence.remove_channel(id)` call here.
  - `POST /api/channels/{id}/voice-token` → `VoiceToken { url: media.public_url(), token, room }`.

- [ ] **Step 1: Write failing tests**:
  - `channels.rs`: `admin_crud` (create voice "Geral" → 201 with position 1; rename → "Jogos"; list ordered; delete → 204; list empty), `member_cannot_mutate` (403 on POST/PATCH/DELETE; GET ok), `name_rules` (`"   "` → 400 `invalid_name`; 41 chars → 400; `"a\u{0007}"` → 400), `delete_voice_deletes_room` (fake `deleted_rooms()` == `["voice-<id>"]`), `unknown_channel_404`, `channel_ids_not_reused` (create → delete → create: the new id > the deleted id; checks `AUTOINCREMENT`).
  - `voice_token.rs`: `member_gets_token_for_voice_channel` (fake `issued_tokens()` == one `TokenRequest { identity: "<user id>", name: "<username>", room: "voice-<id>" }`; response `url` == config `public_url`), `text_channel_token_rejected` (400 `not_voice_channel`), `token_requires_auth` (401), `missing_channel_404`.
  - Unit in `media/mod.rs`: `room_name_roundtrip` (`channel_id_from_room("voice-12") == Some(12)`; `"voice-x"`, `"other-1"`, `"voice-"` → `None`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `main.rs` keeps the `FakeMediaServer` + `warn!` from Task 1 until 6b.
- [ ] **Step 4: Run** the full suite → PASS; clippy clean.
- [ ] **Step 5: Ask, then commit** `feat(backend): channels, media trait and voice-token route`.

### Task 6b: LiveKitMedia (real implementation)

**Files:**
- Create: `backend/src/media/livekit.rs`
- Modify: `backend/src/media/mod.rs` (`pub mod livekit`), `backend/src/main.rs` (build `LiveKitMedia` from config instead of the fake; remove the `warn!`)

**Interfaces:**
- Produces:
  - `LiveKitMedia::new(cfg: &LiveKitConfig) -> anyhow::Result<Self>` — the only file that imports `livekit_api`. Token: `livekit_api::access_token::AccessToken` with the grants in Global Constraints. Webhooks: `livekit_api::webhooks::WebhookReceiver::new(TokenVerifier::with_api_key(key, secret)).receive(body, auth)` (0.10.1 signature: `receive(&self, body: &str, auth_token: &str) -> Result<proto::WebhookEvent, WebhookError>`), mapped to our `WebhookEvent` with `participant.sid` → `sid`. RoomService via `services::room::RoomClient::with_api_key(api_url, key, secret)`; `list_participants` maps `proto::ParticipantInfo.sid` → `ParticipantInfo.sid`. **First step of the implementation: read the livekit-api 0.10.1 docs/source for the exact names of `AccessToken`/`VideoGrants`/`RoomClient` methods and of `can_publish_sources` (string vs enum) and note them in a comment; the 0.10 crate split token code into `livekit-token` 0.4.0.**

- [ ] **Step 1: Write failing unit tests** in `media/livekit.rs`: `token_grants` — issue a token with a test key/secret, decode it with livekit's `TokenVerifier` and assert identity, name, room, `room_join`, `can_publish_data == false`, sources == `["microphone","screen_share","screen_share_audio"]`, `exp - nbf` (or `exp - iat`) == `token_ttl_secs`. `webhook_rejects_bad_signature` — a body with an `Authorization` token signed by a different secret → `Err`; `webhook_accepts_signed_body` — build the header as LiveKit does (token whose `sha256` claim = base64(sha256(body))), with a `participant_joined` body → `ParticipantJoined` with the body's `participant.sid`; if the token builder in 0.10 lacks a sha256 setter, use the crate's own test helper or skip this one case and cover it in Task 10 — note which in the test file.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml media::livekit` → FAIL.
- [ ] **Step 3: Implement**, and switch `main.rs` to `LiveKitMedia`.
- [ ] **Step 4: Run** the full suite → PASS; clippy clean; Task 1's manual `/health` check still works (LiveKit not needed to start: `LiveKitMedia::new` must not connect; the reconcile loop from Task 7 only logs errors while LiveKit is down).
- [ ] **Step 5: Ask, then commit** `feat(backend): livekit media implementation`.

### Task 7: Presence (webhooks + reconcile)

**Files:**
- Create: `backend/src/presence.rs`, `backend/src/webhook.rs`, `backend/src/reconcile.rs`
- Modify: `backend/src/channels.rs` (call `presence.remove_channel` on delete), `backend/src/main.rs` (spawn reconcile loop)
- Test: unit tests in `presence.rs`, `backend/tests/webhook.rs`

**Interfaces:**
- Produces:
  - `presence::Presence` (pure, no I/O; wrapped as `Arc<std::sync::Mutex<Presence>>` in state):
    - `apply(&mut self, ev: &WebhookEvent) -> Vec<PresenceChange>`
    - `replace_channel(&mut self, channel_id: i64, participants: &[(i64 /*user*/, String /*sid*/, bool /*sharing*/)]) -> Vec<PresenceChange>` — set-diff against current state
    - `replace_channel_if(&mut self, channel_id: i64, expected_gen: u64, participants: &[(i64, String, bool)]) -> Option<Vec<PresenceChange>>` — `None` (nothing applied) if `generation(channel_id) != expected_gen` (used by reconcile)
    - `generation(&self, channel_id: i64) -> u64`
    - `remove_channel(&mut self, channel_id: i64) -> Vec<PresenceChange>`
    - `snapshot(&self) -> Vec<VoiceChannelPresence>` (sorted by channel id, then user id)
    - `enum PresenceChange { Joined { channel_id, user_id }, Left { channel_id, user_id }, ShareStarted { channel_id, user_id }, ShareStopped { channel_id, user_id } }`
    - State: `BTreeMap<i64 /*channel*/, BTreeMap<i64 /*user*/, Member { sid: String, screen_sharing: bool }>>`, plus `departed: DepartedSids` and the generation counters. Identities that don't parse as `i64` and rooms not matching `voice-<id>` are ignored (no generation bump).
    - **Participant sid rules.** LiveKit gives every connection a new sid; a rejoin under the same identity has a new sid.
      - `departed`: sids that have left (a `HashSet<String>` + `VecDeque<String>` for order), **bounded** to `DEPARTED_SIDS_CAP = 1024`; past the cap the oldest is forgotten.
      - `ParticipantJoined(sid)`: sid in `departed` → ignored (late joined after left). User absent → insert, `Joined`. Present with the same sid → no change. Present with a different sid (new connection replaced the old one) → old sid goes to `departed`, store the new sid; if the user was sharing, `screen_sharing = false` and emit `ShareStopped` (the new connection hasn't published yet). No `Joined` (the user never left).
      - `ParticipantLeft(sid)`: user present and `sid == current` → remove; emit `ShareStopped` first if sharing, then `Left`; sid → `departed`. Otherwise (different sid, i.e. stale left after rejoin, or absent user, i.e. left before joined) → no change, and sid → `departed` so a late `Joined`/track event for it is ignored.
      - `TrackPublished/TrackUnpublished(sid, screen_share)`: sid in `departed` → ignored. User absent, or present with a different sid → first handled as `ParticipantJoined(sid)` (rules above), then applied. `screen_share` toggles `screen_sharing` with `ShareStarted`/`ShareStopped` only when the value changes; non-screen tracks change nothing else.
      - `RoomFinished`: everyone in the channel leaves (`ShareStopped` before `Left` for sharers); their sids → `departed`.
      - `replace_channel` (reconcile = LiveKit's list is the truth): users not listed → `Left` (after `ShareStopped`), sid → `departed`; listed and absent → `Joined` (+ `ShareStarted` if sharing); listed with a different sid → old sid → `departed`, store new sid; share differences → `ShareStarted`/`ShareStopped`. A listed sid is removed from `departed`.
    - **Generation:** a global `seq: u64` and `last_change: BTreeMap<i64, u64>`. Every `apply` of an event for a valid voice room (even one that produces no change), every `replace_channel(_if)` that is applied and every `remove_channel` sets `seq += 1; last_change[channel] = seq`. `generation(ch)` = `last_change[ch]` or 0. Because `seq` is global and only grows, a value is never reused, even after `remove_channel`.
  - `presence::changes_to_events(changes: &[PresenceChange]) -> Vec<ServerMessage>` — **pure, no DB lookup**: `Joined` → `VoiceJoined { channel_id, user_id }`, etc.
  - **Event order:** `AppState::update_presence(&self, f: impl FnOnce(&mut Presence) -> Vec<PresenceChange>)` locks the presence mutex, runs `f`, then calls `hub.send` for each event from `changes_to_events` **while still holding the lock**, then unlocks. No `.await` while the lock is held (std mutex; `hub.send` is the sync `broadcast::Sender::send`). So the hub order matches the order in which presence changed, for webhooks and reconcile alike. Every presence mutation (webhook, reconcile, channel delete) goes through `update_presence`. **Static guarantee:** `clippy::await_holding_lock` (in `clippy::suspicious`, warn by default) flags any `.await` while a `std::sync::MutexGuard` is alive; with `cargo clippy ... -- -D warnings` (run in every task) it becomes an error, so "no `.await` under the presence lock" is checked at compile time. This complements `events_preserve_presence_order` (Task 8), which is probabilistic. Do not `#[allow]` this lint anywhere.
  - `POST /livekit/webhook`: read raw body as `String`; take the `Authorization` header and strip an optional `Bearer ` prefix (added in Task 6b review: LiveKit sends the raw JWT, and the strip is defensive); `media.verify_webhook(&body, auth_header)` → `401 invalid_signature` on error; `state.update_presence(|p| p.apply(&ev))`; `200`.
  - `reconcile::run_once(state: &AppState) -> anyhow::Result<()>`:
    1. `channels::list` (DB, before taking any lock) → voice channel ids.
    2. Lock presence, read `generation(id)` for each, unlock.
    3. `list_rooms()`. On error → log, change nothing.
    4. For each voice channel: if its room is active, `list_participants` (on error → log, leave that channel unchanged: a LiveKit outage must not wipe presence); else participants = `[]`. Then `state.update_presence(|p| p.replace_channel_if(id, gen, &parts).unwrap_or_default())`; on `None` log at debug "channel changed during fetch, skipped" (the next tick corrects it).
    5. **Orphan rooms (added in Task 6a review, user decision 2026-11-08):** every active room from step 3 named `voice-<id>` (per `channel_id_from_room`) whose id is not a voice channel in the DB list from step 1 gets `media.delete_room(room)`, logged at info (`"deleting orphan room"`, with the room name). A delete error is only logged; it doesn't fail `run_once` or the other rooms. Reason: a token issued before the channel was deleted is valid for `token_ttl_secs` (10 min) and recreates the room. Reconcile only walks DB channels, so it would never see that room. Rooms not matching `voice-<id>` are left alone.
  - `reconcile::spawn(state: AppState)`: runs `run_once` at startup and every `livekit.reconcile_interval_secs` (tokio `interval`, `MissedTickBehavior::Delay`). The spec says "periodically (e.g. every 30 s while a room is active)"; one `ListRooms` call per tick for 3–5 users is cheap, so it always runs.

- [ ] **Step 1: Write failing unit tests** in `presence.rs`: `join_then_leave`, `duplicate_and_out_of_order_webhooks` (left sid A before joined sid A → no change both times, because A is now departed; joined sid B twice → one `Joined`), `stale_left_after_rejoin_ignored` (joined sid A, joined sid B, left sid A → user still present with sid B, no `Left`), `late_joined_after_left_ignored` (joined A, left A, joined A → absent, the third event yields no change), `rejoin_while_sharing_stops_share` (joined A, share on A, joined B → `[ShareStopped]`, still present), `departed_sids_are_bounded` (after `DEPARTED_SIDS_CAP + 1` departures the first sid is forgotten: a `Joined` with it is applied again), `share_start_stop`, `share_without_join_implies_join`, `track_from_departed_sid_ignored`, `leave_while_sharing_stops_share_first`, `room_finished_clears_channel`, `reconcile_removes_ghost` (state has user 7 in channel 1; `replace_channel(1, &[])` → `[Left{1,7}]`), `reconcile_adds_missing_and_updates_share`, `replace_channel_if_stale_generation_skipped` (read gen; `apply` a webhook for that channel; `replace_channel_if` with the old gen → `None`, state = webhook result), `generation_not_reused_after_remove` (gen after `remove_channel` + new events > any earlier value), `foreign_identity_ignored` (`"egress-abc"`), `foreign_room_ignored` (`"test"`).
- [ ] **Step 2: Write failing integration tests** in `tests/webhook.rs` (fake media): `bad_signature_401`, `joined_webhook_updates_snapshot` (after a valid webhook, `TestApp::presence_snapshot()` — reads `state.presence` directly — contains the user; `TestApp` keeps a clone of `AppState` for this), `reconcile_with_fake_rooms` (`fake.set_room("voice-1", [{identity:"<id>", sid:"PA_a", screen_sharing: true}])`, `run_once` → snapshot shows the user sharing; `fake.set_room("voice-1", [])`, `run_once` → empty), `reconcile_keeps_state_on_list_error` (fake set to fail → snapshot unchanged), `reconcile_skips_channel_changed_during_fetch` (room `voice-1` active with no participants in the fake; `pause_list_participants()`; spawn `run_once`; wait for `started`; post a signed `participant_joined` webhook for user U in `voice-1`; `release()`; `run_once` returns → snapshot still has U, although the fake listed nobody; a second `run_once` without the pause → U removed, as LiveKit is the truth), `reconcile_deletes_orphan_rooms` (fake active rooms `voice-<existing voice id>`, `voice-999` (no such channel) and `other-room`; `run_once` → `deleted_rooms()` == `["voice-999"]`; with `delete_room` set to fail, `run_once` still returns `Ok` and the existing channel is still reconciled).
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement. Step 5: Run** the full suite → PASS.
- [ ] **Step 6: Ask, then commit** `feat(backend): voice presence from webhooks and reconcile`.

### Task 8: WebSocket hub, handshake, events

**Files:**
- Create/replace: `backend/src/ws/{mod.rs,hub.rs}`
- Test: `backend/tests/ws.rs`

**Interfaces:**
- Consumes: `session::lookup`, `channels::list`, users list, `presence.snapshot()`, `config.screen_share` → `ShareSettings`.
- Produces:
  - `hub::Hub::new(capacity: usize)` (tokio `broadcast`, capacity 256); `send(&self, msg: ServerMessage)`; `subscribe(&self) -> broadcast::Receiver<ServerMessage>`.
  - `GET /ws` per the WebSocket protocol section. Order matters: **subscribe to the hub before building the snapshot**, so no event between snapshot and subscribe is lost (duplicates are harmless because clients apply events idempotently by id).
  - **Send side behind a small trait (generic, no `dyn`, no new crate for the trait):**
    ```rust
    pub trait WsSink: Send {
        fn send(&mut self, msg: Message) -> impl Future<Output = Result<(), WsSendError>> + Send;
    }
    ```
    (`Message` = `axum::extract::ws::Message`; native `impl Future` in trait, Rust 1.75+, with an explicit `Send` bound so the loop can run in a spawned task.) Implementations: `SplitSink<WebSocket, Message>` (the send half of axum's socket, via `SinkExt::send`) in `ws/mod.rs`; `FakeSink` in the test module of `ws/mod.rs` (records sent messages; mode `Gate` blocks every `send` until `release()`, signalling `started` when the first blocked send begins; mode `NeverReady` awaits `std::future::pending()`).
    **Dependency note:** axum 0.8.9's `WebSocket` has no `split()` of its own; splitting needs `futures_util::StreamExt::split` / `SinkExt`. `futures-util` 0.3.34 is already in the tree (axum depends on it), but declaring it in `Cargo.toml` (features `sink`, `alloc`) is a **new direct dependency not in the approved table → ask the user at the start of Task 8, Step 3.** If refused, the fallback is not to split: the loop owns the whole socket and the trait becomes `WsConn { send, recv }`, with the fake implementing both; same tests.
  - Per-client loop: `pub(crate) async fn client_loop<S: WsSink>(sink: S, hub_rx: broadcast::Receiver<ServerMessage>, incoming: mpsc::Receiver<Message>, cfg: LoopConfig) -> LoopExit`. A reader task owns the socket's receive half and forwards every frame into `incoming` (it ends when the socket closes). `LoopConfig { ping_interval, idle_timeout, send_timeout }` comes from config (20 s, 60 s, `ws_send_timeout_ms`). `enum LoopExit { Resync, SendTimeout, Idle, ClientClosed, SendError, HubClosed }` (for logging and tests). `tokio::select!` over `hub_rx.recv()`, `incoming.recv()`, ping tick and idle deadline (60 s since the last frame in `incoming`). `RecvError::Lagged` → send close 4003, return `Resync`. Client text frames after hello are ignored in v1 (log at debug).
  - **Send timeout:** every send in the loop (events, pings, close frames) goes through one helper: `tokio::time::timeout(cfg.send_timeout, sink.send(msg))`. On timeout → log at info `"ws send timed out, dropping client"` and return `SendTimeout` (the sink is dropped without a close frame, since it isn't writable). So a blocked send can't keep the 60 s idle deadline from firing. The hello reply before the loop uses the same helper.
  - Closing on logout is not required in v1 (the token is checked only at hello).

- [ ] **Step 1: Write failing tests** in `tests/ws.rs` (tokio-tungstenite; helper `TestApp::ws_hello(token, api_version) -> (stream, ServerMessage)`):
  - `hello_ok_contains_snapshot` (channels, users, `voice` from fake reconcile, `share` equals config values — use non-default config `codec = "av1"`, `default_fps = 60` to prove it is read from config)
  - `version_mismatch_closes` (`api_version: 2` → `version_mismatch {server_min:1, server_max:1}` then close code 4000)
  - `bad_token_closes` (→ `unauthorized`, close 4001)
  - `no_hello_times_out` (with hello timeout overridable in test config, e.g. 200 ms → close 4002)
  - `events_are_broadcast` (two clients; admin creates a channel → both get `channel_created`; a signed fake webhook → both get `voice_joined {channel_id, user_id}`)
  - `events_preserve_presence_order` (one client connected, `hello_ok.voice` empty; fire ~50 signed webhooks **concurrently** (`tokio::task::JoinSet` of reqwest calls; no new crate) mixing join/leave/share/unshare/rejoin-with-new-sid for 5 users in 2 voice channels, plus 2 concurrent `reconcile::run_once` calls with the fake listing some of them; after all complete, read events until none arrive for 300 ms. Replay them in order on the empty snapshot with a strict model that **fails** on an impossible transition (`voice_joined` for a present user, `voice_left` for an absent one, `screen_share_started` for an absent or already-sharing user, `screen_share_stopped` for a non-sharer). The replayed state must equal `TestApp::presence_snapshot()`)
  - `slow_client_does_not_block_others` (integration: client A completes hello and then never reads; client B reads normally; send 20 events (e.g. create 20 channels); B receives all 20 in order; the test doesn't assert anything about A)
- [ ] **Step 1b: Write failing loop unit tests** in `ws/mod.rs` (`#[cfg(test)]`, with `FakeSink`, a `Hub::new(4)`, and an `mpsc` for `incoming` whose sender the test keeps alive; `ping_interval`/`idle_timeout` set long, e.g. 1 h, so they don't fire; each test wrapped in `tokio::time::timeout(5 s)` so a hang fails instead of blocking):
  - `lagging_client_is_closed_for_resync` (sink `Gate`, `send_timeout` 5 s; spawn `client_loop`; send 1 event and wait for the sink's `started`; send 19 more (the hub has capacity 4, so the receiver lags); `release()`; the loop must send a close frame with code 4003 as its last message and return `LoopExit::Resync`)
  - `send_timeout_drops_client` (sink `NeverReady`, `send_timeout` 100 ms; send 1 event; the loop returns `LoopExit::SendTimeout` well within the 5 s guard)
- [ ] **Step 2: Run** → FAIL. **Step 3: Ask about `futures-util` (dependency note above), then implement.** (Move the hello timeout, hub capacity and send timeout into `ServerConfig` as `ws_hello_timeout_ms = 10000`, `ws_hub_capacity = 256` and `ws_send_timeout_ms = 10000`; add them to `config.example.toml`.) **Step 4: Run** the full suite → PASS.
- [ ] **Step 5: Ask, then commit** `feat(backend): websocket handshake and live events`.

### Task 9: Final checks and README

**Files:**
- Create: `backend/README.md` (run, config keys, PENDING-SPIKE list, how to regenerate `api-types`)
- Create: `deploy/livekit/livekit.yaml`

- [ ] **Step 1:** Write `deploy/livekit/livekit.yaml` from the spec's Hosting section: `port: 7880`, `bind_addresses: [127.0.0.1]`, `rtc.tcp_port: 7881`, `rtc.udp_port: 7882`, `rtc.use_external_ip: false`, `rtc.ips.includes: [100.64.0.0/10, fd7a:115c:a1e0::/48]` (node IP passed at start, as in the spec), plus
  ```yaml
  webhook:
    api_key: devkey
    urls:
      - http://127.0.0.1:3100/livekit/webhook
  ```
  Keys via `LIVEKIT_KEYS` env, never in the file. **Not started in this task.**
- [ ] **Step 2:** Run and show output: `cargo fmt --manifest-path backend/Cargo.toml --check`, `cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings`, `cargo test --manifest-path backend/Cargo.toml`, `cargo build --release --manifest-path backend/Cargo.toml`, `Select-String -Path backend\src\*.rs,backend\src\*\*.rs,backend\config.example.toml -Pattern PENDING-SPIKE` (expected: `config.rs`, `api.rs`, `config.example.toml`).
- [ ] **Step 3:** Record release binary size and idle RSS (start with a local config, wait 10 s, `(Get-Process backend).WorkingSet64 / 1MB`). For the record only, no target in the spec for the server.
- [ ] **Step 4:** Ask, then commit `docs(backend): readme and product livekit config`.
- [ ] **Step 5:** Do not edit the roadmap. Tell the user the proposed change for row 2's status ("implemented; E2E pending spike handover").

### Task 10 (GATED): End-to-end against the real LiveKit

**Files:** Create `backend/scripts/e2e.ps1`, `backend/examples/ws-watch.rs` (connects, sends hello, prints every `ServerMessage`).

**Gate: run only after the user confirms the plan-1 spike session is finished** and that the spike's LiveKit and token server may be stopped and `tailscale serve` 443 repointed. Ask before every step that changes a running service.

- [x] **Step 1:** Stop the spike's LiveKit; start LiveKit with `deploy/livekit/livekit.yaml` (same binary, used read-only, by full path: `spikes/media-path/livekit/bin/livekit-server.exe`; `--node-ip (tailscale ip -4 | Select-Object -First 1).Trim()`, since `tailscale ip -4` can return more than one line; `LIVEKIT_KEYS` with the backend's key/secret). Start the backend with a config whose `public_url = wss://host.tailnet.ts.net:8443`. **Run exactly one backend against this LiveKit** (added in the final review): reconcile deletes `voice-<id>` rooms its own DB doesn't know, so two backends with different DBs would delete each other's rooms. Register the admin right after Step 2, before telling friends (setup/first register are open on the tailnet once 443 points at the backend).
  - **Result (2026-11-08):**
    - **Spike LiveKit stopped:** PID 30828, after checking its command line.
    - **New LiveKit:** PID 19200 with `--config deploy/livekit/livekit.yaml --node-ip 100.64.0.10`.
      - Same binary, by full path in the main checkout, because the firewall rules point there.
      - Listens on `127.0.0.1:7880`, `[::]:7881`, and UDP 7882 on `100.64.0.10` and `fd7a:115c:a1e0::384a:ac17`.
      - Firewall rules unchanged: TCP 7881 and UDP 7882, interface `Tailscale`.
      - Its only ERROR is `CPU monitoring unsupported on current platform`, from the Windows build.
    - **New key pair:** the spike's secret was exposed in a tool output, so the user decided to rotate it.
      - Generated a 44-character secret from the system RNG, never printed.
      - It lives in the git-ignored `backend/livekit.local.ps1` (`LIVEKIT_KEYS`) and `backend/config.e2e.local.toml`.
      - The spike's `secrets.local.ps1` was not touched.
    - **Backend:** `backend/config.e2e.local.toml`, with a throwaway database at `backend/data/e2e`.
- [x] **Step 2:** Ask, then `tailscale serve --bg --https=443 http://127.0.0.1:3100` (8443 → 7880 unchanged). Check `https://host.tailnet.ts.net/health` → `ok`.
  - **Result:** `serve status` shows `/ proxy http://127.0.0.1:3100` on 443 and `/ proxy http://127.0.0.1:7880` on 8443. Through serve, `/health` returns `ok` and 8443 returns 200.
- [x] **Step 3: X-Forwarded-For through serve:** log the header for one request (temporary `RUST_LOG=backend=debug` line in the rate-limit path). Expected: the caller's 100.x address as the last entry. If serve doesn't send it, set `trust_forwarded_for = false` and record in the spec that per-IP limiting is ineffective at home (per-account limit still works).
  - **Result (2026-11-08):** via serve, `client_ip xff=["100.64.0.10"] peer=127.0.0.1:54602`; direct, `xff=[] peer=127.0.0.1:54609`. Serve sends the caller's 100.x address, so `trust_forwarded_for = true` stays. The temporary log line was removed. **Uncertainty:** tested only from the host itself; a friend's request (another tailnet machine) was not tested and is left to observe in real use.
- [x] **Step 4:** With a small script (`backend/scripts/e2e.ps1`: register admin, create voice channel, get a token; **it prints the LiveKit URL and the token ready to paste**) and a LiveKit client, join the room → backend log shows `participant_joined` webhook with a valid signature, and a WS client (`websocat` not assumed; use a tiny `cargo run --example ws-watch`) receives `voice_joined`. Start a screen share → `screen_share_started`. Close the client (tab/process) → `voice_left` within the LiveKit timeout, or at the latest after one reconcile interval.
  - **Client (user decision, final review 2026-11-08):** LiveKit Meet with a custom connection (URL + token from `e2e.ps1`), in Edge on the host, with two tabs (two users, so two tokens). The spike app is not usable: it joins a fixed room `test` and fetches tokens from `/token`, which the backend doesn't have, and presence ignores that room and non-numeric identities.
  - **Plan B:** a minimal HTML page in `backend/examples/` using `livekit-client` from a CDN, served on localhost, that takes URL + token and can publish mic + screen share. Ask before writing it.
  - In the backend log, look for both `webhook decoded leniently` (protocol skew, see below) and `rejected livekit webhook` (a 401: wrong key/secret, clock skew, or a body sha256 mismatch). **Also (added in Task 6b review):** confirm in the backend log that every webhook type the real LiveKit 1.13.11 sends (participant joined, left, track published/unpublished, room_finished) was accepted with 200 and none went through the lenient path (no `webhook decoded leniently` warn). If one did, record which event and which field (the serde error in the warn) caused it.
  - **Result (2026-11-08):**
    - **Setup:** LiveKit Meet (custom connection) in two Edge tabs, `e2e-admin` (user 1) and `e2e-member` (user 2), room `voice-1`.
    - **Webhooks:**
      - LiveKit sent 9 webhooks with no delivery failure.
      - The backend logged no `webhook decoded leniently` and no `rejected livekit webhook`.
      - Events: `room_started` (not in the list above), `participant_joined` ×2, `track_published` ×3 (mic, screen-share audio, screen-share video), `track_unpublished` ×2, `participant_left`.
      - Acceptance was inferred: LiveKit logs delivery failures and logged none, and each webhook produced its WS event. So, after the E2E, the handler now logs `debug!(?event, "accepted livekit webhook")`.
    - **Timings:** each "action" time is LiveKit's own log line, because the user's clock was 4 minutes ahead of the host.

      | Action (LiveKit log) | Webhook sent | ws-watch | Δ |
      |---|---|---|---|
      | admin "participant active" 20:42:34.777 | participant_joined 20:42:34.777 | voice_joined u1 20:42:34.778 | 1 ms |
      | member "participant active" 20:42:37.766 | participant_joined 20:42:37.767 | voice_joined u2 20:42:37.767 | 1 ms |
      | share video published 20:42:55.176 | track_published 20:42:55.178 | screen_share_started 20:42:55.178 | 2 ms |
      | share stopped | 2× track_unpublished 20:43:08.305 / .307 | screen_share_stopped 20:43:08.305 | ~0 ms |
      | member tab closed: "participant closing" `CLIENT_REQUEST_LEAVE` 20:43:12.701 | participant_left 20:43:12.704 | voice_left u2 20:43:12.704 | 3 ms |

    - **Drop without leave (ghost-user case):** the user ended the admin tab's process from Edge's task manager, which sends no leave.
      - LiveKit detected it at 20:49:41.011 (`participant closing`, `PEER_CONNECTION_DISCONNECTED`).
      - `track_unpublished` and `participant_left` followed at 20:49:41.012. The webhook cleared the presence before the next reconcile (20:49:43.166).
      - `room_finished` (`IDLE_TIMEOUT`) came at 20:50:01.893, 20.9 s after the room emptied.
      - A new WS client got `hello_ok.voice = []`.
      - **Limitations:**
        - The delay between ending the process and detection is only approximate: seconds, from the user's note (about 20:50 once their clock is corrected by 4 minutes, no seconds).
        - The `voice_left` line was not captured by ws-watch, because the logging ws-watch had died in the Step 5 restart. The hub broadcast itself is covered by `events_are_broadcast`.
        - A real network drop, where the connections are not closed at once, depends on LiveKit's timeout. That is left to observe in real use.
- [x] **Step 5:** Restart the backend while someone is in the room → after startup reconcile, `hello_ok.voice` shows them (no webhook needed).
  - **Result (2026-11-08):** backend stopped at 20:45:33.953 with the admin in `voice-1`, and listening again at 20:45:43.066.
    - Startup reconcile: `ListRooms 200` and `ListParticipants 200` at 20:45:43.068.
    - `hello_ok.voice = [{"channel_id":1,"participants":[{"user_id":1,"screen_sharing":false}]}]`.
    - `/health` through serve returns `ok`.
- [x] **Step 6:** Record results in this plan (checkbox notes); propose the roadmap change to the user (do not edit it); ask, then commit. ~~In the same commit: replace the README's PENDING-SPIKE file:line references with "search for `PENDING-SPIKE`".~~ Superseded (2026-11-08): the PENDING-SPIKE markers were resolved before Task 10 (see the note below), and the README section was replaced by "Screen-share values".
  - **Result (2026-11-08):** results recorded above.
    - Proposed roadmap change for row 2 (the user applies it): "implemented; E2E passed against LiveKit 1.13.11 (2026-11-08)".
    - The commit also adds `.gitattributes` (`api-types/** text eol=lf`, so regenerating the types leaves no line-ending noise).
    - The README gains "Local stack (LiveKit + backend)".
    - After the commit, the backend and LiveKit were stopped. `tailscale serve` stays at 443 → 3100 and 8443 → 7880, and the `.local` files and `backend/data/e2e` are kept for plan 3.
- **PENDING-SPIKE resolved before Task 10 (user decision, 2026-11-08, from `docs/plans/2026-11-07-plan-1-spike-results.md` "Task 6"):** the screen-share codec defaults to `av1` (libaom), with `h264` (OpenH264) as the configurable alternative. The game measurement was not run, so fps/resolution/bitrate stay as config starting points to tune from real use. The `PENDING-SPIKE` markers in `api.rs`, `config.rs`, `config.example.toml`, the README and the generated `api-types` are gone; the Task 9 Step 2 grep now returns nothing. Tests: `example_config_defaults_to_av1` (new), and `hello_ok_contains_snapshot` now overrides the codec to `h264` so it still proves the value is read from config.

---

## Not in this plan (by design)

- Text channels' messages, unread, mentions, uploads, link previews → plan 4 (schema already allows `kind = 'text'`).
- Removing/disabling users, password change/reset, admin promotion → not in the roadmap; ask if wanted before plan 3.
- Windows service, backups, cert-expiry warning → plan 5.
- **Proposed for the roadmap, plan 5 (user-approved text, 2026-11-08; the user applies it to the roadmap):** **LiveKit install location.** Move the LiveKit binary out of `spikes/` to a fixed location outside any checkout (e.g. `C:\voice-server\livekit\livekit-server.exe`); a service must not depend on a git working tree. `deploy/` keeps only configs and scripts. A product script (`deploy/livekit/firewall.ps1`, not the spike's `firewall.ps1` reused as is) creates the inbound rules for the new path (TCP 7881, UDP 7882), scoped both to the Tailscale interface and to `RemoteAddress` 100.64.0.0/10 and fd7a:115c:a1e0::/48; removes the old rules that point at the spike path; and checks that the only LiveKit rules left are those for the new path, with both the interface and the remote-address scope. (Seen in Task 10: the spike's current rules have `RemoteAddress Any`, scoped only by the `Tailscale` interface.)
- Mute/deafen state in the channel list: LiveKit sends no webhook for mute, so in-room clients read it from LiveKit directly (plan 3).
- Hot reload of config (restart + client reconnect covers "on config change").
- **Rule for the plan 3 client (added in Task 6a review, user decision 2026-11-08):** a `channel_updated` for an unknown channel id is ignored, not upserted. A concurrent rename and delete can arrive as `channel_deleted` → `channel_updated`, and an upsert would resurrect the deleted channel in the UI.
- **Accepted for v1 (final review, user decision 2026-11-08):**
  - **M2:** a reconcile racing a channel DELETE can briefly recreate presence for the deleted channel; the next tick's step 4b clears it, and clients ignore unknown channel ids.
  - **M7:** there is no test where only `list_participants` fails; the fake fails `list_rooms` and `list_participants` together.
  - **M8:** `/livekit/webhook` is reachable from the tailnet through serve 443. The signature protects it; unsigned attempts only add `warn` log lines.
  - **M9:** the multiple-`X-Forwarded-For`-headers path (`get_all().next_back()`) has no test.
- **Rule for the plan 3 client (added in Task 7 review, user decision 2026-11-08):** voice events (`voice_joined`, `voice_left`, `screen_share_started`, `screen_share_stopped`) for an unknown `channel_id` are ignored. A still-valid token can rejoin a deleted channel's room, so presence can briefly mention a channel the client no longer lists. Reconcile clears it (Task 7: presence channels not in the DB get a generation-guarded `remove_channel`).
