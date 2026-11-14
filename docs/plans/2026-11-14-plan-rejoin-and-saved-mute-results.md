# Saved mute and rejoin after a drop — results

Plan: `docs/plans/2026-11-14-plan-rejoin-and-saved-mute.md`. Design:
`docs/superpowers/specs/2026-11-14-rejoin-and-saved-mute-design.md`. Branch `feature/rejoin-mute` (worktree
`.claude/worktrees/rejoin-mute`). App only: no Rust, no backend, no new dependency, no new CSS.

Status: Tasks 0–4 done and committed; Task 5 Step 1 (checks) done. The headless QA (Task 5 Steps 2–7 and 9) was **not
run** by the developer (manager's instruction): it is listed under "For QA" below.

## Tasks and commits

| Task | Commit | What |
|---|---|---|
| 0 | `a11763b`, `b946338` | Merge `main` (session renewal, friend kit), then `feature/listen-only` (manager's change to Task 0: listen-only is not in `main` yet). Both merges were clean; `npm run check` green before Task 1 (`Test Files  110 passed (110)`, `Tests  1681 passed (1681)`). |
| 1 | `b34c91d` | `settings/saved-audio.ts`: `AUDIO_KEY = "audio.v1"`, `loadAudio` (field by field, normalized), `saveAudio` (three fields, `safeSetItem`). |
| 2 | `c4303bc` | `voice/rejoin.ts`: constants, `rejoinable`, `dropOf`, `joinOutcome`, `joinErrorOutcome`, `RejoinPolicy` (injected clock, no timers). |
| 3 | `80308b6` | `copy.stage.rejoin` (texts exactly as in the spec), `dropBanners` in `ui/shell-model.ts`, `StageProps.rejoin` (info banner with "Cancelar" right after the drop banner). |
| 4 | `c796b4d` | `ui/Shell.tsx`: `audio` seeded from and saved to `audio.v1`; `pushAudio` on mount; `runJoin(..., { auto })` as the one join path; `join` = `rejoin.cancel()` + `runJoin`; `leave`, the tray's leave and logout cancel first; drop/alive/online/timer/unmount effects; banners. |

## RED lines (verbatim)

- Task 1: `FAIL  src/settings/saved-audio.test.ts [ src/settings/saved-audio.test.ts ]` /
  `Error: Cannot find module './saved-audio' imported from ...saved-audio.test.ts`
- Task 2: `FAIL  src/voice/rejoin.test.ts [ src/voice/rejoin.test.ts ]` /
  `Error: Cannot find module './rejoin' imported from ...rejoin.test.ts`
- Task 3: `FAIL  src/ui/ChatBand.test.tsx > Stage rejoin banner > the_rejoin_banner_has_a_cancel_button` /
  `AssertionError: expected '<main class="stage" aria-label="Fora …' to contain 'Voltando'` /
  `TypeError: dropBanners is not a function` (shell-model test).

## Checks (verbatim, from `app/`, after Task 4)

- `npm run check` (exit 0):
  ```
   Test Files  112 passed (112)
        Tests  1705 passed (1705)
  ```
- `npm run build` (exit 0): `✓ built in 402ms` (plus the existing "Some chunks are larger than 500 kB" warning).

No Rust changed: no cargo step.

## Deviations

1. **Task 0** (manager): `git merge --no-ff main`, then `git merge --no-ff feature/listen-only`, instead of one merge of
   a `main` holding listen-only. Small listen-only QA fixes are to be merged in later by the manager.
2. **"Cancelar" hides that drop's text.** With the plan's `dropBanners(off, lastDrop, ...)`, a cancel while waiting would
   bring back the old drop banner ("A chamada caiu porque o servidor reiniciou. Entre de novo no canal."), against the
   spec ("A cancel shows nothing"; acceptance "no banner stays after Cancelar"). Shell keeps `dropHidden` (set by the
   banner's "Cancelar", cleared by the next join in `runJoin`) and passes `lastDrop: null` to `dropBanners` while it is
   set. A cancel by a click on a room or "Sair" starts a join or leave, which clears `lastDrop` anyway.
3. **An attempt that `joinAction` ignores** (already in or joining that room) reports `"superseded"` (ends the rejoin);
   the plan did not say.
4. **Extra tests:** `a_flip_of_the_connection_while_waiting_gives_a_new_view` (the plan's `setOnline` notify rule), and
   `loadAudio` with a throwing `getItem` (in `a_failing_storage_never_throws`). `loadAudio` catches a throwing storage.
5. `voice/rejoin.ts` checks the `AppError` shape structurally instead of importing `lib/errors` (that module imports
   `copy`; `voice/` never imports `copy`).

## Known items

- Each attempt runs the shared join path, so (as the plan says) it calls `setPage("stage")` and clears the stage error
  and notice: a person on the admin page during the wait is brought to the stage at the attempt.
- The Shell wiring (Task 4) has no unit test; it is covered by the QA below.
- While an attempt is connecting, the stage shows the in-call layout ("Entrando na chamada...") with the rejoin banner;
  a failed attempt goes back to the out-of-call screen with the banner (as the spec says).

## For QA (headless, test stack only; not run yet)

Manager's constraint: never stop or restart LiveKit. A "server restart" is simulated only by restarting the **test
backend**; a LiveKit drop only through CDP (the `/rtc` socket proxy of plan Step 4).

1. Test stack and two headless clients (plan Task 5 Step 2): `deploy/stop-local.ps1`;
   `deploy/start-local.ps1 -Config backend\config.e2e.local.toml` in the background; `pwsh app/scripts/ui-shots.ps1
   -Start -Clients 2`; A (9231) and B (9232) logged in with test accounts.
2. Saved mute (Step 3): mute A from the me-bar; `localStorage.getItem('audio.v1')` →
   `{"micMuted":true,"deafened":false,"mutedBeforeDeafen":false}`; reload; A's me-bar muted out of a call, no `call sound
   (dry run)` line; A joins B's room: B never sees A unmuted (note any brief open mark: pre-existing). Same with deafen.
   Unmute A at the end.
3. LiveKit drop over CDP (Step 4, as written in the plan): banner "... Voltando para {sala}...", `selfLeave`; after
   restoring the sockets A is back in the same room, same mute, `selfJoin`, every `<audio>` playing. Then the same drop +
   "Cancelar" (`.stage-banner .banner .btn`): **no banner at all** stays (deviation 2), A stays out for 30 s.
4. Backend restart (Step 5, adapted): only the test backend is restarted, LiveKit keeps running, so the call is expected
   **not** to drop (spec: "A backend-only restart does not drop the call"). Check that: A and B stay in the room, no
   banner, the app's connection comes back. The LiveKit-restart path of Step 5 is left to the M1.
5. Give-up (Step 6, adapted): keep `__blockRtc = true` (CDP) for more than 2 minutes after the banner shows; the danger
   banner "A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal." shows; restore the sockets; after
   60 s A is still out of the call. Optionally also stop only the test backend during the wait (the app goes offline:
   no attempts; it comes back online: the next attempt is due at once).
6. No rejoin when it must not (Step 7): admin `voice-disconnect` → "Você foi removido da chamada.", no "Voltando" for
   20 s; "Sair" → no banner; reload A while waiting → A out of the call and stays out.
7. Put the definitive stack back (Step 9): `ui-shots.ps1 -Stop`, `deploy/stop-local.ps1`, `deploy/start-local.ps1`.

## For the user's manual test (M1)

- A real home-server restart (LiveKit included) during a call with a friend: both drop ("Eu saí"), see "O servidor
  reiniciou. Voltando para {sala}..." (or "A chamada caiu. Voltando..."), and come back by themselves with their mute,
  hearing "Eu entrei".
- Not checked headless (Tauri only): the tray icon with a saved mute in a call; push-to-talk with a saved mute (nothing
  until unmuted); a graceful LiveKit stop (`SERVER_SHUTDOWN` text); a real PC sleep during a call (no rejoin on wake).
- Mute (or deafen), quit Nightjar from the tray, open it again: the me-bar shows the same state, and the first join
  never lets the others hear you.
