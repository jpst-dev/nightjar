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
