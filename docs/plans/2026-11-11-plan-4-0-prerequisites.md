# Plan 4.0 — Before the chat (WebSocket session check, per-server storage) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close a user's other WebSocket connections after a password change and after `--reset-password` (and after logout and expiry) within 20 s, and keep per-person app data under the server's address.

**Architecture:** Each WebSocket connection keeps the hash of the token it said hello with and asks the database whether that session is still live, once before forwarding anything and then every 20 s; a gone session closes the connection with `4001`. This works across processes (the CLI) because the database row is the signal. In the app, a `StorageLike` wrapper prefixes keys with the server's origin; a one-time migration moves today's three per-person keys under the saved server's origin.

**Tech Stack:** Rust (axum 0.8.9, tokio 1.54.1, sqlx 0.9.0), React 19 + TypeScript, vitest 5. No new crate, npm package, Cargo feature, schema change or config key.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` — Backend ("WebSocket session check (plan 4.0)"), Client behavior ("Per-server storage (plan 4.0)"), "Plan 4 (chat)" → Stages (4.0) and Mandatory checks (4.0). Base: `main` after the spec commit. Branch: `plan-4/0-prerequisites`.

## Global Constraints

- Code, identifiers, logs and commits in English; UI text pt-BR (this plan adds none).
- Backend errors are always `{"code": "..."}`; every read-then-write transaction uses `BEGIN IMMEDIATE`.
- Close codes stay as they are: `4001` unauthorized → the app goes back to login (`app/src/lib/ws.ts:148-151`).
- Session check interval: **20 s** (the ping interval, `PING_INTERVAL`), plus one check before the first forwarded event.
- A failed check (database error) never drops the connection: it is logged and the next tick tries again.
- Per-server keys: the three keys `volumes.v1`, `share-volumes.v1`, `share-prefs.v1`. Everything in `settings.v1` stays global, and so does `session.v1`.
- Migration in two app starts (user, 2026-11-11, because WebView2 lost writes in 3d): one start copies and marks `copied`; a later start deletes the old keys only if every copy is there, then marks `2`. Never delete an old key whose copy is not there.
- No new dependency of any kind. Approved backend deps: the Tech Stack table of `docs/plans/2026-11-08-plan-2-minimal-backend.md` plus `futures-util` 0.3.34.
- Agents use test accounts and the test stack only (`deploy\start-local.ps1 -Config backend\config.e2e.local.toml`); the definitive stack is running again at the end of each block; never touch `tailscale serve`.
- Anything that opens a window or can take the focus (`tauri dev`, the built exe, the installer) needs the user's ok in chat for that run, after a process check (no game, no anti-cheat). Such steps are marked **[needs ok]**.
- Commit only what each task lists; merge and push only with the user's ok.

## Review Focus

1. A database hiccup during a check (busy, timeout) must not log people out: the connection stays and the next tick checks again → Task 1, `session_check_error_keeps_connection`.
2. The device that changed the password must stay connected while the others close → Task 2, `password_change_closes_other_sockets_keeps_current`.
3. The app killed in the middle of the migration, or a copy lost by WebView2 (plan 3d results, Task 16), must not lose volumes → Task 3, `migration_rerun_after_partial_copy_keeps_values`, `migration_keeps_old_keys_when_a_write_fails` and `second_start_recopies_a_lost_copy_and_keeps_old_keys`.
4. A saved address written differently (`https://Host.ts.net/` vs `https://host.ts.net`) must reach the same volumes → Task 3, `same_origin_written_differently_shares_keys`.
5. A session that expires during a connection closes it like a deleted one → Task 1, `is_live_false_for_expired_or_disabled`.

---

### Task 1: Session liveness and the check in the connection loop

**Files:**
- Modify: `backend/src/auth/session.rs` (add `is_live`, tests in its `mod tests`)
- Modify: `backend/src/ws/mod.rs` (`SessionCheck`, `LoopConfig`, `client_loop`, unit tests)

**Interfaces:**
- Produces: `pub async fn is_live(pool: &SqlitePool, token_hash: &[u8]) -> Result<bool, ApiError>` in `auth::session`: the same conditions as `lookup` (row exists, `expires_at > now()`, user `disabled_at IS NULL`), keyed by the stored hash.
- Produces, in `ws`:
  ```rust
  pub trait SessionCheck: Send {
      /// Ok(true) = session still live; Ok(false) = gone; Err = could not tell.
      fn is_live(&mut self) -> impl Future<Output = Result<bool, ApiError>> + Send;
  }
  ```
  `LoopConfig` gains `pub session_check_interval: Duration`. `client_loop` gains a last parameter `session: C` where `C: SessionCheck`.
- Behavior: `client_loop` checks once **before** entering the loop (so a disable or password change that committed between the hello's lookup and the hub subscription is caught), then on its own `interval_at(now + session_check_interval, session_check_interval)` arm in the `select!`. `Ok(false)` → send `close_frame(CLOSE_UNAUTHORIZED)` and return `LoopExit::Unauthorized` (same path as `UserDisabled`; update that variant's doc comment to "the session ended or the account was disabled"). `Err(e)` → `warn!("ws session check failed ({})", e.code)` and keep going.

- [ ] **Step 1: Write the failing tests for `is_live`** (in `session.rs`'s `mod tests`, reusing `test_pool` / `insert_session`)

```rust
#[tokio::test]
async fn is_live_true_for_valid_session() {
    let (_dir, pool, uid) = test_pool().await;
    let token = create(&mut pool.acquire().await.unwrap(), uid, 30).await.unwrap();
    assert!(is_live(&pool, &hash_token(&token)).await.unwrap());
}

#[tokio::test]
async fn is_live_false_after_delete() {
    let (_dir, pool, uid) = test_pool().await;
    let token = create(&mut pool.acquire().await.unwrap(), uid, 30).await.unwrap();
    delete(&pool, &token).await.unwrap();
    assert!(!is_live(&pool, &hash_token(&token)).await.unwrap());
}

#[tokio::test]
async fn is_live_false_for_expired_or_disabled() {
    let (_dir, pool, uid) = test_pool().await;
    insert_session(&pool, uid, "expired", now() - 1).await;
    assert!(!is_live(&pool, &hash_token("expired")).await.unwrap());
    let token = create(&mut pool.acquire().await.unwrap(), uid, 30).await.unwrap();
    sqlx::query("UPDATE users SET disabled_at = 1 WHERE id = ?").bind(uid).execute(&pool).await.unwrap();
    assert!(!is_live(&pool, &hash_token(&token)).await.unwrap());
}
```

- [ ] **Step 2: Run them and see them fail**

Run: `cargo test --manifest-path backend/Cargo.toml --lib auth::session`
Expected: compile error `cannot find function 'is_live'`. Keep 2–3 lines of this output for the report.

- [ ] **Step 3: Implement `is_live`**, one `SELECT EXISTS(...)` with the `lookup` conditions bound to `token_hash`.

- [ ] **Step 4: Run them and see them pass** — same command, expected `3 passed` among the session tests.

- [ ] **Step 5: Write the failing loop tests** (in `ws/mod.rs`'s `mod tests`)

Add a test fake `FakeCheck { answers: Arc<Mutex<VecDeque<Result<bool, ApiError>>>>, calls: Arc<AtomicUsize> }` that pops the next answer (the last one repeats) and an `AlwaysLive` fake; the existing four tests pass `AlwaysLive`, and `cfg()` sets `session_check_interval` to 3600 s. New tests (each wrapped in `timeout(5 s)` like the others):

```rust
// The session was already gone when the loop started: nothing but the close frame is sent.
async fn gone_session_at_start_closes_4001_before_any_event() {
    // hub.send(event(0)) BEFORE spawning the loop with FakeCheck [Ok(false)]
    // assert exit == LoopExit::Unauthorized; sent == [Close 4001]
}
// Live at start, gone at the next tick (interval 50 ms).
async fn session_gone_later_closes_4001() {
    // FakeCheck [Ok(true), Ok(false)]; assert exit == Unauthorized; last sent frame is Close 4001
}
// A failed check keeps the connection (interval 20 ms).
async fn session_check_error_keeps_connection() {
    // FakeCheck [Ok(true), Err(ApiError::internal("db busy"))]  (repeats Err)
    // wait until calls >= 3; hub.send(event(0)); wait until it was forwarded as Text;
    // incoming_tx.send(Close) → exit == LoopExit::ClientClosed
}
```

- [ ] **Step 6: Run them and see them fail**

Run: `cargo test --manifest-path backend/Cargo.toml --lib ws::`
Expected: compile errors (`SessionCheck` / `session_check_interval` not found). Keep 2–3 lines.

- [ ] **Step 7: Implement `SessionCheck` and the loop changes** as described in Interfaces. The database wiring is Task 2; so that this task compiles on its own, `handle_socket` sets `session_check_interval: PING_INTERVAL` and passes a temporary `struct NoCheck;` (always `Ok(true)`), which Task 2 deletes.

- [ ] **Step 8: Run the backend tests** — `cargo test --manifest-path backend/Cargo.toml`; expected all pass (the four existing loop tests unchanged in behavior).

- [ ] **Step 9: Lint and commit**

Run: `cargo fmt --manifest-path backend/Cargo.toml -- --check` and `cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings` (both clean).

```bash
git add backend/src/auth/session.rs backend/src/ws/mod.rs
git commit -m "feat(ws): re-check the session on every connection"
```

---

### Task 2: Wire the check to the database and prove it end to end

**Files:**
- Modify: `backend/src/ws/mod.rs` (`handshake` return, `DbSessionCheck`, `handle_socket`; delete `NoCheck`)
- Modify: `backend/tests/common/ws.rs` (add `ws_expect_close_within`)
- Create: `backend/tests/ws_sessions.rs`
- Modify: `backend/README.md` (the `--reset-password` paragraph)

**Interfaces:**
- Consumes: `session::is_live`, `SessionCheck`, `client_loop(…, session)` from Task 1.
- Produces: `handshake` returns `Option<(i64, Vec<u8>, broadcast::Receiver<ServerMessage>, ServerMessage)>`, the `Vec<u8>` being `session::hash_token(&token)`. `struct DbSessionCheck { pool: SqlitePool, token_hash: Vec<u8> }` implements `SessionCheck` with `session::is_live`. `handle_socket` passes it with `session_check_interval: PING_INTERVAL`.
- Produces (test helper): `pub async fn ws_expect_close_within(ws: &mut WsStream, wait: Duration) -> u16` in `tests/common/ws.rs`, same as `ws_expect_close` with a caller-chosen wait.

- [ ] **Step 1: Write the failing integration tests** in `backend/tests/ws_sessions.rs` (copy `register_member` from `tests/users.rs`; the real interval is 20 s, so each test waits up to 25 s; they run in parallel):

```rust
const CHECK_WAIT: Duration = Duration::from_secs(25);

#[tokio::test]
async fn password_change_closes_other_sockets_keeps_current() {
    // admin logs in twice → tokens a, b; ws_hello on both.
    // POST /api/me/password with a (PW → "brand-new-password") → 204; note the instant.
    // assert ws_expect_close_within(&mut ws_b, CHECK_WAIT) == 4001
    // sleep until 22 s after the change (every connection has had a check by then),
    // then the admin creates a voice channel with token a →
    // ws_a receives ServerMessage::ChannelCreated (it stayed open).
}

#[tokio::test]
async fn reset_password_closes_all_sockets() {
    // bob: two ws connections (register token + a login token).
    // backend::users::reset_password(&app.pool, "bob") — the CLI's code path, which never touches the hub.
    // both: ws_expect_close_within(.., CHECK_WAIT) == 4001
}

#[tokio::test]
async fn logout_closes_that_socket() {
    // admin ws with token a; POST /api/auth/logout with a → 204;
    // ws_expect_close_within(&mut ws_a, CHECK_WAIT) == 4001
}
```

- [ ] **Step 2: Run them and see them fail**

Run: `cargo test --manifest-path backend/Cargo.toml --test ws_sessions`
Expected: the three tests FAIL after ~25 s (no close arrives; `NoCheck` always says live). Keep 2–3 lines.

- [ ] **Step 3: Implement** `DbSessionCheck`, the new `handshake` return, and pass it from `handle_socket`; delete `NoCheck`.

- [ ] **Step 4: Run them and see them pass** — same command, expected `3 passed` in about 25 s. Then the whole suite: `cargo test --manifest-path backend/Cargo.toml` (the existing `disabled_user_ws_is_closed_4001` still closes at once through the event).

- [ ] **Step 5: Update `backend/README.md`**: in the `--reset-password` paragraph, after "deletes that user's sessions", add that the user's open app connections are closed (code 4001, back to login) within 20 s, because every connection re-checks its session; and in the same section note that a password change in the app closes the user's other connections the same way.

- [ ] **Step 6: Lint and commit** (fmt and clippy as in Task 1)

```bash
git add backend/src/ws/mod.rs backend/tests/common/ws.rs backend/tests/ws_sessions.rs backend/README.md
git commit -m "feat(ws): close a user's other connections when their session ends"
```

---

### Task 3: Per-server storage in the app, with its migration

**Files:**
- Create: `app/src/settings/server-storage.ts`
- Create: `app/src/settings/server-storage.test.ts`
- Modify: `app/src/App.tsx` (run the migration once, before `initialScreen()` is first used)
- Modify: `app/src/ui/Shell.tsx:65-98, 225, 298, 310, 327` (use the scoped storage)

**Interfaces:**
- Consumes: `StorageLike`, `loadSession`, `loadSettings` (`settings/settings.ts`); `normalizeServerUrl` (`lib/server-url.ts`).
- Produces:
  ```ts
  /** Keys of this storage live under `srv:<origin>:<key>`; `serverUrl` is normalized first. */
  export function serverStorage(storage: StorageLike, serverUrl: string): StorageLike;
  /** Moves the per-person keys under the saved server's origin over two starts. Safe to run on every start. */
  export function migrateToServerStorage(storage: StorageLike): void;
  export const PER_SERVER_KEYS = ["volumes.v1", "share-volumes.v1", "share-prefs.v1"] as const;
  export const LAYOUT_KEY = "storage-layout"; // absent → "copied" → "2"
  ```
  The origin is `normalizeServerUrl(serverUrl)?.http ?? serverUrl`. The migration's origin is from `loadSession(storage)?.serverUrl`, else `loadSettings(storage).serverUrl`.
  - Marker `"2"`: does nothing.
  - No origin (marker absent or `"copied"`): deletes the three old keys (no server to attach them to) and writes `"2"`.
  - Marker absent (first start): for each old key present whose prefixed key is absent, writes the copy and reads it back (an existing prefixed key is never overwritten). If every copy landed, writes `"copied"`; if one did not (a `setItem` that throws, or a read-back that differs), writes no marker. **Deletes nothing.**
  - Marker `"copied"` (a later start): for each old key present, checks that its prefixed key exists; if one is missing, copies it again as on the first start and stops there (old keys kept, marker stays `"copied"`). If all are there, deletes the old keys, then writes `"2"`.
  `volumes.ts`, `options.ts` and `room.ts` do not change.

- [ ] **Step 1: Write the failing tests** in `server-storage.test.ts` (a `Map`-backed `StorageLike` fake, plus a variant whose `setItem` throws for one key):

```ts
test("keys are prefixed and isolated per server", ...)           // set via A, invisible via B; getItem/removeItem round-trip
test("same_origin_written_differently_shares_keys", ...)          // "https://Host.ts.net/" and "https://host.ts.net" see the same value
test("first start copies under the session's origin and deletes nothing", ...)
                                                                   // session.v1 {serverUrl:"https://a.ts.net",...}; volumes.v1 {"5":30}
                                                                   // → srv:https://a.ts.net:volumes.v1 == {"5":30}; volumes.v1 still there; storage-layout == "copied"
test("second start deletes the old keys once the copies are there", ...) // run twice → volumes.v1 gone; storage-layout == "2"
test("second_start_recopies_a_lost_copy_and_keeps_old_keys", ...) // after the first start, remove the prefixed volumes key (a lost write)
                                                                   // → second start copies it again, old keys kept, marker still "copied"; third start finishes
test("migration falls back to settings.v1.serverUrl", ...)        // no session; settings.v1 {serverUrl:"https://b.ts.net"}
test("migration without any server drops the old keys", ...)      // old keys removed, marker "2"
test("migration is a no-op once marked", ...)                     // marker "2" + a leftover volumes.v1 → untouched
test("migration_rerun_after_partial_copy_keeps_values", ...)      // prefixed key already written (a newer value), old key still there, no marker
                                                                   // → prefixed value kept (not overwritten), marker "copied"
test("migration_keeps_old_keys_when_a_write_fails", ...)          // setItem throws for the prefixed share-volumes key
                                                                   // → all three old keys still present, no marker
test("share-prefs keep the user id inside the server prefix", ...) // share-prefs.v1 {"2":{fps:60,...}} → same JSON under the prefix
```

- [ ] **Step 2: Run them and see them fail**

Run: `npm --prefix app exec vitest run src/settings/server-storage.test.ts`
Expected: FAIL, module `./server-storage` not found. Keep 2–3 lines.

- [ ] **Step 3: Implement `server-storage.ts`.**

- [ ] **Step 4: Run them and see them pass** — same command.

- [ ] **Step 5: Wire it.** `App.tsx`: call `migrateToServerStorage(storage)` at module level right after `const storage = window.localStorage;`, before `initialScreen` can run. `Shell.tsx`: inside the existing `useMemo`, build `const perServer = serverStorage(storage, session.serverUrl)` and return it; pass `perServer` to `new Call({ api, startMic: start, storage: perServer })` and use it at the `saveSharePrefs`, `getVolume`, `getShareVolume` and `loadSharePrefs` call sites. `createSettingsStore(storage)` keeps the global storage.

- [ ] **Step 6: Full app check** — `npm --prefix app run check` (tsc + all vitest) passes; `npm --prefix app run build` passes.

- [ ] **Step 7: Commit**

```bash
git add app/src/settings/server-storage.ts app/src/settings/server-storage.test.ts app/src/App.tsx app/src/ui/Shell.tsx
git commit -m "feat(app): keep per-person volumes and share choices per server"
```

---

### Task 4: Checks, results and notes

**Files:**
- Create: `docs/plans/2026-11-11-plan-4-0-results.md`
- Modify: `CLAUDE.md` (the "Before plan 4" line becomes a done note pointing to the results file)
- Modify: `docs/plans/2026-11-07-roadmap.md` (row 4 status: 4.0 done; "Start of plan 4" check under the future idea: done, per-server storage in place, saved-server list still open)

- [ ] **Step 1: Whole suite and lint** — `cargo test`, `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` (backend), `npm --prefix app run check`, `npm --prefix app run build`. Record the summary lines.

- [ ] **Step 2: Live check on the test stack** (no window, no focus): stop the definitive stack (`deploy\stop-local.ps1`), start the test stack from this branch (`deploy\start-local.ps1 -Config backend\config.e2e.local.toml`), run `backend\scripts\e2e.ps1` (must pass as before). Then with a test account: open two WebSocket connections with two logins (a short Node or PowerShell script under the scratch area, using the tokens from `e2e.ps1`), change the password through `POST /api/me/password` with the first token, and record the second connection's close code and the seconds until it came (expect `4001`, ≤ 20 s), and that the first one still receives an event. Repeat with `backend.exe --config backend\config.e2e.local.toml --reset-password <test user>`: both close with `4001`. Record raw output. Restart the definitive stack (`deploy\start-local.ps1`) at the end.

- [ ] **Step 3: [needs ok] The user's own volumes survive.** After merge and with the user's ok, build the installer (`npm run tauri build -- --bundles nsis`); the user quits Nightjar from the tray, installs, opens it and confirms that the volumes they had set for each friend are still there; then quits from the tray (Sair), opens it again (the start that deletes the old keys) and confirms once more. Record the user's answer in the results file (or "pending").

- [ ] **Step 4: [needs ok] Deploy the backend fix.** Restarting the definitive stack drops every call. Only after the user merges, and only after the user confirms in chat that nobody is in a call (the user looks at the voice rooms in their own app; agents never log into real accounts to check), restart the definitive stack from `main` (`deploy\stop-local.ps1`, then `deploy\start-local.ps1`). The friends' current app gets the session check with no new installer. Record the time and the user's ok.

- [ ] **Step 5: Write the results file** (Feito, raw outputs including the RED lines from Tasks 1–3, the live-check numbers, pending user checks) **and the notes**; commit:

```bash
git add docs/plans/2026-11-11-plan-4-0-results.md CLAUDE.md docs/plans/2026-11-07-roadmap.md
git commit -m "docs(plan-4.0): results"
```

## Model per task (approved by the user, 2026-11-11)

Opus 5.5 for implementers and reviewers of Tasks 1–3; Task 4 run by the session itself. Final whole-branch review: Opus 5.5, effort high (the branch is small).
