# Login race and harness mic-nudge seed — results

Plan: `docs/plans/2026-11-14-plan-login-race.md`. Spec: `docs/superpowers/specs/2026-11-14-login-race-design.md`.
Branch `feature/login-race` (from `main` `0732301`). Approved (orquestrador, provisional, 2026-11-14).

## Commits

- `6951798` docs: login race design and plan, harness mic-nudge seed plan
- `95cdf05` fix(auth): re-check the hash and disabled flag in the login session insert
- `aaa3e29` chore(scripts): mark the mic nudge done in ui-shots and share-clients

## Part 1: Login race (backend)

### What was done

- `create_session_if_unchanged` (`backend/src/auth/mod.rs`): in `BEGIN IMMEDIATE`, re-reads `password_hash` and
  `disabled_at IS NOT NULL`; returns `None` (rollback) when the row is gone, the hash differs from the one Argon2 just
  verified, or the account is disabled; otherwise inserts the session with `session::create` in the same transaction.
- `login` keeps a copy of the verified hash and maps `None` to `401 {"code": "invalid_credentials"}`. Argon2 stays
  outside the lock; the rate limiter does not count this refusal.
- Main spec, "Group model" accounts list: one line pointing to the design.
- No migration, no dependency, no API, ts-rs or app change.

### RED lines (Task 1.1: function extracted with the old behaviour, tests added)

```
test auth::tests::session_insert_refuses_a_hash_changed_since_verify ... FAILED
test auth::tests::session_insert_refuses_a_user_disabled_since_verify ... FAILED
test auth::tests::session_insert_accepts_the_verified_hash ... ok
thread 'auth::tests::session_insert_refuses_a_user_disabled_since_verify' (35140) panicked at src\auth\mod.rs:557:9:
a disabled user got a session
thread 'auth::tests::session_insert_refuses_a_hash_changed_since_verify' (22944) panicked at src\auth\mod.rs:542:9:
a stale hash got a session
test result: FAILED. 1 passed; 2 failed; 0 ignored; 0 measured; 226 filtered out; finished in 0.05s
```

### Check lines (`backend/`, `CARGO_TARGET_DIR=...\backend\target\agent`)

- After the fix: `test result: ok. 3 passed; 0 failed; 0 ignored; 0 measured; 226 filtered out; finished in 0.04s`.
- `cargo test`: exit 0; every binary `ok`, none failed. Lib: `test result: ok. 229 passed; 0 failed; 0 ignored; 0 measured;
  0 filtered out; finished in 2.12s`; `tests\auth.rs` (incl. `login_ok_and_me`, the normal login over HTTP):
  `test result: ok. 18 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 3.97s`.
- `cargo clippy --all-targets -- -D warnings`: `Finished `dev` profile [unoptimized + debuginfo] target(s) in 9.54s`,
  exit 0.
- `cargo fmt --check`: exit 0.

## Part 2: Harness mic-nudge seed (scripts)

### What was done

- `app/scripts/ui-shots.ps1` and `app/scripts/share-clients.ps1`: `Set-MicNudgeDone($port)` runs `cdp.mjs eval` to set
  `micNudge.v1 = "done"`; when the nudge is already on screen (`.home-nudge`) it reloads and waits (`cdp.mjs wait`, 15 s)
  until the page is complete, the key is `done` and no nudge shows. Called per client after the existing start checks
  (ui-shots: after the size check, so a failure stops what it started; share-clients: new step 5b, on 9222 and 9223).
- New switch `-KeepMicNudge` in both; header comments and the final summary line say which mode ran.
- Neither script wrote localStorage before; the function is duplicated in both because the scripts share no module.

### Check lines (the harness was not run: no server, Edge or app was started)

- Dry parse (`[System.Management.Automation.Language.Parser]::ParseFile`):
  `ui-shots.ps1 parse errors: 0`, `share-clients.ps1 parse errors: 0`.
- The scripts' JS strings passed through PowerShell's native call to Node and evaluated against stub
  `localStorage`/`document`/`location`:
  ```
  nudge on screen false, key null: {"r":"seeded","key":"done","reloads":0,"back":true}
  nudge on screen false, key pending: {"r":"seeded","key":"done","reloads":0,"back":true}
  nudge on screen true, key pending: {"r":"reloading","key":"done","reloads":1,"back":true}
  nudge on screen false, key done: {"r":"seeded","key":"done","reloads":0,"back":true}
  ```
- `('"reloading"' | ConvertFrom-Json) -eq 'reloading'`: `True`.

## What is left

- Run `ui-shots.ps1 -Start` (and once with `-KeepMicNudge`) and `share-clients.ps1 -Start` against the test stack and
  look at a home shot: not done here (no harness run allowed in this task).
- No test covers the race at the HTTP level with a real concurrent reset (the deterministic test calls the inner
  function with a stale hash); the serialisation relies on every password writer using `BEGIN IMMEDIATE`, which they do
  (`change_password`, `users::replace_password` callers, disable).
- Deploy: backend restart only (no migration). The scripts need nothing.
- Review and merge are the reviewer's/user's call.

## Review fixes

Commits:
- `67ff68c` fix(auth): re-check hash and session in change_password; pin the wiring
- `78935cc` chore(scripts): retry the mic-nudge seed, then warn; document -KeepMicNudge

What changed:
1. **`change_password` race.** The write moves into `replace_own_password_if_unchanged` (`backend/src/auth/mod.rs`).
   Inside `BEGIN IMMEDIATE` it checks two things in this order, then writes:
   - the caller's session row still exists, else `401 unauthorized`;
   - the stored hash is the one just verified, else `401 invalid_credentials`, the route's wrong-password code.

   It is recorded as (orquestrador, provisional, 2026-11-14) in the design spec, "Review fixes", and the main spec line
   covers it.
2. **Wiring pinned.** `#[cfg(test)] auth::race_probe::AFTER_VERIFY` runs one SQL statement right after Argon2 verified.
   It is thread-local, like the `HASH_CALLS` probe. Four HTTP tests change the account in that window:
   - `login_refuses_when_the_hash_changes_after_verify`
   - `login_refuses_when_disabled_after_verify`
   - `password_change_refuses_when_reset_after_verify`
   - `password_change_refuses_when_the_session_goes_after_verify`
3. **Rate limiter.** `record_success` runs only after the session is created in `login`, and after the write in
   `change_password` (applied there too, for the same reason). A correct password on a disabled account no longer
   clears the count.
4. **Seed.** It is tried 3 times (1 s apart), then only warns, in both scripts. It never throws.
5. **README.** `app/README.md` lists the seed and `-KeepMicNudge`. The helper stays duplicated in both scripts, which
   share no module.

### RED lines

`change_password` first had its write extracted with the old behaviour (unconditional):
```
thread 'auth::tests::password_change_refuses_a_deleted_session' (29024) panicked at src\auth\mod.rs:674:18:
a change without a live session went through: ()
thread 'auth::tests::password_change_refuses_a_hash_changed_since_verify' (30040) panicked at src\auth\mod.rs:660:18:
a stale hash was overwritten: ()
thread 'auth::tests::password_change_refuses_when_the_session_goes_after_verify' (35944) panicked at src\auth\mod.rs:789:9:
assertion `left == right` failed
  left: (204, None)
thread 'auth::tests::password_change_refuses_when_reset_after_verify' (38108) panicked at src\auth\mod.rs:765:9:
assertion `left == right` failed
  left: (204, None)
test result: FAILED. 9 passed; 4 failed; 0 ignored; 0 measured; 223 filtered out; finished in 1.67s
```
For the wiring test, `login` was reverted for one run to call `session::create` directly, then restored:
```
test auth::tests::login_refuses_when_disabled_after_verify ... FAILED
test auth::tests::login_refuses_when_the_hash_changes_after_verify ... FAILED
thread 'auth::tests::login_refuses_when_disabled_after_verify' (2204) panicked at src\auth\mod.rs:769:9:
  left: (200, None)
 right: (401, Some("invalid_credentials"))
thread 'auth::tests::login_refuses_when_the_hash_changes_after_verify' (8264) panicked at src\auth\mod.rs:749:9:
  left: (200, None)
 right: (401, Some("invalid_credentials"))
test result: FAILED. 2 passed; 2 failed; 0 ignored; 0 measured; 232 filtered out; finished in 1.64s
```

### Check lines

- `cargo test --lib auth::tests` after the fix: `test result: ok. 13 passed; 0 failed; 0 ignored; 0 measured; 223 filtered out; finished in 2.07s`.
- `cargo test`: exit 0. Every binary is `ok`, none failed. Lib:
  `test result: ok. 236 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 3.54s`.
  `tests\users.rs`, which includes the normal change path `change_password_keeps_current_session_only`, shows
  `24 passed`. `tests\rate_limit.rs` shows `7 passed`.
- `cargo clippy --all-targets -- -D warnings`: `Finished `dev` profile [unoptimized + debuginfo] target(s) in 3.61s`,
  exit 0.
- `cargo fmt --check`: exit 0.
- Parse: `ui-shots.ps1 parse errors: 0`, `share-clients.ps1 parse errors: 0`.
- Warn path: each script's `Set-MicNudgeDone` was loaded from its AST and pointed at port 1, where no CDP listens and
  nothing was started:
  - `ui-shots.ps1 -> could not mark the mic nudge done on CDP port 1 after 3 tries: it may show in the shots`
  - `ui-shots.ps1 returned after 3.2 s, no throw`
  - the same two lines for `share-clients.ps1`

  The seed JS strings did not change, so the earlier stub run still holds.

### Still left

- A real harness run on the test stack, as before.
