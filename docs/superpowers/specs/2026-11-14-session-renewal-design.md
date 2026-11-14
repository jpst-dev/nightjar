# Session renewal (sliding expiry) — design

Status: **Approved (orquestrador, provisional, 2026-11-14).** Audit row D14 (`docs/plans/2026-11-14-ux-audit.md`).
Backend only: no migration, no API change, no app change.

## Problem

`session::create` stores `expires_at = now + session_ttl_days` (180 by default) and nothing ever moves it. Everyone is
logged out 180 days after their login, however often they use the app (the first real logins were 2026-11-09). The
friend then needs the password again.

## Approaches considered

1. **Renew in `lookup`/`is_live` themselves** (a `UPDATE ... RETURNING` inside the read). One round trip, but it turns
   every authenticated read into a write, needs the ttl threaded through both functions and every test call, and mixes a
   read check with a side effect. Rejected.
2. **Renew in a separate `renew` function, called by the three places that authenticate a live session** (REST
   extractor, WebSocket hello, WebSocket 20 s re-check), throttled to about one write per session per day. Chosen.
3. **Rolling refresh token / short-lived access token.** Needs an API and app change. Out of scope for a small group.

## Decisions (orquestrador, provisional, 2026-11-14)

- **Where:** `AuthUser` extractor (so also `AdminUser`, `Moderator`), the WebSocket hello after a successful lookup, and
  `DbSessionCheck::is_live` after the session is found live. A client that only keeps its WebSocket open for months
  is using the app, so the 20 s check counts as use.
- **Throttle:** renew only when the remaining time is below `ttl - 1 day`, i.e. the stored `expires_at < now + ttl - 86400`.
  At most about one write per session per day. The throttle is in SQL, so it holds across concurrent requests.
- **New function** in `backend/src/auth/session.rs`:
  `pub async fn renew(pool: &SqlitePool, token_hash: &[u8], ttl_days: u32, now: i64) -> Result<bool, ApiError>`
  (true when the row was extended). Two statements, no transaction:
  1. read-only `SELECT EXISTS(...)` with the throttle condition, so the common case takes no SQLite write lock;
  2. `UPDATE sessions SET expires_at = :new WHERE token_hash = :h AND expires_at > :now AND expires_at < :new - 86400
     AND user_id IN (SELECT id FROM users WHERE disabled_at IS NULL)` where `:new = now + ttl_days * 86400`.
  The UPDATE alone decides the outcome (it re-checks everything), so the race between the two statements is harmless and
  no `BEGIN IMMEDIATE` is needed: there is no read-then-write whose result the write depends on.
- **Never revives, never lowers:** `expires_at > now` (an expired session stays expired, and `prune_expired` may already
  have removed it) and the throttle condition (`:new` is always greater than the stored value, so it only moves forward).
- **Disabled user:** the UPDATE's `disabled_at IS NULL` guard means a disabled user's session is never extended (their
  lookups already fail; the guard covers the WebSocket re-check race).
- **Best-effort:** a failed renewal is logged (`warn!("session renewal failed ({})", code)`, never the token or its hash)
  and the request or connection continues. The authentication already succeeded; a transient write error must not log
  anyone out. The caller-facing helper is `renew_logged(pool, token_hash, ttl_days)` which wraps `renew` with `now()`
  and the log.
- **No new config key.** The ttl is `config.auth.session_ttl_days`; the throttle is a constant `RENEW_AFTER_SECS = 86400`.
  Changing the ttl in the config applies at the next renewal (a lowered ttl does not shorten existing sessions until they
  are renewed; they are only ever moved forward). Documented in `config.example.toml` next to the key.
- **Logout, password change, `--reset-password`** are unchanged: they delete rows.

## Acceptance criteria

- [ ] A session with less than `ttl - 1 day` left gets `expires_at = now + ttl` after one authenticated REST call.
- [ ] A session renewed less than a day ago is not written (`expires_at` unchanged).
- [ ] The WebSocket hello renews; so does the 20 s re-check (a connection kept open keeps its session alive).
- [ ] An expired session is not renewed and still returns `401 unauthorized`.
- [ ] A disabled user's session is never extended (`renew` returns false, `expires_at` unchanged).
- [ ] A failing renewal does not fail the request (covered by the unit test of `renew_logged`'s contract or by review: it
      returns `()`).
- [ ] No migration, no ts-rs type change, no app change; `cargo test`, `cargo clippy --all-targets -- -D warnings`,
      `cargo fmt --check` pass.

## Checks

Unit tests in `session.rs` (renew moves forward, throttled, expired, disabled, unknown hash); integration tests in
`backend/tests/auth.rs` (REST renews through a real request) and `backend/tests/ws_sessions.rs` (hello renews). The
20 s re-check path is the same `renew_logged` call; it is covered by a unit test on `renew` and verified by reading the
`DbSessionCheck` diff (a 25 s integration wait is not worth one more slow test).

## Deploy note

Needs only a backend restart on the definitive stack (user's step, with the usual backup habit; no migration, no new
config key). Existing sessions start renewing on their next use. Sessions that expire before the restart are not
recoverable.
