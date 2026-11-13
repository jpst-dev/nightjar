# Online presence — results

Plan: `docs/plans/2026-11-13-plan-presence.md`. Spec: "Online presence (user-approved 2026-11-13)" in
`docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`. Branch `feature/presence` (worktree
`.claude/worktrees/presence`), from `main` at the plan commit `36c0132`. Backend (migration `0007`) and app.

## What was built
| Commit | What |
|---|---|
| `36c0132` | plan |
| `e4fa23d` | backend: the `online` registry (connections per user, idle per connection, chosen status) and the API types (`UserStatus`, `PresenceState`, `UserPresence`, `presence_updated`, client message `idle`) |
| `dd476b2` | backend: online presence over the WebSocket (register after hello, unregister on every exit, `hello_ok.status` / `hello_ok.presence`, `idle` frames); migration `0007` (`users.status`) |
| `665f5a9` | backend: `POST /api/me/status` (`ApiJson`), `status_updated` only to the person's own connections |
| `ee0a2f4` | app: `ServerState.online`, `myStatus`, `setIdle` on the events connection, the status call |
| `cba2845` | app + Tauri: automatic away from input idle (`GetLastInputInfo`, 10 min, never in a call); no toasts while "Não perturbe" |
| `b0239db` | fix: the idle reporter is created in an effect, so StrictMode restarts it |
| `0f3aba9` | app: `--away` token and the status marks on avatars |
| `d6a1b42` | fix: mark rules scoped under `.avatar` (Perch's `.st` text untouched); marks match the approved shapes |
| `00b4b03` | app: people column model (`people-model.ts`) and `PeoplePanel` |
| `e23fb87` | app: column placement (`people-place.ts`) and the "Pessoas" toggle |
| `7379ee9` | fix: the column in the split moves the share rail under the video; focus goes to the head toggle after the chat panel closes |
| `119c69c` | app: status menu in the own-user bar |

Process: subagent-driven; every task had a spec + quality review (all approved; Tasks 5, 6 and 8 after one fix
round each). The whole-branch review is still to come.

## Notes per task (for the final review)
- **Task 2 has no captured RED run**: its tests were written after part of the code; the reviewer judged them real.
- Task 2: my own `presence_updated` also reaches me right after `hello_ok` (the spec calls the duplicate harmless);
  the test helper `ws_try_next` skips `presence_updated`, `ws_try_next_raw` returns it.
- Task 5: the Rust input-idle command was not run live by any agent (no app window started); see "Not verified".
- **Task 8: switching straight from one watched share to another keeps the column open** (it does not "start
  closed" for the second share). Deferred.
- Task 9: `Sidebar.me.chosen` (the menu's check follows my chosen status, the bar shows the shown state, which may be
  the automatic away) and a self-drawn `check` icon (no Feather icon) were accepted in review.

## Checks (2026-11-13, at `119c69c`)
Rust through the main checkout's target dirs (constraints): backend `CARGO_TARGET_DIR=...\backend\target\agent`,
Tauri `...\app\src-tauri\target`.
- Backend `cargo test`: every binary `ok`, **378 passed; 0 failed** (lib `164 passed`, `tests\online.rs` `11 passed`,
  `ws.rs` `10`, `ws_sessions.rs` `3`, `migrations.rs` `9`, `api_types.rs` `7`, …).
- Backend `cargo clippy --all-targets -- -D warnings`: clean (exit 0); `cargo fmt --check`: exit 0.
- Tauri `cargo test`: `test result: ok. 112 passed; 0 failed`; `cargo clippy --all-targets -- -D warnings`: clean;
  `cargo fmt --check`: exit 0.
- App `npm run check`: `Test Files  81 passed (81)`, `Tests  1247 passed (1247)` (call sounds merged at 75 / 1178).
- App `npm run build`: `✓ built in 263ms` (only the old chunk-size warning).
- Contrast gate (`node design/tools/contrast.mjs --css app/src/theme/tokens.css`): exit 0; new rows
  `ok 9.73 (min 3) away on panel`, `ok 19.2 (min 14.8) dist away x speak`, `ok 24.4 (min 14.8) dist away x danger`.

## Test stack on a copy of the test database
The main checkout's `data/e2e` is also used by another session with `main`'s backend, and sqlx refuses a database
with a migration it does not know, so this branch's backend ran only on a copy (controller's ruling):
- Copy: `.claude/worktrees/presence/backend/data/e2e-presence/` (`app.db` by `VACUUM INTO` from `data/e2e/app.db`,
  read-only source, plus a copy of `uploads/`), config `.claude/worktrees/presence/backend/config.e2e-presence.local.toml`
  (the test config with `data_dir = "./data/e2e-presence"` and `[uploads] dir = "./data/e2e-presence/uploads"`).
  Both git-ignored, not committed.
- Before starting: the test stack was up for another session's check (03:29), so nothing was stopped; at 03:46 that
  session put the definitive stack back. Rooms checked (0 rooms, 0 participants, no connection to 3100), then only the
  definitive backend was stopped (03:47:22); LiveKit (started by `deploy\start-local.ps1`, pid 22804) kept running.
- Branch backend (`backend\target\agent\debug\backend.exe`, built from the worktree) started with no window
  (`Start-Process -WindowStyle Hidden`, logs redirected) on the copied config at 03:47:24.
- **Migration `0007` on the copy:** `_sqlx_migrations` lists `7 user status success=1`; `users` has
  `status='online'`. `data/e2e` and `data/main` stay at `6 link previews`.
- `backend/scripts/e2e.ps1 -Password <e2e password>` against it: **PASS** (exit 0; channel 1 "E2E voice", room
  `voice-1`, a voice token for e2e-admin and e2e-member).
- `POST /api/me/status` (e2e-third): `{"status":"bogus"}` → `400 {"code":"invalid_body"}`, `{"nope":1}` → `400
  {"code":"invalid_body"}`, `{"status":"away"}` → `204`, `{"status":"online"}` → `204`.
- Backend log: no WARN/ERROR/panic during the run.

## Headless visual check
`app/scripts/ui-shots.ps1 -Start -Clients 2 -Size 960x600`, then again with `-Size 1280x800` (headless Edge on vite,
temporary profiles with `--disable-sync --disable-features=msImplicitSignin`, fake mic/camera/screen, sounds dry run).
A = e2e-admin (CDP 9231), B = e2e-member (9232), logged in by the REST login and `session.v1`. Page scripts only
(CDP `Runtime.evaluate` and `Input.dispatchMouseEvent` inside the headless pages); nothing reached the OS, no window
opened. Statuses were set through B's own menu.

Screenshots (not committed, like the neighbouring results files): `.claude/worktrees/presence/.superpowers/sdd/2026-11-13-plan-presence/shots/`
(git-ignored; they go away with the worktree).

| File | Shows | Judgement |
|---|---|---|
| `01-a-out-of-call-column.png` (960) | out of a call, column open: "Online — 2" (e2e-admin, e2e-member, green dots), "Offline — 2" (cri, e2e-third: dimmed, hollow rings) | matches mockup B; **but** the home's room rows collapse "ninguém" to 0 px under "Entrar" (see Findings 2) |
| `02-a-status-menu-open.png` (960) | the status menu: Disponível, Ausente "entra sozinho após 10 min parado", Não perturbe "sem avisos do Windows", Invisível "aparece offline para os outros", marks per item | items and marks right; **the menu is cut 35 px by the sidebar** (Findings 1) |
| `03-a-sees-b-away.png`, `03b-b-own-bar-away.png` (960) | A sees B in Online with the amber crescent and "Ausente"; B's bar "Ausente" with the crescent | as spec |
| `04-a-sees-b-dnd.png` (960) | B with the red dot and bar, "Não perturbe" | as spec |
| `05-a-sees-b-invisible.png`, `05b-b-own-view-invisible.png` (960) | A: B in Offline (dimmed, no second line), "Online — 1"; B: itself in Offline with "Invisível", bar "Invisível" | as spec |
| `06-a-in-call-perch-column.png` (960) | in a call on the perch with the column: "Pessoas" before the chat button, rows "na E2E voice", bar "Em E2E voice" | as mockup "1."; the dock's "Microfone" shows as "Mic…" at this width |
| `07-a-in-call-chat-open-column-960.png`, `07z-band-zoom.png` (crop ×2) | in a call with the room chat open and the column open | **the band does not fit** (Findings 0) |
| `08-a-in-call-chat-open-column-closed-960.png` (960) | same with the column closed | band fits (674 px, no overflow) |
| `09-a-perch-b-sharing.png` (960) | B shares (fake screen); A's perch with "Assistir" | — |
| `10-a-watching-column-closed.png` (960) | A watches: the column starts closed (saved choice open) | as spec |
| `11-a-watching-column-over-video.png` (960) | column opened while watching: `people-col in-split`, over the right of the video (video 654 px < 560 + column), top 85 px (below the strip) | as mockup "2." |
| `12-a-watching-chat-opened-column-closed.png` (960) | the chat panel opened: the column closed | as spec |
| `13-a-watching-column-reopened-chat-closed.png` (960) | the column reopened: the chat panel closed; focus on "Esconder pessoas" | as spec |
| `14-a-after-watching-column-back.png` (960) | after "Parar de assistir" (column closed during the share): back to the saved choice, open; `peopleOpen` stayed `true` throughout | as spec |
| `15-a-1280-out-of-call-column.png` (1280) | out of a call with the column | fits, rows complete |
| `16-b-1280-status-menu-open.png`, `16z-status-menu-zoom.png` | the status menu at 1280 | **same 35 px cut**: the check of the chosen item and the end of "parado" are hidden |
| `17-a-1280-in-call-perch-column.png` (1280) | perch with the column | as spec |
| `18-a-1280-in-call-chat-open-column.png` (1280) | band + chat + column | band fits (764 px, no overflow) |
| `19-a-1280-watching-column-beside.png` (1280) | watching with the column open: beside (video 744 px ≥ 560), share rail under the video | as spec |
| `20-a-1280-b-invisible-in-call.png`, `20b-b-1280-own-invisible-in-call.png` | B invisible while in the call and sharing: A sees B in Offline with no "na E2E voice" (the sidebar room still lists B); B's bar "Em E2E voice", B's own row "Invisível" | as spec |

Also checked: full screen while watching hides the column (`fullscreenElement` set, no `.people-col`); leaving full
screen brings it back. Approved mockups rendered for comparison (scratch only): `presence-layout.html`,
`presence-in-call.html`.

## Findings for the user
0. **960 × 600, in a call with the room chat open and the column open: the call band does not fit** (spec: "if
   the band does not fit, that goes to the user before any new layout rule"). No layout was changed. Measured from
   the DOM (`07-…-960.png`): the stage (and band) is 444 px (padding 16 / 8, gap 18); the controls (`band-ctl`: mic,
   audio, share, "Sair" icon-only, separator, "Pessoas", chat = 281 px) end at x 726.3 while the band ends at 720,
   so the **chat button sticks out 6.3 px past the band** (14.3 px past its padding; `scrollWidth` 450 vs 444); the
   room name and "2 na chamada" are squeezed from 74 px to **0 px** and drawn over the roost (28 px, one avatar
   cut). For name + one avatar + "Conectado" + the controls the band needs about 532 px: **about 88 px short**.
   With the column closed (`08-…`) or at 1280 (`18-…`) it fits.
1. **The status menu is cut by the sidebar at every size**: the menu is 239 px wide from x 62 (right edge 301), and
   `aside.side` has `overflow: hidden` with its right edge at 266, so 35 px are hidden: **the check on the chosen
   status is not visible** (`aria-checked` is right) and "entra sozinho após 10 min parado" loses its end
   (`02-…`, `16z-…`). Spec: "the current one is checked".
2. At 960 with the column open, the out-of-call screen's room rows (`home-room`, 188 px) give the name 120 px and
   "Entrar" 58 px, and **"ninguém" gets 0 px** (needs 51) and shows as "ni" under the button (`01-…`). The approved
   mockup shows "ninguém" in full there.
3. Minor: at 960 with the column, the perch dock shows "Mic…" for "Microfone" (`06-…`).

## Not verified (M1)
- The live Rust input-idle command (`GetLastInputInfo`) and the real automatic away after 10 min: no app window was
  started (headless Edge has no Tauri; the idle reporter does not run there).
- Gamepad (XInput) input is not seen by `GetLastInputInfo`: outside a call, a controller-only player goes away after
  10 min (spec's known limitation).
- "Não perturbe" suppressing real Windows toasts (only the tested `shouldNotify` rule; no toast by agents).
- Two PCs of the same person (idle per connection; `status_updated` to the second PC) beyond the backend tests.
- WebView2 rendering (headless Edge 157 here), a detached share (PiP) with the column, and the watched-share overlay
  in the installed app with the group (it was produced headless here: `11-…`, `19-…`).
- Switching straight from one watched share to another (Task 8 known item above).

## Deferred minors (for the final review / known items)
- Task 1: (m1) `set_idle` on an unknown user/connection creates an empty entry (`online.rs` ~420/453); (m2)
  `no_event_ever_carries_invisible` is trivially true; (m3) `SetStatusRequest` lacks `PartialEq`/`Eq`.
- Task 2: (m4) `tests/common/ws.rs` `ws_expect_close_within` skips frames whose raw text contains
  "presence_updated" (parse like `ws_try_next`); (m5) module doc vague; (m6) `idle` frames not rate-limited.
- Task 3: (m7) two concurrent POSTs from one user can leave the DB and the registry disagreeing until a reconnect
  (`status.rs` ~68–78; plan sequence); (m8) no test that a same-status POST still sends `status_updated` and no
  `presence_updated`.
- Task 4: (m9) no test that an "offline" entry in `hello_ok.presence` is skipped; (m10) no test that `setIdle` after
  `close()` sends nothing.
- Task 5: `GetLastInputInfo` always failing → idle grows from app start (`input_idle.rs` 78–94; should be "unknown");
  `IdleState::start()?` makes the app fail to start if the thread cannot spawn (`lib.rs`); reporter test gaps (stop()
  then no onIdle; `setInCall(false)` then idle again; a rejected poll keeps polling); gamepad input (above); a reporter
  stopped after reporting idle leaves the server "away" until the next change (dev StrictMode only).
- Task 6: the mark is 10 px at every avatar size (mockup 12 px on md; the 84 px perch avatar may need more); the cut
  colour repeated 3× in the ring rule; the `.st` guard checks only column-0 selector lines.
- Task 7: no test for my own online entry being "offline"; `roomOf` keeps the last room if a user is in two maps;
  the sr-only state label sits after the second line ("Ana, na Geral, Ausente"); hand-appended CSS has LF endings in
  a CRLF-normalised file (normalise before merge).
- Task 8: the toggle's closed state (`--raised` + inset line) looks like the mockup's open state, and open = hover
  fill gives no hover feedback; `peopleColumn` still computed on the admin page; redundant `.stage-head .people-toggle`
  selectors and a doc comment that says "stage's top-right corner" only; switching between watched shares keeps the
  column open; no Shell-level wiring test (no save while watching; dismiss only when layout is "panel"); the
  `ChatBand.test` `cssRule` helper now matches selector-list members; the focus effect is untested.
- Task 9: `MenuButton` with `content` has the accessible name "jp Ausente" ("Mudar status" only in `title`); Shell's
  location/status/chosen branching untested; a weak `not.toContain("Mudar status</button>")` assertion and
  `me.chosen` placeholder "online" while the status is null.
- Task 10 (this check): Findings 0–3 above.

## Stack at the end
The branch backend was stopped at 03:54:13. The definitive stack is running: LiveKit pid 22804 (started earlier by
`deploy\start-local.ps1` from the main checkout, never stopped) and the main checkout's
`backend\target\debug\backend.exe --config backend\config.local.toml` (pid 18960, from 03:54:15), started the way
`start-local.ps1` starts the backend but with no window (`Start-Process -WindowStyle Hidden`, logs in
`%TEMP%\nightjar-stack-logs\backend-20261113-035414.*.log`), so no window could take the focus. `/api/setup` 200,
0 rooms in use. `data/main` has no `0007` (last migration `6 link previews`). `tailscale serve` untouched.

## Re-check after Tasks 8b and 9 fix (2026-11-13)
At `6c2f526`. The user's decision after Findings 0 and 2 (2026-11-13): **below 1096 px (`@media (max-width: 1095px)`)
the shell-level people column opens over the right side of the stage** (fixed, 220 px, from 152 px below the window
top: strip 32 + band 60 + gap 10 + title row 42 + 8), and the stage keeps its full width; at 1096 px and wider it stays
beside. Task 9 fix round 1 anchored the status menu to the whole own-user bar (Finding 1).

Same procedure as the first check: `ui-shots.ps1 -Start -Clients 2 -Size 960x600` (vite from this worktree), A =
e2e-admin (9231), B = e2e-member (9232), REST login + `session.v1`, page-only CDP (element clicks and
`Runtime.evaluate`); 1095×700, 1096×700 and 1280×800 by `Browser.setWindowBounds` on the headless window (page size
checked with `innerWidth`/`innerHeight` each time). Both in "E2E voice" for the call shots; both left the call before
`-Stop`. Shots in `.superpowers/sdd/2026-11-13-plan-presence/shots/` (`r…`), each one Read; rects from the DOM
(`getBoundingClientRect`, `elementFromPoint` at the element's centre).

| File | Shows | Judgement |
|---|---|---|
| `r01-a-960-out-of-call-column-over.png` | out of a call, column open: `position: fixed`, x 730–950, top 152; stage 674 px (full) | **pass**: room rows whole ("ninguém" 220 px, "Entrar" 58, row ends at 722, 8 px left of the column); toggle at 902–942 / 34–74 clickable. The head ends at 80, so a 72 px empty band of sky sits between the toggle and the column: reads as a detached panel, acceptable. The home logo (742–922 / 243–423) is fully under the column |
| `r02-a-960-in-call-chat-open-column.png` | my call, my chat open, column open | **pass**: band 674 px, `scrollWidth` 674 = `clientWidth`; "E2E voice" + "2 na chamada" 74 px, roost 110 (both avatars), controls 661–942 inside the band; column starts at 152, below the band (ends at 95); chat button 902–942 and "Esconder pessoas" 858–898 hit themselves. The composer (292–934) has its right 204 px under the column (no button there; "Enviar imagem" is at the left); the link-preview card and the mention row run under it |
| `r03-a-960-in-call-other-room-chat-column.png`, `r03b-a-960-in-call-text-channel-column.png`, crop `r03z-x-zoom.png` | in my call, viewing the TESTE room chat / `#geral` (stage under the band), column open | **FAIL**: the chat title row's X ("Fechar") is **partly under the column**: title row 127–169, X 902–942 × 129–169, column top 152, so the X's lower 17 px are covered; the drawn "×" is clipped at its bottom edge (crop). At x 922, y 150 hits the X; y 152–168 hit the column. Cause in the numbers: the band is 63 px tall, not 60 (min-height 60; content: roost 47 + padding 8/8), and the title row has `margin-top: 22px` (it carries the `stage` class) on top of the band's 10 px margin, so the row ends at 169, not 144. The Task 8b test sums `.chat-band` min-height, margin-bottom, `.chat-title` padding-top and `.chat-title-x` height, and misses both. Not fixed here |
| `r04a-a-1095-in-call-chat-open-column.png` (1095×700) | my call, my chat open, column open | **pass (over)**: column fixed, 865–1085, top 152; band 809 px, no overflow, "Sair" with its label |
| `r04b-a-1096-in-call-chat-open-column.png` (1096×700), crop `r04bz-1096-band-zoom.png` | same at 1096 | **pass (beside)**: column `static` 866–1086 from the top (32); stage 580; band 580, `scrollWidth` 580 = `clientWidth`, controls 567–848 inside. Minor: the band is about 18 px short with two people: the `band-where` box is 57.7 px (its 74 px text overflows into the gap) and the roost 92 of 110 px (`overflow: hidden`), so the second avatar's ring is cut on the right (crop) |
| `r05-a-1280-in-call-chat-open-column.png` (1280×800) | band + chat + column | **pass**: beside, identical to `18-…` (stage 764, band 764 with no overflow, column 1050–1270) |
| `r06-a-960-status-menu-open.png` (960, out of a call) | the status menu | **pass**: menu x 16–260 inside the sidebar (10–266), y 298–518; four items, hints on one line; the check on "Disponível" at 215–243 hits itself |
| `r06b-a-1280-status-menu-open.png` (1280, in a call) | the status menu | **pass**: same geometry (16–260, y 498–718), check on "Disponível" visible |
| `r06c-a-1280-status-menu-away-checked.png`, crop `r06cz-menu-zoom.png` | "Ausente" chosen, menu reopened | **pass**: the check on "Ausente" (215–243); its hint wraps to two lines ("…10 min / parado"); status set back to "Disponível" after |
| `r-dock-a-960-perch-column-open.png` (960) | my call on the perch (no chat), column open | **FAIL**: the overlay column covers the dock. Dock 376.3–849.8 × 526–580; column 730–950 × 152–590. Microfone 382.3–503.6 visible; Áudio 507.6–602.4 visible; **Compartilhar 606.4–745 partly covered** (15 px under; its centre still hits it); **"Sair" (Sair da chamada) 762–843.8 fully covered** (its centre hits the column). The perch's second avatar also runs under the column |
| `r-dock-a-1095-perch-column-open.png` (1095×700) | same at 1095 | **FAIL**: dock 443.8–917.3 × 626–680, column 865–1085 × 152–690. Microfone, Áudio, Compartilhar (673.9–812.5) visible; **"Sair" 829.5–911.3 partly covered (46 of 82 px), its centre hits the column** |
| `r-dock-a-1096-perch-column-beside.png` (1096×700) | same at 1096 (reference) | pass: column beside, stage 580, dock 329.3–802.8, all four buttons visible and hit themselves |

### Known failures, pending a fix
1. **The narrow overlay column covers the perch dock** (Task 8b regression, found by the final review, confirmed
   here): at 960 "Sair" is fully covered and "Compartilhar" partly; at 1095 "Sair" is mostly covered and not
   clickable at its centre. The column runs down to 10 px from the bottom and the dock is centred on the full stage.
2. **The stage-under-band chat title's X is 17 px under the column** (960 here; any width below 1096 with the band):
   the 152 px offset assumes a 60 px band and no margin above the title row; the real row ends at 169.

### Known items (from the Task 8b review), still true
- Below 1096 px with the column open, the message action bar (Editar/Apagar, right end of the focused row) and the
  composer's right end sit under the column (composer: 204 of 642 px at 960).
- The out-of-call home logo is mostly covered (here fully: 742–922 under 730–950 at 960).
- Minor (new): at 1096 with two people in the call the band's roost is cut by about 18 px.

### Stack
- 04:18:32 check: definitive stack, main's `backend\target\debug\backend.exe --config ...\backend\config.local.toml`
  pid 27696 (from `deploy\start-local.ps1`, 04:12:20) on 3100, LiveKit pid 29040 on 7880; no connection to 3100.
- Branch backend rebuilt (`cargo build` with `CARGO_TARGET_DIR=...\backend\target\agent`: already up to date, binary
  from 03:38:06). 04:19:13 stopped pid 27696 only; 04:19:14 started the branch backend (pid 11676, hidden, logs
  redirected) on `config.e2e-presence.local.toml` (copy `data/e2e-presence`, at `7 user status`); `/api/setup` 200.
  LiveKit untouched. Backend log: no WARN/ERROR/panic.
- 04:23:32 clients and vite stopped (`ui-shots.ps1 -Stop`, profiles removed). 04:23:40 stopped the branch backend;
  04:23:41 started main's `backend\target\debug\backend.exe --config ...\backend\config.local.toml` (pid 20320,
  working dir the main checkout, `Start-Process -WindowStyle Hidden`, logs
  `%TEMP%\nightjar-stack-logs\backend-20261113-042341.*.log`): `/health` 200, `/api/setup` 200, LiveKit pid 29040
  still on 7880. `data/main` and `data/e2e` last migration `6 link previews`. `tailscale serve` untouched; no window
  opened, no OS input.

## Re-check after the final fix wave (2026-11-13)
At `586d9a2`. The fix wave (`fa76a86`, `586d9a2`): below 1096 px the dock reserves the overlay column
(`.shell.with-people .dock { margin-right: 230px; max-width: calc(100% - 230px) }`), and the overlay's top is
32 + band 63 + gap 10 + title margin 22 + title row 42 + 8 = **177 px**; plus the Feather credit, the toggle's constant
`aria-label`, one `.me-bar` block, and `status_updated` sent under the online registry lock (backend).

Same procedure as the re-check above (`ui-shots.ps1 -Start -Clients 2 -Size 960x600`, A = e2e-admin on 9231,
B = e2e-member on 9232, REST login + `session.v1`, page-only CDP, other sizes by `Browser.setWindowBounds` with the
page size checked). Shots `f…` in `.superpowers/sdd/2026-11-13-plan-presence/shots/`, each one Read.

| File | Shows | Judgement |
|---|---|---|
| `f01-a-960-perch-column-open.png` | my call on the perch, column open | **pass**: dock 276–720 × 526–580 (444 px), column 730–950 × 177–590. Microfone 282–373.8 ("Mic…", accepted), Áudio 377.8–472.6, Compartilhar 476.6–615.2, Sair 632.2–714: all visible and hit themselves, 16 px clear of the column. Exactly the fix wave's geometry. The perch's second avatar still runs partly under the column (overlay trade-off) |
| `f02-a-1095-perch-column-open.png` (1095×700) | same at 1095 | **pass**: dock 328.8–802.3 (473.5, every label whole), column 865–1085 from 177; Sair ends at 796.3, 68.7 px clear; all four hit themselves |
| `f03-a-960-in-call-other-room-chat-column.png` | in my call, viewing the "E2E voice 2" room chat, column open | **pass**: band 32–95 (63 px), title row 127–169, X 902–942 × 129–169 visible and hits itself, column top 177: **8 px gap** |
| `f03b-a-960-in-call-text-channel-column.png` | same, viewing `#geral` | **pass**: same numbers (X 129–169, column 177, X hits itself) |
| `f04-a-960-out-of-call-column-over.png` | out of a call, column open | **pass**: column 730–950 from 177 (413 px tall); head ends at 80, so a 97 px gap (acceptable, known item d); room rows whole ("ninguém" 220, "Entrar" 58, rows end at 722); toggle 902–942 / 34–74 hits itself; home logo under the column (known) |
| `f05-a-960-in-call-chat-open-column.png` | my call, my chat open, column open | **pass**, unchanged from `r02`: band 674 with `scrollWidth` = `clientWidth`, `band-where` 74, roost 110 (both avatars), all six band buttons visible and hit themselves; band ends at 95, column from 177 |
| `f06a-a-1096-in-call-chat-open-column-beside.png` (1096×700) | same at 1096, column beside | as expected, unchanged: column `static` 866–1086; band 580, no overflow; `band-where` 57.7 (text 74), roost 92 of 110, second avatar's ring clipped (known item c) |
| `f06b-a-1280-in-call-chat-open-column.png` (1280×800) | same at 1280 | **pass**, unchanged: band 764, `band-where` 74, roost 110, column 1050–1270 |
| `f07-a-960-watching-share-column-split.png`, `f07b-…` | watching B's (fake) screen at 960; column closed on "Assistir" (spec: starts closed while watching), then opened | **pass**: shell without `with-people`, so the dock keeps its full centring (376.3–849.8, all four labels whole); the column is `in-split` (absolute) 720–940 × 84.8–510 and ends 16 px above the dock (526); every dock button visible and hits itself |

### Checks at `586d9a2`
- From the fix wave report (final tree, before its commits):
  - backend `cargo fmt --check`, `cargo test` 378 passed / 0 failed, `cargo clippy --all-targets -D warnings`: exit 0;
  - Tauri `cargo fmt --check`, `cargo test` 112 passed / 0 failed, clippy: exit 0;
  - app `npm run check` 81 files / 1264 tests passed, `npm run build` exit 0 (usual >500 kB chunk warning);
  - contrast gate `node design/tools/contrast.mjs --css app/src/theme/tokens.css` exit 0.
- Re-run here at HEAD `586d9a2`: `npm run check` (app): Test Files 81 passed (81), Tests 1264 passed (1264), exit 0.

### Known items
- (a) Below 1096 px with the column open, the message action bar (Editar/Apagar), the composer's right end and the
  home logo sit under the column (the user's trade-off).
- (b) A stage banner (error/notice) above the under-band chat title row pushes the row down by its height, so its X
  can still go under the column (rare; the toggle closes the column).
- (c) At 1096 px with the column beside, the call band's roost is ~34 px short and the second avatar is clipped
  (fix = hide the "Conectado" text: a design call for the user).
  **Fixed after the merge (user, 2026-11-13: "podemos mudar/tirar esse conectado"):** on a band narrower than its
  760 px container query, a plain "Conectado" keeps only its dot; the text stays for screen readers (`role="status"`)
  and as the mark's tooltip. Another tone ("Sem conexão" etc.) keeps its text. Pinned in `ChatBand.test.tsx`
  (`narrow_band_keeps_only_the_dot_while_connected`). Not re-shot headless: checked at M1.
- (d) Out of a call the gap between the head and the column is ~97 px (80 → 177).

### Stack
- 07:27:59 check: definitive stack, main's `backend\target\debug\backend.exe --config ...\backend\config.local.toml`
  pid 20320 on 3100, LiveKit pid 29040 on 7880; no connection to 3100; no headless Edge.
- Branch backend rebuilt for `586d9a2` (`cargo build`, `CARGO_TARGET_DIR=...\backend\target\agent`, 15.6 s, binary
  07:28:19) while main's backend ran.
- 07:28:34 stopped pid 20320 only; 07:28:35 started the branch backend (pid 1436, hidden, logs redirected) on
  `config.e2e-presence.local.toml` (copy `data/e2e-presence`, at `7 user status`); `/api/setup` 200 at 07:28:36.
  LiveKit untouched. Backend log: no WARN/ERROR/panic.
- 07:31:19 both clients left the call; clients and vite stopped (`ui-shots.ps1 -Stop`). One established connection to
  3100 was counted just before the backend stop (as in the previous re-check; most likely a leftover socket of the
  killed clients).
- 07:31:29 stopped the branch backend; 07:31:30 started main's `backend\target\debug\backend.exe --config
  ...\backend\config.local.toml` (pid 41320, working dir the main checkout, `Start-Process -WindowStyle Hidden`, logs
  `%TEMP%\nightjar-stack-logs\backend-20261113-073130.*.log`): `/health` 200, `/api/setup` 200, LiveKit pid 29040
  still on 7880. `data/main` last migration `6 link previews` (no `0007`). Swap length about 3 minutes.
  `tailscale serve` untouched; no window opened, no OS input.
