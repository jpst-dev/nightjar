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
