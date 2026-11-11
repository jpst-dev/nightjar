# Plan 3d — Redesign: results

Plan: `docs/plans/2026-11-10-plan-3d-redesign.md`. Branch `plan-3d/redesign`, from `7a61e22` to `43ffa27` (the final review's fixes), plus the commit of this file. Run by subagents from the ledger in `.superpowers/sdd/2026-11-10-plan-3d-redesign/` (`progress.md`, `rounds.md`, one report per task).

**State of Task 17 at this writing.** The checks, the two measurements on the release exe and the final review (Fable xhigh) are done. **The listener CPU is above the plan's 0.9 % threshold in two of three runs: that number is the user's to judge**, and the roadmap row for 3d stays open until then (see "Decisions left for the user", item 1).

## Mandatory checks (Task 17, Step 2)

Run 2026-11-11 at `219734b`. After the final review's fixes (`43ffa27`): `npm run check` `Test Files 43 passed (43)`, `Tests 671 passed (671)`; `npm run build` `✓ built in 202ms`; `cargo fmt --check` exit 0; `cargo clippy --all-targets -- -D warnings` exit 0; `cargo test` `85 passed; 0 failed`; `contrast.mjs` all rows ok, exit 0.

| Check | Result |
|---|---|
| `app`: `npm run check` | `Test Files 42 passed (42)`, `Tests 667 passed (667)` |
| `app`: `npm run build` | `✓ built in 211ms` (only the usual > 500 kB chunk warning) |
| `app/src-tauri`: `cargo fmt --check` | exit 0, no output |
| `app/src-tauri`: `cargo clippy --all-targets -- -D warnings` | `Finished dev profile`, no warnings, exit 0 |
| `app/src-tauri`: `cargo test` | `test result: ok. 85 passed; 0 failed` |
| `backend` | unchanged on the branch (`git diff --stat main -- backend`: empty); its tests were not run |

### Installer size and the font (from Task 5)

| | Bytes |
|---|---|
| `BricolageGrotesque-600-latin.woff2` | 37,156 |
| Installer before the font (at `be73ddb`) | 1,906,136 |
| Installer after the font | 1,946,124 |
| Growth | 39,988 (limit 204,800) |

### Contrast table

`node design/tools/contrast.mjs --css app/src/theme/tokens.css`, exit 0:

```
== app/src/theme/tokens.css ==
ok   16.41  (min 4.5)  text on bg
ok   15.34  (min 4.5)  text on panel
ok   13.94  (min 4.5)  text on raised
ok    9.03  (min 4.5)  muted on bg
ok    8.44  (min 4.5)  muted on panel
ok    7.67  (min 4.5)  muted on raised
ok    6.03  (min 4.5)  faint on bg
ok    5.63  (min 4.5)  faint on panel
ok    5.12  (min 4.5)  faint on raised
ok   11.31  (min 4.5)  accent-ink on accent
ok    4.55  (min 4.5)  danger on raised
ok    5.17  (min 4.5)  danger-ink on danger
ok   11.39  (min 3)  speak on bg
ok    7.71  (min 3)  live on panel
ok   13.51  (min 3)  accent on bg
ok   13.80  (min 4.5)  text on the sky's lightest point (#211c39)
ok    7.60  (min 4.5)  muted on the sky's lightest point (#211c39)
ok    5.07  (min 4.5)  faint on the sky's lightest point (#211c39)
ok    17.4  (min 14.8)  dist speak x accent
ok    38.3  (min 14.8)  dist speak x danger
ok    14.8  (min 14.8)  dist live x danger
ok    17.0  (min 14.8)  dist accent x live
      10.3  (not checked)  dist accent x text
```

### Idle RAM on the release build

Release exe at `219734b`, test account, not in a call (`measure-idle-ram.ps1 -AttachPid`, client A from `share-clients.ps1 -Start -App exe`, its own WebView2 profile): **samples 22, min 107.8, median 108.2, max 112.1 MB. Limit 150: pass.** 3c's value: median 104.9 MB (104.0–105.5).

### CPU of who listens: above the threshold in two of three runs

Release exe at `219734b`, test accounts, perch visible, B speaking from `speech.wav`, canto running on the other person (4 animations confirmed by page script), `measure-call-load.ps1 -Seconds 30`.

| Run | CPU min / median / max (%) |
|---|---|
| 1, canto on | 0.0 / **1.0** / 2.0 |
| 2, canto on | 0.0 / **0.3** / 2.4 |
| Control, canto off in that test page | 0.0 / 0.3 / 1.7 |
| 3, canto on | 0.6 / **2.0** / 4.1 |
| 3c, for reference | 0.0 / 0.6 / 1.6 |

The plan sends a median above 0.9 % to the user. Runs 1 and 3 are above it; the runs are noisy, and the control and run 2 are equal. Private RAM during these calls: median about 232–241 MB.

The measured state is the visible window. The final review found that the canto kept animating while the window was minimized or in the tray (WebView2 reports `visible`); the rings are no longer rendered in that state (see "Final review").

### Every screen with `-ReducedMotion` (headless)

`ui-shots.ps1 -Start -Clients 2 -Size 1280x800 -ReducedMotion`, test stack (`stack.ps1 -Action Check` exit 0 before the logins), e2e-admin and e2e-member. Page scripts only; nothing reached the OS. For each screen, every element and its `::before` / `::after` were read after the state settled. All 16 PNGs are 1280x800, and `matchMedia("(prefers-reduced-motion: reduce)")` was true on every screen.

| Screen | Longest transition | Longest animation | Animations still running |
|---|---|---|---|
| Login | 0.01 ms | none | 0 |
| Criar conta | 0.01 ms | none | 0 |
| Update required | 0.01 ms | none | 0 |
| Out of a call | 0.01 ms | none | 0 |
| Administração | 0.01 ms | none | 0 |
| Configurações, three sections | 0.01 ms | 0.01 ms (`float-in`) | 0 |
| Perch, both speaking | 0.01 ms | none | 0 |
| Volume popover | 0.01 ms | 0.01 ms (`float-in`) | 0 |
| Share dialog | 0.01 ms | 0.01 ms (`float-in`) | 0 |
| Sharing, own thumbnail | 0.01 ms | none | 0 |
| "Compartilhando" menu | 0.01 ms | 0.01 ms (`float-in`) | 0 |
| Share rail | 0.01 ms | none | 0 |
| Watching, on-video bar | 0.01 ms | none | 0 |
| Estatísticas | 0.01 ms | 0.01 ms (`float-in`) | 0 |

**Canto:** 12 samples over about 1.5 s, all 12 with someone speaking. Every speaking person read the same values in every sample: first ring `display: block`, `animation: none`, opacity 0.3, `matrix(1.3, 0, 0, 1.3, 0, 0)`; second ring `display: none`. With the avatar's own ring that is the spec's still double ring.

The update screen was reached without editing a file: a page script on that headless client changed the `api_version` of the hello, and the real server's rejection brought the screen.

Headless Edge, not WebView2: the Windows option itself is in the M1 guide.

### Final installer

`npm run tauri build -- --bundles nsis` at `43ffa27`, exit 0.

- `app/src-tauri/target/release/bundle/nsis/Nightjar_0.1.0_x64-setup.exe`, **1,952,659 bytes** (1.86 MiB), 2026-11-11 04:47
- **SHA-256: `F787033AF9B15329D649A842116162DE1CD4F2BEF71763DB386EE34906C01647`**
- `patio.exe`: 5,029,888 bytes

The first build at `219734b` (1,952,587 bytes, `6CDDF9EB…59868`) is superseded. The exe of this build ran once, as client A of the harness (see "Final review"); the installer was not run.

## Decisions of the run

- **Approval gate (user, 2026-11-10):** G1–G4 approved, with G4's condition (the sprite's origin and licence recorded in `design/README.md`). Decision 13 stands: Feather's notice ships in the app.
- **Stack swaps (user, 2026-11-10):** only the controller swaps, with one recipe (`stack.ps1`); a process-command-line check before any login; a room check before stopping the stack. Every stop ends a block with the definitive stack back (2026-11-11).
- **At the Task 8 stop (user, 2026-11-11):** `shell.css` through `?raw`; row lines go in Task 14; the additions of Tasks 7, 8 and 9 stay; `.share-card` and `.player.detached` lose the orange border, with an M1 check on "ao vivo" and "Destacado".
- **Overnight (user, 2026-11-11, plan 3d only):** Tasks 13–17 and the final review; no plans 4 and 5, no merge, no push, no new dependency. Input injection stays forbidden. The window-opening rounds of Task 16 ran under this ok, with a guard before each one. The ledger's lines 177–182 record the terms.

## Per task

Test counts are `npm run check` (vitest) at the end of each task, unless noted.

### Task 1 — `design/`: logo sources, icons, generators, contrast (`c69419f`)

- 22 SVG, 8 icons, 22 PNG, the font and the tools copied from the design workspace: 58 pairs compared by SHA-256, 0 differences. `poleiro.mjs` reproduces the SVGs. `contrast.mjs` gained `--css` and the sky rows, and exits 1 on a failed row.
- **Licences compared with upstream** (controller, asked by the user, 2026-11-10): fetched again from the originals and compared with the committed blobs, byte for byte and by SHA-256. Both identical:
  - `design/fonts/OFL.txt`: 4,403 bytes, `4B5A7D8F37F5602621C8A8D7358A6A2E71317E6C231C661E15AEF0275D3E07BA`.
  - `design/licenses/Feather-LICENSE.txt`: 1,082 bytes, `308028E93FCF84972523CDF6E616F73168546B4953895F516D01287F16FE7BEE`.
- Note: the font file keeps the plan's literal name `BricolageGrotesque-36pt-SemiBold.ttf`; the name table says `BricolageGrotesque36pt-SemiBold`, recorded in `design/README.md`.
- 504 tests. No [needs ok] step.

### Task 2 — Headless check script (`a395ae3`)

- `app/scripts/ui-shots.ps1`: headless Edge on vite, one or two clients on CDP 9231 / 9232, temporary profiles, `-ReducedMotion`. A headless page can join a call, share and watch, so the plan's fallback was not needed.
- Fix round: the new profile signed in to the Windows account and sync's notice took 34 px of the page (see "Incident").
- 504 tests. No [needs ok] step.

### Task 3 — App icon and the three-state tray icon (`1b2f2f1`)

- `tray_icon.rs` (state, size for the display scale, 12 bitmaps), `tray.rs` redraws on state change and on `ScaleFactorChanged`. G3 deletions (`icon.icns`, Store and Square logos).
- 504 tests; `cargo test` 85 passed.
- **Step 6 [needs ok]: pending, moved to M1 by the user (2026-11-11).** The real `set_icon` / scale paths have no unit test.

### Task 4 — Tokens, type scale, avatar set (`be73ddb`)

- Palette "Crepúsculo" with `--sky`, `--star`, `--branch`, `--t-*`, `--d-*`, `--font-title`, `color-scheme: dark`. The ochre avatar replaced by violet `#6a4fb0`.
- 556 tests. No [needs ok] step.

### Task 5 — Bundled title font (`c43d893`)

- `BricolageGrotesque-600-latin.woff2` (weight 600, width 100, `opsz` kept, Latin) with `OFL.txt` in `app/public/fonts/`. Numbers in "Mandatory checks". Every glyph of the pt-BR probe strings comes from the font (`CSS.getPlatformFontsForNode`); without the file it falls back to Segoe with no layout change.
- 556 tests. No [needs ok] step. The font was seen only in headless: M1 checks it in the packaged app.

### Sync fix (`5a80f3c`, not a plan task)

See "Incident".

### Task 6 — Icon set, logo, banners (`62d01e4`)

- 13 new icons (10 path data from the review page's sprite, 3 drawn), `Logo` (tile and symbol), `Banner` classes. Feather's notice ships in the app at `licenses/Feather-LICENSE.txt` (decision 13).
- 569 tests. No [needs ok] step.

### Task 7 — Sky and the new sidebar (`f760f97`)

- Sky on `body`, `.stars`, sidebar with hairline and radius, own-user bar.
- Additions beyond the brief, kept by the user: `.people { grid-template-columns: minmax(0, 1fr) }` (a long-name overflow from before) and `.stage { position: relative }`.
- 569 tests. No [needs ok] step.

### Task 8 — Type scale, lines and motion rules (`7e7a550`, then `429e155`)

- `shell-css.test.ts` guards font sizes, the accent as text, motion ≤ 200 ms (canto exempt by name) and borders. Real offenders at RED: 33 font sizes, 4 borders, `.tag.admin`.
- `429e155`, the user's decision: the stylesheet is read through `?raw` with one line in `vite.config.ts`, as `tokens.css` is.
- 578 tests (RED evidence in the task report). No [needs ok] step.

### Task 9 — Out of a call (`ef1e038`)

- `Home` and `home-model`: who is where, with the "nobody" and "no rooms" states.
- **The user's decision (option A, 2026-11-11):** the content shows only with status `online`, one test per status. Consequence: a `CLOSE_RESYNC` blanks the content briefly (M1: does the screen blink on short reconnects).
- During an outage the sidebar still lists the last-known rooms: the decision is about the stage.
- 594 tests. No [needs ok] step.

### Task 10 — The perch, the canto, the call header (`d35eaf4`)

- `Perch`, `perchLayout` (branches, spacing), `stageMeta`. Canto: `@keyframes canto`, only `transform` and `opacity`, 2.6 s, two rings 1.3 s apart.
- **The connection mark stays on the left of the header (user, 2026-11-11):** the spec reserves the top right corner of the stage for the plan-4 chat button.
- Additions kept by the user: gap 28 px between branches, hover tint on the person, `.perch` 16 px block padding.
- 606 tests. No [needs ok] step.

### Task 11 — Dock and the "Compartilhando" menu (`d124c16`)

- One pill bar; `Menu.tsx` with roving focus; `dockShare`. Fix round: a held Enter or Space no longer activates the first item.
- 614 tests. No [needs ok] step.

### Task 12 — Share rail, watching, the on-video bar (`725506f`) and 12b (`048ea57`)

- `.call-area` states (`railed`, `watching`), strip over the same `Perch`, rail 208 px, bar drawn from `playerControls`, CSS tooltip, chip. `shareLayout` and the flat slot list unchanged.
- Task 12: 618 tests.
- **Step 4 [needs ok]: done 2026-11-11** with the user's ok for that run. Process check before: no game, no anti-cheat, Steam with no game. Real WebView2 (`tauri dev`), A = e2e-admin, B = e2e-member sharing. No `SendInput`, nothing on the OS keyboard or mouse: DOM `click()` through CDP, minimize through the Tauri window API. `pick-source.ps1` was not needed (B shares by auto-select).
  - **Destacar:** real picture-in-picture window, `document.pictureInPictureElement` set, "Destacado", frames 521 → 671 still going, "Trazer de volta" OK, `disablePictureInPicture` back to true.
  - **Tela cheia:** `fullscreenElement` = the player, inner size 2560×1440 = the screen, labels Destacar / Estatísticas / Sair da tela cheia / Parar de assistir, exit through the bar OK. The video slows while the fullscreen covers the captured window (occlusion of the target, known from 3b) and resumes after.
  - **Minimize:** `srcObject` null, `videoWidth` 0, frames 0, `visibilityState` visible (WebView2). Restore: `srcObject` back, 1482 wide, frames 61 → 186.
  - **Observation:** Estatísticas in fullscreen opens the dialog outside the fullscreen element, so it is not visible. Same path as before 3d.
  - New Edge profiles had no account after opening (booleans only).
- **12b, the user's decisions at the Task 12 stop (2026-11-11):**
  - **Dock items flat, as the review page**, with a clearly visible hover background and focus ring. **This is an exception to the spec's Lines rule (spec:200, controls keep a 1 px inset line), asked for by the user.** Hover steps measured: live 1.290, off 1.279, Sair 1.246, plain 1.271.
  - Focus returns to the menu button after Estatísticas closes.
  - The volume popover's horizontal position is clamped inside the perch (`popoverShift`). The cut at the bottom at 960×600 stays as it is.
  - Cleanup approved, plus the token **`--screen` `#05060a`** in place of the raw literal on `.player` and `.share-thumb`.
  - The other additions of Tasks 10, 11 and 12 stay.
  - Dock at 960 wide, waiting for the server, longest key name: before 708.77 px in a 674 px stage, Sair cut (right edge 978.77, stage ends at 950); after, dock 674, Sair right edge 944, with "Seta para a esquerda" and an ellipsis in the label.
- 12b: 625 tests.

### CDP key proofs (2026-11-11)

Headless test clients, `Input.dispatchKeyEvent`, which reaches only the page. Allowed by the user for these two checks; both stay in the M1 guide for the real key.

- **Hold Enter on Compartilhando:** the first keyDown opens the menu with focus on Trocar; 20 autoRepeat keyDowns, then keyUp: share still live, menu open, no dialog. **Hold Space:** the same. Control: one non-repeat Enter on Estatísticas opens the panel, so the pipeline does click; closing it returns the focus to Compartilhando.
- **Tab on the on-video bar:** from Configurações, Tab 1–4 land on Destacar, Estatísticas, Tela cheia, Parar de assistir, each `:focus-visible`, 2 px outline, tooltip from `aria-label` at opacity 1, bar opacity 1. Tab 5 leaves the bar and it goes to opacity 0.

### Task 13 — Login and the update screen (`820739c`)

- `Gate` frame (stars, logo, name, tagline, card), `serverLabel`, "Servidor … / Trocar".
- 628 tests. No [needs ok] step.

### Task 14 — Settings groups and restyled controls (`e848d21`)

- Five groups in Voz e áudio, ranges, selects, segmented controls. Row lines replaced by tone (the user's decision). Fix round: section lines of the dialogs removed under the spec's Lines rule.
- 628 tests. No [needs ok] step. The select's open list and the real WebView2 go to M1.

### Task 15 — "Testar microfone" (`1c9ca9c`)

- Records 5 s from the Mic's monitor and plays back, with the published track held silent during playback, not muted. Second output on the gate worklet; no second capture (`getUserMedia` counter 1 → 1 in a call).
- Fix round: playback bounded at `MIC_TEST_MS` + 3000 ms (8 s). A `play()` that never settled: held 8000 ms, then idle with the failed banner; A hears B again 460 ms later. A room switch during playback stops the test 7 ms after the join.
- 667 tests.
- **Step 5 [needs ok]: pending, needs ears** → M1. Also the first real `MediaRecorder`, `setSinkId` and `play()` about 5 s after the click in WebView2.
- The push-to-talk proof was `call.setTalk(false)` through the React fiber: the native hook chain was not covered, and that clip measured 10 dB lower (−31.4 vs −20.6 dB rms), unexplained, with no code coupling found.

### Task 16 — Harness fixes (`219734b`)

- **Step 1:** `-Start` did not give the shell back. Root cause: `Start-Process -Redirect*` makes `cmd /c npm run dev` inherit the caller's stdout, and vite outlives the script. Proof: killing only vite gave EOF 102 ms later. Fix: `cmd` writes the logs.
- **Step 2:** `-Stop` lost a `localStorage` write because client A was killed. Fix: `-Stop` emits `quit-requested` over CDP, waits up to 5 s, and kills only what is left.
- Both [needs ok] steps **done** under the user's overnight ok, guard clear on every round.

| Round | Mode | "Logs:" to return | Read back | Client A | `-Stop` total |
|---|---|---|---|---|---|
| pre-1 (unfixed) | File | never in 300 s | null | killed | 730 ms |
| pre-2 (unfixed) | Inherit | never in 30 s | null (pre-1 lost) | killed | 693 ms |
| diag-vite (unfixed) | Inherit | EOF 102 ms after killing vite | null | killed | 671 ms |
| fix-1 | File | 0 ms | null (previous write was killed) | quit by itself, 6 ms | 844 ms |
| fix-2 | File | 75 ms | `fix-1-File` | quit by itself, 6 ms | 820 ms |
| fix-3 | File | 59 ms | `fix-2-File` | quit by itself, 5 ms | 844 ms |
| fix-4 | Inherit | 58 ms | `fix-3-File` | quit by itself, 6 ms | 770 ms |
| fix-5 | Inherit | 77 ms | `fix-4-Inherit` | quit by itself, 7 ms | 781 ms |
| fix-6 | Inherit | 60 ms | `fix-5-Inherit` | quit by itself, 4 ms | 771 ms |

- **Three rounds in a real interactive console** (controller, Terminal panel): each returned to the shell, whole `-Start` 2.1 s, exit 0, client A quit by itself in 5–6 ms.
- 667 tests.
- Left open by its review: `-App tauri` then `-Stop` leaves 1420 free; quit during a call. Both are in "Pending steps".

## The `[needs ok]` steps

| Step | State |
|---|---|
| Task 3 Step 6 — taskbar icon and three tray states | Pending, in M1 |
| Task 12 Step 4 — Destacar, Tela cheia, minimize in the real app | Done 2026-11-11 |
| Task 15 Step 5 — Testar microfone by ear | Pending, in M1 |
| Task 16 Step 1 — `-Start` gives the shell back | Done 2026-11-11 |
| Task 16 Step 2 — `-Stop` keeps the `localStorage` write | Done 2026-11-11 |
| Task 17 Step 2 — idle RAM on the release build | Done 2026-11-11, pass |
| Task 17 Step 2 — CPU of who listens | Done 2026-11-11, **number goes to the user** |

## Rounds that opened windows (from `rounds.md`)

The process check ran before each one; every verdict was clear. No input was ever injected. "Usual set" = ApplicationFrameHost, brave, claude, explorer, IdleDeck, Notepad, SystemSettings, TextInputHost.

| When (2026-11-11) | What ran | Open at the time | Result |
|---|---|---|---|
| earlier | T12 Step 4, `share-clients.ps1 -Start` (`tauri dev`), user's ok for that run | Usual set + Discord, zapfast; Steam running, no game | Destacar, Tela cheia, minimizing all OK |
| 03:36:09 | Guard dry run (nothing opened) | Usual set | clear |
| 03:42:30 | T16 `-Start -App exe`, pre-1 (File) | Usual set | clear; see the Task 16 table |
| 03:47:32 | T16 `-Start -App exe`, pre-2 (Inherit) | Usual set | clear; see the Task 16 table |
| 03:48:37 | T16 `-Start -App exe`, diag-vite (Inherit) | Usual set | clear; see the Task 16 table |
| 03:49:35 | T16 `-Start -App exe`, fix-1 (File) | Usual set | clear; see the Task 16 table |
| 03:49:40 | T16 `-Start -App exe`, fix-2 (File) | Usual set | clear; see the Task 16 table |
| 03:49:45 | T16 `-Start -App exe`, fix-3 (File) | Usual set | clear; see the Task 16 table |
| 03:49:51 | T16 `-Start -App exe`, fix-4 (Inherit) | Usual set | clear; see the Task 16 table |
| 03:49:56 | T16 `-Start -App exe`, fix-5 (Inherit) | Usual set | clear; see the Task 16 table |
| 03:50:01 | T16 `-Start -App exe`, fix-6 (Inherit) | Usual set | clear; see the Task 16 table |
| 03:55:18 | T16 interactive console, round 1 | Usual set | returned to the shell, exit 0, whole `-Start` 2.1 s |
| 03:55:25 | T16 interactive console, round 2 | Usual set | returned to the shell, exit 0, whole `-Start` 2.1 s |
| 03:55:31 | T16 interactive console, round 3 | Usual set | returned to the shell, exit 0, whole `-Start` 2.1 s |
| 04:06:43 | T17 idle RAM: `-Start -App exe`, login e2e-admin, `measure-idle-ram -AttachPid` | Usual set | 108.2 MB median, pass; profiles without account; client A quit by itself in 9 ms |
| 04:08:40 | T17 listener CPU: `-Start -App exe -MicFileB speech.wav`, three runs and a control | Usual set | see "CPU of who listens"; profiles without account |
| 04:12:13 | T17 `-Start` (`-App tauri`), `-Stop` in a call | Usual set | `-Stop` with A in a call: participants 1 → 0, A quit by itself in 46 ms; `-App tauri`: A quit by itself in 837 ms, port 1420 free, no `node` left |
| 04:54:35 | Final review: canto while minimized, `-Start -App exe -MicFileB speech.wav`, both in a call | Usual set | rings 0 and no running animation while minimized, back on restore; CPU minimized 0.0 / 0.3 / 2.2 %; A quit by itself in 45 ms |

**How the release exe reached the test stack.** The exe's CSP allows only its saved https address, so the login against `127.0.0.1:3100` failed. Client A logged in with a test account through the saved https address, which is served by the same backend, with the backend confirmed on `config.e2e.local.toml` by the stack gate before each login. `tailscale serve` was not touched.

## Incident: Edge test profiles signed in to the Windows account

**What happened.** A new Edge profile signs in with the Windows account by itself and turns sync on, about 3 s after the first page loads, unless Edge is told not to. The test harnesses started Edge with temporary profiles and without the flags that stop this.

**Found.** 2026-11-10, in plan 3d Task 2: the sync notice took 34 px off the page in the headless screenshots.

**Affected runs.**
- `app/scripts/ui-shots.ps1`, the first rounds of Task 2. Its profiles were deleted at each `-Stop`.
- `app/scripts/share-clients.ps1`, the runs of plans 3b and 3c. Four saved profiles in `%TEMP%\patio-share-harness` hold a signed-in account with sync set up: `edge-c3` and `edge-profile-c` (last written 2026-11-09), `target-profile` and `edge-profile` (2026-11-10). The account's address was never printed or recorded.
- `design/tools/icons.mjs` started headless Edge with no `--user-data-dir`, so on the user's own default profile. Plan 3d does not run it.

**Not known.** Whether any data was synchronized in those runs, and whether a device was added to the account.

**Fix** (`5a80f3c`).
- `--disable-sync` and `--disable-features=msImplicitSignin` on every Edge the repository starts.
- `share-clients.ps1 -Start` refuses, before starting anything, a saved Edge profile that holds an account. The flags do not sign out a profile that is already signed in, and those profiles keep the test login and settings between runs.
- `icons.mjs` uses a temporary profile, deleted at the end. Syntax checked only: it is not run in this plan.

**Cleanup.** The user deleted nothing by hand. On 2026-11-11, after the user confirmed which account it was, the six Edge folders `edge-c`, `edge-c2`, `edge-c3`, `edge-profile`, `edge-profile-c` and `target-profile` were deleted once. The rest of `%TEMP%\patio-share-harness` (the WAV files, `webview2-profile`) stayed. The new profiles opened in Task 12 Step 4 had no account. The account's address is not recorded anywhere.

## Pending steps

1. **M1** (below), including Task 3 Step 6 and Task 15 Step 5.
2. `CLAUDE.md` notes and the spec amendment (below): only with the user's ok.
3. Roadmap row 3d: stays open until the user judges the CPU number.
4. Merge and push wait for the user.

## Final review

Whole branch `d835ec3..219734b`, Fable at xhigh effort. **"Ready to merge: with fixes."** No critical finding; no regression found in the voice, share or quit paths, nothing that can leave the call's microphone closed, no new dependency, nothing new sent anywhere.

- **Important 1:** this file did not match what was measured. Corrected here (the numbers above, the rounds table, the CPU decision).
- **Important 2:** the canto kept animating while the window was minimized or in the tray. Fixed: the rings are not rendered while the window is hidden. **Real-app proof** (release exe, test accounts, minimized through the Tauri window API, no input): rings 0 and no running animation in 6 samples while the other person spoke, back to 2 rings and two `canto` animations on restore. CPU minimized: 0.0 / 0.3 / 2.2 %.
- **Fix commit `43ffa27`** (`fix(plan-3d): final review findings`, 16 files): the two above; "0 na chamada" no longer shows while joining; the login checks a saved server on mount, so the first account on an empty server is not asked for an invite; "Trocar" focuses the server field; Tab closes the "Compartilhando" menu; the disabled share button's reason reads at 5.63:1; the strip tells screen readers who is muted; "Testar microfone" says why it is disabled; dead CSS removed; comments; `contrast.mjs --css` with no path now fails; `design/README.md` commands and credits.
- **Credits** (`design/README.md`): `hash` removed (not in the app); `volume` (Feather's `volume-1`), `alert`, `info`, `expand` and `collapse` added as derived from Feather by construction, not compared byte for byte (no Feather file in the repo). The plan's line 30 still calls `expand` and `volume` own drawings.
- **Scoped re-review of `43ffa27`** (Fable, xhigh): **clean**.

**Left open** (ruled by the review; none blocks the merge):
- Minor, one line each: `.banner.info .icon` would recolour an icon inside an action button (none has one); two comments in the login do not mention the mount check; `Avatar.tsx`'s comment on where the speaking mark is drawn.
- A submit sent before the mount check answers still asks once for the invite (as on `main`).
- The repeated literals (slot and popover width, rail width, `.avatar-sm`, `999px`, shadows), Tab order in the rail layout, the harness's silent kill fallback, missing unit tests for `recordClip` / `playClip`, and the others the review listed under "Leave".
- Task 14's new patterns, for the user to know: an unscoped `input[type=range]` rule, a `border-image` thumb fill, a two-gradient select chevron, a global `::placeholder`.
- During Task 16 the implementer read the draft of the overnight message in the session "Auxiliar" (read-only) to check the consent it had been relayed.

## Decisions left for the user

None of these blocks the plan. Nothing here was decided.

1. **Listener CPU.** Medians 1.0, 0.3 and 2.0 % against the plan's 0.9 %, control with the canto off 0.3 %, 3c 0.6 %. Accept, or take the canto further? See "CPU of who listens".
2. **Login at 960×600.** With invite + error (737 px) the primary button is below the fold. Tighten the spacing, or accept?
3. **Lines still in place.** `.tag` and `.diag-text` keep their line, `.warn-text` its 3 px status mark. Keep?
4. **`.set-nav h2` "Configurações"** stays a small Segoe label, as the review page, though it is an `h2` and the spec gives `h1`/`h2` the title font. Keep?
5. **"copiar estatísticas"** is lowercase next to "Fechar". Change?
6. **Testar microfone.** It runs while muted or deafened. A saved output device that is gone shows failed with no fallback to the default. The failed text says "gravar" also when playback failed. The 3 s margin is the controller's value. The test also stops on a room switch, and the button is disabled with no Mic. Keep each?
7. **The held notice of Testar microfone** can sit below the fold of the dialog. Scroll it in?
8. **Estatísticas in full screen** opens outside the fullscreen element and cannot be seen (as before 3d). Fix?
9. **Sidebar scrollbar.** The list shows the default wide scrollbar with arrows at small sizes (from before this plan). Raised for the Task 12 stop; the ledger has no answer. Change?
10. **Volume popover at 960×600.** It still makes the stage scroll, 19 px cut at the bottom until you scroll. Kept by the user's item 4; recorded in case M1 changes the view.
11. **Edge sync.** Check the device list of the account, in case a test profile was added (see "Incident").

12. **Danger text on hover.** "Parar de compartilhar" and the danger button under the pointer read 3.94:1 on `--hover` (the spec's floors name only bg, panel, raised). Change the tokens?
13. **More Feather-like icons.** By the review's standard, `mic`, `head` / `headOff` and `user` are also built like Feather's `mic`, `headphones` and `user`; the plan ruled them own drawings. Credit them too? (The MIT text ships either way.)
14. **Licence texts in the app.** They ship as files next to the app (decision 13), with no screen or installer page showing them. Enough for you?
15. **This file's rounds table** names the applications that were open on your PC at each round. Keep it in a committed file, or keep only "no game, no anti-cheat" before any push?

The minor findings deferred during the task reviews were ruled one by one by the final review: see "Final review".

## Proposed notes for `CLAUDE.md` (applied only with the user's ok)

Nothing below is applied. Each line is a proposal for the project's `CLAUDE.md`.

- Visual identity: palette "Crepúsculo" (direction B) replaces "Noite". The accent (gold) is never text: `shell-css.test.ts` guards it, with the font-size, motion and border rules.
- `design/` holds the logo sources, the icons, the generators and `contrast.mjs` (the gate: `node design/tools/contrast.mjs --css app/src/theme/tokens.css`). The review page, the prototypes and the round-1 logos stay in `Documentswww
ightjar-design`, frozen.
- Title font: Bricolage Grotesque 600, bundled at `app/public/fonts/` with `OFL.txt`, under the spec's four conditions (weight 600 only, Latin subset, one woff2, installer growth measured; above 200 KB it goes to the user).
- Tray icon: three states (out of a call, in a call, muted or deafened), drawn per display scale in `tray_icon.rs`.
- Headless checks: `app/scripts/ui-shots.ps1` (headless Edge, CDP 9231/9232, temporary profiles). Windowed checks keep `share-clients.ps1`.
- "Testar microfone" records from the Mic's monitor (the processed signal), not a second capture; during playback the published track is held silent, never muted.
- Every Edge started by a script or an agent uses a temporary profile with sync and implicit sign-in off (`--disable-sync`, `--disable-features=msImplicitSignin`). If a profile shows up signed in to the user's account, stop and tell the user.
- The canto is not rendered while the window is minimized or in the tray (WebView2 keeps `visible`), like the share video.

**Spec amendment, proposed (the final review's N10).** Three user decisions are recorded only here, and contradict the spec's text: the dock items are flat (spec "Lines": controls keep a 1 px inset line); the token `--screen` `#05060a` is missing from the token table; the connection mark stays on the left of the call header. Amend the spec, with the user's ok.

**Roadmap row 3d:** stays open until the user judges the CPU number; then "done" with the date.

## M1 (você + cri)

Instalador: `Nightjar_0.1.0_x64-setup.exe`. **Confira o SHA-256 no bloco "Final installer" acima (`F787033A…01647`).** Servidor definitivo. Um teste de cada vez; depois de cada um, anote ✅ ou ❌ e o que viu. Se algo falhar, pare nesse teste e avise.

A página de comparação é `Documents\www\nightjar-design\revisao.html`, direção B "Crepúsculo".

**Quem faz o quê:**

| Teste | Você | cri |
|---|---|---|
| 0 — Instalar e ver o ícone | ✔ | ✔ |
| 1 — Ícone na barra e os três estados da bandeja | ✔ | ✔ |
| 2 — Fonte e cada tela contra a página de revisão | ✔ | olha o que quiser |
| 3 — Os dois na chamada: poleiro e canto | ✔ | ✔ |
| 4 — Dock e apertar para falar | ✔ (o outro diz se ouviu) | ✔ |
| 5 — Tela assistida, destacada e em tela cheia | assiste | compartilha |
| 6 — Tab na barra do vídeo | assiste | compartilha |
| 7 — Segurar Enter e Espaço em Compartilhando | compartilha | observa |
| 8 — Player compacto em retrato | precisa de três pessoas | |
| 9 — Testar microfone, fora e dentro de chamada | testa e ouve | ouve e confirma |
| 10 — Controles reformados | ✔ | |
| 11 — Quedas curtas de conexão | ✔ | ✔ |
| 12 — Sair durante uma chamada | ✔ | confirma |
| 13 — Redução de animações do Windows | ✔ | |

Antes de abrir jogo com anti-cheat, nenhum script do agente pode estar rodando: o M1 é só com teclas e cliques de verdade.

### Teste 0 — Instalar

1. Feche o Nightjar pela bandeja (**Sair**).
2. Rode o instalador novo por cima. Se aparecer a página **Already Installed**, escolha **Add/Reinstall components** (primeira opção) e Next. **Não** escolha `Uninstall Nightjar`.
3. Repare no ícone do próprio instalador e no ícone do Nightjar no menu Iniciar: o logo "Poleiro".
4. Abra o Nightjar. Você já deve estar logado, com as mesmas configurações. Se não, **pare e avise antes de fazer login de novo**.

### Teste 1 — Ícone na barra e os três estados da bandeja

1. Olhe o ícone do Nightjar na barra de tarefas: nítido, sem bordas borradas.
2. Olhe o ícone na bandeja, perto do relógio (pode estar no "^"). **Fora de chamada** o desenho é apagado.
3. Entre numa sala. O ícone ganha um **ponto verde**.
4. Silencie o microfone. O ícone ganha uma **barra vermelha** atravessada. Ligue de novo: volta o ponto verde.
5. Ensurdeça (Áudio): também fica com a barra vermelha.
6. Se você usa mais de uma escala de tela, mude a escala em Configurações do Windows → Tela: o ícone continua nítido.
7. Passe o mouse no ícone e abra o menu: `Nightjar — em chamada`, Abrir, Silenciar e Sair continuam como antes.

### Teste 2 — Fonte e cada tela contra a página de revisão

Abra `revisao.html` ao lado. Compare o desenho geral, sem medir nada.

1. Títulos e o nome "Nightjar" na fonte nova (Bricolage Grotesque), inclusive os acentos: em Configurações, "Voz e áudio". Esse é o primeiro uso da fonte no app instalado.
2. Login: compare se ele aparecer em algum momento. Não precisa sair da conta só para isso.
3. Fora de chamada: o céu com estrelas, quem está em cada sala.
4. Barra lateral: salas, pessoas, sua barra embaixo.
5. Administração, se você for admin.
6. Configurações: as três seções.
7. Anote qualquer diferença que incomode, com uma foto.

### Teste 3 — Os dois na chamada: poleiro e canto

1. Os dois na mesma sala. O poleiro mostra os dois sobre o galho, no centro.
2. Fale. Em volta do seu avatar correm **anéis que se expandem** (o canto), junto com a voz. Pare de falar: os seus somem logo em seguida (seguem o seu microfone).
3. O outro fala: o mesmo no avatar dele, na sua tela. Os dele somem cerca de meio segundo depois que ele para.
4. Silencie: aparece a marca de microfone desligado no avatar. Ensurdeça: a marca de áudio.
5. Clique no avatar do outro: abre o volume dele. Mexa, feche clicando fora.
6. Com volume dele em 0 %, o anel dele continua correndo quando ele fala.
7. Compare com a página de revisão. Anote se o canto parece pesado ou se atrapalha.

### Teste 4 — Dock e apertar para falar

1. No dock: Microfone, Áudio, Compartilhar, Sair. Passe o mouse em cada um: o fundo clareia. Os itens são planos, por decisão sua.
2. Configurações → Voz e áudio → ligue **Apertar para falar** e defina uma tecla.
3. Em chamada, o item do microfone mostra `Aperte <tecla> para falar`. Sem apertar, o outro não te ouve; segurando, ouve e o seu canto corre.
4. Com a janela no tamanho mínimo e uma tecla de nome longo (ex.: Seta para a esquerda), o dock cabe e o Sair fica inteiro. O texto do microfone pode cortar com "…".
5. Com o microfone silenciado, o item volta a dizer `Microfone`.
6. Desligue, se não for usar no dia a dia.

### Teste 5 — Tela assistida, destacada e em tela cheia (cri compartilha)

1. cri compartilha uma janela com som. Antes de você assistir, ele aparece à direita do poleiro, num cartão com "ao vivo" e **Assistir**.
2. Clique em Assistir. O vídeo ocupa o palco e o poleiro vira uma faixa embaixo.
3. **Veja se "ao vivo" fica fácil de notar sem a borda laranja.** Anote.
4. Passe o mouse no vídeo: aparece a barra com volume, Destacar, Estatísticas, Tela cheia, Parar de assistir, cada uma com a dica ao parar em cima. Tire o mouse: some.
5. **Destacar:** o vídeo sai numa janelinha, e no palco aparece "Destacado". **Veja se "Destacado" fica fácil de notar sem a borda laranja.** Anote. Trazer de volta.
6. **Tela cheia:** cobre o monitor e a barra funciona. Saia pela barra.
7. Minimize o Nightjar e volte: o vídeo volta a tocar.

### Teste 6 — Tab na barra do vídeo (com tecla de verdade)

1. Assistindo, clique em Configurações na barra lateral e feche, para o foco ficar antes do vídeo.
2. Aperte **Tab** até entrar na barra: Destacar, Estatísticas, Tela cheia, Parar de assistir, cada um com o anel de foco e a dica. Se a tela tiver som, o controle de volume vem antes deles.
3. Mais um Tab: o foco sai e a barra some.

### Teste 7 — Segurar Enter e Espaço em Compartilhando (com tecla de verdade)

1. Compartilhe. Com Tab, leve o foco até **Compartilhando** no dock.
2. **Segure Enter** por uns 2 segundos e solte: o menu abre e fica aberto, a transmissão continua, nenhuma janela de escolha abre.
3. Feche com Esc. **Segure Espaço** da mesma forma: o mesmo.
4. No menu, escolha **Estatísticas**, feche: o foco volta para Compartilhando.

### Teste 8 — Player compacto com tela em retrato (precisa de três pessoas)

Só acontece assistindo duas telas ao mesmo tempo. Se forem só vocês dois, pule e anote "não dá com dois".

1. Duas pessoas compartilham, uma delas uma janela alta e estreita (em pé). A terceira assiste as duas.
2. No player pequeno, a pílula com o nome e "ao vivo" não pode vazar do quadro.
3. Passe o mouse: só aparece Parar de assistir.

### Teste 9 — Testar microfone, ouvindo de verdade

Fora de chamada:

1. Configurações → Voz e áudio → **Testar microfone**. O botão diz `Gravando…` por 5 s; fale normalmente.
2. Depois diz `Reproduzindo…` e você ouve a sua voz, com os ajustes da tela. Compare com o que espera (ruído, volume).

Em chamada, com caixas de som se puder:

3. Os dois na sala. Você aperta **Testar microfone** e fala 5 s. **cri te ouve normalmente enquanto grava.**
4. Na reprodução aparece `Os outros não ouvem você enquanto a gravação toca.` (pode estar mais abaixo na tela: role se precisar). **cri confirma que não ouve a repetição**, e que não aparece você silenciado.
5. **Fim da reprodução: cri presta atenção no instante em que acaba** e diz se ouviu algum pedaço, estalo ou repetição. Depois, você volta a ser ouvido normalmente.
6. Clique no botão durante a reprodução: para na hora e cri volta a te ouvir.

Com apertar para falar ligado, em chamada, sem apertar a tecla:

7. Aperte **Testar microfone** e fale. cri **não** te ouve em nenhum momento.
8. Ouça a reprodução: o volume deve ser parecido com o do passo 2. No teste automático essa gravação saiu cerca de 10 dB mais baixa, sem explicação: **compare e anote**.

### Teste 10 — Controles reformados

1. Configurações → Voz e áudio: **abra cada lista** (Microfone, Saída). A lista aberta precisa ser legível, no tema escuro, sem sobrar branco. Foto se estiver estranha.
2. Mexa nos controles deslizantes e nos seletores: o preenchimento acompanha o polegar.
3. Com Tab, confira o anel de foco nos controles.
4. Janela de compartilhar: os seletores de fps e tipo de conteúdo.

### Teste 11 — Quedas curtas de conexão

1. Fora de chamada, com salas listadas. Em chamada também.
2. Desligue e religue o Wi-Fi ou o cabo por 2 ou 3 segundos.
3. **Veja se a tela pisca** (o conteúdo some e volta) e se isso incomoda. Anote quanto tempo.

### Teste 12 — Sair durante uma chamada

1. Em chamada, ícone da bandeja → **Sair**.
2. cri confirma que você saiu da sala em menos de 3 s.
3. O Nightjar fechou mesmo: não ficou na bandeja.

### Teste 13 — Com a redução de animações do Windows

1. Configurações do Windows → Acessibilidade → Efeitos visuais → **Efeitos de animação** desligado.
2. Abra o Nightjar. Abra as Configurações e a janela de compartilhar: aparecem sem deslizar.
3. Entre em chamada e fale: o canto vira um **anel duplo parado**, sem correr. O anel continua acendendo e apagando com a voz.
4. Ligue a opção de volta, se você usa ela ligada.

### Resultados do M1

_A preencher._
