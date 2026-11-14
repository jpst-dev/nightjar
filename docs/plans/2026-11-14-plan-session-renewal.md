# Session Renewal Implementation Plan

Status: **Approved (orquestrador, provisional, 2026-11-14).**

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A session's expiry slides forward when it is used, so active people are never logged out at day 180.

**Architecture:** One new function `session::renew` (a throttled, guarded `UPDATE`) plus a best-effort wrapper, called from the REST `AuthUser` extractor, the WebSocket hello and the WebSocket 20 s session check. No migration, no API or app change.

**Tech Stack:** Rust, axum, sqlx (SQLite), tokio tests.

**Spec:** `docs/superpowers/specs/2026-11-14-session-renewal-design.md`

## Global Constraints

- Errors are `{"code": "..."}`; a renewal failure is logged and never turned into a response error.
- Any transaction that reads then writes uses `BEGIN IMMEDIATE` (this change uses none: one guarded `UPDATE`).
- No new dependency, no migration, no new config key, no ts-rs type change.
- Never log the token or its hash. Code, logs, commits in English.
- Work only in the worktree `.claude\worktrees\session-renewal`; no server is started or deployed.
- Cargo commands (PowerShell), from the worktree root: set
  `$env:CARGO_TARGET_DIR = "C:\Users\João Teixeira\Documents\www\discord-clone\backend\target\agent"`, then run `cargo ... --manifest-path backend/Cargo.toml`.

## Review Focus

- A disabled user whose session row is still there: never extended (Task 1 test).
- An expired session: not revived (Task 1 test).
- A session renewed an hour ago: no second write (Task 1 test).
- Two concurrent requests on one old session: the second `UPDATE` matches no row (guard in SQL; same condition as the throttle test).
- Unknown token hash: `renew` returns `false`, no error (Task 1 test).

---

### Task 1: `session::renew` and `renew_logged`

**Files:**
- Modify: `backend/src/auth/session.rs` (functions after `is_live`; tests in the existing `mod tests`)

**Interfaces:**
- Produces:
  - `pub const RENEW_AFTER_SECS: i64 = 86_400;`
  - `pub async fn renew(pool: &SqlitePool, token_hash: &[u8], ttl_days: u32, now: i64) -> Result<bool, ApiError>`: true when the row was extended.
  - `pub async fn renew_logged(pool: &SqlitePool, token_hash: &[u8], ttl_days: u32)`: calls `renew` with `crate::now()`; on `Err(e)` does `tracing::warn!("session renewal failed ({})", e.code)`; returns `()`.

- [ ] **Step 1: Write the failing tests** in `session.rs`'s `mod tests`, using the existing `test_pool` and `insert_session` helpers. Add a helper `expiry(pool, raw) -> i64` (`SELECT expires_at FROM sessions WHERE token_hash = ?`). With `ttl = 30`, `n = now()`:
  - `renew_extends_a_session_with_less_than_ttl_minus_one_day_left`: insert with `expires_at = n + 10 * 86400`; `renew(&pool, &hash_token("t"), 30, n)` is `true`; `expiry == n + 30 * 86400`.
  - `renew_is_throttled_to_once_a_day`: insert with `expires_at = n + 30 * 86400 - 3600` (renewed an hour ago); `renew(..., n)` is `false`; expiry unchanged.
  - `renew_never_revives_an_expired_session`: insert with `expires_at = n - 1`; `renew` is `false`; expiry still `n - 1`.
  - `renew_skips_a_disabled_user`: insert with `expires_at = n + 86400`, then `UPDATE users SET disabled_at = 1`; `renew` is `false`; expiry unchanged.
  - `renew_unknown_token_is_false`: `renew(&pool, &hash_token("nope"), 30, n)` is `false`.
  - `renew_never_lowers_a_longer_expiry`: insert with `expires_at = n + 90 * 86400`; `renew(..., 30, n)` is `false`; expiry unchanged.

- [ ] **Step 2: Run to verify they fail**

Run: `cargo test --manifest-path backend/Cargo.toml --lib auth::session -- renew`
Expected: compile error, `renew` not found.

- [ ] **Step 3: Implement `renew` and `renew_logged`.** `renew` runs two statements, no transaction, with `new = now + i64::from(ttl_days) * 86400`:
  1. read-only `SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ? AND expires_at < ? - ?)` (binds: hash, `now`, `new`, `RENEW_AFTER_SECS`); return `false` when it is not true, so the common request takes no SQLite write lock;
  2. `UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND expires_at > ? AND expires_at < ? - ? AND user_id IN (SELECT id FROM users WHERE disabled_at IS NULL)`; return `rows_affected() > 0`.

  The UPDATE re-checks every condition, so the gap between the statements is harmless.

- [ ] **Step 4: Run to verify they pass**

Run: `cargo test --manifest-path backend/Cargo.toml --lib auth::session`
Expected: all pass (old and new).

- [ ] **Step 5: Commit** `feat(auth): renew sessions on use (renew, renew_logged)`

### Task 2: Call it from REST and WebSocket

**Files:**
- Modify: `backend/src/auth/session.rs` (`AuthUser::from_request_parts`)
- Modify: `backend/src/ws/mod.rs` (`handshake` after the successful `session::lookup`; `DbSessionCheck` and its construction in `handle_socket`)
- Modify: `backend/config.example.toml` (a comment above `session_ttl_days`)
- Test: `backend/tests/auth.rs`, `backend/tests/ws_sessions.rs`

**Interfaces:**
- Consumes: `session::renew_logged(pool, token_hash, ttl_days)` from Task 1; `state.config.auth.session_ttl_days: u32`.
- Produces: `DbSessionCheck` gains a field `ttl_days: u32`.

- [ ] **Step 1: Write the failing integration tests** (`TestApp` exposes `pool`; follow each file's helpers and use the authenticated GET the file already uses).
  - `backend/tests/auth.rs`:
    - `authenticated_request_renews_an_old_session`: get a token from `register_admin`; set that user's session `expires_at` to `now() + 10 * 86400` through `app.pool`; one authenticated call returns 200; afterwards `expires_at >= now() + 180 * 86400 - 60` (default ttl from `config.example.toml`).
    - `fresh_session_is_not_rewritten`: set `expires_at = now() + 180 * 86400 - 3600`; one authenticated call; the value is unchanged.
    - `expired_session_stays_rejected`: set `expires_at = now() - 1`; the call returns 401; `expires_at` unchanged.
  - `backend/tests/ws_sessions.rs`, `ws_hello_renews_an_old_session`: same setup as the first test, then `connected(&app, &token)`; afterwards `expires_at >= now() + 180 * 86400 - 60`.

- [ ] **Step 2: Run to verify they fail**

Run: `cargo test --manifest-path backend/Cargo.toml --test auth --test ws_sessions -- renew`
Expected: the two renewal tests fail (expiry unchanged).

- [ ] **Step 3: Wire it in.**
  - `AuthUser`: after `lookup` returns `Some(user)`, call `renew_logged(&state.pool, &hash_token(token), state.config.auth.session_ttl_days).await`, then return the user.
  - `handshake`: after the `Ok(Some(user))` arm yields the user, call `renew_logged` with `session::hash_token(&token)` and `state.config.auth.session_ttl_days`.
  - `DbSessionCheck`: add `ttl_days: u32`. `is_live` keeps the existing timeout-wrapped `session::is_live` and, when it returned `Ok(true)`, awaits `renew_logged` after that (outside the timeout's result: a slow or failed write must never close the connection). Set the field from `state.config.auth.session_ttl_days` where `DbSessionCheck` is built in `handle_socket`.
  - `config.example.toml`: comment above `session_ttl_days`: `# Sliding: a session in use is extended to this many days from now (about once a day).`

- [ ] **Step 4: Run to verify they pass**

Run: `cargo test --manifest-path backend/Cargo.toml --test auth --test ws_sessions`
Expected: all pass, including the existing 4001 tests.

- [ ] **Step 5: Final checks** (all clean; show the output):
  - `cargo test --manifest-path backend/Cargo.toml`
  - `cargo clippy --manifest-path backend/Cargo.toml --all-targets -- -D warnings`
  - `cargo fmt --manifest-path backend/Cargo.toml --check`
  - `git diff --stat main -- app/` is empty (no ts-rs change; if generated types did change, run `npx tsc --noEmit` in `app/`).

- [ ] **Step 6: Commit** `feat(auth): renew sessions from REST auth, ws hello and the ws session check`, ending with the `Co-Authored-By` line the session requires.

## Self-review

Spec coverage: renew, throttle and guards (Task 1); three call sites, config comment, best-effort behaviour (Task 2); deploy is the user's step (backend restart only). No migration or app task, by design.
