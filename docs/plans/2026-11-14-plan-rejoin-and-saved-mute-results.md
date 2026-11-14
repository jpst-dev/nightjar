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

- (Fixed in the review fixes below: an attempt no longer calls `setPage("stage")` nor clears the stage error and notice.)
- An admin's "Desconectar da chamada" that lands while LiveKit's own reconnect runs surfaces as `reconnect-failed`
  (LiveKit never delivers `PARTICIPANT_REMOVED` to a client that is reconnecting), so the app rejoins. Accepted for now.
- A successful rejoin applies `joinedPlace` like any join: it may close a chat the person was reading during the wait
  (my room's chat opens or stays minimized by the last choice).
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

## Review fixes (2026-11-14)

From the coordinator's review. Commits `22e83d0` (policy) and `9cec1d2` (Shell and model).

1. **BLOCKER, "Cancelar" during an attempt did not stop the join.** The person could land in the call (with an open mic
   if saved unmuted) after cancelling. Now `rejoinCancel(by, view)` (`ui/shell-model.ts`, pure) decides what each action
   does. Shell's `endRejoin(by)` applies it: "Cancelar" in `joining` also runs `call.leave()` silently (like the tray's
   quit; no sound). The attempt's `Call.join` then resolves as superseded and is ignored.
2. **Sleep guard.** On wake the overdue interval runs `alive()` before LiveKit reports the drop, so the drop-time gap
   check alone would never fire. Now `alive()` itself marks a gap over `SLEEP_GAP_MS` (`sleptAt`). A drop within
   `SLEPT_REFUSE_MS = 120000` of that mark does not rejoin. The old drop-time check stays. `rest()` (called when the
   in-call alive effect ends) clears both marks, so the first note of a later call is not taken for a sleep.
   Deviation: the mark expires after 2 minutes or on `rest()`. It does not clear on "the next `connected`": the
   policy does not see `connected`, and a call that stays up 2 minutes clears it anyway.
3. **An attempt keeps the page and the stage's messages.** `joinStart(auto)` → `{ showStage, clearMessages }`; an
   attempt neither calls `setPage("stage")` nor clears `error`/`notice`. A successful rejoin does not change the page
   (the success branch never did).
4. **Which actions cancel**, in the tested `rejoinCancel`:
   - "banner", "room" (sidebar, home, chat band), "move" (`voice_move`, now `join(id, false, "move")`), "leave",
     "logout", "tray": every one of them ends a running rejoin;
   - only "banner" leaves the call (and only in `joining`) and hides the drop text.
- Nits:
  - `RejoinPolicy.attempt` numbers each attempt, and `attemptEnded(o, attempt)` returns false for a result that is not the
    current attempt's (late result after a cancel or a newer attempt). Shell shows a refused attempt's error only when
    the policy accepted it.
  - `cancel()` forgets the flapping chain (`joined`).
- Listen-only's texts (`listen-only.ts`, its `copy.ts` entries) were not touched.

RED lines (verbatim):
- `FAIL  src/ui/shell-model.test.ts > rejoin actions > cancelling_from_the_banner_during_an_attempt_leaves_the_call` /
  `TypeError: rejoinCancel is not a function`
- `FAIL  src/ui/shell-model.test.ts > rejoin actions > an_attempt_keeps_the_page_and_the_stage_messages` /
  `TypeError: joinStart is not a function`
- `FAIL  src/voice/rejoin.test.ts > RejoinPolicy review fixes > a_wake_after_a_sleep_gap_refuses_the_next_drop` /
  `AssertionError: expected { Object (phase, channelId, ...) } to deeply equal { phase: 'off' }`
- `FAIL  src/voice/rejoin.test.ts > RejoinPolicy review fixes > the_sleep_mark_expires_and_a_new_call_starts_clean` /
  `TypeError: b.p.rest is not a function`
- `FAIL  src/voice/rejoin.test.ts > RejoinPolicy review fixes > a_late_result_of_an_older_attempt_is_ignored` /
  `AssertionError: expected undefined to be false // Object.is equality`
- `FAIL  src/voice/rejoin.test.ts > RejoinPolicy review fixes > cancel_forgets_the_flapping_chain`

Checks after the fixes (from `app/`, verbatim):
- `npm run check` exit 0: ` Test Files  112 passed (112)` / `      Tests  1712 passed (1712)`
- `npm run build` exit 0: `✓ built in 275ms`

For QA, in addition to the list above:
- In Step 4, click "Cancelar" also **while an attempt is connecting** (stage head "Entrando na chamada..."). A must end
  out of the call, with no banner and no call sound, and B must never see A join.
- Open the admin page during the wait: an attempt must not switch back to the stage.

## QA visual (2026-11-14)

Headless on the test stack (`config.e2e.local.toml`), `ui-shots.ps1 -Start -Clients 2` (A = e2e-admin on 9231, B =
e2e-member on 9232), driven with `cdp.mjs`; LiveKit never touched. Drop = Step 4's `/rtc` WebSocket proxy over CDP.
Screenshots: `%TEMP%\claude\c52ebde6d5acac8f\ac476760-236b-4bab-b7aa-f986f4a80510\scratchpad\shots\` (01-14).

| Check | Result |
|---|---|
| Saved mute: `audio.v1` = `{"micMuted":true,...}`, reload → me-bar "Ligar microfone"; join → B's perch shows A "microfone desligado" (01-03) | pass |
| Drop → banner "A chamada caiu. Voltando para E2E voice..." (`role=status`, info) with "Cancelar" after ~44 s (LiveKit's own reconnect first); `selfLeave` (04, 07) | pass |
| Restore → A back in the same room, still muted, `selfJoin`, the live `<audio>` playing (the other `<audio>` has no stream, same on B) | pass |
| Admin page open during the wait: 25 s of attempts, page stays on Administração; the successful rejoin keeps it there (05, 06) | pass |
| Cancelar while waiting: banner gone, A out 30 s after restoring the sockets (08) | pass |
| Cancelar during an attempt (clicked the moment "Entrando" showed, sockets open): A out, no banner, no sound; B logs no `otherJoin`, only the `otherLeave` of A's stale participant ~20 s later (09) | pass |
| Test-backend restart in a call: "Sem conexão" while down, no banner, no sound, A and B still in the room, "Conectado" after (10, 11) | pass |
| Give-up: danger banner (`role=alert`) "A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal." exactly 120 s after the info banner; sockets restored, A still out 30 s later (12) | pass |
| Reload during the wait (960x600 run): A out of the call, no "Voltando"/"Entrando", no sound for 30 s, saved mute kept (14) | pass |
| Look: banner centred over the stage under the head, `.banner` tokens, icon + text + `.btn`; at 960x600 with the people column open it fits beside the column (13) | pass |

Not run (time): admin `voice-disconnect` and "Sair" (Step 7 first two items).

Items:
- nit: during the wait the stage, sidebar and people column still list the dropped person in the room ("Duas pessoas
  em E2E voice", "na E2E voice") until LiveKit times the old participant out (~20-40 s). Server presence, not this branch.
