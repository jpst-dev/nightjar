# Custom title bar — results

Plan: `docs/plans/2026-11-11-plan-title-bar.md`. Spec: "Window frame (custom title bar; user-approved 2026-11-11)".

## Task 1: frameless window check (2026-11-11)

Setup: `tauri.conf.json` `main` window with `"decorations": false` and `"theme": "Dark"` (not committed, reverted
after), `npm run tauri dev` in the worktree with `WEBVIEW2_USER_DATA_FOLDER` in a scratch dir (login screen, no
session). One run, with the user's ok in chat; open before the run: Steam client (no game), Discord, Brave,
IdleDeck (user: unrelated to games), Windows Terminal (LiveKit); no `patio`, no anti-cheat. Screen captures by
`GetWindowRect` + `CopyFromScreen`, no input sent. Display: 3840 × 2160 primary plus a second monitor.

| Check | How | Result |
|---|---|---|
| Border colour | screen capture, pixel 1 px inside the top edge | neutral gray, `rgb(58, 58, 58)` on the top edge (the sky right below is `rgb(8, 10, 19)`); corners rounded by the system |
| a) Alt+Space | user, by hand | ok: the system menu opens |
| b) Resize, 4 edges + 4 corners | user, by hand | ok |
| c) Win+↑, maximized fits the screen | user, by hand (visual) | ok, nothing cut |
| d) Win+Z | user, by hand | ok: the layouts flyout opens |

Note: the first capture caught another window in front (the new window did not come to the front); it was deleted,
and the user brought Nightjar to the front for the second one.

## Decisions from Task 1

- **Border fix: needed (Task 5 runs).** The border is not white, but a neutral gray that does not belong to the
  palette next to the indigo sky; the criterion agreed with the user was "light, or out of place against the sky".
  Task 5 sets it to `--line` (`#2e3454`) with the approved `Win32_Graphics_Dwm` feature.
- **Tab order: `IN_TAB_ORDER = false`.** Alt+Space opens the system menu on the undecorated window, so the
  controls stay out of the Tab order, like native caption buttons.
- Resize handles and the maximized size work as the spec assumes; no change.

## Early look after Tasks 2–5 (2026-11-11, before 4b's merge)

Branch at `27478a9`. One run of `npm run tauri dev` with a scratch WebView2 profile, login screen only (no account,
no backend), with the user's ok; open before the run: Brave, Discord, IdleDeck, Settings, Windows Terminal; no
`patio`, no anti-cheat. Captures by `GetWindowRect` + `CopyFromScreen` (deleted afterwards); no input sent.

| Check | How | Result |
|---|---|---|
| Border colour | capture, pixel 1 px inside the top edge | `rgb(46, 52, 84)` = `--line` `#2e3454` (was `rgb(58, 58, 58)`); corners rounded |
| Strip and controls | capture | three flat controls at the top right, app glyphs, maximize as a rounded square |
| Maximized | user double-clicked the strip; capture | restore glyph shown; window rect `-11,-11,3851,2171` on a 3840 × 2160 screen (150 %), close glyph on screen rows 19–28 (centre 24 px = 16 CSS px): the strip starts at the screen's top, nothing cut |
| Hover, pressed X, drag, double-click, corner hits X when maximized, restore, minimize, Tab skips the controls, X hides to the tray | user, by hand | all ok |

Still open for Task 6 (after Task 0): the main screen (stage offset under the strip, sidebar head drag), the test-stack
captures, the installer and the user's M1 list.

## Task 0: onto `main` after 4b (2026-11-12)

- `git rebase main` (4b at `6a49aa1`), as the user asked. Conflicts:
  - `tauri.conf.json`: kept 4b's `"dragDropEnabled": false` and CSP, plus `"decorations": false` and `"theme": "Dark"`.
  - `lib.rs`: kept 4b's `dev_url` and `on_navigation`, plus `let window = …` and `window_border::apply(&window)`.
  - `App.tsx`, `shell.css` and `shell-css.test.ts` merged on their own.
- Re-checks:
  - 4b changed none of the offsets of `.stage`, `.page` or `.gate`.
  - `.scrim` is still at `z-index: 10`, under the strip at 20.
  - 4b's image viewer (`.viewer`, fixed, `z-index: 10`) sits under the strip like the other dialogs. Its close
    button (40 × 40, 14 px from the top and the right) reached y 14–54, under Maximizar/Fechar (y 0–32), so a
    click on its upper part would hit the window controls. Fix: `.viewer-top` starts at `--titlebar-h + 6px`
    (test `the_image_viewer_top_row_starts_below_the_strip`, plus the viewer in `the_title_bar_sits_above_the_dialogs`).
- Checks:
  - `npm run check`: 1014 tests passed.
  - `npm run build`: exit 0.
  - `cargo test`: 98 tests passed.
  - `cargo clippy --all-targets -- -D warnings`: exit 0.
  - Contrast gate: exit 0.

## Task 6: contrast row, checks and the windowed look (2026-11-12)

- Contrast row `{ fg: "text", bg: "danger", min: 3, what: "Ícone do fechar pressionado" }`: `ok    3.06  (min 3)  text on danger`;
  `CONTRAST EXIT 0`.
- Checks (after the rebase and the viewer fix):
  - `npm run check`: `Test Files  64 passed (64)`, `Tests  1014 passed (1014)`.
  - `npm run build`: exit 0, with Vite's 500 kB chunk-size warning.
  - `cargo test`: `test result: ok. 98 passed; 0 failed`.
  - `cargo clippy --all-targets -- -D warnings`: exit 0.
- Windowed look. One run with the user's ok. Open before the run: Steam client (no game), Discord, Brave, IdleDeck,
  Windows Settings, Windows Terminal (LiveKit); no anti-cheat, no `patio`.
  - Setup: definitive stack stopped, test stack started (`./data/e2e`). `npm run tauri dev` in the worktree, with a
    scratch WebView2 profile and CDP 9222. Logged in as `e2e-admin`; the form was filled in the page over CDP (no OS
    input), with the password read from `backend/e2e-password.local.txt` and never printed.
  - Captures by `GetWindowRect` + `CopyFromScreen`, with Nightjar as the foreground window each time. They are
    not kept in the repo; they were sent to the user in chat.

| Capture | Window rect | Result |
|---|---|---|
| Login | `38,38,1980,1251`, not zoomed | Strip full width, controls only; border `rgb(46, 52, 84)` (`--line`); card centered |
| Main, out of a call | same | Sidebar from the top; strip over the stage column only; stage header at 32 px; border `rgb(46, 52, 84)` |
| Main, maximized (user pressed Win+↑) | `-11,-11,3851,2171`, zoomed | Viewport 2560 × 1440 CSS at 1.5 (the whole 3840 × 2160 screen, nothing cut); `.win-ctl` `x 2436..2560, y 0..32` (Fechar reaches the corner); the middle control reads "Restaurar"; `.stage-head` top 32 |

  - Quit through the app's own path (`quit-requested` over CDP), the test stack stopped, and the definitive stack
    started again (`config.local.toml`, ports 3100 and 7880).
- Not checked on screen: the image viewer with the fix (its geometry is pinned by
  `the_image_viewer_top_row_starts_below_the_strip`); it goes in M1.

- Installer: `npm run tauri build -- --bundles nsis` exit 0, `Nightjar_0.1.0_x64-setup.exe` (1.88 MiB) in
  `app/src-tauri/target/release/bundle/nsis/` of the worktree.

## M1 checklist (user, with the branch's installer)

The installer is for this check only, not for the group: the group's installer is built after the merge.

1. Drag the window by the strip and by the sidebar head; double-click both to maximize and restore. Do it on login,
   main and (if reachable) update-required. The admin button in the sidebar head still opens administration.
2. Resize on the 4 edges and 4 corners.
3. Win+←/→/↑/↓, Win+Z (layouts from the keyboard), Alt+Space (system menu), Alt+F4.
4. Fechar with "Fechar para a bandeja" on (hides to the tray, the call stays) and off (quits).
5. Maximize: the middle control turns into Restaurar (two squares) and back; the screen's top-right corner hits Fechar.
6. Display scale 100 / 125 / 150 %, and the window on the second monitor (maximize there too).
7. Tray "Abrir" and a second launch of Nightjar both bring the window back.
8. Screen share in full screen: the video covers the strip (as the spec says) and Esc gives it back. Detached
   ("Destacar"): the strip and controls stay usable and in place.
9. Windows' share picker still lists the window as "Nightjar".
10. Image viewer (4b): open an image in a room's chat; the X closes the image, and the window controls above it still
    work.

## Final whole-branch review (2026-11-12)

Reviewer verdict: "With fixes". No critical issues; the rebase resolution and every required constraint were checked.

- Important, fixed: a click focused the window buttons (`tabIndex = -1` only keeps them out of the Tab order). So
  Space/Enter repeated the last window action, a click on Maximizar took the focus out of the composer, and a
  modal's focus escaped. Now `WinButton` cancels `mousedown`, so the focus stays where it was; the click still fires.
  Test: `a_press_keeps_the_focus_where_it_was`.
- Minor, fixed: a dialog taller than the window started at y = 24, under the strip. `.scrim` now has `padding-top`
  of `--titlebar-h + 8px`. Test: `a_tall_dialog_starts_below_the_strip`.
- Minor, fixed: M1 item 8 now says that in full screen the video covers the strip, as the spec says.
- After the fixes: `npm run check` 1016 tests passed, `npm run build` exit 0. Rust unchanged.

## M1 (2026-11-12)

The user ran the whole checklist with the branch installer (`8ea9aa1`): all ok.
