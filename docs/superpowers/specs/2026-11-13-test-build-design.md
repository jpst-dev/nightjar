# Test build ("Nightjar Teste") — design

Status: draft for the user's approval (2026-11-13).

## Intent

The user wants to try what is on `main` before it goes out in a release, on their own PC, next to the
installed Nightjar. If the test build looks right, the same commit is released as today. Only the user
installs it; the friends keep getting releases only.

## Goals

- A second app, "Nightjar Teste", installed side by side with Nightjar: its own install folder, Start menu entry,
  WebView2 profile (login, preferences, per-server storage), single-instance key and notification identity.
- Built from `main` (any clean commit) by anyone, an agent included: no signing key, nothing published.
- Easy to tell apart: its name everywhere Windows shows one, and a visible "TESTE" mark inside the app with the
  commit it was built from.
- Promotion unchanged: when the user is happy, `deploy/release.ps1` from the same commit.

## Non-goals

- No test channel in the updater, no automatic updates for the test build (approach B, not chosen).
- Not for the friends; never handed out (same unsigned-build risk as 0.2.0's Defender flag).
- No test server or test database: it talks to the real server with the user's own account.
- No distinct app or tray icon in this step (the name and the in-app mark tell them apart; an icon variant can
  come later if the two get mixed up).

## Approaches

- **A. Local test installer (chosen by the user, 2026-11-13):** a build script makes a "Nightjar Teste" installer
  from the current commit; the user installs it over the previous test build. The test app's updater is off.
  Cheap, no GitHub, no key; an agent can build it.
- B. A test channel in the updater: the test app updates itself from a separate signed feed. Each test version
  needs the user's key and a publish step. Not chosen.
- Rejected early: the same app with a "profile" switch. It would share the install folder, the single-instance key
  and the updater, so it cannot sit next to the installed Nightjar.

## Design

- **Config:** `app/src-tauri/tauri.test.conf.json`, merged over `tauri.conf.json` the way
  `tauri.updtest.conf.json` is: `productName` "Nightjar Teste", `identifier` `dev.jpst.voiceapp.test`. Everything
  keyed on the identifier (install folder, WebView2 data, single instance, toasts) follows from that.
- **Updater off:** the test app's updater answers `disabled` with the log reason `test build`, decided from the
  identifier (`dev.jpst.voiceapp.test`), with a unit test like the others in `updater.rs`. Without it, the test app
  would download the production installer from the real endpoint.
- **In-app mark:** the title strip shows a small "TESTE · <short commit>" tag, from a build-time value the script
  sets (`VITE_NIGHTJAR_TEST_BUILD=<short commit>`). Absent in every other build. `release.ps1` refuses to run when
  that variable is set, so a production build never carries the tag. The tag follows the shell CSS rules (no gold
  text, sizes from the tokens).
- **Names Windows shows:** taskbar, Start menu, Apps list and toasts take `productName`. The tray tooltip and the
  window title read "Nightjar Teste" too (taken from the product name, not a hard-coded "Nightjar").
- **Build script:** `deploy/test-build.ps1`. It refuses a dirty tree (the tag must name the real code), builds the
  NSIS installer with the test config, the same profile-path remap and the Defender scan as `release.ps1`'s build
  part, and moves the installer to a git-ignored `deploy/test-builds/`, named
  `Nightjar-Teste_<version>_<commit>_x64-setup.exe`, so no test installer is left next to the real ones. The version
  stays the one in `package.json` (no version bump: the updater is off anyway).
- **Using it:** the user installs it, logs in once, sets their preferences once. Uninstall from Windows' Apps list
  ("Nightjar Teste"); the installed Nightjar is not touched.

## Known limits (accepted)

- Both apps can be open, but not in a call at the same time with the same account: LiveKit drops the older
  connection of the same identity.
- With both open, a mention can show a toast from each.
- If `main` needs a server API version the server does not accept yet, the test app shows the version screen; the
  server goes first, as for a release.
- A test build leaves the test exe in `target\release`; harness scripts that run that exe need a normal build
  afterwards (as after `update-check.ps1`).

## Left to the builder

- Whether the script shares `release.ps1`'s build code (a shared helper) or repeats the few lines it needs.
- Where exactly the tag sits in the title strip and its wording around the commit, within the shell CSS rules.
- How the tray tooltip and window title read the product name.
