# backend

Rust backend (axum, sqlx/SQLite) for the voice and screen-share app. LiveKit does
the media; the backend handles accounts, invites, channels, chat messages,
voice tokens, voice presence and the WebSocket event stream.

## Run

```powershell
cargo run --manifest-path backend/Cargo.toml -- --config <path to config.toml>
```

- CLI arguments: `--config <path>` (without it the backend reads `config.local.toml`
  in the current directory), `--reset-password <username>`, `--backup-now` and
  `--restore <latest|app-<stamp>.db>` (see "Backups"; the last three are exclusive). Any
  other argument is an error.
- `--reset-password <username>` sets a new random 16-character temporary password
  (`[A-Za-z0-9]`), deletes that user's sessions (so the user's open app connections are
  closed with code 4001, back to login, within 20 s: every connection re-checks its
  session every 20 s), prints
  `temporary password for <username>: <pw>` and exits 0 without starting the server.
  It works for disabled users (they stay disabled). Unknown user: error and exit code 1.
  It is safe to run while the backend is running: the write uses `BEGIN IMMEDIATE`, so
  it waits for the lock instead of corrupting anything, and the running backend picks up
  the new hash on the next login. It also applies any pending migrations to the database.
  A password change in the app closes the user's other connections the same way (4001
  within 20 s); the connection that made the change stays open.
- Copy `backend/config.example.toml` to a `*.local.toml` file (git-ignored) and set
  `livekit.api_secret`.
- A relative `server.data_dir` resolves against the config file's folder, not the
  working directory. The SQLite database is `<data_dir>/app.db`.
- Log level comes from `RUST_LOG` (default `info`). `GET /health` reports liveness.
- Ctrl+C shuts down gracefully.
- The LiveKit server is not started by the backend. See `deploy/livekit/livekit.yaml`.

Checks: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and
`cargo test` (all with `--manifest-path backend/Cargo.toml`).

## Config

Source of truth: `backend/src/config.rs` (`Config::validate`) and
`backend/config.example.toml`. A config that fails validation stops startup.

**Every key is required.** There are no serde defaults: a missing key fails parsing at
startup, and the TOML error names the missing key. The "Default" columns below are the
values in `config.example.toml`, not code defaults.

### `[server]`

| Key | Default (example) | Meaning |
|---|---|---|
| `bind` | `127.0.0.1:3100` | Listen address. Must parse as a socket address and be loopback. TLS is done by `tailscale serve` or Caddy. |
| `data_dir` | `./data` | Folder for the SQLite database. Relative paths resolve against the config file's folder. |
| `allowed_origins` | `http://tauri.localhost`, `http://localhost:1420` | Allowed browser origins. Each entry must be a valid header value. |
| `trust_forwarded_for` | `true` | Trust the forwarded client IP (use behind `tailscale serve` or Caddy). |
| `ws_hello_timeout_ms` | `10000` | The first WebSocket frame must be `hello` within this time. Must be > 0. |
| `ws_hub_capacity` | `256` | Per-client event backlog. A client that lags past it is told to resync. Must be > 0. |
| `ws_send_timeout_ms` | `10000` | A WebSocket send slower than this drops the client. Must be > 0. |

### `[auth]`

| Key | Default | Meaning |
|---|---|---|
| `session_ttl_days` | `180` | Session lifetime. |
| `invite_default_hours` | `168` | Default invite lifetime. |
| `login_window_secs` | `300` | Window for counting failed logins. |
| `max_failures_per_ip` | `20` | Failed logins per IP in the window before blocking. |
| `max_failures_per_account` | `5` | Failed logins per account in the window before blocking. |

### `[livekit]`

| Key | Default | Meaning |
|---|---|---|
| `public_url` | `wss://<host>.<tailnet>.ts.net:8443` | LiveKit URL handed to clients. |
| `api_url` | `http://127.0.0.1:7880` | Backend to LiveKit RoomService URL. Must not be empty. |
| `api_key` | `devkey` | LiveKit API key. Must not be empty. |
| `api_secret` | `""` | Required, non-empty. Keep it in a `*.local.toml`. |
| `token_ttl_secs` | `600` | Voice token lifetime. Must be > 0. |
| `reconcile_interval_secs` | `30` | Presence reconcile period. Must be >= 5. |
| `move_timeout_ms` | `10000` | How long a person moved by an admin has to arrive in the new room before the server removes them from the old one. Must be > 0. |

Warning: the reconcile loop runs at startup and deletes LiveKit rooms named
`voice-<id>` that are not channels in the database. Never point `api_url` at a
LiveKit server that holds rooms you want to keep.

### `[screen_share]`

| Key | Default | Meaning |
|---|---|---|
| `codec` | `av1` | `"av1"` (libaom, default) or `"h264"` (OpenH264, alternative). |
| `default_fps` | `30` | 30 or 60, and <= `max_fps`. |
| `max_fps` | `60` | 30 or 60. |
| `max_height` | `1080` | In 360..=2160. |
| `bitrate_kbps_30` | `5000` | Must be > 0. |
| `bitrate_kbps_60` | `8000` | Must be > 0. |

### `[uploads]`

| Key | Default (example) | Meaning |
|---|---|---|
| `dir` | `./uploads` | Folder for the chat images, one file per image under its random name. Relative paths resolve against the config file's folder. Created at startup. Give it a folder of its own: the sweep removes old files there that are named like an upload. |
| `max_bytes` | `26214400` | Largest image accepted (25 MiB); more is `413 upload_too_large`. Must be > 0. |

**Images over 50 megapixels** (width × height > 50 000 000, read from the file's header within its
first 1 MiB) are `413 image_too_large`; a size that cannot be read there is `415 unsupported_media_type`.
Fixed in code (`MAX_PIXELS` in `src/uploads.rs`, `MAX_IMAGE_PIXELS` in `app/src/chat/image-file.ts`;
keep them equal), not configurable.

**The sweep** runs at startup and then every hour. It removes:
- uploads never attached to a message within 1 h (the row and its file);
- files in `dir` without a row, modified more than 1 h ago;
- `<name>.part` files modified more than 1 h ago (left when the backend dies mid-upload).

Only entries named like an upload (32 lowercase hex characters, optionally `.part`) are touched.
Deleting a message or a channel removes its image files right after the commit.

**Profile images** (people's photos and the server icon, migration `0008`) live in the same `dir`, one file each under a random name,
and are served at `/files/{name}` like the chat images. The sweep also deletes `profile_images` rows older than 1 h that no
`users.avatar` and no `server_settings.icon` points at, with their files. Photos are PNG, JPEG or WebP, exactly 256x256, at most
256 KiB (`415 unsupported_media_type`, `413 upload_too_large`, `400 invalid_image_size`); GIF is refused.

**Two backends never share `uploads.dir`** (e.g. the definitive and the test database): the sweep
removes upload-named files that have no row in its own database, so each one deletes the other's
images.

**The app's `MAX_IMAGE_BYTES`** (`app/src/chat/image-file.ts`) must match `max_bytes`. With a lower
server value the app lets the larger images through, and the server's early `413` can reach it as
a network error (a reset on Windows) instead of the "too large" message.

**Files are served without login** at `/files/{name}` (the name is 128 random bits; there is
no listing). At home only the tailnet reaches them. **On a VPS anyone with the link can reach
them from the internet**: this is reviewed when the move to a VPS happens.

### `[backup]` (optional)

| Key | Example | Meaning |
|---|---|---|
| `dir` | `./backups` | Backup folder: `db\app-<UTC stamp>.db` copies and `uploads\<name>` images. Relative paths resolve against the config file's folder. Never the data dir, never inside `uploads.dir`. |
| `keep` | `30` | Database copies kept (>= 1). |
| `interval_hours` | `24` | A new copy when the newest one is at least this old (>= 1). |

Without the section backups are off (startup logs `backups off: no [backup] section`). See "Backups".

## Backups

Design: `docs/superpowers/specs/2026-11-13-server-backups-design.md`.

**What a run does** (at startup, then checked every hour; a run when the newest copy is
`interval_hours` old or there is none):

1. `VACUUM INTO` a local temp file in the data dir (a consistent copy while the server runs),
   `PRAGMA quick_check` on it, then copy it into `<dir>\db\app-<stamp>.db` through a `.part` file and
   a rename.
2. Copy each upload that is not in `<dir>\uploads` yet (uploads never change, so each is copied once).
3. Keep the newest `keep` copies. A backup image is deleted only when it was first seen missing from
   the server before the oldest kept copy was taken (no kept copy can refer to it); the dates live in
   `<data_dir>\backup-state.json`.
4. Log `backup done: db app-<stamp>.db (<bytes> bytes), <n> new uploads, pruned <a> db copies and <b> uploads`,
   or `backup failed: <error>`. A failure before the database copy is retried on the next hourly check;
   after the copy (the uploads), a file that cannot be copied is a warning (`backup: copying upload <name>`)
   and the next run (next interval) retries it. Old database copies are pruned right after the copy, so a
   failing uploads sync never stops it.

A run never reads a backup file (it only lists, writes and deletes), so OneDrive's online-only files stay
in the cloud. An empty `nightjar-backup-<id>.marker` ties the folder to one data dir; a run or a restore
for another data dir refuses (`backup folder belongs to another data dir`), so the test and the definitive
stacks can never prune each other's copies. If the data dir moved on purpose (new PC, VPS, repo moved), rename
the old `nightjar-backup-*.marker` in the backup folder; the next run creates a new one. Stale `.part` / `backup-*.tmp.db` files (older than 1 h) are
removed by the next run.

**Where they go:** definitive stack `C:\Users\<user>\OneDrive\Nightjar\backups` (mark the folder
"Liberar espaço" in Explorer, or `attrib +U -P <folder>`: new files are uploaded and then kept only in the
cloud); test stack `./data/e2e/backups` (local, never OneDrive).

**Before a migration deploy:** `backend.exe --config <config> --backup-now` takes a copy at once and
prints the `backup done:` line. It is safe beside the running server and never runs migrations, so the
new binary can take the copy before the old server is stopped.

**Restore** (test it on the test stack first; never on the definitive data without the user):

1. Stop the stack (`deploy\stop-local.ps1`).
2. `backend.exe --config <config> --restore latest` (or `--restore app-<stamp>.db`; `dir <backup dir>\db`
   lists them; it works into a missing data dir too, creating it). It refuses while anything listens on `server.bind`, checks the copy, then:
   - renames `app.db` (and `-wal` / `-shm`) to `app.db.<stamp>-before-restore[-wal|-shm]`;
   - renames the uploads dir to `uploads.<stamp>-before-restore` (images posted after the copy stay there);
   - puts the copy in place and copies every backup image into a new uploads dir.
   It prints `restored <copy>; old database at ...; old uploads at ...; <n> uploads restored; start the stack`.
   Nothing is deleted; going back is renaming the two `-before-restore` items back.
3. Start the stack. Migrations bring an older copy up to date; the upload sweep removes the images the
   restored database does not know at its next run (copies keep the original modification time). A copy made by a newer backend than the binary fails
   at start with the migration error: restore with the matching binary.

A restore reads the copy from OneDrive, so the PC must be online. Checked end to end on the test database
on 2026-11-13 (`docs/plans/2026-11-13-plan-backups-results.md`).

## LiveKit keys and webhook

Start LiveKit (PowerShell, from the repo root; the node IP is the host's Tailscale IPv4):

```powershell
$env:LIVEKIT_KEYS = "devkey: <secret>"
spikes/media-path/livekit/bin/livekit-server.exe --config deploy/livekit/livekit.yaml --node-ip (tailscale ip -4 | Select-Object -First 1).Trim()
```

The backend's `livekit.api_key` / `livekit.api_secret` must be this same pair
(`devkey` / `<secret>`).

- One key pair is shared by both sides. LiveKit gets it from the `LIVEKIT_KEYS`
  environment variable (`"<key>: <secret>"`, e.g. `devkey: <secret>`); never put keys in
  `deploy/livekit/livekit.yaml`.
- The backend uses the same pair as `livekit.api_key` / `livekit.api_secret` to sign
  voice tokens, call RoomService, and verify webhook signatures.
- `webhook.api_key` in `livekit.yaml` names the key LiveKit signs webhooks with. It
  must equal `livekit.api_key` (`devkey`), and the secret must be the one in
  `LIVEKIT_KEYS`.
- LiveKit posts events to `http://127.0.0.1:3100/livekit/webhook` (the backend's
  `bind`). Requests with a missing or invalid signature get 401.

## Local stack (LiveKit + backend)

Git-ignored files in `backend/`:

- `backend/livekit.local.ps1` sets `LIVEKIT_KEYS` (`devkey: <secret>`).
- `backend/config.local.toml`: the **definitive** database, `data_dir = "./data/main"`
  (real accounts; created 2026-11-09 for the first real call).
- `backend/config.e2e.local.toml`: the **test** database, `data_dir = "./data/e2e"`
  (e2e-admin / e2e-member; for `scripts/e2e.ps1` and agent checks only).
- Both use the same LiveKit secret and `public_url = "wss://host.tailnet.ts.net:8443"`.
- Run only one of them at a time: each backend's reconcile deletes `voice-<id>` rooms its
  database doesn't know. Switching = `deploy\stop-local.ps1`, then start with the other.

Start both from the repo root, LiveKit first, each in its own terminal:

```powershell
. .\backend\livekit.local.ps1
& "<path to livekit-server.exe>" --config deploy/livekit/livekit.yaml --node-ip (tailscale ip -4 | Select-Object -First 1).Trim()
```

```powershell
cargo run --manifest-path backend/Cargo.toml -- --config backend/config.e2e.local.toml
```

- Or start both with `powershell -ExecutionPolicy Bypass -File deploy\start-local.ps1`
  (definitive database by default; add `-Config backend\config.e2e.local.toml` for the
  test database; it prints which one it uses) (LiveKit in its own window, backend in the current one; needs a built backend,
  `cargo build --manifest-path backend/Cargo.toml`; refuses to start if 7880 or 3100 is
  taken) and stop them with `deploy\stop-local.ps1`. Tested 2026-11-08.
- Use the LiveKit binary that the firewall rules allow. Today that is the spike's
  `spikes\media-path\livekit\bin\livekit-server.exe` in the main checkout. Plan 5 moves
  it out of the repo.
- `tailscale serve` maps 443 to `127.0.0.1:3100` and 8443 to `127.0.0.1:7880`.
- Run only one backend against this LiveKit (see the reconcile warning above).
- `backend/scripts/e2e.ps1 -Password <password>` creates or reuses the test users and
  prints voice tokens. Test stack only: on an empty database it refuses to create the
  first (admin) user unless `-AllowFirstUser` is passed.
- `cargo run --manifest-path backend/Cargo.toml --example ws-watch -- ws://127.0.0.1:3100/ws <session token>`
  prints the event stream.
- While the backend runs, its `.exe` is locked. Build and test with a separate
  `CARGO_TARGET_DIR`.

## Regenerating `api-types`

`api-types/` holds the TypeScript types generated from `backend/src/api.rs` by
`ts-rs`. The generated files are committed. The test `api_types_are_up_to_date`
(`backend/tests/api_types.rs`) fails when they are stale. To regenerate:

```powershell
$env:UPDATE_API_TYPES = 1
cargo test --manifest-path backend/Cargo.toml --test api_types
Remove-Item Env:UPDATE_API_TYPES
```

This deletes the `*.ts` files in `api-types/` and rewrites them. Commit the result.

## Screen-share values

The plan 1 spike (`docs/plans/2026-11-07-plan-1-spike-results.md`, "Task 6") decided
the codec: AV1 (libaom) by default, H.264 (OpenH264) as the configurable
alternative. The game measurement was not run, so the fps/resolution/bitrate values
in `[screen_share]` are starting points to tune from real use. They live only in
config; the code never hard-codes them.

## Releasing the app

The app updates itself from the public, releases-only repository
`jpst-dev/nightjar-releases` (spec "Updater (plan 5a)"). A release is published with
`deploy\release.ps1`, from the repo root:

```powershell
powershell -ExecutionPolicy Bypass -File deploy\release.ps1 -Version X.Y.Z [-BuildOnly] [-KeyPath <file>]
```

- **The server goes first.** The app cannot go back to an older version, so a server that
  accepts the app's `APP_API_VERSION` (`app/src/boot.ts`) is deployed before that app
  version is published. Without `-BuildOnly`, the script shows the API version and asks first,
  before it changes anything or builds; a "N" leaves the tree clean.
- **The signing key** is the user's: `$env:USERPROFILE\.tauri\nightjar-updater.key`
  (the default `-KeyPath`), password-protected, outside the repository; its public key is in
  `app/src-tauri/tauri.conf.json` (`plugins.updater`). The backup is the user's.
- **Part 1, build (anyone, also an agent; no key):** on `main`, clean tree, `gh auth status`,
  the version higher than `app/package.json` and than the last `vX.Y.Z` release of the
  releases repository; then `app/scripts/release/set-version.mjs` sets it in
  `app/package.json`, `app/package-lock.json`, `app/src-tauri/tauri.conf.json` and
  `app/src-tauri/Cargo.toml` (cargo updates `Cargo.lock`), and
  `npm run tauri build -- --bundles nsis` builds the installer with
  `CARGO_ENCODED_RUSTFLAGS=--remap-path-prefix=$env:USERPROFILE=~`, so the public installer
  does not carry the Windows user name. It refuses a `patio.exe` that still has `Users\` or the
  profile folder's name in it.
  - It then scans the installer with Microsoft Defender (`app/scripts/release/defender-scan.mjs`: `MpCmdRun`,
    no remediation, cloud lookups as this PC is set). It stops if the installer is flagged or the scan fails.
  - Only then does it print the installer's path, size and SHA-256.
  - The 0.2.0 installer was flagged `Trojan:Win32/Bearfoos.A!ml`, a machine-learning false positive on an
    unsigned build. Such a file is submitted at https://www.microsoft.com/en-us/wdsi/filesubmission, zipped with
    the password `infected`. Only a build that scans clean is published.
  `CARGO_TARGET_DIR` is used as set; when unset, the script sets it to the main checkout's
  `app\src-tauri\target` (the default there; in a worktree it avoids App Control's
  `os error 4551` on a fresh cache).
- **`-BuildOnly`** stops after the build and lists the changed files (restore them with
  `git checkout -- …`). It skips the "on `main`", `gh auth status` and last-release checks;
  the clean-tree and `app/package.json` checks stay.
- **Part 2, sign and publish (only the user runs it):** the key's password is typed at a
  prompt (up to three tries) and passed to `tauri signer sign` only through that child's
  environment; then
  `app/scripts/release/latest-json.mjs` writes `latest.json`, the script shows the tag and
  the three files and publishes with `gh release create` only after a `y`, checks that the
  endpoint answers the new version, and offers to commit (`chore(release): X.Y.Z`) and tag
  here. It never pushes. An agent never holds the key or its password. At the user's request, an agent may
  start the script in the user's terminal; the user then types the password and every answer.
- Any failure or "N" after the version was set (a build error, a wrong password three times,
  "N" to publishing) prints the changed files and the restore command
  (`git checkout -- <the four files> app/src-tauri/Cargo.lock`); a new run refuses a dirty tree.
  After a successful publish it says to commit them instead.
- A bad release is fixed by publishing a higher version.
- The script refuses to run while `VITE_NIGHTJAR_TEST_BUILD` is set (a release never carries the test tag).

### Test builds ("Nightjar Teste")

To try `main` (or any clean commit) before a release, `deploy\test-build.ps1` builds a second app that installs
beside the real Nightjar (spec `docs/superpowers/specs/2026-11-13-test-build-design.md`):

```powershell
powershell -ExecutionPolicy Bypass -File deploy\test-build.ps1
```

- `app/src-tauri/tauri.test.conf.json` gives it the name "Nightjar Teste" and the identifier `dev.jpst.voiceapp.test`:
  its own install folder, Start menu entry, WebView2 profile (log in and set the preferences once), single instance
  and toasts. Its updater is off (`updater: test build` in the log), and its feed is a closed local port. The title strip shows `TESTE · <commit>`
  (`VITE_NIGHTJAR_TEST_BUILD`, set only by this script).
- Anyone may run it, an agent too: clean tree, no key, nothing published, the version files untouched. Like
  `release.ps1` it remaps the profile path and scans with Defender (it does not search `patio.exe` for the profile
  path: the build is never handed out), and moves the installer to the git-ignored
  `deploy\test-builds\Nightjar-Teste_<version>_<commit>_x64-setup.exe`.
- Only the user installs it; it is never handed out (unsigned build). Uninstall it from Windows' Apps list.
- It talks to the real server with the user's own account. Both apps can be open, but not in a call at the same time
  with one account (LiveKit drops the older connection); a mention can toast in both. A `main` that needs a newer
  server API shows the version screen until the server is deployed, as for a release.
- After it, `target\release\patio.exe` is the test build: harness scripts that run that exe need a normal build first.
- When the test build is right, the same commit is released with `release.ps1` as above.
