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
