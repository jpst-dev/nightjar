# Server backups — design

Date: 2026-11-13. Plan 5, roadmap row 5, "SQLite backups". Amends the spec's "Operations" →
"SQLite backup" bullet (`docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`).

## Intent

The whole chat history (`backend\data\main\app.db`) and every posted image (`backend\data\main\uploads`) live
only on the user's PC, with no copy. A broken migration, an accidental delete, a corrupted database or a dead
disk loses them for good. The home server must keep its own copies, automatically, without being stopped,
and there must be a restore procedure that is known to work.

Today's size: `app.db` 94 KB, one upload of 80 KB. A full backup is under 1 MB.

## Goals

- A consistent copy of the database once a day while the backend runs, kept for 30 copies.
- A copy of every upload, made once per file (uploads never change after they are written).
- Copies leave the PC: they go to a OneDrive folder the user marks "free up space" (online-only), so they take
  no real disk space (user, 2026-11-13: "não tem como fazer um backup que não ocupe espaço no meu computador?").
- A tested restore: a backend command, checked end to end on the test stack.
- A manual `--backup-now` (for example before a migration deploy).

## Non-goals (v1)

- No encryption (user, 2026-11-13: "sem criptografia"). Accepted risk: the database copies in OneDrive hold the
  messages and the password/session hashes in the clear, protected only by the user's Microsoft account.
- No UI notice when a backup fails (log only). No second destination. No backup of the config files, the LiveKit
  config or the git-ignored `*.local.*` files (they are small, rarely change, and hold secrets).
- No change to the Windows service decision (still open; the backup works with any mechanism).
- No migration, no API change, no app change.

## Anti-goals

- A raw file copy of a live database (with WAL it can be torn).
- A backup step that blocks or slows the server noticeably, or that can take it down.
- Anything that deletes or overwrites the live data on its own. Restore never deletes: it moves the current
  files aside.
- Reading the online-only backup files during a normal run (that would make OneDrive download them back).

## Constraints

- Approved backend deps only (`sqlx` 0.9 with `sqlite-bundled`, `tokio`, `serde`/`serde_json`, `toml`, `anyhow`,
  `tracing`; `tempfile` for tests). No new crate.
- The main session is adding migration `0008` and touching the API and uploads code in parallel: the change is a
  new module `backend/src/backup.rs`, a small hook in `main.rs` (spawn + CLI flags) and an optional config section.
- Only one backend runs at a time against LiveKit; agents check only on the test stack.
- The definitive config (`backend\config.local.toml`) is the user's: adding its `[backup]` section is a user step
  (or done by an agent with the user's ok).

## Approaches

| Approach | Trade-off | Verdict |
|---|---|---|
| **`VACUUM INTO` over the backend's own `sqlx` pool, in-process timer** | Consistent, compacted copy while the server runs; no new dependency; goes wherever the backend goes (home PC or VPS) | **Chosen** (user, 2026-11-13: the backend schedules it) |
| SQLite online backup API | Same result, but `sqlx` does not expose it: needs `rusqlite` (new dep) or unsafe FFI | Rejected |
| PowerShell script + `sqlite3.exe`, run by Task Scheduler | New tool to install, scheduling outside the backend, a persistent Windows task to maintain | Rejected (user picked in-process) |
| Raw copy of `app.db` | Torn copies with WAL | Forbidden |

## Decisions (user, 2026-11-13)

- Destination: a OneDrive folder marked online-only.
- Frequency and retention: daily, keep 30.
- Scheduling: inside the backend (startup + hourly check), plus `--backup-now`.
- No encryption.
- Configs: an agent adds `[backup]` to both git-ignored configs and creates `OneDrive\Nightjar\backups`; the user
  marks that folder "Liberar espaço". Test stack: `dir = "./data/e2e/backups"` (a local folder, never OneDrive).
  Definitive: `dir = '<OneDrive>\Nightjar\backups'`. The config has no `deny_unknown_fields`, so today's binary
  ignores the new section until the new one runs.

## Design

### Config

A new optional section. Without it, backups are off and startup logs once `backups off: no [backup] section`.

```toml
[backup]
dir = 'C:\Users\<user>\OneDrive\Nightjar\backups'   # absolute, or relative to this file's folder
keep = 30                                           # database copies kept (>= 1)
interval_hours = 24                                 # a new copy when the newest is at least this old (>= 1)
```

Validation: `keep >= 1`, `interval_hours >= 1`; `dir` must not be the data dir, nor inside the uploads dir (the
upload sweep must never see backup files). A relative `dir` resolves against the config file's folder, like
`data_dir` and `uploads.dir`.

### Layout of the backup folder

```
<dir>\db\app-20261113T040000Z.db        one per run, UTC timestamp in the name
<dir>\uploads\<32 hex>                  one per upload, same name as on the server
```

An empty marker file `<dir>\nightjar-backup-<id>.marker` ties the folder to one data dir: `<id>` is the first 16 hex
of the SHA-256 of the data dir's canonical path. Only its name is used (a listing never makes OneDrive download a
file). The first run creates it; a run or a restore that finds a marker with another id refuses with
`backup folder belongs to another data dir`.
This keeps the test stack from pruning the definitive copies if both configs ever point at the same folder
(`validate()` sees only one config). (Builder's call.) When the data dir moves on purpose (new PC, VPS, repo moved),
the user renames the old marker; the error message says so. A copy is never adopted automatically. Restore creates
a missing data dir first, so it works on a fresh disk.

Files are written as `<final name>.<pid>.part` and renamed into place, so OneDrive never syncs a half-written file
and a crash leaves only `.part` files, which the next run removes (any `.part` older than an hour).

### One backup run

1. `VACUUM INTO` a local temporary file in the data dir (`backup-<pid>.tmp.db`), through the pool.
2. Open the temporary file read-only and run `PRAGMA quick_check`; anything but `ok` fails the run.
3. Copy it to `<dir>\db\app-<UTC>.db.<pid>.part`, rename to `app-<UTC>.db`, remove the temporary file.
4. Prune the database copies: keep the newest `keep` `app-*.db` files (by the timestamp in the name), delete
   the rest. Only names that match the pattern are ever touched. (Before the uploads, so a failing upload never
   lets copies pile up past `keep`; amended after the final review, 2026-11-13.)
5. Uploads, after the database copy (an upload's file exists before its row, so every upload the copy refers to
   is already on disk): copy each valid upload name in the uploads dir that `<dir>\uploads` does not list yet.
   A file the sweep removed in between is skipped, not an error; any other per-file error is a warning and the file
   is tried again on the next run.
6. Prune the uploads (see below).
7. Log one line: `backup done: db app-<UTC>.db (<bytes> bytes), <n> new uploads, pruned <a> db copies and <b> uploads`.
   A failure logs `backup failed: <error>` and the run is tried again on the next check.

The run never reads a backup file: it only lists the folders, writes new files and deletes old ones, so online-only
files stay in the cloud.

### Upload pruning

An image deleted on the server stays in the backup while a kept database copy may still refer to it. A local state
file `<data_dir>\backup-state.json` records, per backup upload that is no longer on the server, the time it was
first seen missing. A backup upload is deleted when it was first seen missing before the oldest kept database copy
was taken: every kept copy was then taken after the image was gone from the server, so none refers to it.

- A name that comes back on the server leaves the state file.
- The state file is written through a temporary file and a rename. If it is lost, every missing name starts over
  at "now": pruning is only delayed, never early.
- The state file is local (not in OneDrive) so reading it never downloads anything.

### Scheduling

`backup::spawn(state)` runs a check at startup and every hour: if the newest `app-*.db` in `<dir>\db` (by name) is
`interval_hours` old or older, or there is none, or it is stamped in the future (the clock moved back), run a
backup. A run that fails before the database copy is tried again on the next hourly check; after the copy there is no
early retry (it would add copies), and upload problems are warnings that the next run retries. If the backend is off for days, the next start takes a
copy at once. Runs never overlap inside one process (one task, sequential).

`backend --config <file> --backup-now` runs one backup regardless of age, prints the log line and exits. It works
while the server runs (a second process: `VACUUM INTO` only reads; all names carry the pid or are unique), so it
can be used before a migration deploy. Without a `[backup]` section it exits with an error.

`--backup-now` and `--restore` never run migrations: they open the database with their own options (WAL, busy
timeout, foreign keys) instead of `db::open`, so a new binary run before a deploy copies the database as the running
server left it and never migrates it under the old server. The in-process backup uses the server's pool, which is
already migrated. (Builder's call.)

### Restore

`backend --config <file> --restore <latest | app-<UTC>.db>`:

1. Refuses when the server is running: it tries to bind `server.bind` and stops if the address is taken.
2. Finds the copy in `<dir>\db` (reading it makes OneDrive download it), runs `quick_check` on it.
3. Moves the current `app.db`, `app.db-wal` and `app.db-shm` aside as `app.db.<UTC>-before-restore[-wal|-shm]`
   (never deletes them).
4. Copies the backup to `app.db`.
5. Renames the current uploads dir aside as `<uploads dir>.<UTC>-before-restore` (never deletes it; images posted
   after the last backup stay there), creates an empty uploads dir and copies every backup upload into it (the
   backup holds a superset of what the copy refers to). Uploads the restored database does not know are removed by
   the normal upload sweep at the next start (files without a row, older than an hour). Going back is a rename of
   the two aside items. (Builder's call.)
6. Prints what it did and that the stack can be started. On the next start, migrations bring an older copy up to
   date; a copy made by a newer backend than the binary fails at start with the migration error (restore with the
   matching binary).

The restore is checked end to end on the test stack only (`backend\config.e2e.local.toml`, `data\e2e`): post a
message and an image, back up, delete them, stop, restore, start, and see both again.

### OneDrive "online-only"

The user marks `<dir>` with Explorer → "Liberar espaço" (or `attrib +U -P <dir>`): new files are uploaded and then
dropped locally, leaving placeholders. The backend does not set this itself. A restore reads the copy and OneDrive
fetches it on demand; this needs the PC to be online.

## Left to the builder

- Module and function names, the `quick_check` connection options, how the UTC timestamp is formatted (no date
  crate: a small civil-from-days conversion with tests).
- Test structure: pure functions take `now` as an argument, like `uploads::sweep`; integration tests use `tempfile`.
- README section and the CLAUDE.md note.

## Parallel work (0.2.2)

The main session plans avatars and the server icon as flat, never-rewritten `<32 hex>` files in `uploads.dir`,
written before their row, through the same upload pipeline (main session, 2026-11-13; not final until the user
picks it). The backup then covers them with no extra step. If that changes, this design needs a step for them.

## Known limits

- An image posted and deleted between two runs whose copy still refers to it is not in the backup (rare; the copy
  shows the message without the image).
- A file read from the OneDrive folder during a restore stays local until OneDrive drops it again.
- With the PC as the only server, a backup taken while the PC is about to fail may itself be lost before OneDrive
  uploads it (at most one day of chat).
