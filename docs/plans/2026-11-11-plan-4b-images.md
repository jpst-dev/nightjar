# Plan 4b — Images in the chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People paste, drop or pick images in any chat; each image is uploaded, sent as a message (with optional
text), shown inline, and opens in an in-app viewer.

**Architecture:**
- **Backend:**
  - migration `0004` (`uploads`) and a `[uploads]` config section;
  - `POST /api/uploads` streams the raw body to disk in chunks: never 25 MB in memory, a body limit lifted only on
    that route, and the format detected from the first bytes by hand;
  - `GET /files/{name}` streams the file back without login;
  - messages gain an optional `image`;
  - deletes and an hourly sweep remove the files.
- **App:**
  - a sending message first uploads its image (XHR, for progress), then posts the message with the upload's name;
  - inline images and the viewer load from the server by the mechanism the user picks in **D1** (below).

**Tech Stack:** Rust backend (axum 0.8.9, sqlx 0.9.0, ts-rs, `futures-util` 0.3.34 as already approved, std
`fs` behind `tokio::task::spawn_blocking`), React 19 + TypeScript, vitest. **No new crate or npm package, and
no new feature on an existing crate** (`backend/Cargo.toml` and `app/src-tauri/Cargo.toml` unchanged; user,
2026-11-11).

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`. Sections: "Plan 4 (chat)":
- the 4b row in Stages;
- Schema `0004`, plus the paragraph on files after it;
- History ("a deleted channel… uploads and their files");
- Messages ("unless the message has an image");
- API (4a) (`Message` + `image`);
- "Images (4b)";
- Security, Uploads;
- Mandatory checks (4b);
- Test-driven ("the upload sniffing, name format, `nosniff`, no listing, size cap").

Approved sketch (reference, never code): `Documents\www\nightjar-design\chat-mensagens.html`, frames "Imagem na
conversa e envio em andamento" and "Visualizador de imagem". Base: `main` at `879a5a1`. Branch:
`plan-4b/images`.

## Items that wait for the user's ok (marked **[needs ok]** where they occur)

1. **D1, the CSP** (`app/src-tauri/tauri.conf.json`): option A or B in "Decision D1", picked at plan approval.
   Task 6 applies only the picked option.
2. **The `[uploads]` config section**:
   - required keys `dir` and `max_bytes`;
   - added to `backend/config.example.toml` by Task 1;
   - added to the user's `backend/config.local.toml` and `backend/config.e2e.local.toml` in Task 8 Step 5. The
     server does not start without it.
3. **Migration `0004` and the deploy**:
   - merge, then build `main`'s backend;
   - with the stack stopped, copy `backend\data\main\app.db` (and `-wal`/`-shm`) to
     `app.db.<date>-before-0004`;
   - add `[uploads]` to the definitive config and start the definitive stack.
4. Steps that open a window, take focus, switch stacks or restart the definitive stack: same rules as 4a.

## Approval (user, 2026-11-11)

- Approved with three adjustments, folded into the tasks below:
  - (1) While the window is minimized or in the tray (the same `windowHidden` signal the chat already uses), no
    chat image is drawn: inline images and the viewer. A GIF must not animate or spend CPU while the window is
    hidden. Tested in Tasks 6 and 7.
  - (2) The sweep also removes `.part` files older than 1 h, left when the backend dies mid-upload. Tested in
    Task 3.
  - (3) A JPEG rotated 90° by its EXIF orientation reserves the box of the image as it appears. Tested in Tasks 4
    and 8.
- **D1 = A**: `img-src 'self' data: blob: https:`. The dev-only `devCsp` is included in the same ok, if the probe
  shows it is needed.
- D2–D7 accepted. Models as proposed.
- Ok for:
  - `[uploads]` in `config.local.toml` and `config.e2e.local.toml`;
  - migration `0004` with the deploy and the `app.db` backup before it;
  - the CSP of option A.

## Decision D1 — how the app loads the images (decided: A)

Two options are on the table. Under both:
- the pending upload's local preview is an object URL of the user's own file, so `img-src` gains `blob:` either way;
- images are loaded only by our code, never from message text (text is rendered as text nodes).

| | **A. `<img src>` straight from the server** | **B. `fetch` + `blob:` URL** |
|---|---|---|
| CSP change | `img-src 'self' data: blob: https:` | `img-src 'self' data: blob:` (`connect-src` already allows `https:`) |
| Code | `src = serverUrl + image.url`; nothing to manage | A hook fetches `/files/{name}`, makes an object URL, revokes it on unmount, cancels on scroll-out; a cap on parallel fetches |
| RAM | The engine keeps the encoded bytes in its own cache and drops the decoded pixels of images off screen; nothing pinned by our JS | Every live object URL pins its whole encoded file (up to 25 MB each) in the renderer until revoked; 20 shown images of 2–5 MB are 40–100 MB on top of the decoded pixels |
| Cache | The HTTP cache honours `Cache-Control: immutable`: reopening a chat or the app reuses the disk cache, with no network | `fetch` also goes through the HTTP cache, but every reopen still builds new blobs (a copy in memory) |
| Risk | `img-src https:` lets the page load an image from any HTTPS host. Only our code sets `src`, and `connect-src https:` already allows any HTTPS request, so this adds no new way to send data out. | Tighter `img-src`, but the same `connect-src https:` means little real gain. Lifetime bugs leak memory (a missed revoke). |
| Later (VPS) | If files one day need login, `<img>` cannot send the bearer token: we would switch to B then | Works with login-gated files (the request can carry `Authorization`) |
| Test stack (plain `http://127.0.0.1:3100`) | See below | See below |

**The test stack under either option:**
- **Release build (`patio.exe`):** the CSP allows only `https:`/`wss:`. As in 3b, it reaches the test backend
  through `https://host.tailnet.ts.net`, which `tailscale serve` forwards to whichever backend is on
  `127.0.0.1:3100`. Images load like any other request; we do not touch `tailscale serve`.
- **`tauri dev` (client A of the harness):** the 4a windowed check used `http://127.0.0.1:3100` and REST worked,
  so the dev webview did not block the plain-HTTP origin. Task 6 Step 1 checks it for images with one CDP
  probe: an image from `http://127.0.0.1:3100/files/...`, and a CSP violation event, if any.
  - If dev blocks it, the fix is `app.security.devCsp`. It is the same policy plus `http://127.0.0.1:3100` in
    `img-src` (A) or `connect-src` (B), and applies to dev only.
  - That `devCsp` is part of the D1 ok; if the user did not include it, stop and ask.
- **Edge (client B):** no Tauri CSP; images load under both options.

**Recommendation: A.** Less code, less RAM, and a real disk cache. Its only risk is already open through
`connect-src`. B is the way back if the VPS move puts the files behind login.

## Decisions for the user's review at approval (Claude's calls)

- **D2.** Pasting, dropping or picking images sends at once, one message per image, in order. The composer's
  current draft text (if it is valid) goes with the first image's message, and the composer clears. This matches
  the sketch (a message with text and an image; "colar e arrastar para o chat também enviam").
- **D3.** `image.url` is the path `/files/{name}`. The app prefixes its server URL, so the same message works
  through `tailscale serve` or locally.
- **D4.** An image message may have empty text, and an edit may leave its text empty. A text-only edit still
  cannot be empty (the spec's "unless the message has an image").
- **D5.** `max_bytes` is `26214400` (25 MiB) in the example config. The app checks the same constant before
  uploading.
- **D6.** The sweep removes files without a row only when they are older than 1 h (file modified time). This
  protects an upload in progress and the gap between rename and insert; the spec says "files without a row".
- **D7.** The X on a sending image cancels the upload and discards that message. A finished upload whose message
  failed keeps its name: "Tentar de novo" posts again without re-uploading.
- **Provisional strings** (the user reviews them at use):
  - "Enviar imagem" (the + button);
  - "Enviando… {n} %";
  - "Cancelar envio";
  - "Imagem de {nome}" (alt text);
  - "Fechar imagem";
  - "Esc fecha" (from the sketch);
  - "Só dá para mandar imagens PNG, JPEG, GIF ou WebP." (`unsupported_media_type`);
  - "A imagem passa de 25 MB." (`upload_too_large`);
  - "Não deu para ler essa imagem." (local decode failed);
  - "Não deu para anexar a imagem." (`invalid_image`).

## Global Constraints

- Code, identifiers, logs and commits in English; every UI string in pt-BR in `app/src/copy.ts`.
- Backend errors are always `{"code": "..."}` (including 413/415); every JSON body goes through `ApiJson<T>`;
  read-then-write transactions use `BEGIN IMMEDIATE`; hub events and file removals happen after the commit.
- Migration `backend/migrations/0004_uploads.sql` is exactly the spec's 4b SQL, LF only.
- Images only: `image/png`, `image/jpeg`, `image/gif`, `image/webp`, detected from the first bytes by hand:
  - PNG: `89 50 4E 47 0D 0A 1A 0A`;
  - JPEG: `FF D8 FF`;
  - GIF: `GIF87a` / `GIF89a`;
  - WebP: `RIFF` at 0 and `WEBP` at 8.

  Fewer than 12 bytes is `415 unsupported_media_type`.
- At most `uploads.max_bytes` (25 MiB) → `413 upload_too_large`; width and height clamped to 1–16384; one image
  per message.
- Names: 32 lowercase hex characters from `rand::rngs::SysRng` (as `auth/session.rs`); anything else at `/files/` is
  `404`; no listing of any kind.
- `/files/{name}` headers:
  - the stored `Content-Type`;
  - `X-Content-Type-Options: nosniff`;
  - `Content-Disposition: inline`;
  - `Cache-Control: public, max-age=31536000, immutable`;
  - `Content-Security-Policy: default-src 'none'`.
- The upload body is never held whole in memory: chunks are buffered up to 1 MiB, then written with `std::fs`
  inside `spawn_blocking`. Files are served the same way, in 64 KiB reads. Only `/api/uploads` lifts axum's
  default body limit (`DefaultBodyLimit::disable()` on that route, with our own byte count). Every other route
  keeps the 2 MB default.
- API version stays 1; server before app; `api-types/` regenerated and committed with the Rust change.
- Message text stays React text nodes; no `dangerouslySetInnerHTML`.
- Styling: class-based CSS in `app/src/ui/shell.css` on the tokens. The `shell-css.test.ts` rules hold:
  - the accent is never text (the progress bar's fill is a background);
  - font sizes come from tokens;
  - motion is ≤ 200 ms;
  - in-flow elements have no border.

  `--chat-viewer-scrim` (already in the tokens) is the viewer's background.
- Agents use test accounts and the test stack only, and never touch `tailscale serve`. The definitive stack is
  running again at the end of each block.

## Review Focus

1. **The connection drops in the middle of a 25 MB upload.**
   - Expected: no row, no file left behind (the partial file is removed), and the app shows the send as failed
     with "Tentar de novo".
   - Pinned by: Task 2, `aborted_upload_leaves_no_file`; Task 5, `upload_network_error_fails_retryably`.
2. **The upload finished, but the message POST failed.**
   - Expected: the retry posts again with the same name and does not upload twice. More than 1 h later the name
     is swept, so the retry gets `invalid_image` and the row shows the reason with only "Descartar".
   - Pinned by: Task 5, `retry_after_upload_posts_without_reuploading`; Task 3, `stale_or_foreign_image_name_is_refused`.
3. **Someone deletes the message whose image is open in my viewer.**
   - Expected: the viewer closes and the focus returns to the chat.
   - Pinned by: Task 7, `viewer_closes_when_its_message_is_deleted`.
4. **A paste with both text and an image** (copying from a web page): the image files are taken, the text paste
   is not blocked; a paste with no files stays a normal text paste. Pinned by: Task 6, `paste_takes_only_image_files`.
5. **Extreme proportions** (a 16000 × 40 banner, a 1 × 5000 strip).
   - Expected: the inline box stays within 400 × 300 and never collapses to 0 px; the viewer fits the image to
     the window.
   - Pinned by: Task 4, `fit_box_keeps_extreme_ratios_visible`.

---

## File structure

**Backend:**
- `backend/migrations/0004_uploads.sql` (new).
- `backend/src/uploads.rs` (new):
  - sniffing and names;
  - the upload and file handlers;
  - file removal and the sweep.
- `backend/src/config.rs` (`UploadsConfig`).
- `backend/src/api.rs` (`Upload`, `MessageImage`, `Message.image`, `CreateMessageRequest.image`).
- `backend/src/messages.rs` (image join, create with image, file removal on delete).
- `backend/src/channels.rs` (delete in a transaction, files removed).
- `backend/src/lib.rs` (routes), `backend/src/main.rs` (create the dir, spawn the sweeper).
- `backend/config.example.toml`, `backend/README.md`.
- Tests: `backend/tests/uploads.rs` (new), `backend/tests/messages.rs`, `backend/tests/channels.rs`,
  `backend/tests/migrations.rs`, `backend/tests/common/mod.rs`.
- `api-types/*`.

**App:**
- `app/src/chat/image-file.ts` (new: checks, measure, `fitBox`).
- `app/src/chat/upload.ts` (new: XHR upload).
- `app/src/chat/timeline.ts`, `app/src/chat/session.ts`.
- `app/src/ui/ChatImage.tsx` (new), `app/src/ui/ChatImageViewer.tsx` (new).
- `app/src/ui/ChatMessage.tsx`, `app/src/ui/ChatComposer.tsx`, `app/src/ui/ChatView.tsx`,
  `app/src/ui/ChatDeleteDialog.tsx`, `app/src/ui/Shell.tsx` (wiring).
- `app/src/ui/shell.css`, `app/src/copy.ts`, `app/src/lib/errors.ts` codes, `app/src-tauri/tauri.conf.json`
  (D1), tests next to each.

---

### Task 1: Migration 0004, `[uploads]` config, sniffing and names

**Files:**
- Create: `backend/migrations/0004_uploads.sql`, `backend/src/uploads.rs` (this task: pure helpers only)
- Modify: `backend/src/config.rs`, `backend/src/lib.rs` (`pub mod uploads`), `backend/config.example.toml`,
  `backend/tests/common/mod.rs`, `backend/tests/migrations.rs`

**Interfaces:**
- Produces:
  - `pub struct UploadsConfig { pub dir: PathBuf, pub max_bytes: u64 }`, as `Config.uploads`;
  - `pub fn sniff(head: &[u8]) -> Option<&'static str>` (the content type);
  - `pub fn new_name() -> Result<String, ApiError>`;
  - `pub fn valid_name(s: &str) -> bool`;
  - `pub const SNIFF_BYTES: usize = 12`.

- [ ] **Step 1: Failing tests.** In `uploads.rs` `#[cfg(test)]`:
  - `sniffs_the_four_types` (each signature padded to 12 bytes);
  - `refuses_other_bytes` (`%PDF-1.7…`, `<svg`, `BM` bitmap, `RIFF????WAVE`, 11 bytes of a PNG → `None`);
  - `names_are_32_lowercase_hex` (two calls differ);
  - `valid_name_accepts_only_32_lowercase_hex` (refuses upper case, 31/33 chars, `..`, `a.png`, and a `.part`
    suffix).

  In `config.rs` tests:
  - `relative_uploads_dir_resolves_against_config_dir`;
  - `uploads_max_bytes_must_be_positive`.

  In `tests/migrations.rs`, `migration_0004_creates_uploads`:
  - inserting a `purpose = 'other'` or a `text/html` row fails the CHECK;
  - a second attachment for the same message fails the unique index;
  - deleting the message deletes its upload row.
- [ ] **Step 2: Run** `cargo test --manifest-path backend/Cargo.toml --no-fail-fast` (with `CARGO_TARGET_DIR` outside the
  repo; the running backend locks `backend\target`). Expected: compile errors / FAIL.
- [ ] **Step 3: Implement.**
  - The SQL is verbatim from the spec.
  - `Config.uploads` is required. `Config::load` resolves a relative `uploads.dir` against the config file's
    folder, like `data_dir`. `validate` refuses `max_bytes == 0`.
  - `config.example.toml` gains:
    ```toml
    [uploads]
    dir = "./uploads"            # relative to this file's folder; one file per image, no listing
    max_bytes = 26214400         # 25 MiB per image
    ```
  - `TestApp::spawn_with` sets `config.uploads.dir = dir.path().join("uploads")` and creates it.
- [ ] **Step 4: Run** the same command; expected all `test result: ok`; `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings` exit 0.
- [ ] **Step 5: Commit** `feat(uploads): migration 0004, uploads config, sniffing and names`.

### Task 2: `POST /api/uploads` (streamed to disk) and `GET /files/{name}`

**Files:**
- Modify: `backend/src/uploads.rs`, `backend/src/api.rs`, `backend/src/lib.rs`, `backend/src/main.rs`
  (`create_dir_all(uploads.dir)` before serving)
- Test: `backend/tests/uploads.rs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces:
  - `api::Upload { name, url, content_type, size, width, height }`, with `url` = `/files/{name}` (D3) and
    ts-rs number types like `Message`;
  - routes `POST /api/uploads?width=&height=` (user) and `GET /files/{name}` (no login).

- [ ] **Step 1: Failing tests** in `tests/uploads.rs` (reqwest; raw bodies):
  - `upload_png_returns_201_and_the_record`:
    - expects `201`, `name` valid, `url == "/files/" + name`, `content_type == "image/png"`, `size` equal to
      the body length;
    - `width`/`height` as sent;
    - a `uploads` row with `message_id` NULL and `purpose = 'attachment'`.
  - `upload_needs_login` (`401`).
  - `upload_clamps_dimensions` (`width=0&height=99999` → 1 and 16384).
  - `upload_missing_or_bad_dimensions_is_invalid_query`.
  - `upload_sniffs_not_trusts_the_header`:
    - a PNG sent with `Content-Type: text/plain` is stored as `image/png`;
    - an HTML body sent as `image/png` → `415 {"code":"unsupported_media_type"}`.
  - `upload_over_the_cap_is_413`. With `max_bytes` tweaked to 1000:
    - a 1001-byte body with `Content-Length` → `413 {"code":"upload_too_large"}`;
    - the same without `Content-Length` (a chunked stream body) → the same;
    - exactly 1000 → `201`;
    - no file is left in the dir after the refusals.
  - `aborted_upload_leaves_no_file`:
    - a raw TCP client sends headers with `Content-Length: 5000` and only 2000 bytes, then closes;
    - after 1 s the uploads dir is empty.
  - `other_routes_keep_the_default_body_limit`: a 3 MB JSON body to `POST /api/channels/{id}/messages` is refused
    (`400 invalid_body`, the `ApiJson` rejection) — pinning that only the upload route lifts the limit.
  - `files_serves_bytes_and_headers`: the same bytes, plus the five headers of the Global Constraints, with no
    login.
  - `files_unknown_or_malformed_name_is_404`:
    - an unknown valid name, an uppercase name, `../app.db`, `x.part` → `404 {"code":"not_found"}`;
    - `GET /files/` and `GET /files` → `404` (no listing).
- [ ] **Step 2: Run** `cargo test --test uploads`; expected FAIL.
- [ ] **Step 3: Implement** `pub async fn create(State, AuthUser, ApiQuery<UploadQuery>, Request) -> Result<(StatusCode, Json<Upload>), ApiError>`
  and `pub async fn serve(State, Path<String>) -> Result<Response, ApiError>`.
  - **Order in `create`:**
    1. A `Content-Length` above `max_bytes` → 413 before reading.
    2. Read with `req.into_body().into_data_stream()`. Collect the first `SNIFF_BYTES`, sniff (415), then write to
       `<dir>/<name>.part`. Buffer up to 1 MiB, then write with `spawn_blocking(std::fs::…)`. Count bytes; past
       `max_bytes` → remove the part file, 413.
    3. A stream error (client gone) → remove the part file, return `400 invalid_body`.
    4. `rename` to `<dir>/<name>`, then insert the row (`created_at = now()`). An insert error removes the file.
  - **Route:** `.route("/api/uploads", post(uploads::create).layer(DefaultBodyLimit::disable()))`.
  - **`serve`:**
    1. `valid_name` → else 404.
    2. Look up the row's `content_type` → else 404.
    3. Stream the file in 64 KiB `spawn_blocking` reads (`futures_util::stream::unfold`, `Body::from_stream`).
  - If `DefaultBodyLimit::disable()` or `into_data_stream` does not behave as the tests expect on axum 0.8.9,
    stop and report: any `Cargo.toml` change needs the user.
- [ ] **Step 4: Run** all backend tests, fmt, clippy; expected ok, exit 0. Regenerate types: `UPDATE_API_TYPES=1 cargo test --test api_types`.
- [ ] **Step 5: Commit** `feat(uploads): streamed image upload and file serving` (with `api-types/`).

### Task 3: Messages with an image, file removal, the sweep

**Files:**
- Modify: `backend/src/api.rs`, `backend/src/messages.rs`, `backend/src/channels.rs`, `backend/src/uploads.rs`,
  `backend/src/main.rs`, `backend/README.md` (`[uploads]`, the sweep, the VPS note), `app/src/state/reducer.ts`
  (compile only), `api-types/*`
- Test: `backend/tests/messages.rs`, `backend/tests/channels.rs`, `backend/tests/uploads.rs`

**Interfaces:**
- Produces:
  - `api::MessageImage { url, width, height, content_type }`;
  - `Message.image: Option<MessageImage>` (`#[serde(default)]`, ts `optional = nullable` like `edited_at`);
  - `CreateMessageRequest.image: Option<String>` (an upload name);
  - `pub fn remove_files(dir: &Path, names: &[String])` (logs, never fails);
  - `pub async fn sweep(pool: &SqlitePool, dir: &Path, now: i64) -> anyhow::Result<SweepStats>`;
  - `pub fn spawn_sweeper(state: AppState)` (at start, then every 3600 s).

- [ ] **Step 1: Failing tests.**
  - `send_with_image_returns_it_and_broadcasts_it` (`message_created` carries `image`; history pages carry it).
  - `image_only_message_may_have_empty_text`; `text_only_message_still_refuses_empty`.
  - `stale_or_foreign_image_name_is_refused`:
    - an unknown name, another user's upload, an already attached one, or a row with `purpose = 'preview'` →
      `400 {"code":"invalid_image"}`;
    - nothing is attached.
  - `retry_with_same_client_id_and_image_returns_the_stored_message` (`200`, no second attach).
  - `edit_may_empty_the_text_of_an_image_message`; an edit of a text-only message to empty → `400 empty_message`.
  - `deleting_a_message_removes_its_upload_and_file`.
  - In `channels.rs`, `deleting_a_channel_removes_its_uploads_and_files` (two image messages).
  - In `uploads.rs`:
    - `sweep_removes_unattached_uploads_older_than_an_hour`: keeps a younger one and an attached one;
    - `sweep_removes_old_files_without_a_row_and_keeps_young_ones`: sets the mtime with `File::set_modified`.
  - `sweep_removes_stale_part_files`: a `<name>.part` 2 h old is removed, and one 10 min old is kept (approval
    adjustment 2). The sweep lists the directory itself; it does not go through `valid_name`.
- [ ] **Step 2: Run** the backend tests; expected FAIL.
- [ ] **Step 3: Implement.**
  - `validate_body(raw, has_image)`.
  - History and create read the image through
    `LEFT JOIN uploads u ON u.message_id = m.id AND u.purpose = 'attachment'`.
  - In the create transaction, after the idempotency lookup: check the name (owned, unattached, `attachment`),
    then `UPDATE uploads SET message_id = ?`.
  - **Message delete:** select the attachment name in the transaction; after the commit call `remove_files`.
  - **Channel delete:**
    - becomes a `BEGIN IMMEDIATE` transaction;
    - selects the channel's upload names through `messages`, then deletes the channel;
    - after the commit: `remove_files`, then the existing presence/LiveKit/event steps in the same order as today.
  - `main.rs` calls `spawn_sweeper` next to `reconcile::spawn`.
- [ ] **Step 4: Run** all backend tests, fmt, clippy; regenerate `api-types/`. The app reducer still compiles
  (`npm --prefix app run check`).
- [ ] **Step 5: Commit** `feat(messages): image attachments, file removal and the upload sweep`.

### Task 4: App helpers — file checks, measuring, fitting, the XHR upload, strings

**Files:**
- Create: `app/src/chat/image-file.ts` (+ `.test.ts`), `app/src/chat/upload.ts` (+ `.test.ts`)
- Modify: `app/src/copy.ts` (+ `copy.test.ts`), `app/src/lib/errors.ts` (byCode via copy)

**Interfaces:**
- Produces:
  - `MAX_IMAGE_BYTES = 26214400`;
  - `IMAGE_TYPES` (the four);
  - `checkImageFile(f: { type: string; size: number }): "type" | "size" | null`;
  - `measureImage(f: Blob, decode?: (b: Blob) => Promise<{ width: number; height: number; close(): void }>): Promise<{ width: number; height: number }>`
    (default `createImageBitmap`; rejects when decoding fails);
  - `fitBox(w: number, h: number, maxW: number, maxH: number): { width: number; height: number }`;
  - `uploadImage(o: { base: string; token: string | null; file: Blob; width: number; height: number; onProgress: (fraction: number) => void; xhr?: () => XMLHttpRequest }): { done: Promise<Upload>; abort(): void }`,
    with failures as the same `AppError` shapes `Api` throws (`unreachable` on network error or abort, `api`
    with `status`/`code`, `unauthorized` on 401 with a token).

- [ ] **Step 1: Failing tests.**
  - `check_image_file_by_type_and_size` (25 MiB passes, +1 is `"size"`, `image/svg+xml` is `"type"`).
  - `fit_box_scales_down_never_up` (`1920×1080` → `400×225`; `200×100` stays).
  - `fit_box_keeps_extreme_ratios_visible` (`16000×40` → width 400, height ≥ 1; `1×5000` → height 300, width ≥ 1;
    integers).
  - `measure_closes_the_bitmap` and `measure_rejects_undecodable`.
  - `measure_applies_the_exif_orientation`:
    - the default decode is called as `createImageBitmap(file, { imageOrientation: "from-image" })`;
    - a fake decode that returns the rotated size (stored 400 × 200, orientation 6 → 200 × 400) yields 200 × 400
      (approval adjustment 3);
    - `<img>` keeps the engine's default `image-orientation: from-image`, pinned in `shell-css.test.ts` (no rule
      overrides it).
  - `upload_reports_progress_and_resolves_the_record`, with a fake XHR. The request:
    - is a `POST` to `{base}/api/uploads?width=..&height=..`;
    - has `Authorization: Bearer`;
    - sends the body as the blob.
  - `upload_maps_413_415_and_network_errors`; `abort_rejects_as_unreachable`.
  - Copy pins for the provisional strings (exact text in "Decisions for the user's review").
  - `errors.byCode` gains `unsupported_media_type`, `upload_too_large`, `invalid_image`.
- [ ] **Step 2–4:** run `npm --prefix app run check` (FAIL, then implement, then `Test Files … passed`).
- [ ] **Step 5: Commit** `feat(chat): image file checks, fitting and the upload request`.

### Task 5: Sending images in `ChatSession`

**Files:**
- Modify: `app/src/chat/timeline.ts` (+ test), `app/src/chat/session.ts` (+ test)

**Interfaces:**
- Consumes: Task 4 (`checkImageFile`, `measureImage`, `uploadImage`), `api-types` `Message.image`.
- Produces:
  - **Types:**
    - `Pending` gains `image?: PendingImage` and the state `"uploading"`;
    - `PendingImage = { localUrl: string; width: number; height: number; progress: number; name?: string }`.
  - **Timeline:**
    - `setProgress(list, clientId, progress): ChatList`;
    - `setUploaded(list, clientId, name): ChatList`.
  - **`ChatSessionDeps` gains:**
    - `upload: (file: Blob, width: number, height: number, onProgress: (f: number) => void) => { done: Promise<Upload>; abort(): void }`;
    - `objectUrls: { create(b: Blob): string; revoke(url: string): void }`;
    - `measure?: typeof measureImage`.
  - **`ChatSession` methods:**
    - `sendImages(files: File[], text: string): Promise<string | null>`: a refusal message (type/size/decode)
      for the first refused file, which is skipped; the others are sent;
    - `cancel(clientId: string): void`.

- [ ] **Step 1: Failing tests** (session tests use the fake transport, timers and fakes for `upload`/`objectUrls`):
  - `send_images_makes_one_pending_per_file_in_order_with_text_on_the_first` (D2).
  - `progress_updates_the_pending` and `upload_then_post_with_the_name`: the POST body is
    `{client_id, body, image: name}`.
  - `upload_network_error_fails_retryably`; `upload_413_fails_with_its_reason_discard_only`.
  - `retry_after_upload_posts_without_reuploading` (the name is kept, D7).
  - `cancel_aborts_and_discards_and_revokes`.
  - `confirmed_or_discarded_image_revokes_its_local_url`.
  - `kept_image_sends_survive_close_and_keep_uploading`, as text pendings do since 4a.
  - `refused_file_is_skipped_with_its_reason`.
  - `send_timeout_starts_only_after_the_upload` (no 15 s timeout during a long upload).
- [ ] **Step 2–4:** `npm --prefix app run check` FAIL → implement → pass.
- [ ] **Step 5: Commit** `feat(chat): image sends with upload progress, cancel and retry`.

### Task 6: Inline images, the + button, paste and drop, the CSP (D1 = A, approved)

**Files:**
- Create: `app/src/ui/ChatImage.tsx` (+ test)
- Modify: `app/src/ui/ChatMessage.tsx`, `app/src/ui/ChatComposer.tsx`, `app/src/ui/ChatView.tsx`,
  `app/src/ui/ChatDeleteDialog.tsx`, `app/src/ui/Shell.tsx` (deps: `upload` bound to the server URL and token,
  `objectUrls` = `URL.createObjectURL`/`revokeObjectURL`), `app/src/ui/shell.css`, `app/src-tauri/tauri.conf.json`,
  tests next to each

**Interfaces:**
- Consumes: Task 5's session API.
- Produces:
  - `ChatImage` props:
    `{ src: string; width: number; height: number; alt: string; progress?: number; onCancel?: () => void; onOpen?: () => void }`;
  - `imageSrc(serverUrl: string, image: MessageImage): string` (option A: `serverUrl + image.url`; option B: the hook
    `useImageBlob(serverUrl, image)` returning an object URL or null while loading);
  - `ChatComposer` gains `onImages(files: File[])`.

- [ ] **Step 1: CSP of option A.** In `tauri.conf.json`, `img-src` becomes `'self' data: blob: https:`, with
  nothing else changed. The `tauri dev` probe opens a window, so it moves to Task 8 Step 4 (already
  [needs ok]); the dev-only `devCsp` is added there only if the probe shows it is needed (covered by the user's
  D1 ok).
- [ ] **Step 2: Failing tests.**
  - `inline_image_reserves_its_fitted_box` (width/height style from `fitBox(…, 400, 300)` before load).
  - `pending_image_shows_progress_and_cancel` ("Enviando… 62 %", the bar at 62 %, "Cancelar envio" calls
    `onCancel`).
  - `image_is_a_button_that_opens_the_viewer`, labelled "Imagem de {nome}".
  - `plus_button_opens_the_file_picker_for_the_four_types` (`accept` lists them, `multiple`).
  - `paste_takes_only_image_files` (a paste with files calls `onImages` and prevents the default; a paste with
    text only does not).
  - `drop_on_the_chat_sends_images` (dragover allows the drop only when files are dragged).
  - `edit_of_image_message_may_be_empty` (`editDecision` takes `hasImage`).
  - `delete_dialog_shows_the_image`.
  - `images_are_not_drawn_while_the_window_is_hidden` (approval adjustment 1):
    - while the chat's `windowHidden` signal is true (the one `chatActive` uses), every `ChatImage` renders its
      reserved box with no `<img>`;
    - the `<img>` comes back when the window shows again.

    `ChatImage` gains `hidden: boolean`, and `ChatView` passes the signal through.
  - The `shell-css.test.ts` lists gain the new classes (`chat-img` in `IN_THE_FLOW`).
  - A CSP pin test reads `tauri.conf.json` and asserts the picked `img-src` exactly.
- [ ] **Step 3: Implement.** Layout and look follow the sketch frame "Imagem na conversa e envio em andamento":
  - radius `--radius-md`, background `--screen` while loading;
  - a pending image at 0.4 opacity;
  - the progress pill at the bottom with the accent bar fill and the X;
  - GIFs animate, which is the native `<img>` behaviour.

  The composer stays blocked unless the chat is `ready` (4a rule). The + sits at the composer's left, using the
  `plus` icon.
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`, the contrast gate; expected pass.
- [ ] **Step 5: Commit** `feat(chat): inline images, image picker, paste and drop` (CSP in the same commit).

### Task 7: The in-app viewer

**Files:**
- Create: `app/src/ui/ChatImageViewer.tsx` (+ test)
- Modify: `app/src/ui/ChatView.tsx`, `app/src/ui/shell.css`, `app/src/ui/chat-place.ts` if the chat's Esc must
  yield (+ tests)

**Interfaces:**
- Consumes: `ChatImage.onOpen`, `timeLabel`/`dayLabel` from `timeline.ts`, `Avatar`, `useEscapeLayer`, `trapTab`.
- Produces: `ChatImageViewer` props
  `{ src: string; width: number; height: number; author: User | undefined; authorId: number; at: number; onClose: () => void }`.

- [ ] **Step 1: Failing tests.**
  - `viewer_shows_author_time_close_and_hint`: avatar, name, "Hoje às 21:20" as the existing time copy, X
    labelled "Fechar imagem", "Esc fecha".
  - `esc_closes_the_viewer_before_the_chat`: one Esc closes only the viewer; uses `useEscapeLayer`.
  - `focus_goes_to_close_and_returns_to_the_image`.
  - `tab_stays_inside_the_viewer`.
  - `viewer_closes_when_its_message_is_deleted`.
  - `viewer_draws_no_image_while_the_window_is_hidden`: the viewer stays open, but renders no `<img>` while
    `windowHidden` is true (approval adjustment 1). Props gain `hidden: boolean`.
  - `viewer_fits_the_image_to_the_window` (CSS `object-fit: contain`, max 100 % of the area; pinned in
    `shell-css.test.ts`).
- [ ] **Step 2–4:** FAIL → implement:
  - the overlay covers the whole window (`aria-modal`, so `layers.ts` yields the chat's Esc as for dialogs);
  - background `--chat-viewer-scrim`;
  - the top row, the image and the hint as in the sketch → `npm --prefix app run check` and build pass.
- [ ] **Step 5: Commit** `feat(chat): in-app image viewer`.

### Task 8: Checks, live check, RAM, windowed check, deploy, results (run by the session)

- [ ] **Step 1: Checks** at the branch head:
  - backend `cargo fmt -- --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`;
  - src-tauri fmt/clippy/test;
  - `npm run check`, `npm run build`;
  - the contrast gate.

  Record the outputs.
- [ ] **Step 2: Live check on the test stack [needs ok: switches stacks].**
  - Add `[uploads]` to `backend\config.e2e.local.toml` (`dir = "./data/e2e/uploads"`, `max_bytes = 26214400`)
    [needs ok: config].
  - Run the branch backend as in 4a. A script in the session scratchpad prints no token and checks:
    - upload → send → history carries the image;
    - `/files/` headers;
    - 413 with a 25 MiB + 1 body, while the backend's private memory stays flat (one sample before, during and
      after; recorded);
    - 415;
    - a delete removes the file;
    - the sweep (after setting the clock in a test row) removes the file.
  - Seed 20 images (PNG generated by a Node script with `zlib`, no package) into the test room, plus one 25 MiB
    PNG of noise.
  - Also seed a JPEG stored at 400 × 200 with EXIF orientation 6. It is made by Windows PowerShell 5.1
    `System.Drawing`, with property item `0x0112` = 6 (no package).
- [ ] **Step 2b: The rotated JPEG (approval adjustment 3).**
  - Send it from client A (picker path) and check over CDP that its reserved box is portrait: measured
    200 × 400, the box `fitBox(200, 400, 400, 300)` = 150 × 300.
  - Check that the loaded `<img>`'s `naturalWidth`/`naturalHeight` ratio matches (1:2). Record a screenshot.
- [ ] **Step 3: RAM (spec, 4b).**
  - The release build (`share-clients.ps1 -Start -App exe`, signed in through
    `https://host.tailnet.ts.net` as in 3b) runs on the test stack.
  - Measure `measure-idle-ram.ps1 -AttachPid` in three states:
    - idle;
    - the chat showing the 20 images;
    - the viewer open on the 25 MiB PNG.
  - Report min/median/max against the 150 MB idle reference.
- [ ] **Step 4: Windowed check [needs ok].** Client A in `tauri dev`, client B in Edge; screenshots in the scratch area.
  - First, the D1 dev probe: does `tauri dev` load an image from `http://127.0.0.1:3100/files/...`, and is there
    a CSP violation event? If it is blocked, add the dev-only `devCsp` (same policy plus `http://127.0.0.1:3100`
    in `img-src`) and commit it as `fix(app): dev-only CSP for the plain-http test stack`.
  - Paste (a synthetic `ClipboardEvent` with a `DataTransfer` over CDP), drop (a synthetic `DragEvent`) and the
    picker (`input.files` set via `DataTransfer`).
  - Progress and cancel; retry after stopping the test backend mid-upload.
  - Inline images in the stage, the band and the side panel.
  - The viewer: Esc, focus, deleted under it, a GIF animating.
  - An image message from B arriving live.
- [ ] **Step 5: [needs ok] Merge and deploy.**
  1. Merge into `main` and build `main`'s backend into `backend\target\debug`.
  2. Stop the stack.
  3. Copy `backend\data\main\app.db` (+ `-wal`/`-shm`) to `app.db.<date>-before-0004`; record the path and
     sha256.
  4. Add `[uploads]` (`dir = "./data/main/uploads"`, `max_bytes = 26214400`) to `backend\config.local.toml`.
  5. Run `deploy\start-local.ps1` and check `/health`, `_sqlx_migrations` up to 4, and that the uploads dir
     exists.
  6. The installer follows with the user's ok.
- [ ] **Step 6: Results and notes.** Write `docs/plans/2026-11-11-plan-4b-results.md` with:
  - raw outputs including the RED lines;
  - D1's choice and the dev-CSP finding;
  - the live check and the RAM numbers;
  - the windowed findings, the provisional strings and the rulings.

  Then update the `CLAUDE.md` "Plan 4 (chat)" notes and roadmap row 4. Commit `docs(plan-4b): results`.

## Not in this plan

- Several images in one message.
- Captions on the viewer, zoom and pan.
- Downloading or copying an image.
- Previews of links (4e, which reuses `uploads` with `purpose = 'preview'`).
- Login-gated files (reviewed at the VPS move).
- Image thumbnails generated on the server (the server stores only the original).
- **Metadata:** the server keeps the original file with its metadata (EXIF, including GPS location). To be reviewed
  at the move to the VPS (user, 2026-11-11).
- Mentions and text channels (4c/4d).

## Model per task (proposed)

Opus 5.5 implementers and reviewers for Tasks 2, 3, 5 and 6 (streaming, transactions, the session, the UI wiring).
Sonnet 5.5 for Tasks 1, 4 and 7 (pure helpers and a self-contained component), with Opus reviewers. Final
whole-branch review on Opus 5.5, effort high. Task 8 is run by the session.
