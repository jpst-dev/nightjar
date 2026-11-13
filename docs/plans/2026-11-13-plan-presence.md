# Online Presence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show who in the group is online, away, busy or offline in a right-hand people column, with a status each person picks (Disponível, Ausente, Não perturbe, Invisível) and an automatic away.

**Architecture:** The backend keeps an in-memory registry of open WebSocket connections per user (each with an idle flag) plus each user's chosen status (stored in `users.status`, migration `0007`), and broadcasts a computed `presence_updated` whenever what others see changes. The app reports idle per connection with a small WebSocket client message (from a Windows input-idle reading in Rust), changes the status with `POST /api/me/status`, and renders the column, the status marks and the status menu.

**Tech Stack:** Rust (axum, sqlx/SQLite, tokio, ts-rs), Tauri 2 (Rust, `windows-sys` 0.61.2), React + TypeScript (vitest).

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`, section "Online presence (user-approved 2026-11-13)" (under "Voice"). Read it before any task; this plan argues from it.

**Branch / worktree:** `feature/presence` in `.claude/worktrees/presence` (spec amendment already committed: `ecd8791`).

## Global Constraints

- UI text in pt-BR, exactly as written in this plan; code, identifiers, logs and commits in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- **No new dependency**: no crate, no npm package, no new `windows-sys` feature (`Win32_UI_Input_KeyboardAndMouse` is already enabled; `GetTickCount` is not available, see Task 5).
- Backend errors are always `{"code": "..."}`; every JSON-body route uses `ApiJson<T>` (bad body → `400 invalid_body`).
- `API_VERSION_MIN`/`API_VERSION_MAX` stay `1`.
- Never name new backend or app things `presence`: that word is the voice presence (`backend/src/presence.rs`, `ServerState.presence`). The new backend module is `online`, the app state field is `online`.
- Generated API types in `api-types/` are committed; regenerate with `$env:UPDATE_API_TYPES="1"; cargo test --test api_types` (from `backend/`), then unset it.
- Migration files are LF only (`tests/migrations.rs` checks).
- App styling: class-based CSS in `app/src/ui/shell.css` on the tokens; font sizes only from `--t-*` / `--d-*`; motion ≤ 200 ms; no border on in-flow elements; the accent (gold) is never text; **`--away` is never text**. Any new fixed or full-window layer starts below the title strip (`--titlebar-h`).
- Rust builds in this worktree: set `CARGO_TARGET_DIR` to the main checkout's target dirs (Windows App Control blocks fresh build scripts): `C:\Users\João Teixeira\Documents\www\discord-clone\backend\target` for `backend/`, `C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target` for `app/src-tauri/`.
- Agent checks run only against the test stack (`backend/config.e2e.local.toml`, `data/e2e`); agents never log into real accounts; the definitive stack is left running at the end of each block; never touch `tailscale serve`. Headless visual checks use `app/scripts/ui-shots.ps1` (sets the sound dry-run variables). Starting any window that can take the focus needs the user's ok in chat for that run.
- Commit, push, merge, deploy and the migration on the definitive database each need the user's ok in chat (Task 11).

## Review Focus

1. **A connection that ends abnormally** (resync `4003`, send timeout, `4001`, a panic in the loop) must still take the person offline once it was their last connection. → Task 2: the `OnlineGuard` drop test and the disable test.
2. **A status change racing a reconnect** (the `POST` lands between the handshake's database read and the registration) must not be lost. → Task 1: `status_set_while_disconnected_wins_over_stale_db_value`.
3. **"Invisível" leaking**, even for one frame, to anyone but the person. → Task 1: `no_event_ever_carries_invisible`; Task 2: `invisible_user_never_shows_to_others`.
4. **Idle across a reconnect**: a PC that is idle when its connection drops must report idle again on the new connection. → Task 4: `resends_idle_after_reconnect`.
5. **A server from before this change** (no `status` / `presence` in `hello_ok`): no column button, the own-user bar keeps "Fora de chamada", nothing throws. → Task 4: `hello_ok_without_presence_fields`; Task 8: `toggle hidden when myStatus is null`.

---

### Task 1: Online registry (backend, pure) and its API types

**Files:**
- Create: `backend/src/online.rs`
- Modify: `backend/src/lib.rs` (add `pub mod online;`)
- Modify: `backend/src/api.rs` (new types; `export_all` lines)
- Modify: `api-types/` (regenerated)

**Interfaces:**
- Produces (in `api.rs`, all `#[derive(Serialize, Deserialize, TS, Clone, Copy?, Debug, PartialEq, Eq)]`, `#[serde(rename_all = "snake_case")]` on enums):
  - `pub enum UserStatus { Online, Away, Dnd, Invisible }` with `pub fn as_db(self) -> &'static str` and `pub fn from_db(s: &str) -> Option<UserStatus>` (`"online"`, `"away"`, `"dnd"`, `"invisible"`).
  - `pub enum PresenceState { Online, Away, Dnd, Offline }`.
  - `pub struct UserPresence { #[ts(type = "number")] pub user_id: i64, pub state: PresenceState }`.
  - `pub struct SetStatusRequest { pub status: UserStatus }` (body of `POST /api/me/status`).
  - `ServerMessage::PresenceUpdated { #[ts(type = "number")] user_id: i64, state: PresenceState }`.
  - `ServerMessage::StatusUpdated { status: UserStatus, #[serde(skip)] #[ts(skip)] user_id: i64 }` (own connections only, like `MuteUpdated`).
  - `ClientMessage::Idle { idle: bool }`.
  - `ServerMessage::HelloOk` gains `status: UserStatus` and `presence: Vec<UserPresence>` (filled in Task 2; in this task fill them with `UserStatus::Online` and `vec![]` in `ws/mod.rs` so the build stays green).
- Produces (in `online.rs`):
  - `pub type ConnId = u64;`
  - `#[derive(Default)] pub struct Online { .. }`
  - `pub fn connect(&mut self, user_id: i64, db_status: UserStatus) -> (ConnId, Vec<ServerMessage>)`
  - `pub fn disconnect(&mut self, user_id: i64, conn: ConnId) -> Vec<ServerMessage>`
  - `pub fn set_idle(&mut self, user_id: i64, conn: ConnId, idle: bool) -> Vec<ServerMessage>`
  - `pub fn set_status(&mut self, user_id: i64, status: UserStatus) -> Vec<ServerMessage>`
  - `pub fn state_of(&self, user_id: i64) -> PresenceState`
  - `pub fn snapshot(&self) -> Vec<UserPresence>` (only states other than `Offline`, ascending `user_id`)
  - Every mutator returns `vec![PresenceUpdated { user_id, state }]` only when `state_of(user_id)` changed, else `vec![]`. It never returns `StatusUpdated` (the route sends that).

Rules (spec "States"): no connection → `Offline`; `Invisible` → `Offline`; `Dnd` → `Dnd`; `Away` → `Away`; `Online` → `Away` when every connection is idle, else `Online`. **The registry keeps a user's status once it knows it, also with zero connections; `connect` uses `db_status` only when the registry has no status for that user** (this closes the race in Review Focus 2). `disconnect` of an unknown connection is a no-op. Connection ids are unique for the process (a counter).

- [ ] **Step 1: Write the failing tests** (in `online.rs`, `#[cfg(test)] mod tests`)

```rust
fn ev(user_id: i64, state: PresenceState) -> Vec<ServerMessage> {
    vec![ServerMessage::PresenceUpdated { user_id, state }]
}

#[test] fn first_connection_goes_online() {
    let mut o = Online::default();
    let (_, e) = o.connect(1, UserStatus::Online);
    assert_eq!(e, ev(1, PresenceState::Online));
    assert_eq!(o.state_of(1), PresenceState::Online);
}
#[test] fn second_connection_and_first_disconnect_send_nothing() { /* connect a, b → b: vec![]; disconnect a → vec![]; disconnect b → ev(1, Offline) */ }
#[test] fn away_only_when_every_connection_is_idle() { /* a,b; idle a → []; idle b → ev(Away); active a → ev(Online) */ }
#[test] fn idle_never_changes_dnd_away_or_invisible() { /* status Dnd: idle all → [], state Dnd; same for Away (manual) and Invisible (state Offline) */ }
#[test] fn manual_status_changes() { /* connected Online: set Away → ev(Away); set Invisible → ev(Offline); set Online → ev(Online); set Online again → [] */ }
#[test] fn invisible_connect_sends_nothing() { /* connect(1, Invisible) → [], state Offline, snapshot empty */ }
#[test] fn status_set_while_disconnected_wins_over_stale_db_value() {
    let mut o = Online::default();
    assert_eq!(o.set_status(1, UserStatus::Dnd), vec![]);
    let (_, e) = o.connect(1, UserStatus::Online); // stale DB read
    assert_eq!(e, ev(1, PresenceState::Dnd));
}
#[test] fn disconnect_of_unknown_connection_is_a_noop() { /* disconnect(1, 999) → [], also for an unknown user */ }
#[test] fn snapshot_lists_non_offline_by_user_id() { /* users 3 (Online), 1 (Dnd), 2 (Invisible) → [1 Dnd, 3 Online] */ }
#[test] fn no_event_ever_carries_invisible() {
    // Drive a sequence through every mutator with Invisible involved; serialize every returned event
    // with serde_json and assert none contains "invisible".
}
```

`ServerMessage` needs `PartialEq` for these asserts; derive it if missing (no behavior change).

- [ ] **Step 2: Run them and see them fail**

Run (in `backend/`): `cargo test --lib online::`
Expected: compile errors (types and `Online` missing).

- [ ] **Step 3: Add the API types and implement `Online`**

`HashMap<i64, Entry>` with `Entry { status: Option<UserStatus>, conns: HashMap<ConnId, bool> }` is enough; compute the state before and after each mutation and emit on change. In `ws/mod.rs`, fill the two new `HelloOk` fields with placeholders (see Interfaces). Add `UserStatus`, `PresenceState`, `UserPresence`, `SetStatusRequest` to `export_all`.

- [ ] **Step 4: Run the tests and regenerate the types**

Run: `cargo test --lib online::` → PASS. Then `$env:UPDATE_API_TYPES="1"; cargo test --test api_types; Remove-Item Env:UPDATE_API_TYPES` and `cargo test --test api_types` → PASS.

- [ ] **Step 5: Commit**

```bash
git add backend/src/online.rs backend/src/lib.rs backend/src/api.rs backend/src/ws/mod.rs api-types
git commit -m "feat(backend): online registry and presence API types"
```

---

### Task 2: Migration 0007 and the WebSocket wiring (register, idle, hello_ok, broadcast)

**Files:**
- Create: `backend/migrations/0007_user_status.sql`
- Create: `backend/src/status.rs` (DB access; the route comes in Task 3)
- Modify: `backend/src/state.rs` (field `online` + `update_online`)
- Modify: `backend/src/main.rs`, `backend/src/auth/mod.rs` (test `AppState` literal), `backend/tests/common/mod.rs` (add `online: Default::default()`)
- Modify: `backend/src/ws/mod.rs` (handshake, `client_loop`, `handle_socket`)
- Test: `backend/tests/migrations.rs`, create `backend/tests/online.rs`

**Interfaces:**
- Consumes: Task 1's `Online`, `UserStatus`, `PresenceState`, `UserPresence`, `ClientMessage::Idle`.
- Produces:
  - Migration: `ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online', 'away', 'dnd', 'invisible'));`
  - `status::load(pool: &SqlitePool, user_id: i64) -> Result<UserStatus, ApiError>` (unknown text → `UserStatus::Online` and a `warn!`).
  - `AppState.online: Arc<std::sync::Mutex<Online>>`; `AppState::update_online(&self, f: impl FnOnce(&mut Online) -> Vec<ServerMessage>)` (same lock policy as `update_presence`: send to the hub while holding the lock; recover a poisoned lock with `into_inner()`; never `.await` under it) and `AppState::read_online<R>(&self, f: impl FnOnce(&Online) -> R) -> R`.
  - `pub struct OnlineGuard { state: AppState, user_id: i64, conn: ConnId }` (in `state.rs`) whose `Drop` calls `state.update_online(|o| o.disconnect(user_id, conn))`.
  - `client_loop` gains a last parameter `on_client: impl FnMut(ClientMessage)`; text frames after hello that parse as `ClientMessage::Idle` are passed to it (any other frame is still ignored, as today; every frame still resets the idle deadline).

Order inside `handshake` (spec "Server"): session lookup → `hub.subscribe()` → `status::load` → `state.update_online(|o| { let (c, e) = o.connect(user.id, db_status); conn = c; e })` → build the snapshot with `status` = the status the registry now holds for the user (add `pub fn status_of(&self, user_id: i64) -> Option<UserStatus>` to `Online`; `status_of(user.id).unwrap_or(db_status)`) and `presence: state.read_online(|o| o.snapshot())`. The guard is created right after `connect` and returned with the handshake result, so a failing snapshot drops it. `OnlineGuard` lives in `state.rs` as `pub struct OnlineGuard` with `pub fn new(state: AppState, user_id: i64, conn: ConnId) -> Self`, so integration tests can build one. In `handle_socket`, the guard lives until `client_loop` returns; `on_client` maps `Idle { idle }` to `state.update_online(|o| o.set_idle(user_id, conn, idle))`. `Hello` after hello is ignored.

- [ ] **Step 1: Write the failing tests**

In `tests/migrations.rs`:
```rust
#[tokio::test]
async fn migration_0007_adds_status_with_default_and_check() {
    // pragma_table_info('users'): column "status", notnull 1, dflt_value "'online'";
    // a registered user reads 'online'; UPDATE users SET status = 'busy' fails; 'dnd' succeeds.
}
```
In `tests/online.rs` (copy `register_member` / `connected` helpers from `tests/mentions.rs`; add `async fn next_presence(ws, user_id) -> PresenceState` that skips other events until a `PresenceUpdated` for `user_id`, failing after `common::WAIT`; and `async fn no_presence_for(ws, user_id, wait: Duration)` asserting none arrives):
```rust
#[tokio::test] async fn hello_ok_lists_presence_and_my_status() {
    // admin connected; ana connects: ana's hello_ok has status == Online and presence containing
    // (admin, Online) and (ana, Online)
}
#[tokio::test] async fn connect_and_close_are_broadcast() {
    // admin ws; ana connects → admin: next_presence(ana) == Online; ana closes → == Offline
}
#[tokio::test] async fn a_second_connection_sends_nothing() {
    // ana a1 open; admin ws; ana a2 connects → no_presence_for(admin, ana, 300ms); a2 closes → none; a1 closes → Offline
}
#[tokio::test] async fn idle_on_every_connection_makes_away() {
    // ana a1, a2; a1 sends {"type":"idle","idle":true} → none; a2 sends it → Away; a1 sends false → Online
}
#[tokio::test] async fn invisible_user_never_shows_to_others() {
    // UPDATE users SET status='invisible' for ana; admin ws; ana connects: admin gets no presence for ana,
    // ana's hello_ok.status == Invisible, admin's next hello_ok.presence has no ana; ana closes → still none
}
#[tokio::test] async fn disabling_a_user_takes_them_offline() {
    // ana connected; admin disables ana (POST /api/users/{id}/disable) → admin: next_presence(ana) == Offline
}
#[tokio::test] async fn an_unknown_client_frame_is_ignored() {
    // ana sends {"type":"nope"} and "garbage"; then idle true → admin still sees Away (connection alive)
}
```
In `ws/mod.rs` tests: update every `client_loop(..)` call with `|_| {}`; add
```rust
#[tokio::test] async fn idle_frame_reaches_on_client() { /* push Message::Text(r#"{"type":"idle","idle":true}"#) into `incoming`; assert the closure got ClientMessage::Idle { idle: true } */ }
```
In `tests/online.rs`:
```rust
#[tokio::test] async fn online_guard_disconnects_on_drop() {
    // app.state.update_online(|o| { let (c, e) = o.connect(7, UserStatus::Online); conn = c; e });
    // let g = OnlineGuard::new(app.state.clone(), 7, conn); drop(g);
    // app.state.read_online(|o| o.state_of(7)) == PresenceState::Offline
}
```

- [ ] **Step 2: Run them and see them fail**

Run: `cargo test --test online --test migrations` and `cargo test --lib ws::` → FAIL (missing column, no events, signature mismatch).

- [ ] **Step 3: Implement** the migration, `status::load`, the `AppState` field and helpers (update all three `AppState` literals), the handshake order, the guard and `on_client`.

- [ ] **Step 4: Run the backend suite**

Run: `cargo test` → all PASS; `cargo clippy --all-targets -- -D warnings` → no warnings; `cargo fmt --check` → clean.

- [ ] **Step 5: Commit**

```bash
git add backend
git commit -m "feat(backend): online presence over the WebSocket (migration 0007)"
```

---

### Task 3: `POST /api/me/status` and the own-only `status_updated`

**Files:**
- Modify: `backend/src/status.rs` (handler), `backend/src/lib.rs` (route), `backend/src/ws/mod.rs` (filter)
- Test: `backend/tests/online.rs`

**Interfaces:**
- Consumes: Task 2's `status.rs`, `AppState::update_online`, `SetStatusRequest`.
- Produces: `status::set(State<AppState>, AuthUser, ApiJson<SetStatusRequest>) -> Result<StatusCode, ApiError>`, route `.route("/api/me/status", post(status::set))`, returns `204`. It runs `UPDATE users SET status = ? WHERE id = ?` (one statement, no transaction needed), then `state.update_online(|o| o.set_status(user.id, req.status))`, then `state.hub.send(ServerMessage::StatusUpdated { status, user_id })` — always, also when unchanged (idempotent, keeps a second PC in sync after its own reconnect). In `client_loop`, add `ServerMessage::StatusUpdated { user_id: owner, .. }` to the owner-only filter next to `MuteUpdated`.

- [ ] **Step 1: Write the failing tests** (`tests/online.rs`)

```rust
#[tokio::test] async fn set_status_round_trip() {
    // ana a1, a2; bia b; admin ws.
    // POST {"status":"dnd"} as ana → 204; DB status 'dnd';
    // a1 and a2 receive StatusUpdated { status: Dnd }, b receives none;
    // admin: next_presence(ana) == Dnd.
    // POST {"status":"invisible"} → admin: Offline; POST {"status":"online"} → admin: Online.
}
#[tokio::test] async fn set_status_rejects_bad_bodies_and_anonymous() {
    // {"status":"busy"} → 400 {"code":"invalid_body"}; {} → same; no Authorization → 401
}
#[tokio::test] async fn status_survives_a_reconnect() {
    // POST away with no open connection; connect → hello_ok.status == Away; admin sees Away
}
```

- [ ] **Step 2: Run them and see them fail** — `cargo test --test online set_status` → FAIL (404).
- [ ] **Step 3: Implement** the handler, the route and the filter.
- [ ] **Step 4: Run** `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` → all clean.
- [ ] **Step 5: Commit** — `git commit -m "feat(backend): POST /api/me/status with own-only status_updated"`

---

### Task 4: App state, WebSocket idle reporting and the status API call

**Files:**
- Modify: `app/src/state/reducer.ts`, `app/src/state/reducer.test.ts`
- Modify: `app/src/lib/ws.ts`, `app/src/lib/ws.test.ts`
- Modify: `app/src/lib/api.ts` (+ its test file if one covers `setMute`)

**Interfaces:**
- Consumes: the regenerated `@api/index` types (`UserStatus`, `PresenceState`, `UserPresence`, the new `ServerMessage` / `ClientMessage` variants).
- Produces:
  - `ServerState` gains `online: Map<number, PresenceState>` (user id → state; **absent = offline**; kept for unknown users, filtered at display) and `myStatus: UserStatus | null` (`null` = the server sent no `status`: a server from before this change).
  - `connectEvents(...)` returns `{ close(): void; setIdle(idle: boolean): void }`. It remembers the last value; sends `{"type":"idle","idle":<v>}` when the value changes while a connection has received `hello_ok`; after every `hello_ok` it sends `idle: true` if the remembered value is true (a fresh connection starts active, so `false` needs no frame).
  - `api.setStatus(status: UserStatus): Promise<void>` → `POST /api/me/status` `{ status }`, like `setMute`.

- [ ] **Step 1: Write the failing tests**

`reducer.test.ts`:
- `hello_ok with presence and status` → `online` has the listed users, `myStatus` equals `status`.
- `hello_ok_without_presence_fields` (cast an old-shape message) → `online.size === 0`, `myStatus === null`, no throw.
- `presence_updated sets and offline deletes` → `online` updated; state `offline` removes the key.
- `presence_updated for an unknown user is kept` → key present although `users` lacks the id.
- `status_updated sets myStatus`.

`ws.test.ts` (use the file's fake sockets/timers):
- `sends idle only after hello_ok and only on change` → `setIdle(true)` before `hello_ok` sends nothing; after `hello_ok` one idle frame; `setIdle(true)` again sends nothing; `setIdle(false)` sends one `idle: false` frame.
- `resends_idle_after_reconnect` → idle true, socket closes with 1006, new socket's `hello_ok` → one `{"type":"idle","idle":true}` frame after the hello.
- `no idle frame on hello_ok when active`.

- [ ] **Step 2: Run them and see them fail** — `npm run check` (in `app/`) → FAIL.
- [ ] **Step 3: Implement** (follow the reducer's `msg.mentions ?? []` pattern for old servers: `msg.presence ?? null` → empty map, `msg.status ?? null`).
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): online state, idle frames and the status call"`

---

### Task 5: Input-idle detection (Rust + TS), wiring, and Não perturbe for toasts

**Files:**
- Create: `app/src-tauri/src/input_idle.rs`; modify `app/src-tauri/src/lib.rs` (module, `manage`, handler list)
- Create: `app/src/lib/input-idle.ts`, `app/src/lib/input-idle.test.ts`
- Modify: `app/src/App.tsx`, `app/src/ui/Shell.tsx` (`ShellProps.onIdle`), `app/src/chat/notify.ts` (+ test)

**Interfaces:**
- Produces (Rust):
  - `pub struct IdleClock { last_tick: Option<u32>, changed_at: Instant }` with `pub fn observe(&mut self, tick: u32, now: Instant)` (a tick different from the last one — including a wrap-around — resets `changed_at`) and `pub fn idle_for(&self, now: Instant) -> Duration`. **No `GetTickCount`:** idle time is measured with `Instant` since `LASTINPUTINFO.dwTime` last changed.
  - A thread started in `setup` polls `GetLastInputInfo` every 2 s into a managed `Mutex<IdleClock>`; command `#[tauri::command] fn input_idle_secs(state) -> u64`.
- Produces (TS, `input-idle.ts`):
  - `export const IDLE_AFTER_SECS = 600;`
  - `export function isIdle(idleSecs: number | null, inCall: boolean): boolean` → `!inCall && idleSecs !== null && idleSecs >= IDLE_AFTER_SECS`.
  - `export function createIdleReporter(o: { poll(): Promise<number | null>; onIdle(idle: boolean): void; timers?: TimerLike; intervalMs?: number /* 5000 */ }): { setInCall(inCall: boolean): void; stop(): void }` — calls `onIdle` only when the result changes; `setInCall(true)` reports `false` at once if it was idle.
  - `poll` is `invoke<number>("input_idle_secs")` inside Tauri, `async () => null` outside (vite/ui-shots: never idle).
- Wiring: `App.tsx` keeps the `connectEvents` handle and passes `onIdle={(v) => ws.setIdle(v)}` to `Shell` (`ShellProps.onIdle(idle: boolean): void`); `Shell` creates the reporter once and calls `setInCall(inCall)` on change.
- `NotifyContext` gains `dnd: boolean`; `shouldNotify` returns `false` when `dnd`. Shell passes `dnd: state.myStatus === "dnd"`.

- [ ] **Step 1: Write the failing tests**

Rust (`input_idle.rs`): `unchanged_tick_accumulates_idle`, `changed_tick_resets`, `wrapped_tick_counts_as_change` (`u32::MAX` → `0`), `first_observation_starts_active`.
TS (`input-idle.test.ts`, fake timers): `isIdle(599, false) === false`, `isIdle(600, false) === true`, `isIdle(9999, true) === false`, `isIdle(null, false) === false`; reporter: `reports true once after the threshold`, `reports false on the next active poll`, `setInCall(true) reports false at once`, `never reports when poll returns null`.
`notify.test.ts`: `no toast while dnd` (a mention that would notify returns `false` with `dnd: true`).

- [ ] **Step 2: Run them and see them fail** — `cargo test` in `app/src-tauri` (with `CARGO_TARGET_DIR`, Global Constraints); `npm run check` → FAIL.
- [ ] **Step 3: Implement.** `GetLastInputInfo` from `windows_sys::Win32::UI::Input::KeyboardAndMouse` (`LASTINPUTINFO { cbSize: size_of::<LASTINPUTINFO>() as u32, dwTime: 0 }`).
- [ ] **Step 4: Run** `cargo test`, `cargo clippy --all-targets -- -D warnings` (app/src-tauri) and `npm run check` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): automatic away from input idle; no toasts while busy"`

---

### Task 6: `--away` token, contrast gate rows and the status mark

**Files:**
- Modify: `app/src/theme/tokens.css`, `design/tools/palettes.mjs` (and skin B there if tokens are listed per skin), `app/src/ui/shell-css.test.ts`, `app/src/ui/shell.css`, `app/src/ui/Avatar.tsx`
- Modify: `app/src/copy.ts`

**Interfaces:**
- Produces:
  - Token `--away: #f0b43c;` (user exception, spec "Status marks").
  - `CONTRAST_CHECKS` += `{ fg: "away", bg: "panel", min: 3, what: "Lua de ausente (gráfico)" }`; `DISTANCE_CHECKS` += `{ a: "away", b: "speak", what: "Ausente × falando" }`, `{ a: "away", b: "danger", what: "Ausente × perigo" }`. **Not** away×accent nor away×live (the recorded exception); add a comment pointing to the spec.
  - `export type ShownState = PresenceState | "invisible";` (in `app/src/ui/people-model.ts`, created here with only this type, filled in Task 7).
  - `Avatar` gains `status?: ShownState`, rendering `<i className={`st st-${status}`} />` inside the circle. CSS: `.st` 10 px mark at the bottom-right, cut out with `box-shadow: 0 0 0 2.5px var(--st-cut, var(--panel))` (not a border; the parent sets `--st-cut` where its background differs, e.g. `.me-bar`); `st-online` filled `--speak`; `st-away` crescent in `--away`; `st-dnd` `--danger` with a bar; `st-offline` and `st-invisible` a hollow `--faint` ring. Shapes as in the approved mockups.
  - `copy.status = { online: "Disponível", away: "Ausente", dnd: "Não perturbe", invisible: "Invisível", offline: "Offline" }`.
- `shell-css.test.ts`: new guard `--away is never text` (no `color:` declaration uses `var(--away)`).

- [ ] **Step 1: Write the failing checks:** add the three gate rows to `palettes.mjs` and the `--away is never text` guard to `shell-css.test.ts`; add an `Avatar` test `status renders the mark class` (`st st-away` present for `status="away"`, absent without `status`).
- [ ] **Step 2: Run** `node design/tools/contrast.mjs --css app/src/theme/tokens.css` → exit 1 (`--away` missing); `npm run check` → the `Avatar` test fails.
- [ ] **Step 3: Implement** the token, `Avatar`'s `status`, the CSS and the copy.
- [ ] **Step 4: Run** `node design/tools/contrast.mjs --css app/src/theme/tokens.css` → exit 0, the three new rows listed and passing; `npm run check` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): --away token and status marks on avatars"`

---

### Task 7: People column model and component

**Files:**
- Modify: `app/src/ui/people-model.ts`; create `app/src/ui/people-model.test.ts`
- Create: `app/src/ui/PeoplePanel.tsx`; modify `app/src/ui/shell.css`, `app/src/copy.ts`

**Interfaces:**
- Consumes: `ServerState.online`, `ServerState.myStatus`, `ServerState.users`, `ServerState.presence` (voice), `ServerState.channels`; `ShownState`, `Avatar.status`, `copy.status`.
- Produces:
  - `export type PersonRow = { id: number; name: string; shown: ShownState; line: string | null };`
  - `export function myShown(s: ServerState): ShownState` → `"invisible"` when `s.myStatus === "invisible"`, else `s.online.get(s.me.id) ?? "online"`.
  - `export function peopleColumn(s: ServerState): { online: PersonRow[]; offline: PersonRow[] }`.
  - `export function PeoplePanel(p: { rows: { online: PersonRow[]; offline: PersonRow[] }; className?: string })`: `<aside className="people-col" aria-label="Pessoas">`, headings `copy.people.online(n)` / `copy.people.offline(n)`, a `<ul>` each; each `<li>` has the `Avatar` (size `sm`, with `status`), the name, the second line, and a visually hidden state label (`copy.status[...]`) so the state is not color/shape only for screen readers. No click handler (spec: no action on a person).
  - `copy.people = { title: "Pessoas", online: (n) => \`Online — ${n}\`, offline: (n) => \`Offline — ${n}\`, inRoom: (name) => \`na ${name}\`, show: "Mostrar pessoas", hide: "Esconder pessoas" }`.

Rules (spec "Content"): disabled users never listed; users only from `s.users`; me included with `myShown`. A person is in Online when their shown state is `online`/`away`/`dnd` (for me: anything but `invisible`/`offline`). Each group sorted by `name.localeCompare(other, "pt-BR", { sensitivity: "base" })`. Second line: in Online, `inRoom(<room name>)` when the person is in a voice room (from `s.presence`), else `copy.status.away` / `copy.status.dnd` for those states, else `null`; in Offline, `copy.status.invisible` for me while invisible, else `null` — **never** `inRoom` in Offline.

- [ ] **Step 1: Write the failing tests** (`people-model.test.ts`): `groups online/away/dnd as online`, `absent from online map is offline`, `sorts by name, pt-BR, ignoring case and accents`, `room line wins over the state line`, `offline row never shows the room` (user in `presence` but not in `online`), `me invisible sits in offline with "Invisível"`, `disabled users never listed`, `myShown follows myStatus then online map`.
- [ ] **Step 2: Run** `npm run check` → FAIL.
- [ ] **Step 3: Implement** the model, `PeoplePanel` and its CSS (`.people-col`: 220 px, `--panel`, `--radius-lg`, the sidebar's ring shadow; offline rows dimmed with the avatar at reduced opacity and the name in `--faint`; second line `--t-xs` in `--muted`, one line with ellipsis).
- [ ] **Step 4: Run** `npm run check` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): people column model and panel"`

---

### Task 8: Column placement, the "Pessoas" button and its saved choice

**Files:**
- Create: `app/src/ui/people-place.ts`, `app/src/ui/people-place.test.ts`
- Modify: `app/src/settings/settings.ts` (+ test), `app/src/ui/icons.tsx` (+ `icons.test.tsx` if it lists names), `app/src/ui/Shell.tsx`, `app/src/ui/Stage.tsx`, `app/src/ui/ChatBand.tsx`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: Task 7's `PeoplePanel`, `peopleColumn`; `chatLayout` / `chatStep` / `onChatEscape` path in `Shell`.
- Produces:
  - `Settings.peopleOpen: boolean`, default `true`, parsed with `bool(...)` like `chatOpenInCall`.
  - `people-place.ts`:
    - `export type PeopleView = "beside" | "split" | "none";`
    - `export function peopleView(v: { saved: boolean; watching: boolean; watchOpen: boolean; fullscreen: boolean }): PeopleView` → full screen `none`; watching → `watchOpen ? "split" : "none"`; else `saved ? "beside" : "none"`.
    - `export function peopleToggle(v: { saved: boolean; watching: boolean; watchOpen: boolean }): { saved: boolean; watchOpen: boolean; closeChatPanel: boolean }` → watching: flip `watchOpen`, `saved` unchanged, `closeChatPanel` = the new `watchOpen`; not watching: flip `saved`, `closeChatPanel: false`.
    - `export function watchOpenAfter(v: { wasWatching: boolean; watching: boolean; watchOpen: boolean; chatLayout: ChatLayout }): boolean` → `false` when watching just started, or when `chatLayout === "panel"` (a chat opened in the panel closes the column); else `watchOpen`.
  - Icon `people` in `icons.tsx` (Feather "users" path; Feather's MIT notice already ships).
  - `PeopleToggle` (in `PeoplePanel.tsx`): `{ open: boolean; onClick(): void }`, `btn icon-btn`, `aria-pressed={open}`, `title`/`aria-label` `copy.people.hide` when open else `copy.people.show`.
  - New optional prop `peopleToggle?: ReactNode` on `Stage` (rendered in `stage-head` before `p.corner`, in and out of a call), on `ChatBand` (in a call: before the chat button; out of a call: before "Entrar na chamada"), and on `ChatTitle` (only when `status` is given: the text channel's head out of a call; before the X). Shell passes the same element to whichever header is on screen; **no toggle when `state.myStatus === null`**.
  - Layout: `beside` → the `.shell` grid gets a third 220 px column (`.shell.with-people { grid-template-columns: 256px minmax(0, 1fr) 220px; }`) and `PeoplePanel` is its third child, with the stage's top margin so it starts below the title strip. `split` → `Stage` renders `PeoplePanel` (class `people-col in-split`) inside `.call-split` after the chat panel slot; CSS like `.chat-panel`: beside while the video keeps ≥ 560 px (split = window − 306; 560 + 10 + 220 = 790 → window ≥ 1096 px), else `position: absolute` over the video's right side (`@media (max-width: 1095px)`, no z-index, shadow as `.chat-panel`).
  - Opening the column while watching with the chat panel open closes the chat through the same path as the panel's X (`chatStep` with Esc semantics), so the chat's saved choice behaves as if its X was clicked.

- [ ] **Step 1: Write the failing tests**: `people-place.test.ts` covering every branch above (`fullscreen hides`, `watching starts closed whatever saved`, `toggle while watching never changes saved`, `opening while watching asks to close the chat panel`, `chat panel opening closes the column`, `saved choice returns when watching ends`); `settings.test.ts`: `peopleOpen defaults to true and parses`; a `Stage`/`ChatBand` render test (follow `Sidebar.test.tsx` style): `toggle rendered before the corner / chat button`, `toggle hidden when myStatus is null` (Shell-level: pass `peopleToggle={null}`).
- [ ] **Step 2: Run** `npm run check` → FAIL.
- [ ] **Step 3: Implement** the model, setting, icon, toggle placement, the two render sites and the CSS.
- [ ] **Step 4: Run** `npm run check` and `npm run build` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): people column placement and toggle"`

---

### Task 9: Status menu and second line in the own-user bar

**Files:**
- Modify: `app/src/ui/Menu.tsx` (+ test if present), `app/src/ui/Sidebar.tsx`, `app/src/ui/Sidebar.test.tsx`, `app/src/ui/Shell.tsx`, `app/src/ui/shell.css`, `app/src/copy.ts`

**Interfaces:**
- Consumes: `myShown`, `copy.status`, `api.setStatus`, `Avatar.status`.
- Produces:
  - `MenuItem` gains optional `hint?: string` (a second, `--muted` line) and `checked?: boolean` (renders `role="menuitemradio"` with `aria-checked`, and a check mark); `icon` becomes optional when `mark?: ReactNode` is given (the status mark in place of an icon). Existing menus unchanged.
  - `MenuButton` gains optional `content?: ReactNode` that replaces the icon, label and chevron inside the button (keeps `aria-haspopup`, `aria-expanded`, keyboard behavior).
  - `Sidebar` `me` prop gains `status: ShownState | null` and the prop `onSetStatus(s: UserStatus): void`. With `status !== null`: the avatar in the bar shows the mark and the `.who` block becomes the `MenuButton` (`content` = name + second line) with four items in this order: `online` "Disponível"; `away` "Ausente", hint "entra sozinho após 10 min parado"; `dnd` "Não perturbe", hint "sem avisos do Windows"; `invisible` "Invisível", hint "aparece offline para os outros"; `checked` on `state.myStatus`. With `status === null` (old server) the bar is as today.
  - Shell: `location` = in a call `meLocation(...)` as today; out of a call, when `state.myStatus !== null`, `{ text: copy.status[myShown(state)], inCall: false }` (so automatic away reads "Ausente"); else `meLocation(...)`. `onSetStatus` → `api.setStatus(s).catch((e) => console.warn("status: set failed", e))` (no optimistic update: `status_updated` updates the bar).
  - Copy: `copy.statusMenu = { label: "Mudar status", awayHint: "entra sozinho após 10 min parado", dndHint: "sem avisos do Windows", invisibleHint: "aparece offline para os outros" }`.

- [ ] **Step 1: Write the failing tests** (`Sidebar.test.tsx` style): `name opens the status menu with four items and the current one checked`, `choosing an item calls onSetStatus`, `old server keeps the plain bar`, `out of a call the second line shows the state`; a `Menu` test: `hint and checked render; items without them unchanged`.
- [ ] **Step 2: Run** `npm run check` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run check` and `npm run build` → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(app): status menu in the own-user bar"`

---

### Task 10: Checks on the test stack and the results file

**Files:**
- Create: `docs/plans/2026-11-13-plan-presence-results.md`

- [ ] **Step 1: Full suites.** Backend: `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`. Tauri: `cargo test`, `cargo clippy --all-targets -- -D warnings`. App: `npm run check`, `npm run build`. Gate: `node design/tools/contrast.mjs --css app/src/theme/tokens.css`. All must pass; paste the summary lines into the results file.
- [ ] **Step 2: Test stack.** Stop the local stack, start it on the test database (`deploy/start-local.ps1 -Config backend\config.e2e.local.toml`); confirm migration `0007` applied to `data/e2e`; run `backend/scripts/e2e.ps1` → PASS.
- [ ] **Step 3: Headless visual check** with `app/scripts/ui-shots.ps1 -Start -Clients 2 -Size 960x600` on test accounts, screenshots of: out of call with the column; the status menu open; client B away/busy/invisible as seen by A (set through the menu; away also by `POST` is fine); in a call on the perch with the column; **in a call with a chat open and the column open (the band must fit: if it does not, stop and bring it to the user — spec)**; the column closed; a wider size (`-Size 1280x800`). If a watched share cannot be produced headless, record that the watched-share overlay is checked at M1.
- [ ] **Step 4: Leave the definitive stack running** (`deploy/start-local.ps1` with its default config) and say so in the results.
- [ ] **Step 5: Results file** with the outputs, screenshots' paths, anything not verified, and commit — `git commit -m "docs(presence): results of the checks"`.

---

### Task 11: Merge, deploy and M1 (user-gated)

Each step waits for the user's ok in chat.
- [ ] **Merge** `feature/presence` into `main` (fast-forward if possible; the spec's header list may conflict with other amendments made on `main` meanwhile: keep both entries).
- [ ] **Deploy:** back up the definitive database to `backend\data\main\app.db.<date>-before-0007`, then start the new backend (migration `0007`), like `0003`–`0006`.
- [ ] **Installer** for the group: `npm run tauri build -- --bundles nsis` with `CARGO_TARGET_DIR` in a fresh dir if App Control blocks (CLAUDE.md, 4d note).
- [ ] **M1 (user and group):** two or more people; the four states; automatic away after 10 min (and never in a call); invisible in and out of a call; the column in and out of a call and while watching a share (overlay at the window minimum, beside on a wide window, chat and column alternating); toasts silent while busy. Record the outcome in the results file and suggest the CLAUDE.md "Online presence" notes.
