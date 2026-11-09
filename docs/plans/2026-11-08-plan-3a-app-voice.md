# Plan 3a — App + Voice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The first app the group uses instead of Discord for calls: a Tauri 2 + React desktop app (pt-BR, identity "Noite") with login/invite, voice channels with live presence, open-mic voice with a noise gate (automatic + manual with meter), mic gain, per-person volume 0–200 %, mute/deafen, device selection, readable connection errors, an admin page, and the backend's user-management additions.

**Architecture:** Backend changes stay inside the plan 2 crate (`backend/`): a migration adds `users.disabled_at`, `User` gains `disabled`, new admin routes disable/enable users, a new `user_disabled` WS event closes that user's sockets, `MediaServer` gains `remove_participant`, and the binary gets a `--reset-password` mode. The app lives in a new top-level `app/` (Vite + React + TypeScript, Tauri shell in `app/src-tauri/`). Logic that can be wrong in subtle ways lives in pure TypeScript modules with Vitest tests (state reducer, WS client, error mapping, settings, noise gate, mute/deafen); React components are thin. Voice goes mic → `GainNode` → gate `AudioWorklet` → `MediaStreamDestination` → published with livekit-client; remote audio uses `webAudioMix` so volumes above 100 % work.

**Tech Stack — new dependencies (user approval required before Task 5; nothing is installed until then):**

| Package | Exact version | Published | For | Alternative without it |
|---|---|---|---|---|
| react / react-dom | 19.3.1 | 2026-10-14 | UI (spec decision: React) | — (stack decision) |
| @types/react / @types/react-dom | 19.3.0 | 2026-09-09 | types (dev) | — |
| @vitejs/plugin-react | 6.1.2 | 2026-10-05 | JSX transform + fast refresh in Vite 8 (dev) | Vite's built-in JSX transform without fast refresh (config-only; slower dev loop) |
| vitest | 5.0.5 | 2026-10-15 | unit tests for the TDD modules (dev) | `node --test` with a TS loader (more setup, weaker watch/mocks) |
| livekit-client | 2.23.0 | 2026-10-16 | WebRTC to LiveKit | none sensible (spec decision) |
| @tauri-apps/api | 2.12.4 | (spike 1 lock) | window events, invoke | — |
| @tauri-apps/cli | 2.12.4 | (spike 1 lock) | build/dev (dev) | — |
| typescript | 6.0.3 | (spike 1 lock) | types (dev) | — |
| vite | 8.3.6 | (spike 1 lock) | bundler/dev server (dev) | — |
| Rust: tauri | 2.12.5 | (spike 1 Cargo.lock) | shell | — |
| Rust: tauri-build | 2.7.4 | (spike 1 Cargo.lock) | build script | — |

- **livekit-client 2.23.0:** the version the spike used (all spike results were measured with it) and also the current latest; no newer release to weigh.
- **Picked older than latest on purpose:** vitest 5.0.5 (5.1.0 is 6 days old), @vitejs/plugin-react 6.1.2 (6.2.x is 6 days old). TypeScript stays 6.0.3 (7.0.x is the new native compiler line, released this week).
- **Not added:** no state library (a ~40-line store over `useSyncExternalStore`), no router (screen state), no CSS framework, no Tauri plugins, no DOM testing library (UI is verified manually; logic is unit-tested), no new backend crates (`rand` already present covers the temporary password).

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` — sections "Visual identity", "Group model" → "User management", "Voice", "Voice presence", "Client behavior", "Security", "Plan 3 milestones" (a). Prototype (reference only, never copied): `spikes/ui-prototype/index.html` (palette "Noite"). API types: `api-types/`.

## Global Constraints

- Branch `plan-3/app` (from `main` @ `afdb5a3`), working tree `C:\Users\João Teixeira\Documents\www\discord-clone`. Windows + PowerShell: every command below is PowerShell.
- **Commits:** task commits on `plan-3/app` are allowed after the subagent review (user, 2026-11-08). **Ask the user before:** adding any dependency not in the table above (the table is approved); merge/push; stopping or restarting LiveKit, the backend or `tailscale serve` (they run via `deploy/start-local.ps1`, outside Claude). Tests never use the running servers (backend tests use `FakeMediaServer` and `127.0.0.1:0`; while the local backend runs, build/test with a separate `CARGO_TARGET_DIR`, see `backend/README.md`).
- Spike code (`spikes/`) is never copied; values come from the spec.
- UI text pt-BR, all strings in `app/src/copy.ts` (spec: one constants module); code, identifiers, logs, commits in English.
- Backend rules from plan 2: errors are always `{"code": "..."}`; JSON bodies use `ApiJson<T>`; every read-then-write transaction uses `BEGIN IMMEDIATE`; regenerate `api-types/` with `UPDATE_API_TYPES=1` and commit them; `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` pass.
- API version stays 1 (spec, Claude's call approved).
- Visual identity tokens exactly as the spec table (palette "Noite"): `--bg #0f0e13`, `--panel #16151c`, `--raised #1f1d27`, `--hover #282532`, `--line #312d3c`, `--text #ece9f3`, `--muted #a9a4b8`, `--faint #89849c`, `--accent #a184ff`, `--accent-ink #140b30`, `--speak #4fe08a`, `--ok` = `--speak`, `--live #ff8a3d`, `--danger #f0495c`, `--danger-ink #2a050b`; radii 8/12/18 px; pills (999 px) for dock buttons and chips; round avatars; Segoe UI Variable Text/Display, headings 650 / −0.01em, body 400 / 14 px. Speaking is never shown in the accent or danger color; nothing relies on color alone.
- App checks (from `app/`): `npm run check` (= `tsc --noEmit` + `vitest run`) and `npm run build` pass.
- Mandatory check at the end (Task 15): idle RAM on a **release** build, logged in, not in a call, app process + all its `msedgewebview2.exe` children, private working set via CIM, against < 150 MB.
- Out of scope for 3a (milestone b/c): screen share, share-audio volume, diagnostics panel, watchdog, Document PiP, RNNoise, push-to-talk, tray.

## Review Focus

1. **Network drop or backend restart while the app is open** — the WS reconnects with backoff and the state is **replaced** from the next `hello_ok` (no stale presence or deleted channels left behind). Tests: Task 7 `hello_ok_replaces_state`, Task 8 `reconnects_with_backoff_and_resets_after_hello_ok`.
2. **User disabled (or session revoked) while the app is open** — any REST 401 or WS close 4001 returns to the login screen with a pt-BR message; the voice call is left. Tests: Task 6 `unauthorized_maps_to_session_message`, Task 8 `close_4001_calls_on_unauthorized_without_reconnect`.
3. **Steady background with the automatic gate** (fan, AC, game audio on speakers) — quiet noise never opens it; noise that starts above the threshold closes it within 9 s; normal speech with pauses keeps the floor low. Tests: Task 10 `auto_floor_adapts_to_steady_noise`, `loud_steady_noise_eventually_closes`, `speech_with_pauses_keeps_floor_low`.
4. **Clicking another voice channel while still connecting** — the app ends up in exactly the last channel clicked, never in two rooms. Test: Task 12 `join_latest_request_wins`.
5. **Server address typed loosely** (`servidor.ts.net`, trailing slash, `https://…/`) — normalized to one canonical `https://host[:port]` used for REST and `wss://` for the WS; garbage is rejected with a message instead of a confusing fetch error. Test: Task 6 `normalize_server_url_cases`.

---

## File structure

```
backend/
  migrations/0002_users_disabled.sql      # users.disabled_at
  src/api.rs                              # User.disabled, ChangePasswordRequest, ServerMessage::UserDisabled
  src/auth/mod.rs                         # login refuses disabled; list_all includes disabled; change_password
  src/auth/session.rs                     # lookup ignores disabled users
  src/users.rs                            # NEW: disable/enable routes + reset_password()
  src/media/{mod,fake,livekit}.rs         # MediaServer::remove_participant
  src/ws/mod.rs                           # client_loop closes 4001 on user_disabled for its user
  src/main.rs                             # --reset-password <username>
  tests/users.rs                          # NEW
app/
  package.json  package-lock.json  tsconfig.json  vite.config.ts  index.html
  README.md
  src-tauri/  Cargo.toml  Cargo.lock  build.rs  tauri.conf.json  capabilities/default.json  icons/  src/{main,lib}.rs
  src/
    main.tsx  App.tsx  copy.ts
    theme/tokens.css  theme/base.css
    lib/server-url.ts  lib/errors.ts  lib/api.ts  lib/ws.ts
    state/reducer.ts  state/store.ts
    settings/settings.ts  settings/volumes.ts
    voice/gate.ts  voice/gate-worklet.ts  voice/mic.ts  voice/call-state.ts  voice/room.ts
    ui/  LoginScreen.tsx  Shell.tsx  Sidebar.tsx  Stage.tsx  VolumePopover.tsx
         VoiceSettingsDialog.tsx  AccountSettings.tsx  AdminPage.tsx  Banner.tsx  Avatar.tsx  icons.tsx
    dev/CallCheck.tsx                     # dev-only, Checkpoint C1; deleted in Task 14
    **/*.test.ts                          # next to the module they test
```

## Task graph

| Task | Needs |
|---|---|
| T1 disabled_at + User.disabled | — |
| T2 disable/enable, user_disabled | T1 |
| T3 own password change | T1 |
| T4 --reset-password | T1 |
| T5 app scaffold | dependency approval; T1–T3 for final `api-types/` (can start before, rebases on types) |
| T6 server URL, REST, errors | T5 |
| T7 state reducer | T5, T2 (`user_disabled` type) |
| T8 WS client | T6 |
| T9 settings, volumes | T5 |
| T10 noise gate | T5 |
| T11 mic pipeline | T9, T10 |
| T12 call controller | T6, T7, T9, T11 |
| C1 echo check (manual, user) | T12 |
| T13 login/session | T6, T7, T8, T9, C1 |
| T14 shell, settings, admin | T11, T12, T13, T3 |
| T15 e2e + idle RAM | all |

Order of execution (subagents, one at a time): T1 → T2 → T3 → T4 → T5 → T6 → T7 → T8 → T9 → T10 → T11 → T12 → **C1** → T13 → T14 → T15.

---

### Task 1: `disabled_at` column and `User.disabled`

**Files:**
- Create: `backend/migrations/0002_users_disabled.sql`
- Modify: `backend/src/api.rs` (`User`), `backend/src/auth/mod.rs` (`login`, `list_all`, `register` response), `backend/src/auth/session.rs` (`lookup`), every other place that builds a `User` (`grep -rn "User {" backend/src`)
- Test: `backend/tests/users.rs`, `backend/tests/migrations.rs`

**Interfaces:**
- Produces: `User { id: i64, username: String, is_admin: bool, disabled: bool }` (TS: `disabled: boolean`); login of a disabled account → `403 {"code":"account_disabled"}` only after the password verified; `session::lookup` returns `None` for a disabled user.

- [ ] **Step 1: Write the failing tests** in `backend/tests/users.rs` (use `tests/common` `TestApp`; set `disabled_at` directly with SQL in this task):
  - `disabled_user_cannot_log_in`: correct password → 403 `account_disabled`; wrong password → 401 `invalid_credentials` (no hint that the account exists).
  - `disabled_user_session_is_rejected`: a session created before `disabled_at` was set → `GET /api/me` 401.
  - `users_list_includes_disabled_flag`: `GET /api/users` lists both users; the disabled one has `"disabled": true`, the other `false`.
  - `hello_ok_users_carry_disabled_flag` (WS): `hello_ok.users` has the same flags.
  - In `tests/migrations.rs`: `migration_0002_adds_nullable_disabled_at` (column exists, NULL for existing rows).
- [ ] **Step 2:** `cargo test --manifest-path backend/Cargo.toml --test users` → FAIL (`disabled` field / 200 instead of 403). Paste 2–3 RED lines in the report.
- [ ] **Step 3:** Migration `ALTER TABLE users ADD COLUMN disabled_at INTEGER NULL;` (unix seconds). Add `disabled: bool` to `User`; select `disabled_at IS NOT NULL` wherever users are read; `lookup` adds `AND u.disabled_at IS NULL`; `login` checks `disabled_at` after `password::verify` succeeds (record success on the limiter first, so a disabled account is not locked out further).
- [ ] **Step 4:** Regenerate `api-types/` (`$env:UPDATE_API_TYPES=1; cargo test --manifest-path backend/Cargo.toml --test api_types; Remove-Item Env:UPDATE_API_TYPES`); `git diff api-types/User.ts` shows `disabled: boolean`.
- [ ] **Step 5:** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (all with `--manifest-path backend/Cargo.toml`) → all pass.
- [ ] **Step 6: Commit** (after the subagent review): `feat(backend): users.disabled_at and User.disabled`

### Task 2: Disable / enable users, `user_disabled`, `RemoveParticipant`, WS close

**Files:**
- Create: `backend/src/users.rs`
- Modify: `backend/src/lib.rs` (routes), `backend/src/api.rs` (`ServerMessage::UserDisabled`), `backend/src/media/mod.rs`, `media/fake.rs`, `media/livekit.rs`, `backend/src/ws/mod.rs` (`client_loop` signature, `handle_socket`)
- Test: `backend/tests/users.rs`, `backend/src/ws/mod.rs` unit tests

**Interfaces:**
- Consumes: Task 1 `User.disabled`.
- Produces:
  - `POST /api/users/{id}/disable` and `POST /api/users/{id}/enable`, `AdminUser` only, → `204`. Unknown id → `404 not_found`. Target is admin → `409 {"code":"cannot_disable_admin"}`. Disabling an already-disabled user or enabling an enabled one → `204`, no event, no LiveKit call.
  - `ServerMessage::UserDisabled { user_id: i64 }` serialized as `{"type":"user_disabled","user_id":N}`; enable broadcasts the existing `ServerMessage::UserJoined { user }` with `disabled: false`.
  - `MediaServer::remove_participant(&self, room: &str, identity: &str) -> anyhow::Result<()>` (LiveKit: `RoomClient::remove_participant`); `FakeMediaServer` records calls in `removed: Mutex<Vec<(String, String)>>`.
  - `client_loop(sink, hub_rx, incoming, cfg, user_id: i64)`: on `UserDisabled { user_id }` equal to its own user it sends close `4001` and returns `LoopExit::Unauthorized` (new variant) instead of forwarding the event.

- [ ] **Step 1: Write the failing tests:**
  - `admin_disables_member`: 204; member's sessions are gone (`SELECT COUNT(*) FROM sessions WHERE user_id = ?` = 0); `voice-token` for the member → 401; another client's WS receives `{"type":"user_disabled","user_id":…}`.
  - `disable_kicks_from_livekit`: member present in channel 1's presence (fake `ParticipantInfo` + reconcile or webhook as in plan 2 tests) → `media.removed` contains `("voice-1", "<member id>")`. Member in no channel → no call.
  - `admin_cannot_be_disabled`: admin disabling self → 409 `cannot_disable_admin`; same for another admin row inserted with SQL.
  - `member_cannot_disable`: member token → 403 `forbidden`.
  - `disable_twice_is_idempotent`: second call 204 and no second event (read with a short timeout, expect none).
  - `enable_broadcasts_user_joined`: 204; event `user_joined` with `disabled: false`; member can log in again.
  - Unit test in `ws/mod.rs`: `user_disabled_for_self_closes_4001` (fake sink receives close frame code 4001) and `user_disabled_for_other_is_forwarded`.
- [ ] **Step 2:** Run → FAIL (404 route / missing variant). Paste RED lines.
- [ ] **Step 3:** Implement in `users.rs`: `pub async fn disable(State, AdminUser, Path(id)) -> Result<StatusCode, ApiError>` and `enable(...)`. `disable` runs one `BEGIN IMMEDIATE` transaction (read user, refuse admin, set `disabled_at = now` only if NULL, delete sessions), commits, then (only if it changed something) sends `UserDisabled` on the hub and, for each channel where presence lists the user, calls `remove_participant(room_name(channel), id.to_string())`; a LiveKit error is logged (`warn`), not returned (the token expires anyway). Wire routes in `lib.rs`. Pass the authenticated user's id from `handshake` into `client_loop`.
- [ ] **Step 4:** Regenerate `api-types/` (`ServerMessage.ts` gains `user_disabled`). Run fmt / clippy / test → pass.
- [ ] **Step 5: Commit** (after the subagent review): `feat(backend): disable/enable users, user_disabled event`

### Task 3: Own password change

**Files:** Modify `backend/src/api.rs` (`ChangePasswordRequest`), `backend/src/auth/mod.rs`, `backend/src/lib.rs`; Test `backend/tests/users.rs`

**Interfaces:**
- Produces: `POST /api/me/password` with `ChangePasswordRequest { current_password: String, new_password: String }` (manual `Debug` redacting both, like `LoginRequest`) → `204`. Wrong current → `401 invalid_credentials` (counts as a login failure in the limiter for that username); invalid new → `400 invalid_password` (same 8–128 rule as register). On success all **other** sessions of the user are deleted; the calling session stays.

- [ ] **Step 1: Failing tests:** `change_password_keeps_current_session_only` (two sessions; after change, session A works, session B → 401; login with new password works, old fails); `change_password_wrong_current_is_401`; `change_password_short_new_is_400`.
- [ ] **Step 2:** Run → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement `change_password(State, AuthUser, HeaderMap, ConnectInfo, ApiJson<ChangePasswordRequest>)`; hash in `spawn_blocking` via `password::hash`; update hash and `DELETE FROM sessions WHERE user_id = ? AND token_hash != ?` in one `BEGIN IMMEDIATE` transaction.
- [ ] **Step 4:** Regenerate `api-types/`; fmt / clippy / test → pass.
- [ ] **Step 5: Commit** (after the subagent review): `feat(backend): change own password`

### Task 4: `--reset-password <username>`

**Files:** Modify `backend/src/users.rs` (function), `backend/src/main.rs` (CLI), `backend/README.md` (Run section); Test `backend/tests/users.rs`

**Interfaces:**
- Consumes: Task 1 migration.
- Produces: `pub async fn reset_password(pool: &SqlitePool, username: &str) -> anyhow::Result<String>` returning the new temporary password (16 chars from `[A-Za-z0-9]` via `rand`'s OS RNG); errors `user not found` when absent. CLI: `backend --config <path> --reset-password <username>` opens the DB (same `data_dir`), prints `temporary password for <username>: <pw>` and exits 0 without starting the server; unknown user → exit code 1 with the error.

- [ ] **Step 1: Failing tests:** `reset_password_replaces_hash_and_deletes_sessions` (old password fails, temp works, sessions count 0, returned password 16 alphanumeric chars); `reset_password_unknown_user_errors`; `reset_password_works_for_disabled_user` (password changes; account stays disabled).
- [ ] **Step 2:** Run → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement with one `BEGIN IMMEDIATE` transaction (select id, update hash, delete sessions). `main.rs`: extend the arg loop with `--reset-password <name>`; when present, run `db::open` + `reset_password` and return before building the server. Document it in `backend/README.md` ("Run").
- [ ] **Step 4:** fmt / clippy / test → pass. Manual: `cargo run --manifest-path backend/Cargo.toml -- --config backend/config.e2e.local.toml --reset-password nobody` → exit 1 (use a separate `CARGO_TARGET_DIR` if the local backend is running; do not reset a real user without asking).
- [ ] **Step 5: Commit** (after the subagent review): `feat(backend): --reset-password command`

### Task 5: App scaffold, identity tokens, test runner

**Files:** Create everything under `app/` listed in the file structure except `src/lib`, `src/state`, `src/settings`, `src/voice`, `src/ui/*` bodies; `app/README.md`; root `.gitignore` already ignores `node_modules/`, `target/`, `dist/`.

**Interfaces:**
- Produces:
  - `npm run dev` (Vite on `http://localhost:1420`, strict port), `npm run tauri dev`, `npm run build` (= `tsc --noEmit && vite build`), `npm run check` (= `tsc --noEmit && vitest run`), `npm test` (= `vitest`).
  - TS path alias `@api/*` → `../api-types/*` (tsconfig `paths` + Vite `resolve.alias`), so `import type { ServerMessage } from "@api/index"` works.
  - `app/src/theme/tokens.css` with exactly the Global Constraints tokens and radii, `base.css` with body font, focus ring (`outline: 2px solid var(--accent)`), `prefers-reduced-motion` handling.
  - Tauri: `identifier` `"dev.jpst.voiceapp"` (independent of the provisional name, so WebView2 data — settings, session — survives a rename), `productName` `"Patio"`, window title `"Pátio"`, 1280×800, min 960×600; capability `main` with `core:default` + `core:window:allow-minimize` + `core:window:allow-unminimize` + `core:window:allow-show` + `core:window:allow-set-focus`; CSP `default-src 'self'; connect-src 'self' ipc: http://ipc.localhost https: wss:; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self' blob:; media-src 'self' blob: mediastream:`. Rust side: only `tauri::Builder::default().run(...)`.
- [ ] **Step 1:** Ask the user to approve the dependency table (if not already approved with the plan). Install with exact versions (`npm install --save-exact ...`); Rust deps `tauri = "=2.12.5"`, `tauri-build = "=2.7.4"` (same as `spikes/media-path/app/src-tauri/Cargo.lock`); generate a fresh `Cargo.lock` (do not copy spike source files).
- [ ] **Step 2: Failing smoke test** `app/src/copy.test.ts`: `copy.connection.unreachable` equals `"Não foi possível falar com o servidor. Confira se o Tailscale está ligado e conectado."` (spec text). Run `npm run check` → FAIL (module missing).
- [ ] **Step 3:** Create `app/src/copy.ts` (start with that string; later tasks add theirs), `main.tsx` rendering `App` with a placeholder "Pátio" title on `--bg`. Write `app/README.md` (dev, check, build, where the server address comes from).
- [ ] **Step 4:** `npm run check` → PASS; `npm run build` → success; `npm run tauri build -- --debug` once → builds (record time). `cargo tree --manifest-path app/src-tauri/Cargo.toml -i tauri | Select-Object -First 1` → `tauri v2.12.5`.
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): scaffold Tauri + React app with Noite tokens`

### Task 6: Server address, REST client, error messages

**Files:** Create `app/src/lib/server-url.ts`, `lib/errors.ts`, `lib/api.ts` (+ `.test.ts` each); modify `copy.ts`

**Interfaces:**
- Produces:
  - `normalizeServerUrl(input: string): { http: string; ws: string } | null` — trims, adds `https://` when no scheme, keeps `http://` only for `localhost`/`127.0.0.1` (dev), drops path/query/trailing slash, `ws` = same origin with `wss:`/`ws:`.
  - `type AppError = { kind: "unreachable" } | { kind: "unauthorized" } | { kind: "api"; status: number; code: string }`; `messageFor(e: AppError): string` (pt-BR, from `copy.ts`).
  - `class Api { constructor(base: string, token: string | null, onUnauthorized: () => void); setToken(t: string | null); get<T>(path); post<T>(path, body?); patch<T>(path, body); del(path) }` — throws `AppError`; `fetch` `TypeError` → `unreachable`; 401 on an authenticated request → calls `onUnauthorized()` and throws `unauthorized`; non-2xx with `{code}` → `api`.
  - Message table (exact copy in `copy.ts`): `unreachable` → spec text; `unauthorized` → "Sua sessão terminou. Entre de novo."; `invalid_credentials` → "Usuário ou senha incorretos."; `account_disabled` → "Conta desativada. Fale com quem administra o servidor."; `rate_limited` → "Muitas tentativas. Espere alguns minutos e tente de novo."; `username_taken` → "Esse nome de usuário já existe."; `invalid_username` → "Nome de usuário inválido: use de 3 a 32 caracteres, só letras sem acento, números, ponto, hífen ou sublinhado." (rule: `backend/src/auth/mod.rs:19-31`); `reserved_username` → "Esse nome de usuário é reservado."; `invalid_password` → "A senha precisa ter de 8 a 128 caracteres."; `invite_required` → "Precisa de um código de convite."; `invite_invalid` → "Convite inválido, usado ou vencido."; `cannot_disable_admin` → "Admins não podem ser desativados."; `invalid_name` → "Nome de canal inválido."; anything else → "Algo deu errado (código: <code>)."
- [ ] **Step 1: Failing tests:** `normalize_server_url_cases` (`"servidor.tail.ts.net"` → `https://servidor.tail.ts.net` / `wss://…`; `"https://x.ts.net:8443/"` → keeps port, no slash; `"http://localhost:3100"` kept as http/ws; `"http://x.ts.net"` → `null`; `""`, `"não é url"` → `null`); `fetch_type_error_is_unreachable` (stub `fetch` rejecting `TypeError("Failed to fetch")`); `unauthorized_maps_to_session_message` (401 → `onUnauthorized` called once, error kind `unauthorized`); `api_error_code_is_kept`; `unknown_code_message_includes_code`.
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement. Requests send `Authorization: Bearer <token>` and `Content-Type: application/json` when there is a body.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): server address, REST client, pt-BR errors`

### Task 7: App state reducer and store

**Files:** Create `app/src/state/reducer.ts`, `state/store.ts`, `state/reducer.test.ts`

**Interfaces:**
- Consumes: `ServerMessage`, `User`, `Channel`, `VoiceChannelPresence`, `ShareSettings` from `@api/index`.
- Produces:
  - `type ServerState = { me: User; users: Map<number, User>; channels: Map<number, Channel>; presence: Map<number, Map<number, { screenSharing: boolean }>>; share: ShareSettings }` (presence: channel id → user id → info).
  - `reduce(state: ServerState | null, msg: ServerMessage): ServerState | null` — pure.
  - `visibleUsers(s): User[]` (not disabled, sorted by username), `voiceChannels(s): Channel[]` (kind voice, by `position` then id), `channelOf(s, userId): number | null`.
  - `createStore<T>(initial: T): { get(): T; set(next: T): void; subscribe(fn): () => void }` and `useStore(store)` via `useSyncExternalStore`.
- [ ] **Step 1: Failing tests:** `hello_ok_replaces_state` (a second `hello_ok` with fewer channels drops the old ones and their presence); `voice_event_unknown_channel_ignored` (all four voice events); `channel_updated_unknown_id_not_upserted` (`channel_deleted` then `channel_updated` for the same id → still absent); `channel_deleted_drops_presence`; `user_joined_upserts_by_id` (re-enabled user flips `disabled` to false, no duplicate); `user_disabled_removes_from_visible_and_presence` (user stays in `users` with `disabled: true`, gone from `visibleUsers` and every presence map); `voice_joined_moves_user` (joining channel 2 while listed in channel 1 — backend sends left/joined; reducer applies them literally, test both orders end consistent after both events); `events_before_hello_ok_ignored` (state `null` stays `null`).
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement with immutable copies (new Maps) so React sees changes.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): server state reducer with plan 2 event rules`

### Task 8: WebSocket client

**Files:** Create `app/src/lib/ws.ts`, `lib/ws.test.ts`

**Interfaces:**
- Consumes: `normalizeServerUrl().ws`, `ClientMessage`, `ServerMessage`.
- Produces: `connectEvents(opts: { wsBase: string; token: string; onMessage(m: ServerMessage): void; onUnauthorized(): void; onVersionMismatch(serverMin: number, serverMax: number): void; onStatus(s: "connecting" | "online" | "offline"): void; socketFactory?: (url: string) => WebSocketLike; timers?: TimerLike }): { close(): void }`. URL `${wsBase}/ws`; first frame `{"type":"hello","api_version":1,"token":…}`.
  - Close `4001` or a `unauthorized` message → `onUnauthorized()`, no reconnect. Close `4000` or `version_mismatch` → `onVersionMismatch`, no reconnect. Close `4002` → `console.error`, reconnect. Close `4003` → reconnect immediately (delay 0). Any other close/error → reconnect with backoff 1 s, 2 s, 4 s, 8 s, 16 s, 30 s (cap), reset to 1 s after a `hello_ok`. `close()` stops everything.
- [ ] **Step 1: Failing tests** (fake socket + fake timers): `sends_hello_first`; `reconnects_with_backoff_and_resets_after_hello_ok` (delays 1000, 2000, 4000; after a `hello_ok` the next drop waits 1000); `close_4003_reconnects_immediately`; `close_4001_calls_on_unauthorized_without_reconnect`; `close_4000_calls_version_mismatch`; `close_stops_reconnecting`.
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): websocket client with close-code handling`

### Task 9: Settings and per-person volumes

**Files:** Create `app/src/settings/settings.ts`, `settings/volumes.ts` (+ tests)

**Interfaces:**
- Produces:
  - `type Settings = { serverUrl: string | null; inputDeviceId: string | null; outputDeviceId: string | null; gateMode: "auto" | "manual"; manualThresholdDb: number; micGainPct: number; autoGainControl: boolean; echoCancellation: boolean; noiseSuppression: boolean }`; defaults `{ null, null, null, "auto", -50, 100, true, true, true }`.
  - `loadSettings(storage: StorageLike): Settings` (missing/corrupt JSON → defaults; out-of-range values clamped: threshold −80…−10 dB, gain 0…200), `saveSettings(storage, s)`. Key `"settings.v1"`. Session token stored separately under `"session.v1"` as `{ serverUrl, token, userId }`.
  - `setMicGain(s, pct): Settings` — clamps and, when `pct !== 100` and AGC is on, returns `autoGainControl: false` plus a flag `agcTurnedOff: true` (the UI shows the spec's reason text).
  - `getVolume(storage, userId): number` (default 100), `setVolume(storage, userId, pct)` (clamped 0–200, integer). Key `"volumes.v1"` (object keyed by user id).
- [ ] **Step 1: Failing tests:** `defaults_when_missing_or_corrupt`; `clamps_out_of_range`; `gain_change_turns_agc_off_once`; `volume_default_100_and_clamped`; `volume_is_per_user_id`.
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement (pure; `StorageLike` = `Pick<Storage, "getItem" | "setItem">`, the app passes `localStorage`).
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): persisted settings and per-person volumes`

### Task 10: Noise gate (pure logic)

**Files:** Create `app/src/voice/gate.ts`, `voice/gate.test.ts`

**Interfaces:**
- Produces: `class NoiseGate { constructor(mode: GateMode); setMode(mode: GateMode): void; step(levelDb: number, ms: number): number; readonly thresholdDb: number; readonly floorDb: number; readonly isOpen: boolean }`, `type GateMode = { kind: "auto" } | { kind: "manual"; thresholdDb: number }`, `rmsDb(samples: Float32Array): number` (dBFS, `-100` for silence). `step` takes the RMS level of one window and its length and returns the gain to apply at the end of that window (0…1).
- Values (this plan's choice; the spec leaves the numbers to the plan):
  - Open when `level ≥ threshold`; close threshold = threshold − 4 dB (hysteresis).
  - Attack: gain jumps to 1 on open. Hold 250 ms after the level falls below the close threshold. Release: linear ramp 1 → 0 over 80 ms.
  - Auto (noise floor = **minimum over a long window**, updated whether the gate is open or closed): the 10 ms window levels are grouped into 50 ms blocks (block level = mean power of its windows, in dB); floor = the minimum block level over the last 8 s (or over all blocks so far, before 8 s have passed; −60 dB before the first block). Pauses in speech keep the minimum low; constant noise lifts it within 8 s. Threshold = clamp(floor + 12 dB, −65, −20).
  - Known limit (by design): constant noise at or above −24 dBFS (the highest close threshold) is indistinguishable from speech for a gate and keeps it open; that is RNNoise's job (3c).
  - Manual: threshold = the given value (clamped −80…−10); floor still tracked for the meter.
- [ ] **Step 1: Failing tests** (drive `step` with 10 ms windows): `opens_on_speech_and_holds_250ms` (−20 dB → gain 1; then −70 dB: gain stays 1 for 250 ms, reaches 0 within the next 80 ms); `hysteresis_keeps_open_between_thresholds`; `auto_floor_adapts_to_steady_noise` (from start, constant −45 dB → gain 0 from 1 s on through 5 s, threshold ≥ −34 dB; then −20 dB opens); `speech_with_pauses_keeps_floor_low` (1 s at −60 dB, then 30 s of 300 ms at −20 dB / 150 ms at −58 dB repeated → `floorDb` ≤ −56 at the end, and gain is 1 for every window from the first speech window to the end: hold bridges the pauses); `loud_steady_noise_eventually_closes` (2 s at −60 dB, then constant −32 dB: the gate opens, gain is 0 by 9 s after the noise started (8 s window + 250 ms hold + 80 ms release) and stays 0 until 15 s; then −15 dB opens); `manual_threshold_respected_and_clamped`; `rms_db_values` (silence −100, full-scale sine ≈ −3.01).
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement exactly the values above.
- [ ] **Step 4:** `npm run check` → PASS.
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): noise gate with automatic noise floor`

### Task 11: Mic pipeline (gain + gate worklet + meter)

**Files:** Create `app/src/voice/gate-worklet.ts`, `voice/mic.ts`

**Interfaces:**
- Consumes: Task 10 `NoiseGate`, `rmsDb`; Task 9 `Settings`.
- Produces: `startMic(s: Settings): Promise<Mic>`; `type Mic = { track: MediaStreamTrack; setInput(s: Settings): Promise<void>; setGain(pct: number): void; setGateMode(m: GateMode): void; onMeter(fn: (m: { levelDb: number; floorDb: number; thresholdDb: number; open: boolean }) => void): () => void; stop(): void }`.
  - `getUserMedia({ audio: { deviceId, echoCancellation, noiseSuppression, autoGainControl, channelCount: 1 } })` → `MediaStreamAudioSourceNode` → `GainNode` (gain = pct/100) → `AudioWorkletNode("noise-gate")` → `MediaStreamAudioDestinationNode`; `track` = the destination's audio track (mono, 48 kHz context).
  - Worklet: 10 ms windows (480 samples at 48 kHz), `rmsDb` per window, `gate.step`, per-sample linear interpolation from the previous gain to the returned gain; posts `{levelDb, floorDb, thresholdDb, open}` every 50 ms; receives `{type:"mode", mode}`.
  - Worklet module URL via Vite `import url from "./gate-worklet.ts?worker&url"` and `audioContext.audioWorklet.addModule(url)`.
  - Changing device, EC, NS or AGC restarts **capture only**: `setInput` calls `getUserMedia` with the new constraints, connects the new `MediaStreamAudioSourceNode` to the existing `GainNode`, then disconnects the old source node and calls `stop()` on **every track of the old `getUserMedia` stream** (otherwise Windows keeps the old microphone open). `stop()` likewise stops the current stream's tracks. The `AudioContext`, gain, worklet and destination stay, so `track` is the **same object for the life of the `Mic`**: the existing LiveKit publication keeps it (no unpublish, no second track, no leaving the room) and its mute state is untouched. If `getUserMedia` fails, the old source stays connected and `setInput` rejects (UI shows the error). Gain and gate mode change live.
- [ ] **Step 1:** `npm run build` with the worklet → the built `dist/assets` contains the worklet chunk (check with `Get-ChildItem dist/assets`).
- [ ] **Step 2: Manual check** in `npm run tauri dev` with a temporary debug button removed before commit, or directly in Task 14's settings dialog: meter moves when speaking; with "Automático", the fan/keyboard stays below the marker after ~5 s; published track is silent when closed (verified in Task 15 with a second client).
- [ ] **Step 3:** `npm run check` → PASS.
- [ ] **Step 4: Commit** (after the subagent review): `feat(app): mic pipeline with gain and gate worklet`

### Task 12: Call controller (LiveKit) and mute/deafen logic

**Files:** Create `app/src/voice/call-state.ts` (+ test), `voice/room.ts`

**Interfaces:**
- Consumes: `Api` (Task 6), `Mic` (Task 11), volumes (Task 9), `ServerState` (Task 7).
- Produces:
  - Pure, in `call-state.ts`: `type Audio = { micMuted: boolean; deafened: boolean; mutedBeforeDeafen: boolean }`; `toggleMute(a): Audio` (while deafened: undeafens and unmutes); `toggleDeafen(a): Audio` (deafen also mutes the mic; undeafen restores `mutedBeforeDeafen`). `class JoinSequencer { begin(channelId): number; isCurrent(ticket): boolean }` — the latest `begin` wins.
  - `room.ts`: `class Call { join(channelId: number): Promise<void>; leave(): Promise<void>; setMicMuted(b); setDeafened(b); setVolume(userId: number, pct: number); onChange(fn: (v: CallView) => void): () => void }`, `type CallView = { channelId: number | null; status: "idle" | "connecting" | "connected" | "reconnecting"; participants: Map<number, { speaking: boolean; micMuted: boolean }> }`.
  - `join`: ticket from `JoinSequencer`; leave current room; `POST /api/channels/{id}/voice-token` → `{url, token}`; `new Room({ webAudioMix: true, adaptiveStream: true, dynacast: true })`; connect; if the ticket is no longer current → disconnect and stop; publish `mic.track` with `{ source: Track.Source.Microphone, dtx: true }`. Fresh token on every (re)join (spec).
  - Volumes: `participant.setVolume(pct / 100, Track.Source.Microphone)` on subscribe and on change; deafen sets every remote volume to 0 and restores on undeafen (also for participants who join while deafened). Mic mute uses `LocalTrackPublication.mute()`/`unmute()` so others in the call see it (spec: in-call mute visibility). `micMuted` of remote participants from their microphone publication's `isMuted`. `speaking` from `RoomEvent.ActiveSpeakersChanged`.
  - Output device: `room.switchActiveDevice("audiooutput", id)`. Input device: **never** `switchActiveDevice("audioinput")` (the published track comes from Web Audio, LiveKit cannot re-capture it); always `mic.setInput(settings)` (Task 11). `Call` publishes `mic.track` once per room and never replaces it; if a later change ever needs a new track, it must use `LocalAudioTrack.replaceTrack` on the existing publication and re-apply mute — bring that change back to the plan first.
  - Dev-only call check (for Checkpoint C1, removed in Task 14): `app/src/dev/CallCheck.tsx`, rendered by `main.tsx` instead of `App` only when `import.meta.env.VITE_CALL_CHECK === "1"`. Fields: server, username, password, channel id; buttons: entrar, entrar no canal, sair, microfone, áudio; one 0–200 % volume slider per remote participant; gate meter showing live `levelDb`, `floorDb`, `thresholdDb` (numbers, 1 decimal) and a "medir 5 s" button that shows min / median / max `levelDb` over 5 s plus the `floorDb` and `thresholdDb` at the end; a `webAudioMix` checkbox (applies on the next join; default on) so C1 can record data for both paths. Built with `$env:VITE_CALL_CHECK="1"; npm run tauri build -- --debug`.
- [ ] **Step 1: Failing tests** (`call-state.test.ts`): `deafen_mutes_and_restores_previous` (muted before → stays muted after undeafen; unmuted before → unmuted after); `unmute_while_deafened_undeafens`; `join_latest_request_wins` (begin(1), begin(2) → ticket 1 not current, ticket 2 current).
- [ ] **Step 2:** `npm run check` → FAIL. Paste RED lines.
- [ ] **Step 3:** Implement `call-state.ts`, then `room.ts` using it.
- [ ] **Step 4:** `npm run check` → PASS (room.ts is checked by `tsc`; behavior in Checkpoint C1 and Task 15).
- [ ] **Step 5: Commit** (after the subagent review): `feat(app): call controller with mute/deafen and join sequencing`

### Checkpoint C1: echo with `webAudioMix` (manual, with the user — right after Task 12)

Never tested before (plan 1 "Task 6"). With `webAudioMix: true` remote audio plays through Web Audio, and Chromium's echo canceller has historically not seen that path.

- [ ] **Step 1:** Ask the user to arrange two clients (debug build with `VITE_CALL_CHECK=1`, copied to the second PC) and to have the local stack running; no server restart by the agent.
- [x] **Step 2: not run** (user decision, 2026-11-09: nobody in the group has or uses speakers; everyone uses headphones). `webAudioMix` stays on and echo cancellation stays on by default; echo with speakers becomes a watch item in use — redo this step if someone in the group starts using speakers. Original step, kept for that redo: Same channel. Person A on **speakers at normal volume**, echo cancellation on (default); person B on **headphones**. B talks for ~1 min. Question: **does B hear their own voice back?** Repeat with A's volume for B at 100 % and at 200 %. For data only, repeat once with `webAudioMix` unchecked on A (rejoin).
- [ ] **Step 2b: Gate levels** (to tune the −20 dB ceiling and the +12 dB margin): for **each** person, gate on Automático, use "medir 5 s" three times — talking normally, talking softly, silent (background noise only) — and record min / median / max `levelDb`, `floorDb` and `thresholdDb` for each, plus the room conditions (fan, AC, game audio). Values are adjusted with the user from these numbers; no change on your own.
- [ ] **Step 3:** Record the echo step as not tested (with the reason) and the gate-level table in `docs/plans/2026-11-08-plan-3a-results.md`.
- [ ] **Step 4 (only when Step 2 is redone):** If there is echo with `webAudioMix` on: **stop and bring the decision to the user** (options to present, e.g.: `webAudioMix` only while some volume is above 100 %; cap at 100 %; others). Do not change code or the plan on your own. If no echo: continue to Task 13.

### Task 13: Login / register screen and session

**Files:** Create `app/src/ui/LoginScreen.tsx`, `ui/Banner.tsx`; modify `App.tsx`, `copy.ts`

**Interfaces:**
- Consumes: Tasks 6, 7, 8, 9.
- Produces: `App` screens `"login" | "main" | "update-required"`. Login screen (prototype "Entrar / convite", palette Noite): server address field (prefilled from settings), tabs "Entrar" / "Criar conta"; on address blur/submit `GET /api/setup` → when `needs_first_user`, the create tab shows "Criar a primeira conta (admin)" and hides the invite field; otherwise the invite field is required. Errors in a `Banner` (danger tint, icon + text) via `messageFor`. On success: save `session.v1`, open the WS (`connectEvents`), feed the store, switch to `main`. On start: if `session.v1` exists, go straight to `main` and connect (401/4001 → back to login with `unauthorized` message). Version mismatch → `update-required` screen: "Este app precisa ser atualizado para falar com o servidor." when 1 < `server_min` (or the range is unknown, 0/0) / "O servidor está desatualizado para este app." when 1 > `server_max`. (Corrected 2026-11-09: the original text paired them in the swapped order.)
- [ ] **Step 1:** Implement; `npm run check` and `npm run build` → pass.
- [ ] **Step 2: Manual check** against the local stack (`https://host.tailnet.ts.net`, test users from `backend/scripts/e2e.ps1`): wrong password → "Usuário ou senha incorretos."; Tailscale off (or wrong host) → the unreachable message; correct → main screen. Note: needs the backend with Tasks 1–3; ask the user to rebuild and restart the local stack (`deploy/stop-local.ps1`, `cargo build`, `deploy/start-local.ps1`) — do not do it yourself.
- [ ] **Step 3: Commit** (after the subagent review): `feat(app): login, register with invite, session restore`

### Task 14: Main shell — sidebar, stage, dock, volume popover, settings, admin

**Files:** Create `ui/Shell.tsx`, `ui/Sidebar.tsx`, `ui/Stage.tsx`, `ui/VolumePopover.tsx`, `ui/VoiceSettingsDialog.tsx`, `ui/AccountSettings.tsx`, `ui/AdminPage.tsx`, `ui/Avatar.tsx`, `ui/icons.tsx`; modify `copy.ts`

**Interfaces:**
- Consumes: store (Task 7), `Call` (Task 12), `Mic` (Task 11), settings/volumes (Task 9), `Api` (Task 6).
- Produces (layout and look per spec "Visual identity" and the prototype):
  - **Sidebar:** group header (admin gear only for admins → admin page), "Canais de voz" list from `voiceChannels`, participants under each channel from presence (avatar, name, screen icon in `--live` when `screenSharing`); in-call mute icon only for the channel the user is in (from `CallView`); clicking a channel joins it. Own-user bar: avatar, name, "Em <canal>" in `--ok` or "Fora de chamada", mic and headphone toggles, settings gear.
  - **Stage (3a):** channel header with connection status; participant tiles (avatar with `--speak` halo while speaking, name, "microfone desligado" with icon); clicking a tile opens `VolumePopover` (Voz 0–200 % slider with 0 / 100 % / 200 % marks, text "Só muda o que você ouve. Os outros não são afetados."); dock with Microfone, Áudio, Sair da chamada (pills; leave in `--danger` with `--danger-ink` text). Empty state when not in a call: "Escolha um canal de voz na lista ao lado para entrar."
  - **VoiceSettingsDialog** (Configurações → Voz e áudio): microphone and output selects (`enumerateDevices`), sensitivity segmented control Automático / Manual, live meter with threshold marker (bar in `--speak` above threshold), manual slider (−80…−10 dB) active only in Manual, mic volume 0–200 % with the AGC-off reason text when Task 9 turned it off, toggles for AGC, echo cancellation ("Deixe ligado se usa caixa de som."), noise suppression ("Padrão do navegador. Uma opção mais forte chega numa próxima versão."). Other nav items: Conta (AccountSettings: change password form → `POST /api/me/password`, success "Senha alterada. As outras sessões foram encerradas."; "Sair" → logout).
  - **AdminPage:** channels (list, rename inline, delete with confirm, create voice channel), invites (list with uses/expiry, copy, revoke, create with uses + hours), users (active list; admin row's "Desativar" disabled with tooltip "Admins não podem ser desativados"; "Desativar" asks confirm "Desativar <nome>? A pessoa sai da chamada e não consegue mais entrar."), "Desativados" section with "Reativar". Uses REST; lists refresh from WS events where they exist (channels/users) and by refetch after actions (invites).
  - Window events: none in 3a beyond defaults (unsubscribe-on-minimize is 3b).
- [ ] **Step 1:** Implement components; delete `app/src/dev/` and the `VITE_CALL_CHECK` branch in `main.tsx` (the shell covers it now); `npm run check`, `npm run build` → pass.
- [ ] **Step 2: Visual check:** screenshots (Tauri window or `npm run dev` in Edge) of main/in-call/settings/admin compared with the prototype for layout, tokens and contrast; fix differences. Attach the screenshots' paths in the report.
- [ ] **Step 3: Commit** (after the subagent review): `feat(app): main shell, voice settings, admin page`

### Task 15: End-to-end checks and idle RAM (release)

**Files:** Create `docs/plans/2026-11-08-plan-3a-results.md`; modify `app/README.md` if steps changed

- [ ] **Step 1:** Ask the user to run the local stack with the Task 1–4 backend (the user restarts it; agents don't). Step 2b happens in the user's first real call with cri, so it must be short. Build the release app: `npm run tauri build` (from `app/`); record NSIS installer size.
- [ ] **Step 2a: Solo checks (the user alone on the host, before the session with cri; ~10 min):** in a call alone: mute/deafen icons and states; volume slider per person present (checked live in 2b); switch channels quickly → ends in the last one; change microphone, then toggle EC, NS and AGC one at a time → the setting shows applied right away (Voz e áudio), the call is not left, mute is kept across the switch, and **only one capture is active** (Windows: Configurações → Privacidade e segurança → Microfone, "atividade recente", or the old device's level meter going flat); admin flow with the e2e member account: create a channel, disable `e2e-member` → its login shows "Conta desativada…", enable → login works; `--reset-password e2e-member` on the host → temp password works and can be changed in Conta (do not disable cri); while e2e-member is disabled, the admin page shows it under "Desativados" with "Reativar".
- [ ] **Step 2b: First real call with cri (two PCs, short; observe, don't ask cri to repeat anything):** at most a few yes/no questions to cri during normal use. Check: both hear each other; the speaking halo follows the speaker; when cri mutes, the host sees it in the call (and not as a sidebar state); deafen on the host silences cri and mutes the host (ask cri once: "parei de chegar?"); the host moves cri's volume 0 / 100 / 200 % (host hears the change; cri does nothing); the host creates a channel → ask cri whether it appeared; while talking, the host changes microphone and toggles NS/AGC → ask cri once whether the host's voice came back within ~1 s and cri's sidebar didn't show the host leaving; at the end, cri just closes the app → the host sees cri leave the call within 30 s (reconcile). Volume popover (needs a second person): closing it returns focus to cri's tile; it closes for good if cri leaves; with the popover open, Escape closes only the popover. Gate: not checked (known issue, see results "Gate levels"); echo: not checked (user decision, headphones only).
- [ ] **Step 4: Idle RAM (mandatory):** release build, logged in, not in a call, 60 s after start: sample the private working set of the app process + all its `msedgewebview2.exe` descendants via `Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate` (CIM; same method as `spikes/popout/measure-ram.ps1`, rewritten — not copied — as `app/scripts/measure-idle-ram.ps1`) every 2 s for 60 s; report min/median/max against < 150 MB.
- [ ] **Step 5:** Write `docs/plans/2026-11-08-plan-3a-results.md` with every check (✅/⚠️/❌), raw numbers, and anything to carry into 3b. Run all checks: backend fmt/clippy/test, app `npm run check` + `npm run build`.
- [ ] **Step 6: Commit** (after the subagent review): `docs(plan-3a): results and idle RAM`

---

## Not in this plan

- Screen share and everything in milestone (b) (share dialog, codecs, watchdog, Document PiP, unsubscribe on minimize/hide, share-audio volume, diagnostics panel): plan 3b.
- RNNoise, push-to-talk, tray: plan 3c.
- Installer distribution / updater: plan 5 (the release build here is only for the RAM check).
- Avatars as images (initials only, colors from a fixed set per the spec rule).
