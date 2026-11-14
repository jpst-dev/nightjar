# Login race and harness mic-nudge seed — plan

Status: **Approved (orquestrador, provisional, 2026-11-14).** Two small fixes on one branch (`feature/login-race`).

## Global Constraints

- Errors are `{"code": "..."}`; a read-then-write transaction uses `BEGIN IMMEDIATE`.
- No new dependency, no migration, no API or ts-rs change.
- Test stack only; no server, Edge or app is started for these fixes.
- Cargo (PowerShell), from `backend/`: `$env:CARGO_TARGET_DIR = "C:\Users\João Teixeira\Documents\www\discord-clone\backend\target\agent"`
  (never `backend\target` itself: the running server locks it).

---

## Part 1: Login race (backend)

**Spec:** `docs/superpowers/specs/2026-11-14-login-race-design.md`.

### Task 1.1: extract the session insert, write the tests (RED)

**Files:** `backend/src/auth/mod.rs` (function before `login`; tests in the existing `mod tests`).

- [ ] Extract `create_session_if_unchanged(pool, user_id, verified_hash, ttl_days) -> Result<Option<String>, ApiError>`
      with today's behaviour (insert, no re-check), and call it from `login`.
- [ ] Tests on a plain `db::open` pool with one user whose hash is `"hash-now"`:
  - `session_insert_refuses_a_hash_changed_since_verify` (verified `"hash-before"` → `None`, no session row);
  - `session_insert_refuses_a_user_disabled_since_verify` (`disabled_at` set → `None`, no session row);
  - `session_insert_accepts_the_verified_hash` (→ `Some(token)`, `session::lookup` finds the user).
- [ ] Run: the two refusal tests fail, the accept test passes.

### Task 1.2: the re-check (GREEN)

- [ ] Inside `BEGIN IMMEDIATE`: read `password_hash, disabled_at IS NOT NULL`; return `None` unless the hash equals
      `verified_hash` and the account is not disabled; insert with `session::create(&mut tx, ...)`; commit.
- [ ] `login` maps `None` to `401 invalid_credentials`.
- [ ] `cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`.
- [ ] Main spec, "Group model" accounts list: one line pointing to the design.

---

## Part 2: Harness seed for the mic nudge (scripts)

### Spec (orquestrador, provisional, 2026-11-14)

- The app sets `micNudge.v1 = "pending"` at start on a profile with neither `session.v1` nor `settings.v1`, and the home
  shows the nudge while it is `"pending"` (`app/src/ui/mic-nudge.ts`). The harness profiles are new, so every shot has it.
- `app/scripts/ui-shots.ps1` and `app/scripts/share-clients.ps1` set `micNudge.v1 = "done"` over CDP (`cdp.mjs eval`) on
  every client once its page answers, after the checks the script already does. Neither script writes localStorage
  today; CDP is how they already talk to the page.
- Order does not matter: the key is read at app start (`noteAppStart` only writes when the key is absent) and when the
  home's `MicNudge` mounts. When the nudge is already on screen (`.home-nudge`, e.g. a saved `share-clients` login),
  the page is reloaded and the script waits until the reloaded page is complete with no nudge.
- New switch `-KeepMicNudge` in both: the scripts leave the key alone. The nudge then shows only on a profile that never
  logged in: always in `ui-shots.ps1` (new profiles), and in `share-clients.ps1` only after its saved profiles
  (`edge-profile`, `webview2-profile` in the scratch dir) are deleted.
- A failed seed is retried (3 tries), then only warns: it is cosmetic and never stops the harness (review fix).

### Task 2.1

**Files:** `app/scripts/ui-shots.ps1`, `app/scripts/share-clients.ps1`.

- [ ] A `Set-MicNudgeDone($port)` function in each script (same JS), called per client unless `-KeepMicNudge`; header
      comments describe the switch.
- [ ] Verify by a dry parse (`[System.Management.Automation.Language.Parser]::ParseFile`, zero errors) and by running the
      seed JS in Node against stub `localStorage`/`document`/`location` (no server, Edge or app started).

## Results

`docs/plans/2026-11-14-plan-login-race-results.md`.
