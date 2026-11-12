# Plan 4e — Link previews Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- A message whose text has a link gets, a moment after it is sent, a card under it: the site, the title, the
  description and a thumbnail.
- The server fetches the page, never the app, and it never reaches a private, loopback, link-local or tailnet
  address.
- A click on the card opens the link in the system browser.

**Architecture:**
- **Backend:**
  - Migration `0006` (the spec's `link_previews` table, unchanged).
  - A new module `backend/src/preview/`:
    - `links.rs`: the first link of a text, the same rule as the app's `splitLinks`;
    - `guard.rs`: the SSRF rules, as pure checks on the URL and on each resolved address, plus a DNS resolver for
      `reqwest` that refuses a name with any non-public address;
    - `html.rs`: a small scanner that reads the `<title>` and the `og:` / `twitter:` / `description` meta tags;
    - `fetch.rs`: the HTTP client (redirects handled by hand, sizes and time capped);
    - `mod.rs`: the `Previewer`. After a send, or an edit that changes the first link, it fetches in the
      background, stores the row and the image (an upload with purpose `preview`), and sends `message_updated`.
  - `Message` gains `preview` (or null). History, send, edit and every event carry it.
- **App:**
  - `ChatPreview.tsx` draws the card under the message (the approved sketch's frame 10).
  - The timeline already replaces a loaded message on `message_updated`, so the card simply appears.

**Tech Stack:**
- Rust: axum + sqlx (SQLite), ts-rs, tokio.
- New on the server: `reqwest` 0.13.5 as a direct dependency with TLS, through rustls with the `ring` provider
  **[needs ok: new dependencies, D1]**. `reqwest` 0.13.5 is already in the tree (through `livekit-api`, without
  TLS).
- No HTML-parsing crate and no charset crate (D2, D3).
- App: React 19 + TypeScript, vitest with `renderToStaticMarkup` (no DOM), class-based CSS in `app/src/ui/shell.css`.
  No npm package, no change in `src-tauri`.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`:
- "Backend (Rust)" (server-side link-preview fetching);
- "Security" (link previews protected against SSRF);
- "Plan 4 (chat)":
  - Stages (4e row; the server is updated before the app; API version 1);
  - Schema `0006`, and the rule that files on disk go after the commit;
  - History (a deleted channel takes its previews with it);
  - API (4a) (`Message` 4e field `preview`; the client rules);
  - Messages (link detection);
  - "Link previews (4e)";
  - Mandatory checks (4e: every SSRF refusal case as a test, plus one real fetch from the home server);
  - Test-driven (the SSRF checks);
- "Visual identity" (the accent is never text) and "Look of the messages" (`--chat-link`, links always underlined).

**Approved sketch** (reference, never code): `Documents\www\nightjar-design\chat-mensagens.html`, frame 10
"Prévia de link":
- a card under the message, with no border, on a surface tint (`--raised`), `min(460px, 100%)` wide, 12 px padding;
- on the left: the site (`--t-xs`, `--muted`), the title (`--chat-link`, weight 600) and the description (`--t-sm`,
  `--muted`, two lines at most);
- on the right: a 128 × 72 thumbnail.

Base: `main` at `32c9b3f`. Branch: `plan-4e/link-previews`.

**Approved** by the user on 2026-11-12 with three adjustments, folded in below:
- **D7:** the 24 h reuse never copies the image with a file-copy call (Windows keeps the old modification time, and the
  sweep goes by it). It writes a new `.part` and renames it; Task 6 tests the fresh modification time.
- **Task 8 Step 2:** a public name that resolves to an internal address (`http://127.0.0.1.nip.io/`) joins the live
  refusals, to test the `GuardedResolver` with real DNS.
- **D9:** `fec0::/10` (site-local) and `64:ff9b:1::/48` (local-use NAT64) join the refused ranges, each with its
  `is_public_table` case.

Also decided at approval:
- **D1 = A:** rustls with `ring`. The user approved the Task 3 dependencies as listed. If a crate needs CMake, NASM or
  Perl, stop and bring it to the user.
- **D2–D12:** accepted (with the D7 and D9 adjustments above).
- **Execution:** subagent-driven, with the models below.
- **Still behind separate oks:** the live checks (Task 8 Steps 2–3), migration `0006` with the deploy, the merge and
  the push, the installer and M1.

## Items that wait for the user's ok (marked **[needs ok]** where they occur)

1. **New dependencies on the server** (Task 3), D1:
   - `reqwest = { version = "0.13.5", default-features = false, features = ["rustls-no-provider"] }` as a direct
     dependency. The crate is already in `Cargo.lock`; what is new is its TLS: `rustls`, `hyper-rustls`,
     `tokio-rustls`, `rustls-pki-types`, `rustls-webpki`, `rustls-platform-verifier` (Windows' certificate store) and
     their own dependencies.
   - `rustls = { version = "0.23", default-features = false, features = ["ring", "std", "tls12"] }` to choose the
     `ring` crypto provider, which brings `ring` (C and assembly built with `cc`, no CMake or NASM).
   - Task 3 records `git diff --stat Cargo.lock` and the list of new crates (`cargo tree -e normal -i rustls`).
   - **If a crate needs a tool not on this PC (CMake, NASM, Perl), the task stops and it goes back to the user.**
2. **Migration `0006` and the server deploy** (Task 8 Step 5), with nobody in a call (the user confirms):
   - merge, then build `main`'s backend into `backend\target\debug`;
   - stop the stack (`deploy\stop-local.ps1`);
   - copy `backend\data\main\app.db` (and `-wal`/`-shm`) to `app.db.<date>-before-0006`, recording the path and the
     sha256;
   - start the definitive stack (`deploy\start-local.ps1`) and check `/health` and `_sqlx_migrations` up to 6.
   - The server goes first (spec, Stages). The 4d app ignores the new `preview` field (see Global Constraints), so
     the friends keep working until they install the new app. **No config change:** `config.local.toml` and
     `config.e2e.local.toml` stay as they are.
   - The test database gets `0006` when the branch backend first runs on it (Task 8 Step 2). From then on, `main`'s
     old backend does not start on it until the merge. Only the test stack is affected.
3. **The server starts making requests to the internet.** Every link sent in the chat is fetched by the home server,
   so the sites see the home connection's IP address, never the friends'. This is the spec's design (the app never
   fetches). It is listed here because it is new.
4. **Permissions and CSP: no change.**
   - The preview image is served at `/files/{name}` like the attachments, so `img-src` (`'self' data: blob: https:`)
     already covers it.
   - A click on the card goes through the existing `open_url` command.

   If a task finds that a capability or the CSP must change after all, it stops and the change goes to the user.
5. **Real fetches from the home server** (Task 8 Step 2, the spec's mandatory check). The test backend fetches a few
   public pages the user approves (Step 2 proposes the list, plus one link the user picks), and the cards are
   checked.
6. **This plan's commit and the branch** `plan-4e/link-previews` (as in 4a–4d).
7. **Steps that open a window, take focus or switch stacks** follow the rules of 4a–4d.
   - **Rules:** the user's ok in chat for each run, with the open processes checked first, never with a game or
     anti-cheat running. Only the test stack, and the definitive stack running again at the end.
   - **The steps:** Task 8 Step 2 (headless, real fetches) and Step 3 (`tauri dev`, windowed).
8. **Merge into `main` and the push** (Task 8 Step 5).
9. **The installer and M1 with the group** (Task 8 Step 6).

## Decisions for the user's review at approval (Claude's calls)

- **D1. TLS for the server's requests.** **[needs ok]**

  | | **A. rustls with `ring` (recommended)** | **B. `native-tls` (Windows' Schannel)** | **C. rustls with `aws-lc-rs` (reqwest's default)** |
  |---|---|---|---|
  | TLS code | Rust (rustls); crypto in `ring` | Windows' own TLS | Rust (rustls); crypto in AWS-LC (C) |
  | Certificates | Windows' store (`rustls-platform-verifier`) | Windows' store | Windows' store |
  | Build | `ring` builds its C/assembly with `cc` (MSVC is enough) | No C build on Windows | AWS-LC's build may need CMake and NASM |
  | Later on a Linux VPS | Same code, no system library | Needs OpenSSL and its headers | Same as A, with the heavier build |
  | Fewest new crates | Middle | Fewest | Middle |

  **Recommendation: A.** Pure Rust TLS that behaves the same at home and on a future VPS, with a light build. B is
  smaller today but ties the VPS move to OpenSSL; C risks a build that needs tools this PC may not have.
  - The provider is installed once at startup (`rustls::crypto::ring::default_provider().install_default()`), before
    the client is built.
  - Release and fresh test builds may hit Windows App Control (`os error 4551`) on `ring`'s build script, as in 4d.
    The known workaround applies (a fresh `CARGO_TARGET_DIR`, remove the blocked output, build again).
- **D2. No HTML-parsing crate.** `preview/html.rs` is a small scanner, test-driven:
  - it reads `<title>…</title>` and `<meta … >` tags (attribute values in double quotes, single quotes or none; names
    without regard to case);
  - it skips comments, `<script>` and `<style>`, and stops at `</head>` or `<body`;
  - it decodes `&amp; &lt; &gt; &quot; &#39; &apos; &nbsp;`, `&#N;` and `&#xH;`, and leaves other entities as they
    are.

  Rejected:
  - `scraper` (html5ever): about 30 crates for five fields;
  - `tl`: smaller, but still a dependency for what a 200-line scanner does.

  Whatever it reads is shown as React text, so a scanner mistake shows odd text, never markup.
- **D3. Charset.**
  - The page is read as UTF-8, with invalid bytes replaced.
  - When the `Content-Type` header or a `<meta charset>` / `http-equiv` names `iso-8859-1`, `latin1` or
    `windows-1252`, the bytes are read as windows-1252 through a small table of 32 entries for 0x80–0x9F.
  - Any other charset is read as UTF-8.
  - Rejected: `reqwest`'s `charset` feature, which brings `encoding_rs` for a case Brazilian and English sites rarely
    hit.
- **D4. What the card shows.**
  - Title: `og:title`, else `twitter:title`, else `<title>`.
  - Description: `og:description`, else `twitter:description`, else `<meta name="description">`.
  - Site: `og:site_name`, else the host without a leading `www.`.
  - Image: `og:image`, else `twitter:image`, resolved against the page's final URL; `http`/`https` only.
  - Whitespace is collapsed and control characters dropped. Then the text is cut to 100 (site), 200 (title) and 300
    (description) Unicode scalar values, with a final `…` counted inside the limit.
  - **No title and no description: no card**, and no row is stored.
- **D5. Only HTML pages.** The response must be `text/html` or `application/xhtml+xml`. A link straight to an image,
  a PDF or a video file gets no card in v1.
- **D6. The image.**
  - It is fetched with the same rules: 3 redirects, 5 s, at most 5 MB (`Content-Length` above that is refused before
    reading).
  - It must sniff as PNG, JPEG, GIF or WebP (`uploads::sniff`).
  - Its size is read from the header (`uploads::image_dimensions`), never by decoding. **Above 16 megapixels the
    card has no thumbnail.** That is stricter than the 50 MP upload limit, because a 128 × 72 thumbnail of a huge
    image would still be decoded at full size in the app.
  - It is stored as an upload with purpose `preview`, `message_id` set to the message, and `uploader_id` the
    message's author.
  - A failed image leaves the card without a thumbnail.
- **D7. Ownership and the 24 h reuse.**
  - Each message owns its preview image (its own `uploads` row). Deleting the message or the channel removes it
    like an attachment: the existing handlers already collect `uploads` by `message_id`, and the files go after the
    commit.
  - Reuse: a `link_previews` row for the same `url` with `fetched_at` within the last 24 h is copied, and
    `fetched_at` keeps the original fetch's time, so the window never stretches.
  - **The image is never copied with a file-copy call.** On Windows, `tokio::fs::copy` keeps the original's
    modification time. The hourly sweep removes files without a row that are older than 1 h by that time, so a sweep
    between the copy and the `INSERT` would remove the new image. The reuse reads the bytes and writes a new
    `<name>.part`, then renames it, exactly as a fresh fetch does (user, 2026-11-12).
  - A source message deleted in the meantime means no row, so the page is fetched again.
  - Failures are not cached: the same failing link is tried again on its next message.
  - `link_previews.url` has no index (the schema is the spec's, unchanged). For a small group a full scan is fine.
    An index would be a schema difference for the user.
- **D8. Which link.**
  - The first link by the app's rule (`app/src/chat/links.ts`), ported to Rust: `http(s)://`, or `www.` opened as
    `https://`; trailing punctuation and an unbalanced `)` are dropped; `'` becomes `%27`; an `href` over 2048 chars
    stays text.
  - Both test files carry the same case table.
  - `preview.url` is that `href`, not the URL after redirects, so the card opens what the person posted.
- **D9. The SSRF rules** (spec, Security, plus the 4e section):
  - **Before any request** (`check_url`), refused:
    - a scheme other than `http`/`https`;
    - user info (`user:pass@`);
    - a port other than 80 and 443 (an explicit `:80`/`:443` is fine);
    - a host that is an IP literal outside the public ranges, in any spelling the URL parser normalises (`0x7f.1`,
      `2130706433`, `[::ffff:127.0.0.1]`).
  - **On every resolution** (the resolver given to `reqwest`, so the address checked is the address connected
    to):
    - a name with no address, or with **any** non-public address, is refused as a whole;
    - this closes DNS rebinding, because the check and the connection use the same lookup.
  - **"Public" means none of these:**
    - IPv4: `0.0.0.0/8`, `10/8`, `100.64/10` (Tailscale CGNAT), `127/8`, `169.254/16`, `172.16/12`, `192.0.0/24`,
      `192.0.2/24`, `192.168/16`, `198.18/15`, `198.51.100/24`, `203.0.113/24`, `224/4`, `240/4` (and
      `255.255.255.255`);
    - IPv6: `::`, `::1`, `fc00::/7` (Tailscale's `fd7a:115c:a1e0::/48` is inside it), `fe80::/10`, `fec0::/10`
      (site-local), `ff00::/8`, `2001:db8::/32`, `2001::/32` (Teredo), `100::/64`, `64:ff9b:1::/48` (local-use
      NAT64; user, 2026-11-12);
    - an IPv4 address embedded in IPv6 is judged as that IPv4 address: mapped `::ffff:0:0/96`, compatible `::/96`,
      NAT64 `64:ff9b::/96`, 6to4 `2002::/16`.
  - **Redirects** are not followed by `reqwest` (`Policy::none()`). `fetch.rs` follows at most 3 (301, 302, 303,
    307, 308). It resolves `Location` against the current URL and runs `check_url` on each one; the resolver checks
    each new host. A 4th redirect is a refusal.
  - **Limits:**
    - 5 s per request (`reqwest`'s total timeout, which includes reading the body);
    - 1 MB of HTML: reading stops there and the scanner gets what was read;
    - 5 MB of image;
    - `no_proxy()`, no cookies, no compression (no `Accept-Encoding`; the features are off).
  - **Headers:**
    - `User-Agent: Mozilla/5.0 (compatible; Nightjar-LinkPreview/0.1)`;
    - `Accept: text/html,application/xhtml+xml;q=0.9,*/*;q=0.1` for the page;
    - `Accept-Language: pt-BR,pt;q=0.9,en;q=0.8`.
- **D10. Background work.**
  - At most 4 fetches at a time (a `tokio::sync::Semaphore` in the `Previewer`).
  - No retry. A fetch lost to a restart is not redone.
  - Logs carry the message id, the host and a reason code, never the path or the query (a link can carry a token).
- **D11. Edits and races.**
  - **An edit that keeps the first link** keeps the preview.
  - **An edit that changes or removes it:** the edit's own transaction deletes the `link_previews` row and the
    preview upload row, and the files go after the commit. Its `message_updated` carries `preview: null`, and a new
    fetch starts if there is a new link.
  - **Storing** runs in `BEGIN IMMEDIATE`. It stores only if the message still exists, its current first link is the
    fetched `url`, and it has no preview yet; otherwise the image file just written is removed.
  - **The `message_updated` of a preview** does not touch `edited_at` (no "(editado)") and sends no count events.
- **D12. The card in the app.**
  - **Placement:** under the text, after the message's own image if it has one.
  - **Layout:** as the sketch.
  - **Title:** underlined. `--chat-link` was accepted below the separation floor only with links always underlined
    (user, 2026-11-11), and the title is a link. The sketch draws it without the underline.
  - **The card is one `<button>`:**
    - in the row's inner tab order (`tabIndex={inner}`, like the image);
    - `aria-label` "Abrir {title} no navegador" (provisional);
    - a click calls `openUrl(preview.url)`.
  - **Thumbnail:**
    - 128 × 72, `object-fit: cover`, on `--screen` until it loads;
    - not drawn while the window is minimized or in the tray (`imagesHidden`, like the chat images);
    - `alt=""` (the card's label says it all);
    - without an image the text column takes the full width.
  - **No play mark** on the thumbnail. The sketch has one for videos, but that would need `og:type`, which the
    schema does not store.

## Global Constraints

- **Language:** code, identifiers, logs and commits in English; every UI string in pt-BR in `app/src/copy.ts`.
- **API version stays 1.** `Message.preview` is optional for old apps. The 4d app keeps the field as data and
  ignores it, and a `message_updated` for a loaded message just replaces it (`timeline.ts`). The server is deployed
  before the app.
- **Backend:**
  - errors are `{"code"}`;
  - every transaction that reads then writes uses `BEGIN IMMEDIATE`;
  - events go out after the commit;
  - files are removed after the commit (`uploads::remove_files_async`).
- **The fetch never runs inside a transaction or a request handler's await chain.** The handler spawns it after its
  commit and its events.
- **Production uses only the public policy.** The test policy (exact IPs allowed, any port) exists for the
  integration tests and is never read from config. `main.rs` builds `Previewer::new(FetchPolicy::public(),
  Limits::SPEC)`, and a guard test reads `main.rs` to keep it so.
- **`api-types/` is regenerated** with the existing export test and committed (ts-rs).
- **No HTML from fetched text:** the card's text is React text nodes; `ChatPreview.tsx` joins the
  `no_dangerously_set_inner_html_in_chat_files` list.
- **Styling:** class-based CSS on the tokens. The `shell-css.test.ts` rules hold:
  - the accent is never `color`;
  - font sizes come from tokens;
  - motion is at most 200 ms;
  - in-flow elements have no border (the card is in the flow: a tint, no border).

  The contrast gate passes. It gains a `muted` on `raised` row if it has none.
- **Agents:** test accounts and the test stack only; never `tailscale serve`; the definitive stack is running again
  at the end of each block. Integration tests fetch only from a server on `127.0.0.1` started by the test, never
  from the internet.

## Review Focus

1. **A link the server cannot reach, or that times out or is refused.**
   - Expected: the message is sent and shown at once and stays as it is: no card, no error in the app, no
     `message_updated`. One log line, with no path or query.
   - Pinned by: Task 6, `unreachable_link_sends_no_update` and `failure_log_line_has_host_only`.
2. **An edit or a delete while the fetch is running.**
   - Expected: no stale card, and no file left without a row.
   - Pinned by: Task 6:
     - `edit_during_fetch_drops_the_old_result`;
     - `delete_during_fetch_leaves_no_file`;
     - `edit_changing_the_link_clears_and_refetches`.
3. **Page text with entities, line breaks, runs of spaces, control characters, a Latin-1 page, or a title of 5000
   characters.**
   - Expected: clean text within the limits.
   - Pinned by: Task 4, the `extract_*` cases.
4. **An `og:image` that is an SVG, an HTML page, over 5 MB, over 16 MP, or behind a redirect to a private address.**
   - Expected: the card without a thumbnail, never a broken image.
   - Pinned by: Task 5, `image_refusals` and Task 6, `bad_image_gives_a_card_without_thumbnail`.
5. **A card that arrives while I am scrolled up, or at the end.**
   - Expected: what I am reading does not move; at the end the list stays at the end. `ChatView`'s anchoring
     (`ResizeObserver`, `hold`/`settle`) already covers a row that grows.
   - Pinned by: Task 8 Step 2 (live check), since the scroll is not testable without a DOM.

---

## File structure

**Backend:**
- `backend/migrations/0006_link_previews.sql` (new): the spec's SQL.
- `backend/src/preview/mod.rs` (new): `Previewer`, spawn, store, reuse, clear on edit.
- `backend/src/preview/links.rs` (new): `first_link`.
- `backend/src/preview/guard.rs` (new): `FetchPolicy`, `is_public`, `check_url`, `GuardedResolver`.
- `backend/src/preview/html.rs` (new): `PageMeta`, `extract`.
- `backend/src/preview/fetch.rs` (new): `Limits`, `Fetcher`, `fetch_page`, `fetch_image`.
- `backend/src/messages.rs`: the row as a `FromRow` struct, the `preview` join, the hooks on send and edit.
- `backend/src/api.rs`: `MessagePreview`, `Message.preview`, `export_all`.
- `backend/src/state.rs`, `backend/src/main.rs`, `backend/src/lib.rs` (`mod preview`).
- `backend/Cargo.toml`, `backend/Cargo.lock`.
- Tests: `backend/tests/previews.rs` (new), `backend/tests/migrations.rs`, `backend/tests/common/mod.rs` (the test
  `Previewer`), unit tests in each `preview/*.rs`.
- `api-types/*` (regenerated).

**App:**
- `app/src/ui/ChatPreview.tsx` (new) and its test.
- `app/src/ui/ChatMessage.tsx`, `app/src/ui/shell.css`, `app/src/copy.ts`, `app/src/ui/shell-css.test.ts`.
- `app/src/chat/links.test.ts` (the shared case table).
- `design/tools/contrast.mjs` (a row, if missing).

---

### Task 1: Migration 0006 and `Message.preview` on the read path

**Files:**
- Create: `backend/migrations/0006_link_previews.sql`
- Modify: `backend/src/api.rs`, `backend/src/messages.rs`, `api-types/*`
- Test: `backend/tests/migrations.rs`, `backend/tests/previews.rs` (new)

**Interfaces:**
- Produces:
  - `pub struct MessagePreview { pub url: String, pub site: Option<String>, pub title: Option<String>,
    pub description: Option<String>, pub image: Option<MessageImage> }` (ts-rs: the options as `optional =
    nullable`, like `edited_at`);
  - `Message` gains `#[serde(default)] #[ts(optional = nullable)] pub preview: Option<MessagePreview>`;
  - `MessageRow` becomes `#[derive(sqlx::FromRow)] struct MessageRow`, with named columns. sqlx's tuples stop at 16
    columns, and the row reaches 21. `select_message!` gains
    `LEFT JOIN link_previews lp ON lp.message_id = m.id LEFT JOIN uploads pu ON pu.name = lp.image_name`, with
    `lp.url, lp.site, lp.title, lp.description, pu.name, pu.width, pu.height, pu.content_type` aliased.
  - `message_from_row` builds `preview` when `lp.url` is not null. The image URL is `/files/{name}`, as for
    attachments.

- [ ] **Step 1: Failing tests.**
  - `migration_0006_applies` (`tests/migrations.rs`):
    - the table exists;
    - deleting the message removes its row (cascade);
    - deleting the upload sets `image_name` to null.
  - `tests/previews.rs`:
    - `preview_is_null_without_a_row`: send, history and `message_created` carry `preview: null`;
    - `preview_row_is_read_back`: insert a `link_previews` row and a `preview` upload by SQL (the test helper opens
      the test database), then history returns `preview` with `url`, `site`, `title`, `description` and `image.url
      == "/files/<name>"`;
    - `attachment_and_preview_together`: a message with an attachment and a preview row returns both, the right
      image in each.
- [ ] **Step 2: Run** `cargo test` (with the session's `CARGO_TARGET_DIR`). Expected: it fails to compile on the
  missing items.
- [ ] **Step 3: Implement.** Regenerate `api-types/` and commit it.
- [ ] **Step 4: Run** `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test`. Expected: every
  suite ok.
- [ ] **Step 5: Commit** `feat(chat): link_previews table and Message.preview (migration 0006)`.

### Task 2: The first link, the same rule as the app

**Files:**
- Create: `backend/src/preview/mod.rs` (only `pub mod links;` for now), `backend/src/preview/links.rs`
- Modify: `backend/src/lib.rs` (`pub mod preview`), `app/src/chat/links.test.ts`

**Interfaces:**
- Produces: `pub fn first_link(body: &str) -> Option<String>`, the `href` of the first link `splitLinks` would make.

- [ ] **Step 1: Failing tests.** `first_link_case_table` (unit, `links.rs`). The same rows go into a new
  `first_link_case_table` in `links.test.ts`, which checks the first `href` of `splitLinks`:

  | Body | First link |
  |---|---|
  | `oi` | none |
  | `veja https://a.com/x.` | `https://a.com/x` |
  | `www.a.com, e http://b.com` | `https://www.a.com` |
  | `(https://pt.wikipedia.org/wiki/A_(b))` | `https://pt.wikipedia.org/wiki/A_(b)` |
  | `HTTPS://A.com` | `HTTPS://A.com` |
  | `ftp://a.com https://b.com` | `https://b.com` |
  | `` `https://a.com` `` | `https://a.com` |
  | `https://a.com/it's` | `https://a.com/it%27s` |
  | `xhttps://a.com` | none |
  | `http://.` and `www..` | none |
  | `https://` + 2040 × `a` | the whole link (2048, the limit) |
  | `https://` + 2041 × `a` | none (2049, over the limit) |
  | `https://a.com\u{85}b` | `https://a.com` |
  | `ação https://á.com/ç` | `https://á.com/ç` |
- [ ] **Step 2: Run** `cargo test first_link` and `npm --prefix app run check`. Expected: Rust fails to compile; the
  TS table passes (it pins the existing rule).
- [ ] **Step 3: Implement** with a hand-written scan (no `regex` crate): the candidate start not after a letter, a
  digit or `_`; the end at whitespace (`char::is_whitespace`), `<>"`, a backtick, `\` or a control character; then
  the same trim and checks as `links.ts`.
- [ ] **Step 4: Run** fmt, clippy, `cargo test`, `npm --prefix app run check`. Expected: pass.
- [ ] **Step 5: Commit** `feat(chat): first link of a message, the app's rule in Rust`.

### Task 3: The SSRF guard **[needs ok: dependencies, D1]**

**Files:**
- Create: `backend/src/preview/guard.rs`
- Modify: `backend/Cargo.toml`, `backend/Cargo.lock`, `backend/src/preview/mod.rs`

**Interfaces:**
- Produces:
  - `pub struct FetchPolicy { allowed: Vec<IpAddr>, any_port: bool }` with `pub fn public() -> Self` (empty, false)
    and `pub fn local_test(allowed: Vec<IpAddr>) -> Self` (`any_port: true`);
  - `pub fn is_public(ip: IpAddr) -> bool` (D9's ranges);
  - `pub fn check_url(url: &reqwest::Url, policy: &FetchPolicy) -> Result<(), Refusal>`;
  - `pub fn check_addrs(addrs: &[IpAddr], policy: &FetchPolicy) -> Result<(), Refusal>`: an empty list or any
    address that is neither public nor in `allowed` is refused;
  - `pub struct GuardedResolver { policy: Arc<FetchPolicy> }`, which implements `reqwest::dns::Resolve` with
    `tokio::net::lookup_host((name, 0))` and then `check_addrs`;
  - `pub enum Refusal { Scheme, UserInfo, Port, Address, NoAddress }`, with `fn code(&self) -> &'static str` for the
    logs (`"scheme"`, `"userinfo"`, `"port"`, `"address"`, `"no_address"`).

- [ ] **Step 1: Add the dependencies** (D1) and record `git diff --stat Cargo.lock` and `cargo tree -e normal -i
  rustls`. If the build needs CMake, NASM or Perl, stop and report.
- [ ] **Step 2: Failing tests** (unit, `guard.rs`). Every refusal is its own named case, the spec's mandatory list:
  - `is_public_table`:
    - `true` for `8.8.8.8`, `1.1.1.1`, `2606:4700:4700::1111`;
    - `false` for one address in each D9 range, for example `127.0.0.1`, `10.1.2.3`, `100.100.100.100`,
      `169.254.169.254`, `172.31.0.1`, `192.168.0.1`, `0.0.0.0`, `224.0.0.1`, `255.255.255.255`, `::1`, `::`,
      `fd7a:115c:a1e0::1`, `fe80::1`, `fec0::1`, `ff02::1`, `64:ff9b:1::808:808` (local-use NAT64, refused even
      though `8.8.8.8` is public);
    - `false` for embedded ones: `::ffff:127.0.0.1`, `::ffff:10.0.0.1`, `64:ff9b::a00:1`, `2002:7f00:1::`, `::7f00:1`;
    - `true` for `::ffff:8.8.8.8`.
  - `check_url_refusals` (public policy), each with its `Refusal`:
    - `ftp://a.com` and `file:///c:/x` → `Scheme`;
    - `https://u:p@a.com` → `UserInfo`;
    - `https://a.com:8443` and `http://a.com:22` → `Port`;
    - `http://127.0.0.1/`, `http://0x7f.1/`, `http://2130706433/`, `http://[::1]/`, `http://[::ffff:127.0.0.1]/`,
      `http://169.254.169.254/latest`, `http://100.64.0.1/`, `http://[fd7a:115c:a1e0::1]/` → `Address`.
  - `check_url_accepts`: `https://a.com`, `http://a.com:80/x`, `https://a.com:443`, `https://8.8.8.8/`.
  - `local_test_policy`: `local_test(vec![127.0.0.1])` accepts `http://127.0.0.1:5123/`, but refuses
    `http://[::1]:5123/` and `http://10.0.0.1:5123/`.
  - `check_addrs_refuses_any_private`: `[8.8.8.8, 10.0.0.1]` → `Address`; `[]` → `NoAddress`.
  - `resolver_refuses_localhost` (tokio test, offline): resolving `localhost` through `GuardedResolver` (public
    policy) is an error.
- [ ] **Step 3: Run** `cargo test guard`. Expected: FAIL (missing items).
- [ ] **Step 4: Implement.** `is_public` is hand-written, because `IpAddr::is_global` is unstable and `ipnet` is not
  a direct dependency.
- [ ] **Step 5: Run** fmt, clippy, `cargo test`. Expected: pass.
- [ ] **Step 6: Commit** `feat(chat): SSRF guard for link previews`.

### Task 4: The page scanner

**Files:**
- Create: `backend/src/preview/html.rs`
- Modify: `backend/src/preview/mod.rs`

**Interfaces:**
- Produces:
  - `pub struct PageMeta { pub site: Option<String>, pub title: Option<String>, pub description: Option<String>,
    pub image: Option<String> }`; `image` is the raw attribute, resolved later;
  - `pub fn extract(html: &[u8], header_charset: Option<&str>) -> PageMeta`. It does D2, D3 and D4's fallbacks and
    limits; the host fallback for `site` is applied by the caller, which knows the URL;
  - `pub fn charset_of(content_type: &str) -> Option<&str>`.

- [ ] **Step 1: Failing tests** (unit):
  - `extract_og_tags`: a head with `og:title`, `og:description`, `og:site_name` and `og:image` → all four.
  - `extract_fallbacks`: only `<title>` and `<meta name="description">` → those; `twitter:*` beats them and loses to
    `og:*`.
  - `extract_attribute_forms`: `content` before `property`, single quotes, no quotes, `PROPERTY="OG:TITLE"`,
    `/>` and `>` endings.
  - `extract_entities`: `&amp;lt;` → `&lt;`; `&#233;`, `&#xE9;` → `é`; `&nbsp;` → a space; `&copy;` stays as it is.
  - `extract_whitespace_and_controls`: `"  a\n\tb  "` → `"a b"`; a `\u{7}` is dropped.
  - `extract_limits`: a 5000-char title → 200 chars ending in `…`; a description → 300; a site → 100. Counted as
    Unicode scalar values.
  - `extract_skips_script_style_comments`: an `og:title` inside a `<!-- -->`, a `<script>` string or a `<style>` is
    not read.
  - `extract_stops_at_body`: an `og:title` after `<body>` is not read.
  - `extract_latin1`: bytes `T\xEDtulo` with `header_charset = Some("ISO-8859-1")` → `Título`; the same with
    `<meta charset="windows-1252">` and `\x93x\x94` → `“x”`; with UTF-8 bytes and no charset → as it is.
  - `extract_empty`: no title and no description → both `None`.
  - `extract_truncated_input`: a document cut in the middle of a tag does not panic, and what came before is kept.
- [ ] **Step 2: Run** `cargo test html`. Expected: FAIL.
- [ ] **Step 3: Implement.** A byte scanner over the first 1 MB it is given; no regex.
- [ ] **Step 4: Run** fmt, clippy, `cargo test`. Expected: pass.
- [ ] **Step 5: Commit** `feat(chat): read a page's title and meta tags for previews`.

### Task 5: The fetcher

**Files:**
- Create: `backend/src/preview/fetch.rs`
- Modify: `backend/src/preview/mod.rs`
- Test: unit tests in `fetch.rs`, each against an axum server on `127.0.0.1:0` built in the test

**Interfaces:**
- Consumes: `check_url`, `GuardedResolver`, `FetchPolicy` (Task 3); `extract`, `charset_of` (Task 4);
  `uploads::sniff`, `uploads::image_dimensions`.
- Produces:
  - `pub struct Limits { pub request_timeout: Duration, pub max_redirects: u8, pub html_bytes: usize,
    pub image_bytes: usize, pub image_pixels: u64 }`, with
    `pub const SPEC: Limits = { 5 s, 3, 1_048_576, 5_242_880, 16_000_000 }`;
  - `pub struct Fetcher` with `pub fn new(policy: FetchPolicy, limits: Limits) -> anyhow::Result<Self>`. It builds
    one `reqwest::Client`: `redirect(Policy::none())`, `no_proxy()`, `dns_resolver(GuardedResolver)`,
    `timeout(limits.request_timeout)`, D9's headers;
  - `pub async fn fetch_page(&self, url: &str) -> Result<Page, FetchError>`, where
    `Page { final_url: Url, meta: PageMeta }`, with `site` already filled from the host when the page has none;
  - `pub async fn fetch_image(&self, url: &Url) -> Result<Image, FetchError>`, where
    `Image { bytes: Vec<u8>, content_type: &'static str, width: u32, height: u32 }`;
  - `pub enum FetchError { Refused(Refusal), TooManyRedirects, Status(u16), NotHtml, NoMeta, TooBig, NotAnImage,
    TooManyPixels, Network }`, with `fn code(&self) -> &'static str`;
  - `fn install_crypto_provider()`, called by `Fetcher::new`: it installs `ring`'s provider once, and a later call
    (or one already installed) is a no-op. So no caller has to remember the order.

- [ ] **Step 1: Failing tests** (tokio, a local server, `FetchPolicy::local_test(vec![127.0.0.1])`, and limits with a
  300 ms timeout for the slow case):
  - `limits_spec_values`: `Limits::SPEC` equals the spec's 5 s, 3, 1 MB, 5 MB, plus D6's 16 MP.
  - `page_with_meta`: `/page` → the meta; `final_url` is `/page`.
  - `site_falls_back_to_host`: no `og:site_name` → `127.0.0.1`. A unit case of the same helper turns
    `https://www.a.com/x` into `a.com`.
  - `follows_three_redirects`: `/r3` → `/r2` → `/r1` → `/page` → ok; `final_url` is `/page`.
  - `fourth_redirect_is_refused`: `/r4` → `TooManyRedirects`.
  - `redirect_to_private_is_refused`: `Location: http://169.254.169.254/` → `Refused(Address)`, from `check_url`,
    before any connection is tried.
  - `redirect_to_ipv6_loopback_is_refused`: `Location: http://[::1]:<port>/page` → `Refused(Address)`.
  - `redirect_to_other_scheme_is_refused`: `Location: file:///c:/x` → `Refused(Scheme)`.
  - `relative_redirect_resolves`: `Location: /page` → ok.
  - `not_html_is_ignored`: `Content-Type: application/pdf` → `NotHtml`.
  - `html_over_1_mb_is_cut_not_failed`: `og:title` in the first KB of a 3 MB page → ok, and the server sees the
    connection closed before the end.
  - `slow_server_times_out`: a handler that sleeps 2 s → `Network` within 1 s.
  - `status_error`: 404 → `Status(404)`.
  - `image_refusals`, each its own case:
    - an SVG → `NotAnImage`;
    - HTML served as `image/png` → `NotAnImage`;
    - `Content-Length` of 6 MB → `TooBig`, without reading the body;
    - 6 MB streamed with no length → `TooBig`;
    - a PNG header of 5000 × 5000 → `TooManyPixels`;
    - a redirect to `http://10.0.0.1/a.png` → `Refused(Address)`.
  - `image_ok`: a small PNG → its type, width and height.
  - `public_policy_refuses_the_test_server`: `Fetcher::new(FetchPolicy::public(), …)` on `http://127.0.0.1:<port>/`
    → `Refused(Port)` or `Refused(Address)`, and no request reaches the server.
- [ ] **Step 2: Run** `cargo test fetch`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read bodies with `Response::chunk()` until the cap. Check `Content-Length` first when
  present.
- [ ] **Step 4: Run** fmt, clippy, `cargo test`. Expected: pass.
- [ ] **Step 5: Commit** `feat(chat): fetch a page and its image for previews, SSRF-safe`.

### Task 6: The previewer: spawn, store, reuse, edit, delete

**Files:**
- Create: `backend/tests/common/pages.rs` (a small axum page server for the tests: fixed pages, redirects, an
  image, a handler that waits on a signal, and a request counter)
- Modify: `backend/src/preview/mod.rs`, `backend/src/messages.rs`, `backend/src/state.rs`, `backend/src/main.rs`,
  `backend/tests/common/mod.rs`
- Test: `backend/tests/previews.rs`, unit tests in `preview/mod.rs`

**Interfaces:**
- Consumes: `first_link` (Task 2); `Fetcher`, `Limits`, `FetchPolicy` (Tasks 3, 5); `uploads::new_name`,
  `uploads::remove_files_async`; `ServerMessage::MessageUpdated`.
- Produces:
  - `pub struct Previewer { fetcher: Fetcher, slots: Arc<Semaphore> }` (4 slots), with
    `pub fn new(policy: FetchPolicy, limits: Limits) -> anyhow::Result<Self>`;
  - `AppState` gains `pub previews: Arc<Previewer>`; `main.rs` passes `FetchPolicy::public()` and `Limits::SPEC`;
    `tests/common` passes `local_test(vec![127.0.0.1])` and short limits;
  - `pub fn spawn(state: AppState, message_id: i64, url: String)`: takes a slot, tries the 24 h reuse, else fetches,
    then stores (D7, D11). It sends `message_updated` only after a stored preview;
  - `pub async fn clear(conn: &mut SqliteConnection, message_id: i64) -> Result<Vec<String>, ApiError>`: deletes the
    row and the preview upload rows, and returns the file names;
  - in `messages::create`: after the events, `if let Some(url) = first_link(body)` → `preview::spawn`. Not for an
    idempotent repeat;
  - in `messages::update`: read the old body in the transaction. When `first_link` differs, `preview::clear` before
    `fetch_row`, remove the files after the commit, then spawn for the new link.

- [ ] **Step 1: Failing tests** (`tests/previews.rs`, with the page server in `tests/common/pages.rs`):
  - `send_with_link_gets_preview`: send `veja http://127.0.0.1:<port>/page` → `message_created` with `preview:
    null`, then `message_updated` with the preview and `image.url` `/files/<name>`. `edited_at` stays null. `GET
    /files/<name>` serves the PNG. History carries the same.
  - `no_link_no_fetch`: the test server counts zero requests.
  - `page_without_meta_sends_no_update`: no `message_updated` within 1 s, and no row.
  - `unreachable_link_sends_no_update`: a closed port → the same.
  - `failure_log_line_has_host_only` (unit, `preview/mod.rs`): the pure
    `fn failure_line(message_id: i64, url: &str, error: &FetchError) -> String` for
    `https://a.com/p?token=abc#x` has `a.com`, the message id and the reason code, and has no `/p`, no `token` and
    no `#x`. Every failure log in the previewer goes through it.
  - `bad_image_gives_a_card_without_thumbnail`: an SVG `og:image` → a preview with `image: null`.
  - `reuse_within_24h`:
    - a second message with the same link → its own preview, with no new page request on the server;
    - a different image name with the same bytes;
    - the same `fetched_at`.
    - Then `fetched_at` is set 25 h back by SQL, and a third message → a new request.
  - `reused_image_has_a_fresh_mtime`: the source image's file has its modification time set 2 h back (with
    `std::fs::File::set_modified`); a second message reuses it → the new file's modification time is within the last
    minute. Then `uploads::sweep` runs → both files are still there.
  - `edit_keeping_the_link_keeps_the_preview`: the edit's `message_updated` still has the preview, and there is no
    new request.
  - `edit_changing_the_link_clears_and_refetches`: the edit's reply and its `message_updated` have `preview: null`,
    the old file is gone, and then a `message_updated` with the new page's preview arrives.
  - `edit_removing_the_link_clears`: `preview: null`, no new fetch.
  - `edit_during_fetch_drops_the_old_result`: the page handler waits on a signal; edit to another link, then
    release → no preview of the first page is ever stored, and no file is left without a row.
  - `delete_during_fetch_leaves_no_file`: the same, with a delete.
  - `deleting_message_or_channel_removes_preview_files`: the files are gone after each.
  - `idempotent_retry_does_not_refetch`: the same `client_id` again → one page request in total.
  - `four_fetches_at_a_time`: 6 sends to a page that waits → the server sees 4 requests in flight at most.
  - `main_uses_the_public_policy` (unit, in `preview/mod.rs`): `include_str!("../main.rs")` contains
    `FetchPolicy::public()` and `Limits::SPEC`, and does not contain `local_test`.
- [ ] **Step 2: Run** `cargo test --test previews`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Write the image as `<name>.part`, then rename, then store in `BEGIN IMMEDIATE`, as D11 says.
  - A discarded result removes its file.
  - The reuse reads the source file's bytes and writes them as a new `<name>.part` under `uploads::new_name()`, then
    renames it. Never `tokio::fs::copy` or `std::fs::copy` (D7).
- [ ] **Step 4: Run** fmt, clippy, `cargo test`. Expected: every suite ok.
- [ ] **Step 5: Commit** `feat(chat): link previews on send and edit`.

### Task 7: The card in the app

**Files:**
- Create: `app/src/ui/ChatPreview.tsx`, `app/src/ui/ChatPreview.test.tsx`
- Modify: `app/src/ui/ChatMessage.tsx`, `app/src/ui/shell.css`, `app/src/copy.ts`, `app/src/ui/shell-css.test.ts`,
  `app/src/ui/ChatMessage.test.tsx`, `design/tools/contrast.mjs` (if the row is missing)

**Interfaces:**
- Consumes: `MessagePreview` (`@api/index`, Task 1); `imageSrc` (`ChatImage.tsx`); `openUrl` (`chat/open-url.ts`).
- Produces:
  - `ChatPreview(props: { preview: MessagePreview; serverUrl: string; imagesHidden: boolean; tabIndex?: number })`;
  - `copy.chat.preview.open(label: string): string` → `Abrir ${label} no navegador` (provisional). The label is the
    title, else the site, else the URL.

- [ ] **Step 1: Failing tests.**
  - `ChatPreview.test.tsx` (`renderToStaticMarkup`):
    - `card_shows_site_title_description_and_thumbnail`: three spans in order, with the classes
      `chat-preview-site`, `chat-preview-title`, `chat-preview-desc`. An `<img>` with `src` = serverUrl + `/files/…`,
      `alt=""`, `loading="lazy"`;
    - `no_image_no_thumbnail`;
    - `hidden_window_draws_no_img`: `imagesHidden` → the thumbnail box, but no `<img>`;
    - `missing_fields_are_left_out`: only a title → no site span and no desc span;
    - `card_is_a_button_with_label`: a `<button type="button">` with `aria-label` from `copy.chat.preview.open`, and
      the given `tabIndex`;
    - `text_is_not_markup`: a title `<b>x</b>` renders escaped.
  - `ChatMessage.test.tsx`, `message_with_preview_shows_card_after_image`: with an image and a preview, the card
    comes after the image.
  - `shell-css.test.ts`:
    - `link_preview_look`:
      - `.chat-preview` has `background: var(--raised)` and no `border`;
      - `.chat-preview-title` has `color: var(--chat-link)` and `text-decoration: underline`;
      - `.chat-preview-thumb` is `128px` × `72px` with `object-fit: cover` on its `img`;
      - the description clamps to 2 lines;
    - `ChatPreview.tsx` added to the `no_dangerously_set_inner_html_in_chat_files` list.
  - The click: a test of the handler, with `openUrl` mocked as `ChatMessage.test.tsx` does for links, expects
    `openUrl(preview.url)`.
- [ ] **Step 2: Run** `npm --prefix app run check`. Expected: FAIL.
- [ ] **Step 3: Implement** to D12 and the sketch's frame 10. If the contrast gate has no `muted` on `raised` row,
  add one. Run `node design/tools/contrast.mjs --css app/src/theme/tokens.css`.
- [ ] **Step 4: Run** `npm --prefix app run check`, `npm --prefix app run build`, the contrast gate. Expected: pass.
- [ ] **Step 5: Commit** `feat(app): link preview card under the message`.

### Task 8: Checks, live check, real fetch, merge, deploy, installer, results (run by the session)

- [ ] **Step 1: Checks** at the branch tip:
  - backend fmt, clippy, `cargo test`;
  - src-tauri fmt, clippy, test (no change expected);
  - `npm --prefix app run check` and `run build`;
  - the contrast gate.

  Record the outputs.
- [ ] **Step 2: [needs ok] Live check, headless, with real fetches from the home server** (the spec's mandatory
  real fetch).
  - **Setup:** `ui-shots.ps1 -Start -Clients 2`, on the test stack: the branch backend (its normal build, public
    policy only) on `config.e2e.local.toml`; A = `e2e-admin`, B = `e2e-member`.
  - **The pages are public ones the user approves at the ok.** Proposed:
    - a Wikipedia article (all four fields);
    - `https://example.com` (title only);
    - an RFC `.txt` on `rfc-editor.org` (not HTML: no card);
    - one link the user picks (for example a YouTube video).
  - **The card:** B sends the article → A sees the card appear under the message, next to the sketch's frame 10
    (screenshot).
  - **Shapes:** the title-only page (no thumbnail, the text full width); the `.txt` (no card).
  - **Scrolling:**
    - A scrolled up while B sends → the rows A sees do not move (scroll position sampled before and after);
    - A at the end → stays at the end.
  - **Edits:** B edits the link away → the card goes away on A; B edits in another link → the new card.
  - **Refusals:** B sends `http://127.0.0.1:3100/health`, `http://localhost/` and `http://100.100.100.100/` → no
    card. The test backend's log shows each refusal with the host and the reason code only.
  - **A public name that resolves to an internal address:** B sends `http://127.0.0.1.nip.io/` → no card. The three
    cases above are refused before the resolver (the port, the hosts file, an IP literal); this one goes through the
    `GuardedResolver` with real DNS. The log shows `address`. If the router blocks the answer (DNS rebinding
    protection), it shows `no_address`, and that also counts as a refusal (user, 2026-11-12).
- [ ] **Step 3: [needs ok] Click, windowed** (`share-clients.ps1`: `tauri dev` A with
  `NIGHTJAR_OPEN_URL_DRY_RUN=1`, Edge B with a temporary profile).
  - A clicks the card through CDP (no OS input) → `open_url (dry run): {url}` in the log, with the posted `href`.
  - A minimized through the app's window API → the thumbnail's `<img>` is gone while hidden and comes back after.
- [ ] **Step 4: The final whole-branch review's findings are closed**, and Step 1 is rerun if code changed.
- [ ] **Step 5: [needs ok] Merge, push, deploy** (nobody in a call; the user confirms):
  1. Fast-forward `main`; push.
  2. Build `main`'s backend into `backend\target\debug`.
  3. Stop the stack, then copy `backend\data\main\app.db` (and `-wal`/`-shm`) to `app.db.<date>-before-0006`.
     Record the path and the sha256.
  4. Start the definitive stack. Check `/health` locally and on the tailnet, and `_sqlx_migrations` up to 6.
  5. Delete the branch with `git branch -d` only with the user's ok.
- [ ] **Step 6: [needs ok] Installer and M1.** `npm run tauri build -- --bundles nsis` from `main` (in a fresh
  `CARGO_TARGET_DIR` if App Control blocks it). In M1:
  - a link from a friend gets its card on both PCs;
  - a click opens the browser;
  - a link to a site that blocks bots shows no card and nothing breaks.
- [ ] **Step 7: Results and notes.**
  - Write `docs/plans/2026-11-12-plan-4e-results.md`:
    - raw outputs, including the RED lines;
    - the dependency diff;
    - the live check and the real fetch;
    - the rulings and the provisional strings.
  - Update the `CLAUDE.md` "Plan 4 (chat)" notes:
    - the D1 choice;
    - the public-only policy in `main.rs`;
    - that the home server now fetches links;
    - the backup path.

    Also update roadmap row 4, and record D7 (ownership and reuse) and D9 (the SSRF list) in the spec's "Link
    previews (4e)" section.
  - Commit `docs(plan-4e): results`.

## Not in this plan

- A card for a link straight to an image, a PDF or a video file (D5).
- A play mark for videos, embedded players, more than one card per message (spec: one, the first link).
- Turning previews off per message, per channel or for the whole server.
- Shrinking the preview image on the server (no image crate). The app shows the stored image scaled into the
  thumbnail.
- Retrying a failed fetch, caching failures, or refetching after 24 h for a message that already has its card.
- An index on `link_previews.url` (D7).

## Model per task (proposed)

- Opus 5.5 implementers for:
  - Task 3 (security: the ranges and the resolver);
  - Task 5 (the HTTP client, redirects and limits);
  - Task 6 (races across transactions, files and events).
- Sonnet 5.5 implementers for:
  - Task 1 (a migration and a read path);
  - Task 2 (a port against a fixed table);
  - Task 4 (a pure scanner against listed cases);
  - Task 7 (one component and its CSS, with listed tests).
- Opus reviewers throughout. Task 3's review gets the spec's Security section and the D9 list to check range by
  range.
- Final whole-branch review: Opus 5.5, effort high.
- Task 8 is run by the session.
