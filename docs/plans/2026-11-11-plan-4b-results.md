# Plan 4b — Images in the chat: results

Plan: `docs/plans/2026-11-11-plan-4b-images.md`.
- **Branch and range:** `plan-4b/images`, from `1f11c7f` (plan on `main`) to `424cc97`, plus the commit of this
  file.
- **Who ran it:**
  - Tasks 1–7: subagents. Opus 5.5 implemented Tasks 2, 3, 5 and 6; Sonnet 5.5 implemented Tasks 1, 4 and 7. Every
    reviewer was Opus 5.5.
  - Final whole-branch review: Opus 5.5, effort high.
  - Task 8: run by the session.
  - Fixes the user asked for before Step 4, and the pixel limit: Opus implementer and reviewer.
- **Ledger:** `.superpowers/sdd/2026-11-11-plan-4b-images/progress.md`.

**State at this writing (2026-11-12).**
- **Done:** Tasks 1–7, the final review and its fixes, the two pre-Step-4 fixes and the 50 MP limit, all reviewed.
- **Task 8 Steps 1–4 ran on 2026-11-11/12:** checks, live check, RAM and the windowed check.
- **Step 5:** `main` was fast-forwarded to `424cc97`, and the definitive server runs migration `0004` (backup below).
- **Closed after the deploy (2026-11-12):**
  - the measurement of the pixel limit, run after the title-bar M1 (see "The 50 MP limit, measured");
  - **M1 with a friend: done** (user, 2026-11-12): the test with a friend included images in the chat.

## Feito

- **Backend (Tasks 1–3).**
  - Migration `0004_uploads.sql`.
  - `[uploads]` config (`dir`, `max_bytes`).
  - Magic-byte sniffing (PNG, JPEG, GIF, WebP) and random 32-hex names.
  - `POST /api/uploads?width=&height=` streams the raw body to `<name>.part`, then renames it and records the row.
    The route alone lifts axum's body limit and counts bytes against `max_bytes` (413).
  - `GET /files/{name}` without login, with:
    - `nosniff`, `inline`, `immutable` and `default-src 'none'`;
    - 404 for any other name, and no listing.
  - Messages carry `image`. Deleting a message or a channel removes its files.
  - The hourly sweep (also at startup) removes:
    - unattached uploads older than 1 h;
    - rowless files;
    - `.part` files older than 1 h.
  - API types regenerated.
- **App (Tasks 4–7).**
  - `chat/image-file.ts`:
    - type and size checks, plus the 12-byte sniff;
    - `measureImage`, which honours EXIF orientation;
    - `fitBox`, which fits into 400 × 300 and never upscales.
  - `chat/upload.ts`: XHR upload with progress, cancel, and a 401 sent to the logout path.
  - `ChatSession`:
    - one pending per image, in order, with the draft on the first;
    - one upload at a time in a session-wide queue;
    - progress, cancel, retry and discard.
  - Inline images with the space reserved, the "+" picker, paste and drop.
  - The in-app viewer: X, Esc, focus kept inside, and the natural size capped to the window.
  - No image is drawn while the window is hidden (approval adjustment 1).
  - CSP option A: `img-src 'self' data: blob: https:`.
- **Before Step 4 (user, 2026-11-12).**
  - `on_navigation` allows only `http://tauri.localhost`, plus `build.devUrl` under `tauri::is_dev()`. A refusal
    logs `navigation refused: <scheme://host[:port]>` (`5f6bb15`).
  - An upload with no progress for 30 s (`UPLOAD_STALL_MS`) fails with "Tentar de novo", so it no longer holds the
    queue (`20a992f`).
- **Pixel limit (user, 2026-11-12, after the RAM check below).**
  - **The limit:** at most 50 MP (width × height > 50 000 000 → `413 image_too_large`), read from the header
    within the first 1 MiB, never by decoding, in the app and in the server (`790d76c`, `424cc97`).
  - **What the header parser reads:**
    - PNG: IHDR;
    - GIF: the logical screen, grown to the first frame;
    - WebP: VP8, VP8L and VP8X;
    - JPEG: follows every segment's length to any SOF (C0–CF except C4, C8 and CC, so progressive too).
  - **Server refusals:** a size it cannot read is `415 unsupported_media_type`.
  - **App:** checks before measuring; an over-limit file is never decoded.
  - **Spec and docs:** amended (Images (4b)), plus `backend/README.md`.

## Rulings made during execution

Every ruling is a `Ruling:` line in the ledger, with its reason and its cost if wrong. The ones that change
behaviour:

1. **`SendImagesResult`.** `sendImages` returns `{ refusal, sent }`. The composer clears the draft only when
   `sent > 0`.
2. **Upload order.** Uploads run one at a time in call order (D2). A failed one that is retried later posts after
   the ones that went in the meantime.
3. **Drop in Tauri.** `"dragDropEnabled": false` on the main window. Tauri's native handler on Windows swallowed
   HTML5 drops. A window guard cancels every unhandled drag/drop except text onto an editable target, so a dropped
   file or link never navigates the webview.
4. **Paste (revised in the final review).** A paste takes image files only when the clipboard has no plain text.
   Excel copies a picture with its cells, and that stays a text paste. An image copied together with text is sent
   with "+" or by dropping.
5. **401 on upload.** It goes to logout through the Shell's binding, like `Api`. `ChatSession` just fails that
   pending.
6. **The sweep**
   - touches only entries named like an upload;
   - applies its unattached rule to `purpose = 'attachment'` only (4e must define preview cleanup).
7. **The viewer** shows the image at its natural size, capped to the area, with `minmax(0, 1fr)` grid tracks. A
   1 × 5000 strip draws about 1 px wide; accepted for v1.
8. **Pixel-limit edge cases.**
   - An unreadable header on the server is a 415, with no new code.
   - A GIF is measured as the larger of its screen and its first frame (Chromium grows the canvas).
   - A 0 × 0 GIF screen with a 10 × 10 first frame is accepted as 10 × 10.

## Checks (Task 8, Step 1, and after the pixel limit)

At `31ec914`:

| Check | Result |
|---|---|
| `backend`: fmt, clippy `-D warnings`, `cargo test` | exit 0; every suite ok |
| `app/src-tauri`: fmt, clippy, test | exit 0; 92 passed (97 after `5f6bb15`) |
| `app`: `npm run check` | 61 files, 965 tests (972 after `20a992f`) |
| `app`: `npm run build` | ok (the old > 500 kB chunk warning) |
| contrast gate | exit 0 |

At `424cc97` (= `main`):

| Check | Result |
|---|---|
| `backend`: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` | exit 0 |
| `backend`: `cargo test` | 250 passed, 0 failed |
| `app`: `npm run check` | `Test Files 61 passed (61)`, `Tests 991 passed (991)` |

## TDD evidence (raw RED lines from the reports)

```
error[E0609]: no field `uploads` on type `config::Config`                       (Task 1)
test upload_png_returns_201_and_the_record ... FAILED  left: 404  right: 201    (Task 2)
error[E0425]: cannot find function `sweep` in module `backend::uploads`         (Task 3)
FAIL  src/chat/session.test.ts > ChatSession: images > uploads_run_one_at_a_time_and_post_in_order   (Task 5 fix)
AssertionError: expected 'img-src \'self\' data:' to be 'img-src \'self\' data: blob: https:'       (Task 6)
AssertionError: expected [] to deeply equal containing { prop: 'background', value: 'var(--chat-viewer-scrim)' } (Task 7)
FAIL  src/ui/ChatComposer.test.tsx > ChatComposer > paste_with_plain_text_stays_text: Excel's cells are not sent as a picture (final fix)
FAIL  src/chat/upload.test.ts > uploadImage > stall_is_30_s                      (pre-Step-4)
thread 'upload_over_50_megapixels_is_413_image_too_large' (36104) panicked at tests\uploads.rs:361:5:  left: 201  right: 413 (pixel limit)
```

## Live check (Step 2, test stack, branch backend)

All passed:
- **Upload, send and history.**
- **`/files` headers:** no listing; path traversal is a 404.
- **Type:** 415.
- **Size:** 413 at 25 MiB + 1. The backend's private MB stayed flat: 3.6 before, 4.8 during, 3.4 after.
- **A 24.9 MB PNG:** 201.
- **Deletes:** deleting a message or a channel removes its files.
- **The sweep across a restart:** `upload sweep removed 1 unattached uploads, 1 files without a row, 1 part files`.
- **EXIF:** `rotated-6.jpg` (stored 400 × 200, orientation 6) got a 150 × 300 box and drew upright. The server
  recorded 200 × 400.

## RAM and CPU (Step 3, release `patio.exe`, through `https://host.tailnet.ts.net`)

| State | Private MB |
|---|---|
| idle | median 130.5 (130.4 / 132.6) |
| chat with 22 images | median 131.8 (122.9 / 142.0) |
| viewer on the 25 MB noise PNG | median 126.7 (126.0 / 135.1) |
| flat PNG 16384 × 16384 (818 478 bytes): send | peak 1191.4 (the full decode to measure), settles ~168 |
| the same PNG inline | peak 2044.3 |
| the same PNG in the viewer | peak 1215.0, settles ~177.7; after closing, max 186.5; tray, max 196.7 |
| GIF 320 × 180, 24 frames | visible 3.0 % of one core (0.19 % of 16); in the tray 0.0 %, no `<img>` in the DOM |

The 16384² peak led to the 50 MP limit above.

### The 50 MP limit, measured (2026-11-12)

**Setup.**
- **Build:** release `patio.exe` built from `main` `2fb9fdb` (4b plus the title bar), on the test stack through the
  tailnet URL, test account. Run after the title-bar M1 (user, 2026-11-12).
- **Sampling:** private working set of the whole process tree, sampled about every 0.35 s, so a shorter spike can
  be missed: the peaks are lower bounds.
- **Window:** 1280 × 800 CSS px at DPR 1.5.

| Case | Result | Private MB |
|---|---|---|
| idle, chat open | — | 115 |
| `flat-7071.png` (7071², 49 999 041 px) | sent; 300 × 300 inline | peak 246.1 (one sample), settles 118–127 |
| `flat-7072.png` (7072², 50 013 184 px), empty chat | refused before upload: "Imagem grande demais (máx. 50 megapixels)." | 121.8 → 130.1, no spike |
| the same, with the 7071² image on screen | refused | peak 309.8 (one sample), back to 131.5 at once |
| **four 49 MP PNGs (7000², flat) visible together** | 4 sent, 4 × 300 × 300, all in the viewport | **peak 323.4** (3 samples over 0.8 s, the measure decodes during the send), settles 123–136; 164 after a full-viewport screenshot |
| **48 MP JPEG** (8000 × 6000, baseline, 852 KB) | sent; 400 × 300 inline | peak 151.2, settles 135 |
| the 48 MP JPEG in the viewer | shown at 894 × 671 | peak 146.2; 135.7 after closing |

- **Why the refused file showed 310 MB once:** the 310 MB sample was not the refused file. In an empty chat the same
  refusal adds 8 MB. With the 7071² image on screen, the notice line shifts the list and WebView2 decodes that image
  again for a moment.
- **How the four were made visible together:** the chat area is 614 px tall at this window size, too short for four
  300 px rows. They were shown through a CDP viewport override (1280 × 1700 at the same DPR, page only, no OS
  input). The screenshot confirms all four on screen.
- **Verdict:** the four together do not blow up. Against the 16384² PNG before the limit (peaks of 1191 MB on send
  and 2044 MB inline), every case stays under about 325 MB at its peak and settles near idle.
- **Progressive JPEG:** a real one could not be made here, because System.Drawing writes only baseline. Progressive
  is covered by unit tests on constructed bytes.
- **Scripts:** the generators and the driver (`make-flat-png-wh.mjs`, `make-48mp-jpeg.ps1`, `peak-sample.ps1`,
  `measure-drv.mjs`) stay in the session scratchpad.

## Windowed check (Step 4: `tauri dev` client A, Edge client B with a temporary profile)

- **Dev CSP probe:** 24/24 images loaded from `http://127.0.0.1:3100`, with no CSP violation, so **`devCsp` is not
  needed**.
- **Paste:**
  - an image is sent;
  - an image plus `text/plain` stays text.
- **Drag and drop:**
  - a drop is sent;
  - a link drag is cancelled over the chat and over the main area;
  - text into the composer is allowed.
- **Navigation:** `location.href = 'https://example.com/'` is refused, logging `navigation refused: https://example.com`.
- **Cancel, retry and stall:**
  - cancel went 22 % → 34 % → removed;
  - retry after a backend stop works;
  - a stall stuck at 17 % failed about 30 s later.
- **Viewer:**
  - the focus lands on X, and Tab stays inside;
  - Esc closes only the viewer, and the focus returns to the row;
  - a delete under the viewer closes it, and the focus moves to the neighbour;
  - a GIF animates in the viewer.
- **Live arrival:** B's image arrives in A without a reload.
- **Placements:** the stage, under the band, and the 340 px side panel while watching B's share (widest image
  262 px, with the share video kept).

## Deploy (Step 5, 2026-11-12)

1. **Merge:** `main` fast-forwarded `1f11c7f..424cc97`. `main`'s backend was built into `backend\target\debug`
   (01:18).
2. **Stack stopped.** Backup `backend\data\main\app.db.2026-11-12-before-0004` (+ `-wal`, `-shm`):
   - `app.db` and the backup: sha256 `985DF4043A2AF0F696D13C0A47E7CB6D55B367D0D40F06895FB3A1DBB72477B7`;
   - `-wal`: empty;
   - `-shm`: `FD4C9FDA…9389EB`.
3. **`[uploads]` added to `backend\config.local.toml`:** `dir = "./data/main/uploads"`, `max_bytes = 26214400`.
   The test config has `./data/e2e/uploads`; the two stacks never share a dir.
4. **`deploy\start-local.ps1` (DEFINITIVE database):**
   - `/health` ok, locally and through the tailnet URL; LiveKit ok;
   - `_sqlx_migrations` 1–4 all `success`;
   - `uploads` table present (0 rows); the 4 messages kept; `data\main\uploads` created.

## Provisional strings (reviewed by the user at use)

"Enviar imagem", "Enviando… N %", "Cancelar envio", "Imagem de {nome}", "Fechar imagem", "Esc fecha", "Não deu para
ler essa imagem.", "Espere o chat carregar para mandar imagens.", "Só dá para mandar imagens PNG, JPEG, GIF ou
WebP.", "A imagem passa de 25 MB.", "Imagem grande demais (máx. 50 megapixels).", "Não deu para anexar a imagem."

## Known items and deferred minors

- **Paste and drafts:**
  - an empty Excel cell copies `"\r\n"` plus a bitmap, and still sends a blank picture (rare);
  - the X on the first image of a paste also drops the draft text it carries (D7, literal).
- **Display:**
  - the sent image blinks once when its pending turns into the message;
  - a 1 × 5000 strip is about 1 px wide inline and in the viewer.
- **RAM:**
  - `measureImage` decodes the full bitmap to measure; bounded by the 50 MP limit, at most ~200 MB, transient;
  - after a very large image, RAM settles above idle (WebView2's image cache): ~168–197 MB against 130 MB.
- **Uploads:**
  - on Windows an early 413/415 can reach the client as a reset, so the app checks type, size and pixels first;
  - a backend killed mid-upload leaves a `.part` file, which the sweep removes after 1 h.
- **Carry to 4e:** preview uploads (`purpose = 'preview'`) need their own cleanup, because the sweep's unattached
  rule is attachment-only.
- **Metadata:** EXIF, including GPS, stays in the stored file. To review at the VPS move (plan, "Not in this
  plan").
- **Deferred minors from the task reviews:** see the ledger (`Task N: minor (deferred)` lines). None changes
  behaviour.
