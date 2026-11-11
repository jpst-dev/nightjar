# Plan 3d — Redesign (Crepúsculo, Poleiro, tray states, "Testar microfone") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship milestone (d): the approved identity applied to the app (palette "Crepúsculo", the sky, the bundled title font, logo "Poleiro" with app and three-state tray icons), the new out-of-call and call screens, the "Compartilhando" menu, the on-video icon bar, "Testar microfone", and two harness fixes.

**Architecture:** Colors, sizes and fonts are tokens in `theme/tokens.css`; every screen is class-based CSS in `ui/shell.css`. What a screen shows is decided by pure view-model functions (`ui/*-model.ts`, test-driven); components only render them. Tray bitmaps are embedded at compile time and chosen by a pure Rust function (state × pixel size). The microphone test taps a second output of the existing gate worklet, so no second capture is ever opened. Logo sources, generated icons and their scripts live in `design/`.

**Tech Stack:** Tauri 2.12.5 (`tray-icon`, `include_image!`), Rust, React 19 + TypeScript, Vite 8, vitest 5, livekit-client 2.23.0. New asset: one `woff2` (Bricolage Grotesque, OFL 1.1). No new npm package, crate or Cargo feature.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md` — "Visual identity (plan 3d)", Voice ("Testar microfone", "Speaking indicator"), Screen share ("At most one share per person", "Watching"), "Plan 3 milestones" row (d) with its checks and test-driven list. Base: `plan-3d/redesign` at `2c6f924`. "Chat structure" is **not** built here (plan 4).

**Design reference (outside the repo, read-only):** `C:\Users\João Teixeira\Documents\www\nightjar-design\tools\page.src.html` ("PAGE" below). Proposal B is the `.neo` CSS (PAGE:210–356) with the `NEO` templates (PAGE:785–811); the icon sprite is PAGE:491–512. The prototype window is 1180 × 740; the app is 1280 × 800 (minimum 960 × 600). The page is a reference for look and measurements: the CSS is written fresh on the app's tokens, never pasted. Not drawn there, built from the spec text: banners, the update-required screen, shares available with none watched, connection states other than "Conectado", the "ao vivo" mark on the perch, "Criar conta", the other settings tabs.

## Approval gate (before Task 1 — user)

**Approved by the user on 2026-11-10: G1, G2, G3 and G4**, with one condition on G4: check where the sprite's drawings come from and, if any came from an icon library, record its licence in `design/README.md` with the credit it asks for. The check is below the table.

| # | What | Why | Alternative |
|---|---|---|---|
| G1 | Download `BricolageGrotesque[opsz,wdth,wght].ttf` and `OFL.txt` from `https://github.com/google/fonts/tree/main/ofl/bricolagegrotesque` (the font itself is approved, 2026-11-10; the OFL header was read on 2026-11-10 and declares **no Reserved Font Name**) | Source of the bundled file. The only font file on disk is a static 36 pt cut (82,264 bytes) without the optical-size axis and without a licence file | Use the static cut on disk: no optical-size axis (the 24, 36 and 40 px titles all get the 36 pt drawing) |
| G2 | `fonttools` and `brotli` (pip), in a virtual environment **outside the repository**; versions recorded in `design/README.md`. Development tools: nothing of them ships | Pin weight 600 and width 100, cut to Latin, write `woff2` | npm `subset-font` as an app devDependency |
| G3 | Delete from `app/src-tauri/icons/`: `icon.icns`, `Square*Logo.png` (9), `StoreLogo.png`; drop `icons/icon.icns` from `bundle.icon` | They are the Tauri logo; macOS and Store only, unused by the NSIS build | Keep them (the old logo stays in the repo) |
| G4 | Copy the path data of the review page's icon sprite (PAGE:491–512) into `app/src/ui/icons.tsx` | They are drawings from the approved design, in the app's own 24-unit stroke style | Redraw them |

**Where the sprite's drawings come from (checked 2026-11-10).** The sprite is hand-written and names no library, and nothing in the repository mentions one. Its first nine symbols were copied from `app/src/ui/icons.tsx` (in the app since 3a, and before that in `spikes/ui-prototype/`); the other thirteen were drawn in the design session. Compared with the upstream files of **Feather** (`https://github.com/feathericons/feather`, MIT, "Copyright (c) 2013-2023 Cole Bemis"):
- `gear` is Feather's `settings` path with its numbers rounded to one decimal (same commands in the same order, from `M19.4 15` to `-1.5 1z`);
- `speaker` is Feather's `volume` polygon with one coordinate moved (2 → 3), and `hash` is Feather's `hash` drawn one unit smaller;
- `close`, `chev` and `plus` have the same geometry as Feather's `x`, `chevron-down` and `plus`; `micOff`, `screen`, `chart` and `leave` are built the way Feather's `mic-off`, `monitor`, `bar-chart-2` and `log-out` are (these six were compared from memory, not against the upstream files);
- the rest (`mic`, `head`, `headOff`, `mark`, `shield`, `pip`, `expand`, `volume`, `swap`, `stop`, `user`, `chat`) are drawings of their own in the same style. Nothing matches Lucide where Lucide differs from Feather (Lucide's `settings` is another path).

So the set counts as derived from Feather. The MIT licence asks for its copyright notice and permission notice to go with copies of the software: Task 1 records the licence and the credit in `design/README.md` (the user's condition), and Task 6 also ships the notice inside the app (decision 13).

Already settled, listed for the record: tray bitmaps use `tauri::include_image!` (compile time; `Image::from_bytes` would need the Cargo feature `image-png`, which is **not** added). If `include_image!` does not compile on `tauri =2.12.5` without a new feature, Task 3 stops and asks.

## Decisions taken in this plan

Decisions 1–12 were kept by the user on 2026-11-10. Decision 13 was added after that approval and is still the user's to veto.

1. **Avatar violet `#6a4fb0`** replaces the ochre: white initials 6.25:1; OKLab × 100 from accent 44.8, from speak 42.9; nearest other avatar is the blue at 11 (teal × blue is already 6).
2. **The avatar test measures hue in OKLCH**, not HSL, keeps the 40° floor and exempts near-neutrals (chroma < 0.03). With HSL the gold accent would also fail the rust (30.0°) and the warm gray (13.3°); in OKLCH they sit at 52.5° and chroma 0.012, the ochre at 5.9°.
3. **Perch after a split:** a branch uses the 40 px gap when the fullest branch fits at the normal spacing, else 18 px.
4. **Names line on the out-of-call screen:** up to three names, then "e mais N".
5. **Stage header count:** "N telas ao vivo" only while I watch a share; otherwise "N na chamada".
6. **Disabled share button** shows its reason as the button's own text ("Aguardando o servidor"), not as a tooltip.
7. **Rail players** (watched but not in the main area) show the name chip and one "Parar de assistir" icon; the full icon bar is only on the main video.
8. **The close-to-tray switch** (added in 3c) gets the group title "Janela".
9. **Tray scale** comes from the primary monitor and is read again on every state change and on a scale-change event.
10. **Microphone test:** recorded with `MediaRecorder` (Opus, the codec the call uses) and played through an `<audio>` element on the chosen output.
11. **`design/`** gets the Crepúsculo set only (not the Noite colourway, not the round-1 logos). The folder outside the repo is not touched and stays as the frozen record of the review.
12. **Visual checks run headless** (no window, nothing takes the focus). A check that needs the real WebView2 or the windowed harness waits for the user's ok.
13. **Feather's notice also ships inside the app** (`app/public/licenses/Feather-LICENSE.txt`, about 1 KB), next to the font's licence, because the MIT licence asks for the notice in copies of the software and `design/README.md` does not travel with the installer. (Added 2026-11-10, after the approval.)

## Model per task (approved by the user, 2026-11-10)

Opus 5.5 for implementers and reviewers. Opus with effort high for Task 15 (it touches the audio chain) and its reviewer. Final whole-branch review: Fable, xhigh; if the usage limit is tight at that point, ask the user first.

## Global Constraints

- UI text pt-BR; code, identifiers, logs, commits in English. Product name **Nightjar**; identifier `dev.jpst.voiceapp`; binary and crate stay `patio`.
- Styling: `ui/shell.css` (plus `theme/`), class-based on the tokens. Inline `style` only for per-instance values (an avatar color, a CSS variable such as `--v`).
- **The accent is never a text color** (fills, marks, icons, focus ring only).
- Radii 8 / 12 / 18 px, pills 999 px. Window minimum 960 × 600.
- Lines: controls keep a 1 px inset line; floating surfaces (dialogs, popovers, menus, the dock, the on-video bar, the login card) carry a line and a shadow; the sidebar keeps a faint hairline; everything in the flow has no border.
- Motion: at most 200 ms on dialogs, popovers and menus, plus the canto; all of it off under `prefers-reduced-motion` (`base.css` already zeroes durations; the canto becomes a still double ring). **The canto animates only `transform` and `opacity`** (user, 2026-11-10): nothing that makes the page lay out or paint again while someone speaks.
- No new dependency: no npm package, crate or Cargo feature. Exact version pins stay.
- The published mic track never changes; capture swaps go through `voice/input-swap.ts`; **no second microphone capture is ever opened**. Closing the mic is silence in the worklet, never a LiveKit mute.
- Share players: one flat slot list in a stable order (`shareLayout`); every `<video>` keeps `disablePictureInPicture` except while "Destacar" detaches it.
- Agents use test accounts and the test stack only (`deploy\start-local.ps1 -Config backend\config.e2e.local.toml`); the definitive stack is running again at the end of each block; never touch `tailscale serve`.
- **Anything that opens a window or can take the focus** (`tauri dev`, the built exe, `share-clients.ps1`, `measure-idle-ram.ps1`) needs the user's ok in chat for that run, after a process check (no game, no anti-cheat), with the installed Nightjar quit from the tray by the user. No input is ever injected. Such steps are marked **[needs ok]**; a task can close with its [needs ok] step recorded as pending in the results file.
- The stylesheet tests of Task 8 stay green in every later task.
- Every check: `npm run check` + `npm run build` (in `app/`); for Rust changes also `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, `cargo test` (in `app/src-tauri/`).
- One commit per task on `plan-3d/redesign` (approved with this plan). Push and merge only with the user's ok.
- Not in this plan: any chat UI (the stage's top right corner stays free), the parked 3c item N1, autostart.

## Review Focus

1. **Server state not here yet, or the connection lost, on the out-of-call screen** → it must not say "Nenhuma sala ainda" or offer "Criar sala"; it shows only the connection mark. Test in Task 9 (`homeView(null, …)`).
2. **Long names** (a 40-character room, a 32-character user) in the 36 px headline, a 124 px perch slot and a rail card → they wrap or end in an ellipsis inside their own box; nothing overlaps the logo or the next person. Checks in Tasks 9, 10 and 12, with those exact lengths.
3. **The window is resized, or people join and leave, with many people on the perch** → nobody is dropped or drawn twice, and an open volume popover closes or stays on its person. Test in Task 10 (every count from 0 to 30 at widths 300–2000 places everyone exactly once).
4. **The display scale changes, or no primary monitor is reported** → the tray keeps a valid bitmap. Test in Task 3 (`tray_size` for 0, NaN, 1.1, 3.0).
5. **The microphone test is interrupted** (joining or leaving a call, the device going away, closing the dialog, a second click) → it stops, nothing keeps playing, and the call's microphone is never left closed. Test in Task 15 (every exit path calls `hold(false)`).

## Review findings covered

All 15 findings of the design review (`FINDINGS`, PAGE:1060–1076) enter. Their `file:line` references were rechecked against `2c6f924` on 2026-11-10: all still apply; only `App.tsx:72` (now `:79`) and `VoiceSettings.tsx:188 / :223 / :273` (now `:191 / :226 / :276`) moved.

| Finding | Task |
|---|---|
| 1 no brand (icons, sidebar, login, empty stage) | 3, 6, 7, 9, 13 |
| 2 palette and the green ring | 4, 10 |
| 3 titles and name without a voice | 4, 5 |
| 4 empty stage and login do not help | 9, 13 |
| 5 two gears in the sidebar | 6, 7 |
| 6 up to five text pills on the video | 12 |
| 7 the dock grows to six buttons | 11 |
| 8 login with two primary buttons, inline styles | 13 |
| 9 "!" and "i" as icons; unstyled update screen | 6, 13 |
| 10 14 font sizes in 42 declarations | 4, 8 |
| 11 no `color-scheme: dark` | 4 |
| 12 a 1 px border on almost everything | 8 |
| 13 share disabled without a reason | 11 |
| 14 Voz e áudio groups without titles | 14 |
| 15 almost no motion | 8, 10 |

---

### Task 1: `design/` — logo sources, icons, generators, contrast with the sky

**Files:**
- Create: `design/README.md`; `design/tools/logos.mjs`, `palettes.mjs`, `wordmark.mjs`, `contrast.mjs`, `icons.mjs` (copies of the same files in the design folder's `tools\`); `design/tools/poleiro.mjs` (new: the Poleiro generation, cut out of the design folder's `build.mjs:42–69`, with the wordmark parameters of `build.mjs:15–21`)
- Create: `design/poleiro/crepusculo/` (20 SVG), `design/poleiro/mono.svg`, `design/poleiro/nome.svg`; `design/icons/` (8 files) and `design/icons/png/` (22 files); `design/fonts/BricolageGrotesque-36pt-SemiBold.ttf` (the 82,264-byte file, renamed to what its name table says) and `design/fonts/OFL.txt` (G1); `design/licenses/Feather-LICENSE.txt` (the upstream `LICENSE` file of Feather, whole)

**Interfaces:**
- Produces: `design/icons/png/tray-{idle,call,muted}-{16,20,24,32}.png` and `design/icons/{icon.ico,icon.png,32x32.png,128x128.png,128x128@2x.png}` for Task 3; `node design/tools/contrast.mjs [--css <tokens.css>]` for Tasks 4 and 17.

- [ ] **Step 1:** Copy the files. Every copied SVG and icon is byte-identical to its source (`Get-FileHash` on both sides; the list goes in the report). Nothing in the outside folder is changed.
- [ ] **Step 2:** `icons.mjs` and `poleiro.mjs` write under `design/` (their paths are relative to the script). `palettes.mjs` gains `export const SKY` with the B values of PAGE:697–708. `icons.mjs` is **not run** in this plan: the committed icons are the ones the user approved (it starts headless Edge, and a newer Edge may encode different bytes).
- [ ] **Step 3:** `node design/tools/poleiro.mjs`, then `git status --short design/poleiro` → no change (the generator reproduces the committed SVGs). If anything differs, stop and report; do not commit regenerated files.
- [ ] **Step 4:** `contrast.mjs`: by default it checks `SKINS.b` as today; with `--css <path>` it reads the tokens from a CSS file. It adds three rows, `text`, `muted` and `faint` on the sky's lightest visible point (the bottom edge: the glow color at its alpha, faded for a center at 116 %, a vertical radius of 50 % and transparency at 70 %, over the last stop of the linear gradient), and a floor of 14.8 for the four distance pairs (accent × text is printed, not checked). Exit code 1 when any row fails.
- [ ] **Step 5:** `node design/tools/contrast.mjs` → exit 0 and, for B: text 16.41 / 15.34 / 13.94; muted 9.03 / 8.44 / 7.67; faint 6.03 / 5.63 / 5.12; accent-ink 11.31; danger on raised 4.55; danger-ink 5.17; speak 11.39; live 7.71; accent 13.51; distances 17.4 / 38.3 / 14.8 / 17.0 / 10.3. The sky rows are new (computed by hand: faint ≈ 5.1, muted ≈ 7.6): the measured values go in the report.
- [ ] **Step 6:** `design/README.md`: what each folder holds, the commands, that `icons.mjs` needs Edge, the font's source and licence, and that the review page, the prototypes, the round-1 logos and the Noite outputs stay in `C:\Users\João Teixeira\Documents\www\nightjar-design` (frozen on 2026-11-10).
- [ ] **Step 7 (G4 condition):** A section "Third-party drawings" in `design/README.md`: the app's stroke icons (`app/src/ui/icons.tsx`) include drawings derived from Feather; which ones, as listed under the approval gate; the source `https://github.com/feathericons/feather`; the credit line "Feather icons — Copyright (c) 2013-2023 Cole Bemis — MIT License"; and that the full text is in `design/licenses/Feather-LICENSE.txt`. The same section credits the font: "Bricolage Grotesque — Copyright 2022 The Bricolage Grotesque Project Authors — SIL Open Font License 1.1" (`design/fonts/OFL.txt`).
- [ ] **Step 8:** Commit `chore(design): logo sources, icons and their generators`.

### Task 2: Headless check script

The redesign is checked on screenshots taken without any window, so nothing takes the focus on the user's PC.

**Files:**
- Create: `app/scripts/ui-shots.ps1`

**Interfaces:**
- Produces: `pwsh app/scripts/ui-shots.ps1 -Start [-Clients 1|2] [-Size 1280x800|960x600] [-ReducedMotion]` and `-Stop`. Client A answers CDP on port 9231, client B on 9232; screenshots with the existing `node app/scripts/cdp.mjs <port> screenshot <png>`.

- [ ] **Step 1:** `-Start` starts vite if port 1420 is free, then one or two **headless** Edge processes (`--headless=new`, own temporary `--user-data-dir`, `--window-size`, `--remote-debugging-port`, `--use-fake-device-for-media-stream`, `--use-fake-ui-for-media-stream`, and `--force-prefers-reduced-motion` with `-ReducedMotion`) on `http://localhost:1420`. It records what it started and **returns to the shell**; `-Stop` closes only that.
- [ ] **Step 2:** Prove it on the test stack: log both clients in with the test accounts, join "E2E voice", share from B (the fake screen), watch on A, take one screenshot of each. Report how the login was done.
- [ ] **Step 3:** If a headless page cannot join a call or share, say so in the report: the affected checks then use `share-clients.ps1` as **[needs ok]** steps, and this script still serves the screens that need no call.
- [ ] **Step 4:** Definitive stack running again. Commit `chore(app): headless screenshots for UI checks`.

### Task 3: App icon and the three-state tray icon

**Files:**
- Modify: `app/src-tauri/icons/` (replace `icon.ico`, `icon.png`, `32x32.png`, `128x128.png`, `128x128@2x.png` with the files of `design/icons/`; G3 deletions), `app/src-tauri/tauri.conf.json` (`bundle.icon`), `app/src-tauri/src/tray.rs`, `app/src-tauri/src/lib.rs`
- Create: `app/src-tauri/icons/tray/` (the 12 PNGs of `design/icons/png/tray-*`), `app/src-tauri/src/tray_icon.rs`

**Interfaces:**
- Produces (in `tray_icon.rs`):
  - `pub enum TrayState { Idle, Call, Muted }`
  - `pub fn tray_state(in_call: bool, muted: bool) -> TrayState`
  - `pub fn tray_size(scale_factor: f64) -> u32` — the smallest of 16, 20, 24, 32 that is ≥ `round(16 × scale)`, 32 above that, 16 for a scale that is not a positive finite number.
  - `pub fn tray_image(state: TrayState, size: u32) -> tauri::image::Image<'static>` — `include_image!` of the 12 files.
- The page side does not change: `setTrayState(inCall, audio.micMuted)` (`Shell.tsx:199`). Deafen sets `micMuted`, and an idle push-to-talk key does not, which is what the spec asks.

- [ ] **Step 1:** One `include_image!` of a tray PNG compiles with the current `Cargo.toml`. If it needs a feature: stop and ask.
- [ ] **Step 2: Failing tests** in `tray_icon.rs`:
  - `state_follows_the_call`: `(false,false)` and `(false,true)` → `Idle`; `(true,false)` → `Call`; `(true,true)` → `Muted`.
  - `size_follows_the_scale`: 1.0 → 16, 1.25 → 20, 1.5 → 24, 1.75 → 32, 2.0 → 32, 1.1 → 20.
  - `size_survives_a_bad_scale`: 0.0, −1.0, `f64::NAN`, `f64::INFINITY` → 16; 3.0 → 32.
  - `every_state_has_every_size`: for each state and each of 16, 20, 24, 32, `tray_image` is `size × size`.
- [ ] **Step 3:** Run `cargo test` → the new tests FAIL (lines in the report).
- [ ] **Step 4:** Implement. In `tray.rs`: the tray starts with `tray_image(Idle, size)` instead of the window icon; `tray_set_state` also sets the icon; the last state is kept so a `WindowEvent::ScaleFactorChanged` on the main window sets the icon again. The scale is the primary monitor's (`app.primary_monitor()`), 1.0 when there is none. Tooltip and menu stay as they are.
- [ ] **Step 5:** `icon.ico` holds 16, 20, 24, 32, 40, 48, 64 and 256 px (read the ICO directory; the list goes in the report). `cargo test`, fmt and clippy pass; `npm run tauri build -- --bundles nsis` succeeds.
- [ ] **Step 6 [needs ok]:** The user sees the icon in the taskbar and the three tray states at their display scale (out of a call, in a call, muted). Pending until Task 17's M1 if the user is away.
- [ ] **Step 7:** Commit `feat(app): Poleiro app icon and a three-state tray icon`.

### Task 4: Tokens, avatar set, base type

**Files:**
- Modify: `app/src/theme/tokens.css`, `app/src/theme/base.css`, `app/src/ui/shell-model.ts` (`AVATAR_COLORS`), `app/src/ui/shell-model.test.ts`
- Create: `app/src/theme/color-math.ts` (+ `color-math.test.ts`), `app/src/theme/tokens.test.ts`

**Interfaces:**
- Produces (in `color-math.ts`, used by tests only): `contrast(a: string, b: string): number` (WCAG 2), `oklabDistance(a: string, b: string): number` (× 100), `oklch(hex: string): { c: number; h: number }`.
- Produces tokens: the 15 colors plus `--sky`, `--star`, `--branch` with the values of the spec's table; `--t-xs: 12px`, `--t-sm: 13px`, `--t-md: 14px`, `--t-lg: 16px`, `--t-xl: 20px`, `--t-2xl: 28px`; `--d-sm: 24px`, `--d-md: 36px`, `--d-lg: 40px`; `--font-title: "Bricolage Grotesque", "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif`. `--font-text` and `--font-display` stay.

- [ ] **Step 1: Failing tests.**
  - `color-math.test.ts`: `contrast("#ffffff", "#000000")` is 21; `oklabDistance("#4fe08a", "#f0495c")` is 38.3 ± 0.1; `oklch("#f2d58a").h` is 89.1 ± 0.5.
  - `tokens.test.ts` (reads `tokens.css` as the avatar test already does): every token equals the spec's table, `--sky` included; text, muted and faint ≥ 4.5 on bg, panel and raised; accent-ink on accent, danger on raised, danger-ink on danger ≥ 4.5; speak on bg, live on panel, accent on bg ≥ 3; speak × accent, speak × danger, live × danger, accent × live ≥ 14.8; `color-scheme: dark` is declared on `:root`.
  - `shell-model.test.ts`: the avatar rule measures hue with `oklch`, skips a color whose chroma is below 0.03, keeps `≥ 40` from accent and speak and `≥ 4.5` for white initials; a new case pins the set to teal `#2a6f7c`, rust `#a8492e`, rose `#a63d6a`, violet `#6a4fb0`, blue `#2a6a9e`, warm gray `#66605a`.
- [ ] **Step 2:** `npm run check` → FAIL (the token values, the ochre).
- [ ] **Step 3:** Implement: the tokens; `AVATAR_COLORS`; in `base.css`, `h1, h2` use `--font-title`, weight 600, tracking −0.02em, and `h3` keeps `--font-display`, 650, −0.01em. The title font file arrives in Task 5; until then the fallback shows.
- [ ] **Step 4:** `npm run check` and `npm run build` pass; `node design/tools/contrast.mjs --css app/src/theme/tokens.css` → exit 0, same numbers as Task 1.
- [ ] **Step 5:** Headless screenshots of the login and the shell: the app is readable in the new colors (it still has the old layout). Commit `feat(app): Crepusculo tokens, type scale and the avatar set`.

### Task 5: The bundled title font (G1, G2)

**Files:**
- Create: `app/public/fonts/BricolageGrotesque-600-latin.woff2`, `app/public/fonts/OFL.txt`
- Modify: `app/src/theme/base.css` (`@font-face`), `design/README.md` (source URL, upstream commit, SHA-256 of the downloaded TTF, tool versions, the two commands)

**Interfaces:**
- Produces: `font-family: "Bricolage Grotesque"`, weight 600 only, `font-display: swap`, `src: url("/fonts/BricolageGrotesque-600-latin.woff2")`.

- [ ] **Step 1:** Installer **before**: `npm run tauri build -- --bundles nsis` at the Task 4 commit; bytes of `Nightjar_0.1.0_x64-setup.exe` in the report.
- [ ] **Step 2:** Make the file from the downloaded variable TTF (kept outside the repo): pin `wght=600` and `wdth=100`, keep `opsz` (`fonttools varLib.instancer`); then `pyftsubset` with `--flavor=woff2`, name IDs 0–6, 13 and 14 kept, and Google's Latin range: `U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD`. Check each command's `--help` in the installed version before running it. If G1 was declined: start from `design/fonts/BricolageGrotesque-36pt-SemiBold.ttf` and skip the first command (the result is the fixed cut, and Step 4's comparison does not apply).
- [ ] **Step 3:** Add the `@font-face` and `OFL.txt`. Installer **after**: same build; growth = after − before.
- [ ] **Step 4:** Growth above 200 KB (204,800 bytes) → **stop and bring the number to the user**. Then make the fixed cut (`opsz=36` pinned as well), measure it, and show the user both at 24, 36 and 40 px before choosing.
- [ ] **Step 5:** Headless: `document.fonts.check('600 24px "Bricolage Grotesque"')` is true after load; "Configurações", "Ninguém em chamada agora" and "Três pessoas em Sala principal" render every accent in the title font. With the `woff2` renamed away in a dev run, titles fall back to Segoe and no layout breaks (restore the file).
- [ ] **Step 6:** `npm run check`, `npm run build`. Report: file size, both installer sizes, the growth. Commit `feat(app): bundle Bricolage Grotesque for titles`.

### Task 6: Icon set, logo, banners

**Files:**
- Modify: `app/src/ui/icons.tsx` (+ `icons.test.tsx`), `app/src/ui/Banner.tsx`, `app/src/ui/shell.css`, `app/src/main.tsx` (imports `ui/shell.css`, so the classes exist before the Shell mounts), `app/src/ui/Shell.tsx` (drops that import)
- Create: `app/src/ui/Logo.tsx`, `app/public/licenses/Feather-LICENSE.txt` (a copy of `design/licenses/Feather-LICENSE.txt`; decision 13)

**Interfaces:**
- Produces: `IconName` gains `"shield" | "pip" | "chart" | "expand" | "collapse" | "close" | "volume" | "swap" | "stop" | "chev" | "user" | "info" | "alert"` (`"mark"` stays until Task 7 replaces its last use). `collapse`, `info` and `alert` are not in the sprite: drawn here in the same style (24 units, stroke 1.8, round caps).
- Produces: `<Logo variant="tile" | "symbol" size={number} />` — `tile` draws the 20–40 px drawing up to 40 px and the 64 px drawing above it; `symbol` is the bare large drawing. Decorative (`aria-hidden`). The paths come from `design/poleiro/crepusculo/` (`app-32.svg`, `app-256.svg`, `simbolo.svg`).
- Produces: `Banner` keeps its props (`text`, `tone`, `action`); it renders `.banner`, `.banner.info` and an icon (`alert` for danger, `info` for info) instead of "!" and "i".

- [ ] **Step 1: Failing test** in `icons.test.tsx`: each of the 13 new names renders an `<svg>` with at least one child.
- [ ] **Step 2:** `npm run check` → FAIL. Implement the icons, `Logo` and the banner classes (no inline style left in `Banner.tsx`; the info icon is `--muted`, the danger icon `--danger`).
- [ ] **Step 3:** A comment at the top of `icons.tsx` says the set includes drawings derived from Feather (MIT) and points to `design/README.md`. After `npm run build`, `dist/licenses/Feather-LICENSE.txt` exists.
- [ ] **Step 4:** `npm run check`, `npm run build`. Headless: a danger and an info banner on the login and on the stage. Commit `feat(app): icon set, Poleiro logo component and banner classes`.

### Task 7: The frame — sky, stars, sidebar

Reference: PAGE:211–248 and `neoSide` (PAGE:767–776).

**Files:**
- Modify: `app/src/ui/shell.css`, `app/src/ui/Sidebar.tsx`, `app/src/theme/base.css` (`body` background is `--sky`), `app/src/ui/icons.tsx` (the `mark` icon goes: the logo replaces its only use)

- [ ] **Step 1:** Background: the window is the sky. A `.stars` layer (ten dots in `--star`, positions and sizes of PAGE:213–221, no animation) is the first child of whatever shows it; this task adds the class, later tasks place it.
- [ ] **Step 2:** Sidebar: a floating panel (256 px, 10 px gap, radius 18, a faint hairline, no border). Head: `<Logo variant="tile" size={30} />`, the name in the title font at 20 px, and for admins the administration button with the **shield** icon. Channel rows, presence and the own-user bar as in the reference; the current room's icon is the only accent in the list.
- [ ] **Step 3:** The stage is not a panel: no background, no border; it sits on the sky.
- [ ] **Step 4:** `npm run check`, `npm run build`. Headless at 1280 × 800 and 960 × 600: sidebar with an admin and with a member, a room with people, one of them speaking, muted and sharing. Commit `feat(app): sky background and the new sidebar`.

### Task 8: Stylesheet rules — type scale, lines, motion

**Files:**
- Modify: `app/src/ui/shell.css`
- Create: `app/src/ui/shell-css.test.ts` (reads `shell.css` as text)

- [ ] **Step 1: Failing tests** on the stylesheet's text:
  - `font sizes come from the scale`: every `font-size` is `var(--t-…)` or `var(--d-…)`, except inside `.avatar…` rules (initials).
  - `the accent is never a text color`: no declaration `color: var(--accent)`.
  - `nothing but the canto runs longer than 200 ms`: every `transition` and `animation` duration is ≤ 200 ms, except the canto's animation.
  - `only what floats has a border`: no `border:` with a width on `.side`, `.stage`, `.ptile`, `.player`, `.card`, `.share-card`.
- [ ] **Step 2:** `npm run check` → FAIL (42 `font-size` declarations in 14 sizes today; `.tag.admin`; the seven borders of finding 12).
- [ ] **Step 3:** Implement. Sizes map to the nearest step, a half going down: 11–12.5 → `--t-xs`, 13–13.5 → `--t-sm`, 14–15 → `--t-md`, 16–17 → `--t-lg`, 19 → `--t-xl`; dialog and page titles (the three 21 px `h2`) → `--d-sm` in the title font; 28 → `--t-2xl`. Controls get `box-shadow: inset 0 0 0 1px var(--line)` in place of a border; floating surfaces get a line and a shadow. Dialogs, popovers and menus open with one short animation (opacity and a 4 px rise, 160 ms). `.tag.admin` becomes `--text` on a neutral chip.
- [ ] **Step 4:** `npm run check`, `npm run build`. Headless: settings dialog, volume popover, administration page (scrollbars and native controls draw dark; nothing lost its separation). Commit `feat(app): type scale, lines and motion rules in the stylesheet`.

### Task 9: Out of a call

Reference: PAGE:789–792, 305–313 (and the 960 px variant at PAGE:1127–1129).

**Files:**
- Create: `app/src/ui/home-model.ts`, `app/src/ui/home-model.test.ts`, `app/src/ui/Home.tsx`
- Modify: `app/src/ui/Stage.tsx`, `app/src/ui/Shell.tsx`, `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: `SidebarChannel` (`shell-model.ts`), `copy.shell.join`.
- Produces:
  - `type HomeRoom = { id: number; name: string; people: { id: number; name: string }[] }`
  - `type HomeView = { kind: "loading" } | { kind: "no-rooms"; isAdmin: boolean } | { kind: "rooms"; headline: string; line: string | null; primary: HomeRoom; others: HomeRoom[] }`
  - `homeView(channels: SidebarChannel[] | null, isAdmin: boolean): HomeView`
  - `countWord(n: number): string` — "Uma", "Duas", "Três", "Quatro", "Cinco", "Seis"; from 7 on, the digits.
  - `namesLine(names: string[]): string`
  - `StageProps` gains `home: HomeView`, `onJoin(channelId: number): void`, `onOpenAdmin(): void`; `Shell` passes `homeView(state ? sidebarChannels(…) : null, me.is_admin)`.
- Copy (`copy.home`): `nobody: "Ninguém em chamada agora"`, `noRooms: "Nenhuma sala ainda"`, `createRoom: "Criar sala"`, `askAdmin: "Peça a quem administra o servidor para criar uma sala."`, `join: "Entrar"`, `empty: "ninguém"`. `copy.stage.empty` and `copy.stage.noCall` are removed; out of a call the stage's `aria-label` is `copy.shell.outOfCall`, which stays for the own-user bar.

- [ ] **Step 1: Failing tests** in `home-model.test.ts`:
  - `no state yet is loading`: `homeView(null, true)` → `{ kind: "loading" }`.
  - `no room`: `homeView([], false)` → `{ kind: "no-rooms", isAdmin: false }`.
  - `nobody anywhere`: headline "Ninguém em chamada agora", `line` null, `primary` is the first room of the list.
  - `the fullest room leads`: rooms with 1, 3 and 2 people → primary is the one with 3; headline "Três pessoas em Sala principal"; line "bia, leo.k e marina estão conversando agora."; `others` are the other two in list order.
  - `a tie goes by list order`: two rooms with 2 people → the first.
  - `one person`: "Uma pessoa em Madrugada" and "duda está lá agora."
  - `two people`: "Duas pessoas em …" and "ana e bia estão conversando agora."
  - `more than three names`: five people → "ana, bia, caio e mais 2 estão conversando agora."
  - `seven and more use digits`: "7 pessoas em Jogatina".
  - `long names pass through whole`: a 40-character room and a 32-character user are in the texts untruncated (the CSS wraps them).
- [ ] **Step 2:** `npm run check` → FAIL. Implement the model, then `Home.tsx`: headline (`h1`, `--d-md`), line, primary button "Entrar em <sala>", the other rooms with who is in each ("ninguém" when empty) and "Entrar", and `<Logo variant="symbol" />` on the right (230 px; 180 px at the minimum window). No "Fora de chamada" title: the header shows only the connection mark. `loading` draws nothing but the header. `no-rooms`: "Nenhuma sala ainda", plus "Criar sala" for an admin (opens the administration page) or the `askAdmin` line. Error, drop and notice banners stay at the top. Stars on.
- [ ] **Step 3:** `npm run check`, `npm run build`. Headless at both sizes: nobody anywhere; people in two rooms; one room with a 40-character name and a 32-character user (Review Focus 2: the headline wraps, the logo is not covered); the page before `hello_ok` (Review Focus 1). Commit `feat(app): out-of-call screen shows where everyone is`.

### Task 10: In a call — the perch and the stage header

Reference: PAGE:778–782, 250–270; the tightened sketch at PAGE:1151–1154.

**Files:**
- Create: `app/src/ui/perch-model.ts`, `app/src/ui/perch-model.test.ts`, `app/src/ui/Perch.tsx`
- Modify: `app/src/ui/Stage.tsx`, `app/src/ui/Avatar.tsx` (size `"xl"`, 84 px), `app/src/ui/shell-model.ts` (+ test), `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: `Tile`, `statusMarks` (`shell-model.ts`), `VolumePopover`.
- Produces:
  - `const PERCH = { slot: 124, gap: 40, pad: 40, tightGap: 18, tightPad: 12 } as const`
  - `type PerchLayout = { gap: number; pad: number; rows: number[] }` (people per branch, fuller first)
  - `perchLayout(count: number, width: number): PerchLayout` — `width` is the perch container's width. Nobody → no rows. One branch at 40 / 40 when `count × 124 + (count − 1) × 40 + 80 ≤ width`; else one branch at 18 / 12 when `count × 124 + (count − 1) × 18 + 24 ≤ width`; else `perLine = max(1, floor((width − 24 + 18) / 142))`, `branches = ceil(count / perLine)`, an even split with the fuller branches first, and the 40 / 40 spacing when the fullest branch fits it, else 18 / 12.
  - `perchRows<T>(people: T[], layout: PerchLayout): T[][]`
  - `stageMeta(people: number, liveShares: number, watching: boolean): string` in `shell-model.ts` — "4 na chamada", "1 na chamada"; while watching, "1 tela ao vivo", "3 telas ao vivo".
  - `<Perch tiles … />` keeps the volume popover behaviour of today's tiles (a click on someone else opens it; mine has none).

- [ ] **Step 1: Failing tests** in `perch-model.test.ts`:
  - `(4, 904)` → `{ gap: 40, pad: 40, rows: [4] }`; `(5, 994)` → `[5]` at 40; `(6, 994)` → `[6]` at 18 / 12; `(4, 674)` → `[4]` at 18 / 12.
  - At 674: `5 → [3, 2]`, `6 → [3, 3]`, `9 → [3, 3, 3]` at 40 / 40; `7 → [4, 3]`, `8 → [4, 4]`, `13 → [4, 3, 3, 3]` at 18 / 12.
  - `(7, 994)` → `[4, 3]` at 40 / 40.
  - `(0, 674)` → `rows: []`; `(3, 100)` → `[1, 1, 1]`.
  - `everyone is placed exactly once`: for every count 0–30 and widths 300–2000 in steps of 50, the rows sum to the count, differ by at most one and are in non-increasing order; `perchRows` returns the people in their original order.
  - `stageMeta`: the four strings above.
- [ ] **Step 2:** `npm run check` → FAIL. Implement the model, then `Perch.tsx`: it measures its own width (`ResizeObserver`) and draws one branch line per row. Each person: avatar 84 px, name, status ("falando", "você", "microfone desligado"); mic off is a badge on the avatar as well; audio off shows the head-off icon in the badge; whoever shares gets the "ao vivo" mark with the screen icon under the name.
- [ ] **Step 3:** The canto: the ring plus two rings that travel outwards (2.6 s, the second 1.3 s later; PAGE:266–268). Under `prefers-reduced-motion`: one still ring, no second one (PAGE:269). **It animates only `transform` and `opacity`**: the travelling rings are their own elements, and the avatar's ring does not animate. A new case in `shell-css.test.ts`, written first and seen failing: `the canto animates only transform and opacity` (every declaration inside the canto's `@keyframes` is `transform` or `opacity`).
- [ ] **Step 4:** Stage header in a call: room name (`h2`, `--d-sm`), `stageMeta`, and the connection mark: 12 px and `--faint` while connected, 14 px in the state's color otherwise. When the branches do not fit the height, the perch scrolls and the header and the dock stay. Stars on while no share is watched.
- [ ] **Step 5:** `npm run check`, `npm run build`. Headless with two clients at both sizes: speaking, muted, deafened, a 32-character name (one line with an ellipsis inside its 124 px); the same with `-ReducedMotion`; resizing 1280 → 960 with a volume popover open (Review Focus 3). Only two test accounts exist, so the branches for 5, 7 and 9 people are seen with a temporary local edit that repeats the people in `Perch.tsx`: one screenshot of each at 960 × 600 goes in the report, and the edit is reverted before the commit (`git diff` shows nothing of it).
- [ ] **Step 6:** Commit `feat(app): the perch, the canto and the call header`.

### Task 11: Dock and the "Compartilhando" menu

Reference: PAGE:271–280, 782, 799–800.

**Files:**
- Create: `app/src/ui/Menu.tsx`
- Modify: `app/src/ui/shell-model.ts` (+ test), `app/src/ui/layers.ts` (+ test), `app/src/ui/Stage.tsx`, `app/src/ui/Shell.tsx`, `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Produces (replaces `DockShareButton` / `dockShareButtons`):
  - `type DockShare = { kind: "start"; disabled: boolean; label: string } | { kind: "live" }`
  - `dockShare(share: ShareState, canShare: boolean): DockShare` — live → `{ kind: "live" }`; picking → disabled, label "Compartilhar"; `!canShare` → disabled, label "Aguardando o servidor"; else enabled, "Compartilhar".
  - `menuMove(count: number, index: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End"): number` in `layers.ts` (wraps).
  - `<MenuButton label icon className items={[{ id, label, icon, danger? }]} onSelect(id) />`: `aria-haspopup="menu"`, `aria-expanded`; Enter, Space or ArrowDown opens on the first item; arrows, Home and End move; Escape (through `useEscapeLayer`) and a click outside close it and give the focus back; choosing closes it.
  - `StageProps`: `shareButtons` and `canShare` are replaced by `share: DockShare`; `onShareAction(action: "start" | "swap" | "stats" | "stop")`.
- Copy: `copy.stage.dock.sharing: "Compartilhando"`, `swapShare: "Trocar o que compartilho"`, `waitingServer: "Aguardando o servidor"`, `leave: "Sair"`, `leaveLabel: "Sair da chamada"` (the button's `aria-label`).

- [ ] **Step 1: Failing tests:** `dockShare` for idle + can share, idle + cannot, picking, live; `menuMove` (down from the last wraps to 0, up from 0 to the last, Home, End, count 1).
- [ ] **Step 2:** `npm run check` → FAIL. Implement. The dock is one pill bar: Microfone (keeps the push-to-talk hint of 3c), Áudio, the share button, a separator, Sair. While sharing, the share button is "Compartilhando" with the chevron and opens the menu above it: "Trocar o que compartilho", "Estatísticas", "Parar de compartilhar" (danger). The separate "Estatísticas" button is gone.
- [ ] **Step 3:** `npm run check`, `npm run build`. Headless: the dock idle, waiting for the server, and live with the menu open by keyboard; each item does what the old buttons did. Commit `feat(app): one dock bar and the Compartilhando menu`.

### Task 12: Shares — the rail, watching, the on-video bar

Reference: PAGE:281–304, 794–800. "Shares available, none watched" is not drawn: it is the perch of Task 10 with the rail of PAGE:295–300 beside it.

**Files:**
- Modify: `app/src/ui/ShareGrid.tsx`, `app/src/ui/SharePlayer.tsx`, `app/src/ui/Stage.tsx`, `app/src/ui/shell-model.ts` (+ test), `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Consumes: `shareLayout` (unchanged: `"cards-only" | "solo" | "split"`), `Perch`, `stageMeta`.
- Produces: `playerControls(p: { compact: boolean; audio: boolean; canDetach: boolean }): ("volume" | "detach" | "stats" | "fullscreen" | "unwatch")[]` — compact → `["unwatch"]`; else volume (only with audio), detach (only when it can), stats, fullscreen, unwatch, in that order.
- Copy: `copy.share.yourScreen: "Sua tela"`.

- [ ] **Step 1: Failing tests** for `playerControls`: compact; main with audio and detach; main without audio; main where picture-in-picture is unavailable.
- [ ] **Step 2:** `npm run check` → FAIL. Implement.
  - **Nobody watched:** the perch keeps the main area; a 208 px rail shows as soon as anyone shares: my own share as a thumbnail captioned "Sua tela", one card per sharer (avatar, name, "ao vivo", "Assistir").
  - **Watching:** the main share takes the perch's place, the rail stays, the people go to a compact strip under the video (30 px avatars); no stars. Header count: "N telas ao vivo".
  - **On the main video:** a chip with avatar, name and "ao vivo" (top left) and one icon bar (bottom center): volume icon with its slider, Destacar, Estatísticas, Tela cheia, a separator, Parar de assistir. Each button has an `aria-label` and a tooltip drawn from it (shown on hover and on keyboard focus).
  - The slot list stays one flat list in the same order; the `<video>` elements, `disablePictureInPicture` and the "Destacado" state are untouched.
- [ ] **Step 3:** `npm run check`, `npm run build`. Headless with two clients at both sizes: B shares and A does not watch (rail beside the perch); A watches (bar, chip, strip); A also shares ("Sua tela"); a 32-character sharer name in the rail card (Review Focus 2); tooltips by keyboard focus.
- [ ] **Step 4 [needs ok]:** In the real app with `share-clients.ps1`: "Destacar" still opens the picture-in-picture, "Tela cheia" covers the monitor and its bar still works, minimizing still unsubscribes the video.
- [ ] **Step 5:** Commit `feat(app): share rail, watching layout and the on-video icon bar`.

### Task 13: Login and the update-required screen

Reference: PAGE:786–788, 314–332.

**Files:**
- Create: `app/src/ui/Gate.tsx` (the frame both screens share: stars, logo tile 76 px, name at `--d-lg`, the line "Voz e tela para o seu grupo.", a card)
- Modify: `app/src/ui/LoginScreen.tsx`, `app/src/App.tsx`, `app/src/ui/login-model.ts` (+ test), `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Produces: `serverLabel(url: string): string` in `login-model.ts` — the host of a saved address ("https://meu-pc.tailnet.ts.net" → "meu-pc.tailnet.ts.net"; with a port, host and port; anything unparsable comes back as it is).
- Copy: `copy.login.tagline: "Voz e tela para o seu grupo."`, `serverShort: "Servidor"`, `changeServer: "Trocar"`.

- [ ] **Step 1: Failing test** for `serverLabel` (the three cases above).
- [ ] **Step 2:** `npm run check` → FAIL. Implement. No inline style is left in `LoginScreen.tsx` or in the update screen of `App.tsx`. "Entrar / Criar conta" is a segmented control (`role="tablist"`), so the card has one primary button. A saved address shows as one line, "Servidor <host>" with "Trocar", which brings the field back; with no saved address the field shows as today. Fields use `--bg` with the inset line; the focus ring is the accent. The first-account notice is `--text` on a neutral chip. The login behaviour (setup check on blur and submit, errors, the invite field) does not change.
- [ ] **Step 3:** The update-required screen uses the same frame: the text, "Tentar de novo" (primary) and "Sair".
- [ ] **Step 4:** `npm run check`, `npm run build`. Headless: login with and without a saved address, "Criar conta" with and without the invite field, the first account, an error banner; the update screen (forced in a dev run, not committed). Commit `feat(app): login and update screens in the new frame`.

### Task 14: Settings and the remaining dialogs

Reference: PAGE:801–810, 333–356.

**Files:**
- Modify: `app/src/ui/SettingsDialog.tsx`, `app/src/ui/VoiceSettings.tsx`, `app/src/ui/shell.css`, `app/src/copy.ts`; class-only touches in `ShareDialog.tsx`, `DiagnosticsPanel.tsx`, `AdminPage.tsx`, `AccountSettings.tsx`, `ShareSettings.tsx`, `VolumePopover.tsx`

**Interfaces:**
- Copy (`copy.voiceSettings.groups`): `devices: "Dispositivos"`, `ptt: "Apertar para falar"`, `sensitivity: "Sensibilidade do microfone"`, `processing: "Tratamento do som"`, `window: "Janela"`; `copy.voiceSettings.threshold: "limite"`. "Testar microfone" arrives in Task 15.

- [ ] **Step 1:** Settings dialog: the menu items get icons (mic, screen, user); the title is `h2` at `--d-sm`; close is an icon button (`aria-label` "Fechar") that still takes the first focus.
- [ ] **Step 2:** Voz e áudio: each group opens with its title (`h3`), in this order: Dispositivos, Apertar para falar, Sensibilidade do microfone, Tratamento do som, Janela. The titles that were already labels keep labelling their controls (`aria-labelledby`). The meter is 34 px high and its threshold marker carries "limite".
- [ ] **Step 3:** Controls drawn with the tokens, same elements as today: ranges (4 px track in `--line`, filled in `--accent` up to the value, a 14 px thumb in `--text`), selects (`--bg`, inset line, a chevron), switches (38 × 22), segmented controls (PAGE:320–322).
- [ ] **Step 4:** The screens with no drawing (administration, share dialog, volume popover, diagnostics, account, share settings) get the tokens, the title font and these controls; their structure does not change.
- [ ] **Step 5:** `npm run check`, `npm run build` (the stylesheet tests of Task 8 stay green). Headless: each settings tab, each dialog and the administration page at both sizes. Commit `feat(app): settings groups and restyled controls`.

### Task 15: "Testar microfone"

**Files:**
- Create: `app/src/voice/mic-test.ts`, `app/src/voice/mic-test.test.ts`
- Modify: `app/src/voice/gate-window.ts` (+ test), `app/src/voice/gate-worklet.ts`, `app/src/voice/mic.ts`, `app/src/voice/room.ts` (+ test), `app/src/ui/shell-model.ts` (+ test), `app/src/ui/VoiceSettings.tsx`, `app/src/copy.ts`, `app/src/ui/shell.css`

**Interfaces:**
- Produces (`mic-test.ts`):
  - `const MIC_TEST_MS = 5000`
  - `type MicTestPhase = "idle" | "recording" | "playing"`
  - `type MicTestDeps = { record(ms: number): { done: Promise<Blob>; cancel(): void }; play(clip: Blob): { done: Promise<void>; cancel(): void }; hold(on: boolean): void; onError?(e: unknown): void }`
  - `type MicTest = { readonly phase: MicTestPhase; subscribe(fn: () => void): () => void; toggle(): void; stop(): void }`
  - `createMicTest(deps: MicTestDeps): MicTest`
- Produces (`GateWindow`): `setHold(on: boolean): void` — while held the output falls to silence with the gate's own fall ramp and `open` is false; the gate keeps stepping, so its noise floor has no gap.
- Produces (`Mic`): `readonly monitor: MediaStream` (the treated audio as the gate lets it through, ignoring push-to-talk and the hold; never published) and `setHold(on: boolean): void`.
- Produces (`Call`): `setMicHold(on: boolean): void`; `CallView.micHeld: boolean`, false again whenever the Mic stops. `withMySpeaking` returns my ring off while `micHeld`.
- The worklet gets a second output for the monitor, fed by a second `NoiseGate` + `GateWindow` that receive the same `mode` messages and never `talk` or `hold`.
- Copy (`copy.voiceSettings.micTest`): `title: "Testar microfone"`, `hint: "Grava 5 segundos do seu microfone, com os ajustes desta tela, e toca de volta."`, `start: "Testar microfone"`, `recording: "Gravando…"`, `playing: "Reproduzindo…"`, `held: "Os outros não ouvem você enquanto a gravação toca."`, `failed: "Não foi possível gravar o teste. Tente de novo."`

- [ ] **Step 1: Failing tests.**
  - `mic-test.test.ts` (fake deps): `toggle` from idle → recording, `record(5000)` called, no hold; the recording resolves → playing, `hold(true)` then `play`; the playback resolves → idle, `hold(false)`; `toggle` while recording → `cancel`, idle, `hold` never called; `toggle` while playing → `cancel`, `hold(false)`, idle; `stop` in each phase ends in idle with the hold released; a rejected `record` or `play` → idle, hold released, `onError` called; listeners fire on every phase change and never twice for the same phase.
  - `gate-window.test.ts`: held with a loud input → the output is all zeros within one window and `open` is false; released → the output returns; the floor measured across a hold equals the one without it.
  - `room.test.ts`: `setMicHold(true)` reaches the Mic and the view; leaving the call clears `micHeld`. `shell-model.test.ts`: `withMySpeaking` is off while held, with push-to-talk on and off.
- [ ] **Step 2:** `npm run check` → FAIL (lines in the report). Implement.
- [ ] **Step 3:** In `VoiceSettings.tsx`, the group "Testar microfone" after "Tratamento do som": the hint and one button whose text follows the phase. `record` is a `MediaRecorder` on `mic.monitor` (the preview Mic out of a call, the call's Mic in one: never a new capture); `play` is an `<audio>` element on the chosen output device; `hold` is `call.setMicHold` in a call and nothing out of one. While it plays in a call the notice `held` shows under the button. The test stops when the dialog closes, when the target Mic changes (joining or leaving a call) and when the input device is lost. Nothing is saved: the clip's object URL is revoked when it ends. The clip is what was recorded: a setting changed afterwards is heard in the next test, not in this playback.
- [ ] **Step 4:** `npm run check`, `npm run build`. Headless with two clients (fake microphones), on the test stack:
  - out of a call: the button goes through the three states and the recording plays;
  - in a call, B recording: A still receives B's audio (level on the received track);
  - in a call, B playing: A receives silence from B, B's mute icon does **not** show on A, and B sees the notice; afterwards A receives B again;
  - with push-to-talk on and the key up, the test still records sound while A receives silence throughout;
  - closing the dialog while playing: A receives B again within a second (Review Focus 5).
- [ ] **Step 5 [needs ok]:** In the real app, one test out of a call and one in a call with speakers: by ear, the recording is what the settings on screen should give.
- [ ] **Step 6:** Commit `feat(app): Testar microfone in Voz e audio`.

### Task 16: Harness fixes (from the 3c live checks)

Both are bugs: find the root cause first and state it in the report before changing anything.

**Files:**
- Modify: `app/scripts/share-clients.ps1`

- [ ] **Step 1 [needs ok]:** Reproduce: `share-clients.ps1 -Start -App exe` does not give the shell back, also with its output redirected to a file. Find which process or handle keeps it (first thing to check: the children started without redirection inherit the caller's output handles). Fix it. Done when `-Start` returns within 10 s of printing "Logs:", three times in a row, from an interactive shell and with the output redirected.
- [ ] **Step 2 [needs ok]:** `-Stop` loses a `localStorage` write made just before it, because client A is killed. `-Stop` first asks client A to quit through the app's own path (`quit_now` → `app.exit(0)`; the X only hides to the tray), waits up to 5 s for the process to end, and kills only what is left. Done when a key written through CDP right before `-Stop` is read back after the next `-Start`, three times in a row.
- [ ] **Step 3:** The script's header comments say what changed. Commit `fix(scripts): share harness returns the shell and stops client A cleanly`.

### Task 17: Checks, results, M1 guide, project notes

**Files:**
- Create: `docs/plans/2026-11-10-plan-3d-results.md`
- Modify: `docs/plans/2026-11-07-roadmap.md` (row 3d), `CLAUDE.md` (only after the user's ok)

- [ ] **Step 1:** Results file: per task, what was done, the test counts, the decisions and every [needs ok] step with its state.
- [ ] **Step 2 (mandatory checks):**
  - installer size before and after the font, and the growth (from Task 5);
  - the contrast table: output of `node design/tools/contrast.mjs --css app/src/theme/tokens.css`, sky rows included;
  - **[needs ok]** idle RAM on the release build: `measure-idle-ram.ps1`, logged in with a test account, not in a call → < 150 MB (3c: 104.9 MB);
  - **[needs ok]** CPU of who listens (user, 2026-11-10): release exe in a call on the test stack, window visible on the perch, the other client speaking from a WAV (`share-clients.ps1 -Start -App exe -MicFileB <speech.wav>`), so the canto runs; `measure-call-load.ps1 -Seconds 30` on the listener. Record min / median / max and compare with 3c's **0.6 % median** (clean run 0.0 / 0.6 / 1.6). A median above 0.9 % (the highest median 3c recorded) goes to the user with the number before the task closes;
  - one pass of every screen with `-ReducedMotion`: no transition, the canto still;
  - the final installer (`npm run tauri build -- --bundles nsis`): size and SHA-256.
- [ ] **Step 3:** Final whole-branch review (Fable, xhigh), then its fixes.
- [ ] **Step 4:** M1 guide in pt-BR in the results file, for the user and cri, one test at a time: the icon in the taskbar and in the installer; the three tray states; each screen against the review page; the perch with both in a call and the canto; a share watched, detached and in full screen; "Testar microfone" out of a call and in a call (the other confirms they do not hear the repetition); one pass with the Windows reduce-animations option on.
- [ ] **Step 5:** Propose to the user the `CLAUDE.md` notes (palette "Crepúsculo" in place of "Noite"; the accent is never text; `design/` and what stays outside; the font's four conditions and where the file is; the tray states; `ui-shots.ps1` for headless checks; "Testar microfone" records from the Mic's monitor). Apply them only with the user's ok. Roadmap row 3d → done, with the date.
- [ ] **Step 6:** Commit `docs(plan-3d): results, checks and the M1 guide`. Merge and push wait for the user.
