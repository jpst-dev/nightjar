# Login race with a password reset — design

Status: **Approved (orquestrador, provisional, 2026-11-14).** Backend only: no migration, no API change, no app change,
no new dependency. Plan: `docs/plans/2026-11-14-plan-login-race.md`.

## Problem

`login` (`backend/src/auth/mod.rs`) reads the user row, verifies the password with Argon2 (about 100 ms, no lock held),
then inserts the session in a separate statement. A password change that commits in between:

- the admin's reset (`POST /api/users/{id}/reset-password`);
- the person's own change (`POST /api/me/password`);
- the CLI `--reset-password`;

deletes the user's sessions and replaces the hash, but the in-flight login with the **old** password then inserts a new,
live session. The same window lets a login finish after the account was disabled (disable deletes sessions too).

## Approaches considered

1. **Hold a write transaction across Argon2.** Simple, but every login blocks every other writer for the hash time.
   Rejected: the project hashes outside the write lock on purpose (`change_password`, `register`).
2. **Re-check inside the session insert's `BEGIN IMMEDIATE` transaction** (re-read the stored hash and the disabled flag;
   insert only when the hash is byte-equal to the one just verified and the account is not disabled). Chosen. The
   writers above all run in `BEGIN IMMEDIATE` too, so they and the insert are serialised: either the session is inserted
   first and the reset deletes it, or the reset commits first and the login sees the new hash.
3. **A per-user password version counter.** Same effect as 2 but needs a migration. Rejected.

## Decisions (orquestrador, provisional, 2026-11-14)

- New private function in `auth/mod.rs`:
  `async fn create_session_if_unchanged(pool, user_id, verified_hash: &str, ttl_days) -> Result<Option<String>, ApiError>`.
  It opens `BEGIN IMMEDIATE`, reads `password_hash, disabled_at IS NOT NULL` for the id, and returns `None` (rolling back)
  when the row is gone, the hash differs from `verified_hash`, or the account is disabled. Otherwise it inserts the
  session with `session::create` in the same transaction and commits.
- `login` keeps a copy of the hash it verified and calls the function; `None` becomes `401 {"code": "invalid_credentials"}`,
  the same error as a wrong password, also for an account disabled meanwhile (a retry then gets the usual
  `403 account_disabled` after the password verifies). Argon2 stays outside the lock.
- A refusal by the re-check is not recorded as a login failure in the rate limiter (it is not a guess).
- The returned `User` still comes from the first read (unchanged behaviour; only the security-relevant fields are
  re-checked).

## Acceptance criteria

- [ ] The function refuses (no session row) when the stored hash differs from the verified one.
- [ ] It refuses when the account was disabled after the first read.
- [ ] It creates a session that `session::lookup` accepts when nothing changed; the existing login tests pass.
- [ ] `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check` pass.
