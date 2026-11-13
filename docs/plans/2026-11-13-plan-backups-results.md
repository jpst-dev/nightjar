# Server backups — results

Plan `docs/plans/2026-11-13-plan-backups.md`; design `docs/superpowers/specs/2026-11-13-server-backups-design.md`.
Branch `claude/server-backup-d27705` (worktree `server-backup-d27705`), based on `main` `555a3a9`. Executed
2026-11-13 by subagent-driven development: one implementer and one review per task, a whole-branch review at the end,
one fix wave.

## What was built

- `backend/src/backup/`:
  - `names.rs`: UTC stamps, copy names, the folder marker, the "is due" rule.
  - `db_copy.rs`: `VACUUM INTO` + `quick_check` + `.part`/rename, pruning, stale-file sweep, `open_existing` (no
    migrations).
  - `uploads.rs`: one copy per upload, the pruning rule and `backup-state.json`.
  - `mod.rs`: `run_once`, the hourly task, the log line.
  - `restore.rs`: `--restore`.
- `config.rs`: optional `[backup]` (`dir`, `keep`, `interval_hours`) with validation. `main.rs`: `--backup-now`,
  `--restore`, the spawn next to the upload sweeper. `lib.rs`: one line.
- No new dependency, no migration, no API or app change.
- Docs: `backend/README.md` "Backups", the `CLAUDE.md` note, the roadmap row 5 status, and amendments to the design
  (run order, retries, moved data dir).

## User decisions (2026-11-13)

- Destination: a OneDrive folder marked online-only ("não tem como fazer um backup que não ocupe espaço no meu
  computador?").
- Daily, 30 kept. The backend schedules it. No encryption.
- Agents may add `[backup]` to both git-ignored configs and create the OneDrive folder.
- The end-to-end check runs as a second backend on the test data, without stopping the definitive stack.

## Configs (done, git-ignored, main checkout)

- `backend\config.e2e.local.toml`: `[backup] dir = "./data/e2e/backups"`, `keep = 30`, `interval_hours = 24`.
- `backend\config.local.toml`: `[backup] dir = 'C:\Users\João Teixeira\OneDrive\Nightjar\backups'`, same numbers.
- `OneDrive\Nightjar\backups` created, empty.
- Today's running backend ignores the section (the config has no `deny_unknown_fields`). It takes effect when the
  definitive backend runs the merged binary.

## Tests

Final run at `383548b` (controller, `CARGO_TARGET_DIR` = main checkout `backend\target\agent`):

- `cargo fmt -- --check`: ok.
- `cargo clippy --all-targets -- -D warnings`: clean.
- `cargo test`: every target passes, 0 failed. `src\lib.rs` 187 (164 before this branch). The new
  `tests\backup.rs` has 12. The other integration targets are unchanged: api_types 7, auth 15, channels 12,
  health 4, invites 9, mentions 16, messages 34, migrations 9, online 11, previews 19, rate_limit 7,
  tls_provider 1, uploads 19, users 21, voice_token 6, webhook 11, ws 10, ws_sessions 3.

Review Focus tests:
- two runs at once (`run_once_twice_in_parallel_succeeds`, run 15 times by the implementer);
- foreign marker (run and restore);
- stale `.part` files;
- restore with the bind taken;
- an upload removed after listing.

Also covered by tests:
- restore into a missing data dir;
- `-wal`/`-shm` moved aside;
- one upload that cannot be copied (a warning, the run goes on).

## End-to-end check (test database only, 2026-11-13)

The check ran as a second backend at the branch head before the fix wave (`9d28a08`; the fix wave changed no part of
this path except the run order).
- Setup: a temp config made from `config.e2e.local.toml`, with absolute paths to `backend\data\e2e`, bind
  `127.0.0.1:3199` and `livekit.api_url = http://127.0.0.1:9`, a dead port, so reconcile cannot touch the real rooms.
  The definitive stack (backend pid 8608 + LiveKit) kept running throughout and answered `200` afterwards.

1. **Start.** `backup done: db app-20261113T171014Z.db (163840 bytes), 38 new uploads, pruned 0 db copies and 0 uploads`.
2. **Message 1 + image 1, then a backup beside the running server.** Message 1 posted with image
   `53057124…` in a text channel `backup-check`. `--backup-now` was run beside the running server:
   `backup done: db app-20261113T171028Z.db (163840 bytes), 1 new uploads, pruned 0 db copies and 0 uploads`.
3. **Message 2 + image 2.** Message 2 posted with image `8167b215…`. Server stopped.
4. **Restore.** `--restore latest`:
   `restored app-20261113T171028Z.db; old database at …\data\e2e\app.db.20261113T171033Z-before-restore; old uploads at …\data\e2e\uploads.20261113T171033Z-before-restore; 39 uploads restored; start the stack`.
   - The old `app.db`, `-wal` and `-shm` were renamed aside.
5. **Restart and verify.**
   - Message 1 is back with its image (`GET /files/53057124…` → 200).
   - Message 2 is gone, and image 2 → 404.
   - Both images are in `uploads.…-before-restore`.
   - No new copy at this start (the newest was minutes old).
6. **Refusal.** `--restore latest` with the server running: `Error: the server is running on 127.0.0.1:3199: stop it first`,
   exit 1.

Left on disk (test data, nothing deleted):
- `backend\data\e2e\app.db.20261113T171033Z-before-restore[-wal|-shm]`;
- `backend\data\e2e\uploads.20261113T171033Z-before-restore`;
- `backend\data\e2e\backups\`;
- the test channel `backup-check` with message 1.

The test database is now the restored copy: anything posted on the test stack between 17:10:28 and 17:10:33 UTC is
in the aside files only.

## Reviews

- Tasks 1–5: clean (minor items in the ledger). Task 6: one fix round (the marker scan was duplicated in
  `restore.rs`).
- Final whole-branch review: "With fixes". Two Important findings:
  - restore on a missing or moved data dir;
  - this results doc was missing.
- The fix wave also covered:
  - the run order (prune the copies before the uploads);
  - per-upload warnings;
  - a copy stamped in the future counts as due;
  - `uploads.dir` inside `backup.dir` is refused;
  - the state temp file is swept;
  - the bind cause is shown, and the half-way restore message is clearer;
  - a `-wal`/`-shm` test and a stronger test assertion;
  - README wording.

Fix wave `383548b`: all 14 items addressed (scoped re-review). A short re-check with the final binary on the test data
(second backend on `127.0.0.1:3199`, definitive stack untouched and answering `200`) passed:
- `--backup-now` beside the running server: `backup done: db app-20261113T172233Z.db (163840 bytes), 0 new uploads, pruned 0 db copies and 0 uploads`.
- `--restore latest` while it ran was refused, with the cause:
  `the server is running on 127.0.0.1:3199: stop it first (… os error 10048)`.

Parked Minors (not fixed; rulings R7–R9 below).

## Rulings made during execution (controller)

- R1–R3 (plan pre-flight):
  - `quick_check` is shared by snapshot and restore;
  - `--backup-now` came first and `--restore` second;
  - unit tests use raw SQL.
- R4: one fix wave for the final review's findings plus the cheap minors.
- R5: the copies are pruned right after the database copy. A per-upload error is a warning. No early retry after
  the database copy (it would add copies).
- R6: a moved data dir is resolved by the user renaming the old marker (the error says so). A copy is never adopted
  automatically.
- R7 (parked): restore's error message is not fully clear in one rare case. If nothing was moved aside (empty data
  dir) and the uploads phase then fails, the message does not say that `app.db` is already in place. Running restore
  again is harmless.
- R8 (parked): after a large backwards jump of the clock, a copy stamped in the future causes two problems until the
  clock passes that stamp:
  - every hourly check takes a copy, so the 30 daily copies are rotated out;
  - `restore latest` picks the future-stamped copy.
- R9 (parked): `validate` does not reject a data dir that sits inside `backup.dir`. Only a misconfiguration triggers
  it.

## Known limits

- An image posted and deleted between two runs, but still referenced by a copy, is not in the backup.
- The check used a local folder. A restore from a real online-only OneDrive folder (files fetched on demand) is not
  tested yet: see "Left for the user".
- Failures show only in the backend log (no UI notice; non-goal).
- A copy stamped in the future after a clock error: see R8.
- Not covered by any check yet: whether `std::fs::copy` carries OneDrive's cloud attributes onto a restored file, and
  whether OneDrive ever briefly locks a just-written `.part` file. At worst, a run fails and is tried again.

## After the merge (2026-11-13)

1. **Merge.** The branch was merged with the user's ok (`3871531`, `--no-ff`, into local `main` at `2b4fd36`;
   not pushed).
   - The full suite passed on the merged result: 22 targets, 414 passed, 0 failed.
2. **OneDrive.** The OneDrive app was not installed: `C:\Users\João Teixeira\OneDrive` was a plain folder.
   - The user installed OneDrive and signed in.
   - The folder backup of Documents, Desktop and Pictures stayed off (the shell folders still point to
     `C:\Users\João Teixeira\…`).
   - The user marked `OneDrive\Nightjar\backups` "Liberar espaço" (`attrib`: `A R U`).
3. **Restart.** The definitive backend was restarted with the merged binary (user's ok).
   - Only the backend was stopped (pid 8608, 14:54:23 local time) and rebuilt in the main checkout's
     `backend\target\debug`.
   - It was started with no window (pid 40612, 14:54:52; logs in `%TEMP%\nightjar-stack-logs`).
   - No migration was pending: `data\main` already had 0001–0007.
   - LiveKit (pid 29040) kept running, and `tailscale serve` was untouched. Downtime was about 30 s.
4. **First real backup:** `backup done: db app-20261113T175452Z.db (94208 bytes), 1 new uploads, pruned 0 db copies and 0 uploads`.
   - In `OneDrive\Nightjar\backups`: `db\app-20261113T175452Z.db`, `uploads\85f9dd54…` (80 509 bytes) and
     `nightjar-backup-a67936424b905652.marker`.
   - All three became OneDrive placeholders (reparse points).
   - About 80 s later they were still local: not unpinned, not dehydrated. New files do not take the folder's
     "free up space" state at once. See "Open".

## Open

- **Freeing the local copies is not confirmed.** If OneDrive keeps the new files local, two options:
  - The user turns on Storage Sense for OneDrive: Configurações → Sistema → Armazenamento → Sensor de
    Armazenamento → OneDrive → online-only when not opened for more than 1 day. The backup files are never opened
    again.
  - The user right-clicks "Liberar espaço" again from time to time.
  - Today's total is about 175 KB.
- **The restore drill from the online-only folder is optional.** It runs into a scratch data dir with test data and
  another bind.
