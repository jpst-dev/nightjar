# Plan 3d — Redesign: results

Started early to hold the incident below. Task 17 fills in the rest.

## Incident: Edge test profiles signed in to the Windows account

**What happened.** A new Edge profile signs in with the Windows account by itself and turns sync on, about 3 s after the first page loads, unless Edge is told not to. The test harnesses started Edge with temporary profiles and without the flags that stop this.

**Found.** 2026-11-10, in plan 3d Task 2: the sync notice took 34 px off the page in the headless screenshots.

**Affected runs.**
- `app/scripts/ui-shots.ps1`, the first rounds of Task 2. Its profiles were deleted at each `-Stop`.
- `app/scripts/share-clients.ps1`, the runs of plans 3b and 3c. Four saved profiles in `%TEMP%\patio-share-harness` hold a signed-in account with sync set up: `edge-c3` and `edge-profile-c` (last written 2026-11-09), `target-profile` and `edge-profile` (2026-11-10). The account's address was never printed or recorded.
- `design/tools/icons.mjs` started headless Edge with no `--user-data-dir`, so on the user's own default profile. Plan 3d does not run it.

**Not known.** Whether any data was synchronized in those runs, and whether a device was added to the account.

**Fix.**
- `--disable-sync` and `--disable-features=msImplicitSignin` on every Edge the repository starts.
- `share-clients.ps1 -Start` refuses, before starting anything, a saved Edge profile that holds an account. The flags do not sign out a profile that is already signed in, and those profiles keep the test login and settings between runs.
- `icons.mjs` uses a temporary profile, deleted at the end. Syntax checked only: it is not run in this plan.

**Cleanup.** The user deletes nothing by hand. Once the user has confirmed seeing the account, the six Edge folders `edge-c`, `edge-c2`, `edge-c3`, `edge-profile`, `edge-profile-c` and `target-profile` are deleted once. The rest of `%TEMP%\patio-share-harness` (the WAV files, `webview2-profile`) stays.

## Proposed notes for `CLAUDE.md` (applied only with the user's ok)

- Every Edge started by a script or an agent uses a temporary profile with sync and implicit sign-in off (`--disable-sync`, `--disable-features=msImplicitSignin`). If a profile shows up signed in to the user's account, stop and tell the user.
