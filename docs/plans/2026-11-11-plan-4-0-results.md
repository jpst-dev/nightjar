# Plan 4.0 — Before the chat: results

Plan: `docs/plans/2026-11-11-plan-4-0-prerequisites.md`. Branch `plan-4/0-prerequisites`, from `0a61f2b` (spec, roadmap
and plan on `main`) to `b358f9a`, plus the commit of this file. Run by subagents from the ledger in
`.superpowers/sdd/2026-11-11-plan-4-0-prerequisites/` (`progress.md`, one brief and one report per task, the final
review report). Executed in away mode (reviewer: Auxiliar) from 2026-11-11.

**State at this writing.** Tasks 1–3 are done and reviewed; the final whole-branch review (Opus 5.5, effort high)
says ready to merge, with two test tightenings applied before merge. **The live check (Step 2) passed; the volume check on the
installed build (Step 3) passed** (user, 2026-11-12, group test with the installer from `main` `6afc010`; see "Pending, for
the user").

## Feito

- **WebSocket session check (Tasks 1–2).** Every connection keeps the hash of the token it said hello with and asks
  the database whether that session is still live (`auth::session::is_live`): once before the first forwarded event,
  then every 20 s. A gone session (logout, password change elsewhere, `--reset-password`, expiry, disabled user)
  closes the connection with `4001`, so the app goes back to login. A password change keeps the device that made it.
  The check is bounded by a 5 s timeout; a failed or timed-out check logs a warning and keeps the connection.
- **Close handshake (Task 2).** Server-initiated closes after `hello_ok` (`4001`, `4003`) wait up to 2 s
  (`CLOSE_GRACE`) for the client's Close before dropping the socket. Without it, a close sent right after a ping lost
  the race with the client's pong: the pong hit a closed socket, Windows sent a reset and discarded the unread close
  frame (the client saw `1006`, not `4001`).
- **Per-server storage (Task 3).** `volumes.v1`, `share-volumes.v1` and `share-prefs.v1` live under
  `srv:<origin>:<key>` (`app/src/settings/server-storage.ts`); `settings.v1` and `session.v1` stay global. The
  migration runs over two app starts and never deletes an old key whose copy is not there.
- **Backend README:** `--reset-password` and the password change now close the user's open connections within 20 s.

### Amendment to the plan text (Task 3 ruling)

The plan says the first start marks `copied`. The code writes **`"copied:<origin>"`**: the first start records the
origin it copied under, and later starts verify, re-copy and finish against that recorded origin only, never the
current one (a bare `"copied"` or an unknown value counts as absent). Reason: with a bare marker, a server switch
between the two starts copied server A's volumes under server B. Do not "fix" the code back to the plan text.

## Rulings made during execution

Logged in the ledger as `Ruling:` lines; all four were judged sound by the final review.

1. Task 4 Step 2 (switch to the test stack) is gated like Step 4: switching stacks drops calls too.
2. The session query is bounded by a 5 s timeout and a timeout counts as a failed check (keep the connection).
3. Close handshake with a 2 s grace for `4001`/`4003`, no offset between the check and the ping.
4. The migration marker records the origin (above).

## Checks (Task 4, Step 1)

Run 2026-11-11 at `84551ae`, cargo with `CARGO_TARGET_DIR` outside the repo (the running `backend.exe` locks
`backend\target`):

| Check | Result |
|---|---|
| `backend`: `cargo fmt -- --check` | exit 0 |
| `backend`: `cargo clippy --all-targets -- -D warnings` | exit 0 |
| `backend`: `cargo test` | every `test result: ok`, 168 passed, exit 0 (`ws_sessions`: `3 passed; 0 failed; … finished in 23.63s`) |
| `app`: `npm run check` | `Test Files 44 passed (44)`, `Tests 692 passed (692)` |
| `app`: `npm run build` | `✓ built in 202ms` (only the usual > 500 kB chunk warning) |

Again at `b358f9a` (after the final review's test fix): `cargo fmt --check` and `cargo clippy` exit 0; `cargo test`
168 passed, 0 failed (Windows App Control blocked the fresh `health` and `migrations` test binaries once,
`os error 4551`; rebuilt in a fresh target directory they ran `4 passed` and `3 passed`); `npm run check`
`Test Files 44 passed (44)`, `Tests 693 passed (693)`; `npm run build` `✓ built in 199ms`.

## TDD evidence (raw lines from the task reports)

Task 1, `cargo test --lib auth::session` before `is_live` existed:
```
error[E0425]: cannot find function `is_live` in this scope
error: could not compile `backend` (lib test) due to 4 previous errors
```
Task 1, `cargo test --lib ws::` before `SessionCheck`:
```
error[E0405]: cannot find trait `SessionCheck` in this scope
```
Task 2, `cargo test --test ws_sessions` with the always-live placeholder check:
```
thread 'logout_closes_that_socket' (18536) panicked at tests\common\ws.rs:87:14:
no close within the timeout: Elapsed(())
test result: FAILED. 0 passed; 3 failed; 0 ignored; 0 measured; 0 filtered out; finished in 26.64s
```
Task 2, after the database check but before the close handshake (the reset race above):
```
expected a close frame, got Some(Err(Io(Os { code: 10054, kind: ConnectionReset, ... })))
test result: FAILED. 1 passed; 2 failed; 0 ignored; 0 measured; 0 filtered out; finished in 21.02s
```
Task 2, close-handshake unit tests before the wait:
```
thread 'ws::tests::close_waits_grace_without_reply' (37852) panicked at src\ws\mod.rs:785:13:
returned after 175µs, before the grace
```
Task 3, the review-round tests against the first implementation:
```
 ❯ app/src/settings/server-storage.test.ts (16 tests | 7 failed) 10ms
     × later_starts_finish_on_the_recorded_origin_after_a_server_change 1ms
      Tests  7 failed | 9 passed (16)
```
Final-review fix (`b358f9a`), each new assertion against code with the fault put back:
```
thread 'ws::tests::close_returns_once_client_replies' (36612) panicked at src\ws\mod.rs:797:13:
the loop returned on the pong
test result: FAILED. 8 passed; 1 failed; 0 ignored; 0 measured; 57 filtered out; finished in 0.31s
```
The storage test against `a24c524`'s `server-storage.ts`, which deleted the old keys:
```
AssertionError: expected null to be '{"5":30}' // Object.is equality
```

## Final review

Opus 5.5, effort high, range `0a61f2b..84551ae`: **ready to merge**, 0 Critical, 0 Important, 4 Minor. Two deferred
minors were fixed before merge (`b358f9a`): the close-handshake test now proves a Pong does not end the wait, and a
later start with a lost copy and no saved server keeps the old key and restores the copy.

Left as known items (no change):
- `hello_ok` (with the full snapshot) goes out before the first session check; a session that dies between the
  hello lookup and the subscribe sees the main screen for a moment before `4001` sends the app back to login.
- No automated test guards Shell's use of the per-server storage; Task 4 Step 3 (the user's own volumes after two
  starts of the installed build) is the real check.
- Every periodic `4001` goes out right after a ping, so the close handshake carries it (tested).
- Deferred test and wording minors: ledger, `minor (deferred)` lines, with the final review's triage.

Not verified by the review (needs the live check): `4001` delivery to WebView2, and the separate-process
`--reset-password`.

## Live check on the test stack (Task 4, Step 2)

Run 2026-11-11 at 14:01–14:03, after the user confirmed nobody was in a call and approved doing Step 2, the merge and
Step 4 in one window (user, 2026-11-11). The branch backend (`73e14fd`) was built in a separate `CARGO_TARGET_DIR`,
never into `backend\target\debug`, so the definitive stack could only come back with `main`'s binary. LiveKit kept
running; only the definitive backend (started 06:45) was stopped, and the branch backend ran with
`backend\config.e2e.local.toml` and no window.

- `backend\scripts\e2e.ps1`: exit 0 (`channel: 1 (E2E voice), room: voice-1`, two voice tokens and the admin token).
- Two connections of `e2e-member`, then a password change with the first token, then the admin creates a channel
  (script in the session scratchpad, `live-check.mjs`; no token or password printed):

```
A: password changed with token 1
A: ws2 closed code=4001 after 20.01 s
A: ws1 still open=true, received channel_created=true
A: password restored
B: reset-password ran (temporary password received) after 0.34 s
B: ws3 closed code=4001 after 20.00 s
B: ws4 closed code=4001 after 20.00 s
B: password restored
```

Phase B is `backend.exe --config backend\config.e2e.local.toml --reset-password e2e-member`, a separate process.
The ~20 s is the periodic check (the connections were opened just before the change). Both test passwords were
restored. The only warning in the backend log is the expected one for deleting the check's channel, which never had
a LiveKit room (`livekit delete_room: ... not_found`).

## Pending, for the user

1. **Task 4 Step 2 — live check on the test stack.** Done (above).
2. **Task 4 Step 3 — the user's volumes survive.** After merge: installer build, install, check volumes, quit from
   the tray, open again, check once more. Result: **ok** (user, 2026-11-12, in the group test with the installer
   built from `main` `6afc010`).
3. **Task 4 Step 4 — deploy the backend fix.** Done 2026-11-11, in the same no-call window as Step 2 (user's ok
   above): `main` fast-forwarded to `679aeef`, `cargo build` into `backend\target\debug`, `deploy\stop-local.ps1`,
   then `deploy\start-local.ps1` (definitive database, `backend\config.local.toml`); `/health` ok at 14:03:42. The
   friends' current app gets the session check with no new installer.
