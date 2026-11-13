# Plan 4e — Link previews: results

Plan: `docs/plans/2026-11-12-plan-4e-link-previews.md`.
- **Branch and range:** `plan-4e/link-previews`, from `0d48a91` (the plan, on top of `main` `32c9b3f`) to `8d0b49a`,
  plus the commit of this file.
- **Who ran it:**
  - Tasks 1–7: subagents. Sonnet 5.5 implemented Tasks 1, 2, 4 and 7 and the final fix; Opus 5.5 implemented Tasks 3,
    5 and 6. Task reviewers: Opus 5.5 for Tasks 1, 3, 5 and 6; Sonnet 5.5 for Tasks 2, 4 and 7 and the scoped
    re-review of the final fix.
  - Final whole-branch review: Opus 5.5, effort high.
  - Task 8, the `::/8` refusal and the CSS follow-up: run by the session.
- **Ledger:** `.superpowers/sdd/2026-11-12-plan-4e-link-previews/progress.md`, deleted after this file copied what
  mattered from it (the two rulings and the deferred items).

**State at this writing (2026-11-12).**
- **Done:** Tasks 1–7, the final review ("with fixes": 1 Important, 3 Minor) and its fixes, the `::/8` refusal and
  the CSS follow-up (user's asks), the live check with real fetches (Step 2) and the windowed click (Step 3).
- **Step 5 (user's ok, 2026-11-12):** `main` fast-forwarded to `8d0b49a` and pushed; migration `0006` deployed with the
  backup below. The branch `plan-4e/link-previews` was deleted (user's ok, 2026-11-12).
- **Step 6:** installer built from `main` `8d0b49a` (below). **M1 with the group: done, all ok (user, 2026-11-12,
  installer from `8d0b49a`).**

## Feito

- **Schema and API (Task 1).** Migration `0006_link_previews.sql` (the spec's schema exactly). `MessagePreview`
  `{url, site, title, description, image}` and `Message.preview` (optional and nullable in ts-rs). Every message read
  joins `link_previews` and the preview's `uploads` row; `MessageRow` became a `FromRow` struct.
- **The first link (Task 2).** `preview::links::first_link`, the app's `chat/links.ts` rule in Rust. The Rust tests and
  `app/src/chat/links.test.ts` share one case table (the final fix added a row for an unbalanced `)`).
- **The SSRF guard (Task 3).** `preview::guard`:
  - `check_url` on every hop: http/https only, no user info, ports 80/443 only, an IP-literal host must be public;
  - `GuardedResolver`, given to `reqwest`: a name with any non-public address is refused as a whole, and the
    addresses checked are the ones connected to;
  - `is_public`: the D9 ranges plus `fec0::/10`, `64:ff9b:1::/48` and `::/8` (user, 2026-11-12); embedded IPv4
    (mapped, compatible, NAT64, 6to4) is judged as IPv4, before the `::/8` check;
  - `FetchPolicy::public()` in `main.rs` (a guard test reads it); `FetchPolicy::local_test` only in the test harness.
- **The page scanner (Task 4).** `preview::html`, no HTML crate: `og:*`, `twitter:*`, `<title>`, `meta description`,
  the charset, entities decoded (also in `og:image`, ruling below).
- **The fetcher (Task 5).** `preview::fetch`: `Policy::none()` with a manual redirect loop (at most 3, each checked),
  `no_proxy()`, no cookies or compression, `Limits::SPEC` = 5 s per request, 1 MB of HTML (cut, not failed), 5 MB
  and 16 MP of image (sniffed). Errors carry a short `code()`.
- **The previewer (Task 6).** `preview::Previewer` in `AppState`, 4 slots. It runs after the message's commit and
  events, reuses a preview of the same URL from the last 24 h (the image rewritten through `.part` and a rename, so
  it gets a fresh modification time), stores in `BEGIN IMMEDIATE` only if the message still has that first link and
  no preview, and sends `message_updated`. An edit that changes the first link clears the preview (`preview: null`)
  and fetches again. A failure stores nothing and logs `link preview failed: message {id}, host {host}, reason {code}`.
- **The card (Task 7 and after).** `ChatPreview`, one `<button>` under the message (after its image):
  - the site, the title (`--chat-link`, underlined), the description, and a 128 × 72 thumbnail on `--screen`;
  - the title and the description are clamped at two lines (title: user, 2026-11-12);
  - one column without a thumbnail (user, 2026-11-12);
  - a click opens the link in the system browser; no `<img>` while the window is hidden.
  - Contrast rows: muted on raised 7.67, chat-link on hover 6.47, muted on hover 6.64.

## Rulings and changes during execution

- **One process-wide TLS provider** (Task 3). The approved `rustls-no-provider` feature unifies onto `livekit-api`'s
  `reqwest`, and every `reqwest::Client` (LiveKit's included) panicked without a provider. Ruling: one idempotent
  `install_crypto_provider()` (ring) in `lib.rs`, called by `LiveKitMedia::new`, `main`, `Fetcher::new` and the test
  harnesses, and pinned by the single-test binary `tests/tls_provider.rs`. No new dependency.
- **`og:image` is entity-decoded** (Task 4). D4's "raw attribute" meant "not resolved or validated"; browsers decode
  attribute entities, and `&amp;` in an image URL broke the fetch.
- **`confirm` keeps a loaded copy** (final review, Important): the reply to my send (always `preview: null`) no longer
  overwrites a newer `message_updated`, so the author keeps their own card. The test that asserted the old overwrite
  was changed to assert the copy is kept.
- **The preview spawns before the edit's file removal is awaited** (final review, Minor).
- **`::/8` is refused** (user, 2026-11-12; `d1d6944`), after the embedded-IPv4 check, so `::ffff:8.8.8.8` stays
  public. It closes SIIT (`::ffff:0:a.b.c.d`). As a consequence `64:ff9b:2::808:808` moved from the public edges to the
  refused rows (it is inside `::/8`).
- **CSS after the live check** (user, 2026-11-12; `8d0b49a`): one column without a thumbnail (the empty column kept a
  14 px gap: 420 of 460 px); the title clamped at two lines (the narrow side panel leaves the text 94 px).

## Dependencies

- `backend/Cargo.toml` (D1 = A, user, 2026-11-12):
  ```
  +reqwest = { version = "0.13.5", default-features = false, features = ["rustls-no-provider"] }
  +rustls = { version = "0.23", default-features = false, features = ["ring", "std", "tls12"] }
  ```
- `backend/Cargo.lock`: +378 / −9 lines, 38 new crates; no `aws-lc`, `native-tls` or `openssl`. `ring` built without
  CMake, NASM or Perl. The unified `reqwest` features are `rustls-no-provider`, `json`, `query` and `stream`.
- The app has no new dependency. `app/package.json`, `tauri.conf.json` and the capabilities are unchanged.

## Checks

- **At `8d0b49a`** (the session):

  | Check | Result |
  |---|---|
  | backend fmt, clippy | exit 0 |
  | backend `cargo test` | all ok: lib 153; `previews` 19, `messages` 34, `migrations` 8, `tls_provider` 1, every other binary ok |
  | `app/src-tauri` fmt, clippy | exit 0 |
  | `app/src-tauri` `cargo test` | 106 passed |
  | `npm run check` | Test Files 71 passed (71), Tests 1129 passed (1129) |
  | `npm run build` | built (the usual chunk-size warning) |
  | contrast gate | exit 0 |

- Windows App Control blocked a fresh `patio` test binary once (`os error 4551`); removed and run again.

## TDD evidence (raw lines from the reports)

- **Task 1:** `error[E0609]: no field 'preview' on type 'backend::api::Message'`.
- **Task 2:** `E0425` `first_link` not found (the TS rows pass at RED: they pin the existing rule).
- **Task 3:** `error[E0425]: cannot find function check_addrs in this scope` (x5),
  `error[E0425]: cannot find function check_url in this scope` (x5).
- **Task 4:** with `extract` stubbed: `cargo test html` → 10 failed, 2 passed.
- **Task 5:** skeleton with `todo!()` bodies: `test result: FAILED. 1 passed; 30 failed; 0 ignored; 0 measured; 119 filtered out`.
- **Task 6:** `error[E0432]: unresolved import backend::preview::Previewer`,
  `error[E0560]: struct AppState has no field named previews`; then `test result: FAILED. 6 passed; 13 failed`.
- **Task 7:** tsc: `Property 'preview' does not exist` in `ChatPreview(.test).tsx`.
- **`::/8`:** `::1:0:0:0 should not be public`; `test result: FAILED. 0 passed; 1 failed`.
- **CSS follow-up:** `AssertionError: expected [ { prop: 'color', …(1) }, …(6) ] to deep equally contain { prop: '-webkit-line-clamp', …(1) }`.
- **The final fix round kept no RED output** (its report has none; user, 2026-11-12).

## Installer

- **For M1:** built from `main` `8d0b49a`: `Nightjar_0.1.0_x64-setup.exe`, 2,070,072 bytes, sha256
  `fbbc072f836d99e34d7a708929316b9dbe8c9ae3deed79d66f92923466bae6a1`, copied to
  `app\src-tauri\target\release\bundle\nsis\` (replacing 4d's, 2,069,829 bytes: +243 bytes). `patio.exe` 5,369,344
  bytes (4d: 5,368,832). The app's growth is the card and its CSS; the fetching is all on the server.
- Built in the session's `CARGO_TARGET_DIR` (`target-app`) with the retry script; App Control blocked nothing this
  time (one run).

## Live check with real fetches (Step 2, test stack, 2026-11-12)

Headless Edge clients (`ui-shots.ps1 -Start -Clients 2`), A = `e2e-admin`, B = `e2e-member`. The definitive backend
was stopped and the branch backend (`d1d6944`) ran on `config.e2e.local.toml` from the session's `CARGO_TARGET_DIR`.
Real fetches from the home PC, only to the pages the user approved. Script: scratchpad `live-check-4e.mjs`.

- **The card:** B sent `https://en.wikipedia.org/wiki/Nightjar` from the composer; A saw the card in 430 ms with the
  site, the title and the image (`1280x1390`, `object-fit: cover`). Wikipedia publishes no description (`og:title`,
  `og:image`, `og:type` only), so the plan's "all four fields" was wrong, not the card.
- **The author's own card:** B saw it, and still did 3 s later.
- **Shapes:** `https://example.com` → title only, no thumbnail; `https://www.rfc-editor.org/rfc/rfc9110.txt` → no card
  (`not_html`).
- **Scrolling:** A scrolled up while a card arrived: the row A saw stayed at 155.47 px (before and after). A at the
  end stayed at the end.
- **24 h reuse:** the same article sent again got its card.
- **Edits:** the link edited away → the card went away on A; another link edited in → the new card.
- **Refusals** (no card; the log has the host and the code only):
  ```
  link preview failed: message 483, host www.rfc-editor.org, reason not_html
  link preview failed: message 486, host 127.0.0.1, reason refused_port
  link preview failed: message 487, host localhost, reason refused_address
  link preview failed: message 488, host 100.100.100.100, reason refused_address
  link preview failed: message 489, host 127.0.0.1.nip.io, reason refused_address
  ```
  `127.0.0.1.nip.io` went through the `GuardedResolver` with real DNS.
- **The narrowest panel:** B shared, A watched and opened `#avisos` in the side panel (340 px): card 262 px, text
  column 94 px, thumbnail 128 px, nothing overflows (before the title clamp).

## Windowed click (Step 3, 2026-11-12)

`share-clients.ps1 -App tauri` with `NIGHTJAR_OPEN_URL_DRY_RUN=1` (its own WebView2 profile), Edge B with a temporary
profile, the test stack, the app at `8d0b49a`. No game or anti-cheat was open (checked right before).
- A mouse event sent into the page through CDP (no OS input) on the card →
  `open_url (dry run): https://en.wikipedia.org/wiki/Nightjar`, the posted link.
- Minimized through the app's window API → the thumbnail box stays and no preview `<img>` is left; back → the image
  again.
- The CSS follow-up live: without a thumbnail the text is 434 of 460 px (the card less its padding); the title has
  `-webkit-line-clamp: 2`.

## M1 with the group (user, 2026-11-12)

Installer from `main` `8d0b49a` (sha256 `fbbc072f…bae6a1`). The user reported "tudo ok" for the M1 list:
- a link from a friend gets its card on both PCs;
- a click opens the browser;
- a link to a site that blocks bots shows no card and nothing breaks.

## Deploy (Step 5, 2026-11-12)

- The stack stopped (`deploy\stop-local.ps1`), then the backup `backend\data\main\app.db.2026-11-12-before-0006` (with
  `-wal`, 0 bytes, and `-shm`): 86,016 bytes, sha256
  `788AD33F496E21C34FEB238B07EAA72CB87D87444444C85C564D77F13491A2D7`, equal to `app.db`.
- `main`'s backend built into `backend\target\debug` (after the stop: the running backend locks the binary, as in 4d);
  `deploy\start-local.ps1`: `/health` ok locally and on the tailnet, LiveKit `OK`; `_sqlx_migrations` 1–6, all
  successful (`6 link previews`); the table `link_previews` is there.
- The checks never touched the definitive `app.db` (the reviewer session checked (Auxiliar, relayed by the user):
  the same 6 messages before and after).

## For the user's review (at use)

- **Provisional string:** "Abrir {título} no navegador" (the card's `aria-label`; the site, then the URL, when there
  is no title).

## Known items and deferred minors

- **Thumbnail memory:** a card's image can be up to 16 MP and the server does not shrink it (the box is 128 × 72).
  Memory with many cards on screen was not measured (user, 2026-11-12).
- **The home server now fetches the links people post**, from the home IP, as `Nightjar-LinkPreview/0.1`.
- **The home's own public IP is public to the guard:** a link to the WAN address (or a name that resolves to it) is
  fetched, and a router with hairpin NAT may answer with its own page or a forwarded service. Only ports 80/443.
- **A preview's `message_updated` can, in a tiny window, go out after a newer edit's** (store commit → edit commit →
  edit send → store send): the database is right, the live view is stale until a reload. The same race as two edits.
- **An empty `og:title` or `og:description` blocks the fallback** to `<title>` / `meta description`.
- **`\p{L}` in the link rule:** Rust uses `is_alphabetic || is_numeric`, which differs from JS `\p{L}\p{N}` for a few
  marks and symbols (Devanagari vowel signs, circled letters) before a prefix or at a host start.
- **A message deleted before the reply to its send arrives** can reappear until a reload (a narrow race in
  `confirm`, older than 4e).
- **A site's IDN shows as punycode** in the card's site line.
- **Deferred minors** (ledger): `Previewer::idle()` is a public test helper; `local_test` admits public addresses (a
  future test body with a public link would reach the internet); `&#+65;` decodes; `<!-->` swallows to the next `-->`;
  a 4th redirect without `Location` is `status`, not `too_many_redirects`; a timing-based HTML cut test; duplicate
  contrast rows; `ChatPreview.test.tsx` pins span order.
