# Listen-only Join — Results

Plan: `docs/plans/2026-11-14-plan-listen-only.md`. Design: `docs/superpowers/specs/2026-11-14-listen-only-design.md`.
Branch `feature/listen-only` from `f4f48f6` (worktree `.claude/worktrees/listen-only`). App only: no backend change, no
Rust change, no migration, no new dependency, no CSS change. Tasks 1–4 done by the developer; the visual check (Task 5,
Steps 2–5 and 7) is left for QA on the test stack (below, "For QA").

## Commits

| Commit | Task |
|---|---|
| `6ed7306` | 1. `voice/mic-problem.ts` (`micProblem`, `autoRetries`, `AUTO_RETRY_MS`), `retryAudio`, `effectiveAudio(a, b, noMic)` + `micMissing` |
| `051000d` | 2. `Call`: listen-only join, Mic started with the token and the connect, `retryMic`, mic lost mid-call, "no mic publication = muted" |
| `058fa5d` | 3. Copy (`stage.listenOnly`, `stage.dock.noMic`, `shell.noMic`, `voiceSettings.meterMissing/meterBlocked`), `listenOnlyNotice`, `micProblemMeterText`; `joinErrorText` lost its `DOMException` branch |
| `7c761ec` | 4. `MicButton` missing state, dock label, Shell `micClick` (dock, me-bar, call row, chat band, tray), notices, `devicechange` retry, "unmute" sound, Voz e áudio meter notes; `copy.stage.micLost` removed |
| (next) | This file |

## Checks (from `app/`, after the last code commit `7c761ec`)

`npm run check` (tsc + vitest):

```
 Test Files  106 passed (106)
      Tests  1626 passed (1626)
```

`npm run build` (tsc + vite build):

```
✓ 153 modules transformed.
✓ built in 330ms
```

The build also prints vite's "Some chunks are larger than 500 kB" warning (not from this branch). No Rust touched, so
no cargo step.

## TDD (RED lines, verbatim)

- Task 1 (`npx vitest run src/voice/mic-problem.test.ts src/voice/call-state.test.ts src/voice/moderation.test.ts`):
  - `Error: Cannot find module './mic-problem' imported from .../app/src/voice/mic-problem.test.ts`
  - `TypeError: retryAudio is not a function`
  - `AssertionError: expected { micMuted: false, …(3) } to strictly equal { micMuted: true, …(4) }`
- Task 2 (`npx vitest run src/voice/room.test.ts`): `Tests  14 failed | 67 passed (81)`, e.g.
  - `AssertionError: expected "vi.fn()" to be called 1 times, but got 0 times` (the Mic did not start before the connect)
  - `TypeError: call.retryMic is not a function`
  - `NotFoundError: x` (a mic that cannot start failed the join)
  - extra test `a_mic_lost_during_its_publish_is_taken_down`: `AssertionError: expected [] to include FakeLocalTrack{ isMuted: false, …(1) }`
- Task 3 (`npx vitest run src/ui/shell-model.test.ts`):
  - `AssertionError: expected 'Nenhum microfone encontrado. Conecte …' to be 'Não foi possível entrar na chamada. T…' // Object.is equality`
  - `TypeError: listenOnlyNotice is not a function`
- Task 4 (`npx vitest run src/ui/Sidebar.test.tsx`):
  - `AssertionError: expected 'Ligar microfone' to be 'Sem microfone. Clique para tentar de …' // Object.is equality`

## What was built

- **Join.** The Mic starts right after the old room's teardown, in parallel with the token and the connect
  (`micStart` in `Call.join`, a promise that never rejects). A failed start sets `micProblem` and the join goes on to
  `"connected"` with no mic publication; a token, connect or allowed-publish failure still fails the join and
  releases the Mic (the existing catch). `CallView.micProblem` is null while idle, while the Mic starts and while it
  runs; `join`, `leave`, a failed join and a drop reset it.
- **Retry.** `Call.retryMic(muted)` only with a current connected room and a `micProblem`; it sets the Call's mute,
  starts the Mic, clears the problem and publishes through `republishMic` (which already waits while server-muted).
  A failed start records the new cause and puts the Call's mute back. Concurrent calls share one promise.
- **Mic lost mid-call** (`onInputLost(null)`): the Call unpublishes the mic, stops the Mic and sets `"failed"`; the stage
  notice is `copy.stage.listenOnly.lost` (was the error "...Saia da chamada e entre de novo."). A fallback device keeps
  today's path.
- **Others.** A remote with no mic publication shows `micMuted: true`; my own participant shows muted while there is no
  Mic.
- **Shell.** `effectiveAudio(audio, block, noMic)` everywhere the effective state is built (buttons, tray, PTT,
  `pushAudio`, the block-sync effect). One `micClick` for the dock, me-bar, call row, chat band and tray: lock first,
  then the mute toggle, else the click retry (`retryAudio`, no sound at the click; failure restores the previous state and
  shows the cause). The listen-only notice is set when a join lands listen-only. The `devicechange` retry (1 s debounce,
  only for `"missing"`/`"failed"`, only while connected) keeps my mute choice and shows "Microfone conectado...". After
  a successful retry with an open mic, "unmute" plays once (once per retry even when a click and a device change share
  it). `withMySpeaking` treats the missing mic like a block (no ring with push-to-talk).
- **Voz e áudio.** In a listen-only call the note under the meter gives the cause; out of a call a failed preview
  says which cause (`micProblemMeterText`). "Testar microfone" stays `disabled={!mic}`.

## Deviations and decisions (developer, within the plan)

1. **Parallel Mic start kept** (manager's condition). The abort/release paths were checked and are covered by tests:
   - a token failure releases the started Mic: `a_failed_token_still_fails_the_join_and_releases_the_mic`;
   - a stale ticket or `abort-release` reach the same `publishDecision` and catch as before. The Mic is awaited where it
     was (after the connect); only its start moved earlier. The existing tests for those paths pass unchanged: switch,
     leave while connecting, a failed switch that releases the Mic, the room dropped before publish.
   - the Mic shared across rooms: a switch reuses the running Mic (`ensureMic`), as before.
2. **A retry overtaken by a switch.** The plan says a Mic resolving after the room changed "is released". For a
   **switch**, releasing it would stop the very Mic the new join is awaiting (they share `micPromise`) and the new join
   would publish a stopped track. So: the retry itself never publishes after a room change. Leave and a drop stop the
   Mic, as they always do. On a switch the new join adopts the Mic as its own start: one start, never stopped,
   published only by that join. Test: `a_retry_overtaken_by_a_switch_publishes_only_through_the_new_join`.
3. **Mic lost while its publish is in flight** (not in the plan). The join, and a `republishMic` in the same room, take
   the publication down when the Mic stopped during the publish. Otherwise a stopped track would stay published while
   the app shows listen-only. Join case test: `a_mic_lost_during_its_publish_is_taken_down`. The `republishMic` case
   follows the same rule and has no test of its own.
4. **Extra tests** beyond the plan's list: `concurrent_retries_share_one_start`, `a_dropped_call_resets_the_problem`,
   the switch and in-flight-publish tests above, and `the_other_listen_only_texts_are_the_spec_ones` (the `lost`,
   `back`, `backMuted`, dock and title texts as literals).
5. **`MicButton`** also sets `aria-label` = `copy.shell.noMic` on the icon buttons (as the plan says). The dock pill keeps
   its visible label "Sem microfone" with `title` = the long text.
6. **A second click while a click retry runs** does nothing in Shell (see also "Review fixes"): the first retry decides. The Call would share the
   promise anyway. This keeps the state that a failure restores correct.
7. The plan's Task 5 Steps 2–5 and 7 (test stack, headless clients, CDP) were **not run**: the manager left them to QA.

## Known items

- Apps older than this branch show a listen-only person with no mark (accepted in the design; all friends update).
- Between a newcomer's connect and their mic publish others see the muted mark briefly (accepted; made short by the
  parallel start).
- An automatic retry while server-muted starts the Mic (not published, as on a server-muted join) and shows "Microfone
  conectado. Você continua silenciado." The design does not cover this case; it reads correctly.
- Not built (design, "Out of this item"): N8's "Abrir configurações do Windows" link (needs a Rust command).
- Not checked headless (Tauri only): push-to-talk and the tray's mute item while listen-only; a real device unplugged
  mid-call; the WebView2 permission prompt.
- A click retry while the room is reconnecting does nothing and shows nothing (`micClickAction` → "none"). A retry
  that started while connected but whose room is not connected at publish time releases the Mic ("failed").
- A second failed click retry with the same cause sets the same "Ainda sem microfone..." text again, so the banner does
  not change a second time (QA S1 is met for the first repeat).
- The listen-only notices have no close button and stay for the call (QA S2, partial). Follow-up for the user's queue:
  a dismissable shared notice.
- Pre-existing, not this branch:
  - the chat band's badge (`.band-badge`, `--danger`) is red for my own mute too, so a listen-only or self-muted person
    is red in the band (QA N3);
  - one empty hidden `<audio>` stays in the page after each call leave (already a1 in the UX audit);
  - "Voz e áudio" repeats the cause under the meter and under "Testar microfone" (QA N4).

## Review fixes (manager review, 2026-11-14)

| Commit | Fix |
|---|---|
| `3587afc` | Blocker 1 (Call side), 2, 3 and the stale-`micRetry` nit. Every give-up in `retryMic` puts the Call's mute back (when it still holds the retry's value), so a switch or move that adopts the Mic publishes with the mute from before. The retry waits for its publish, after a flight already running (`republishMic` now returns its flight); a publish that does not land (refused, room not connected, mute failure took it down) releases the Mic, sets `"failed"` and returns false. While server-muted it starts the Mic and publishes nothing (true; lifting the mute publishes it). `teardownRoom` (leave, join) and a drop forget a running retry. |
| `c130700` | Blocker 1 (Shell side), 4 and the two Shell nits. The decisions moved to `app/src/ui/listen-only.ts` (pure, tested): `micClickAction`, `clickRetryStart`/`clickRetryDone` (revert, notice per cause), `autoRetryActive`/`autoRetryDone`, `createDeviceRetry` (1 s debounce), `createRetrySound` (once per retry), `applyNotice`. A failed click retry pushes the reverted state to the Call (`pushAudio`). A click outside a connected call does nothing (no "só para ouvir" text over the "lost" notice). A success clears only a listen-only notice (`applyNotice`, "clearListenOnly"). |
| `fb79a99` | This section (first round) |
| `149b1fb` | Re-review. (1) The Shell half of blocker 1 is now tested: `finishClickRetry` (`ui/listen-only.ts`) applies a finished click retry through Shell's setters and pushes a reverted state to the Call; Shell only wires `setAudio`/`pushAudio`/`setNotice`/the sound. (2) `retryMic`'s give-up is token-based (`muteWrites`, bumped by every `micMuted` write): a retry puts its mute back only if its own write is still the last one, so a retry orphaned by a leave cannot re-mute the next call's open mic. |
| (next) | The re-review rows here |

The old test `a_retry_overtaken_by_a_switch_publishes_only_through_the_new_join` stays as it was: there the Call's mute
before the retry was open, so `enabled: true` is right. The muted-before case is the new
`a_stale_retry_puts_the_call_mute_back_before_a_switch_publishes`.

RED lines (verbatim):

- `npx vitest run src/voice/room.test.ts` → `Tests  7 failed | 83 passed (90)`:
  - `a_stale_retry_puts_the_call_mute_back_before_a_switch_publishes`: `AssertionError: expected [ { mst: { enabled: true }, …(1) } ] to deeply equal [ { mst: { enabled: true }, …(1) } ]`
    (the published `enabled` was true; the shared fake track object prints its current state)
  - `a_stale_retry_puts_the_call_mute_back_after_leave`: `AssertionError: expected true to be false // Object.is equality`
  - `a_retry_resolves_only_after_its_publish`: `AssertionError: expected true to be false // Object.is equality`
  - `a_retry_whose_publish_fails_goes_back_listen_only`: `AssertionError: expected true to be false // Object.is equality`
  - `a_retry_in_a_room_that_is_not_connected_goes_back_listen_only`: `AssertionError: expected true to be false // Object.is equality`
  - `a_retry_while_server_muted_starts_the_mic_but_publishes_nothing`: `AssertionError: expected [ { mst: { enabled: true }, …(1) } ] to have a length of +0 but got 1`
  - `a_retry_left_running_by_a_leave_does_not_block_the_next_call`: `AssertionError: expected Promise{…} not to be Promise{…} // Object.is equality`
  - `a_mic_lost_during_a_republish_is_taken_down` passed at once: it covers the in-flight unpublish added in `051000d`,
    which had no test of its own.
- `npx vitest run src/ui/listen-only.test.ts`: `Error: Cannot find module './listen-only' imported from .../app/src/ui/listen-only.test.ts`.

Checks after `c130700` (from `app/`):

```
 Test Files  107 passed (107)
      Tests  1647 passed (1647)
```

```
✓ 154 modules transformed.
✓ built in 272ms
```

Re-review RED lines (verbatim):

- `npx vitest run src/ui/listen-only.test.ts`: 3 failed (`a_failed_retry_pushes_the_reverted_audio_to_the_call`,
  `a_failed_retry_after_my_state_moved_on_pushes_nothing`, `a_successful_retry_keeps_my_state_and_plays_for_an_open_mic`):
  `TypeError: finishClickRetry is not a function`.
- `npx vitest run src/voice/room.test.ts -t "orphaned"`: `an_orphaned_retry_never_puts_back_a_mute_a_later_retry_set`:
  `AssertionError: expected false to be true // Object.is equality` (the republish after a server-mute flip published
  `enabled: false`: R1's stale exit had re-muted R2's open mic).

Checks after `149b1fb` (from `app/`):

```
 Test Files  107 passed (107)
      Tests  1651 passed (1651)
```

```
✓ 154 modules transformed.
✓ built in 366ms
```

## For QA (visual check on the test stack; the plan's Task 5 Steps 2–5 and 7)

Rules: test stack only (`backend/config.e2e.local.toml`, `data/e2e`), test accounts only, headless only, no input
injection, never `tailscale serve`; leave the definitive stack running at the end.

1. `deploy/stop-local.ps1`; `deploy/start-local.ps1 -Config backend\config.e2e.local.toml`;
   `pwsh app/scripts/ui-shots.ps1 -Start -Clients 2` (sets the sound dry-run variables). Log A (9231) and B (9232) in
   with test accounts (tokens via `backend/scripts/e2e.ps1`); B joins a room.
2. "No mic" on A before A's "Entrar":
   `node app/scripts/cdp.mjs 9231 eval "window.__gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('x', 'NotFoundError')); true"`.
   A joins B's room. Screenshots (`cdp.mjs <port> screenshot <out.png>`):
   - A's stage: the notice "Você entrou só para ouvir: nenhum microfone encontrado..." and the dock pill "Sem microfone";
   - A's me-bar and call row;
   - B's perch and channel list, with A's grey mark.

   Over CDP on A, confirm A hears B (B's mic publication subscribed / an attached `<audio>`). A starts a share (the fake
   screen, no picker) while listen-only, and B watches it.
3. Retry paths:
   - With the override still on, click A's dock mic (`cdp.mjs 9231 click ".dock-mic"`): the notice shows again and
     nothing is published.
   - Restore (`navigator.mediaDevices.getUserMedia = window.__gum`) and fire
     `navigator.mediaDevices.dispatchEvent(new Event('devicechange'))`. After about 1 s:
     - A publishes;
     - the notice reads "Microfone conectado. Os outros já podem ouvir você.";
     - the log shows `call sound (dry run): unmute`;
     - B sees A unmuted.
   - Repeat step 2 with `NotAllowedError`: the blocked text; `devicechange` does nothing; a click with the override
     restored brings the mic back unmuted.
   - Repeat step 2 with `NotReadableError`: the failed text.
4. Out of a call: leave on A, set the override (`NotFoundError`, then `NotAllowedError`), open "Configurações" → "Voz e
   áudio". Screenshot each meter text; "Testar microfone" is disabled. Also at 960x600 (`-Size 960x600`) for the dock
   with "Sem microfone".
5. Put the definitive stack back: `pwsh app/scripts/ui-shots.ps1 -Stop`, `deploy/stop-local.ps1`,
   `deploy/start-local.ps1`. Add the screenshots' folder and findings to this file.

## For the user's manual test (M1)

- Join with no headset or mic plugged in: "Entrar" works, you hear everyone, and the stage says why; the dock says "Sem
  microfone".
- Plug a headset in during the call: within about a second the mic comes back by itself ("Microfone conectado...") and
  you hear the "unmute" sound if the mic is open.
- Turn mic access off in Windows (Privacidade e segurança › Microfone), join, then turn it back on and click the mic.
  The mic comes back unmuted.
- Unplug the headset mid-call with no other mic: you stay in the call, the notice says the mic stopped, and the others
  see you muted. Plug it back in: the mic returns by itself.
- Push-to-talk while listen-only does nothing. The tray shows muted, and its mute item retries the mic.
- A friend sees a listen-only person with the grey muted mark and no speaking ring.
- A server mute while listen-only locks the button ("Silenciado no servidor"). Lifting it leaves "Sem microfone".

## QA and visual check (2026-11-14)

QA agent (design eye), branch at `8b621af`, worktree `.claude/worktrees/listen-only`. Headless only (`app/scripts/ui-shots.ps1`
from the worktree: temporary Edge profiles, sounds dry-run, updater off), test stack and test accounts only (A = `e2e-member`
on 9231, B = `e2e-admin` on 9232), login through the form over CDP. Clicks were element `.click()` through `cdp.mjs eval`;
no OS input. Screenshots (not in the repo): `%TEMP%\nightjar-qa-listen-only\` (`00`–`19`).

### Checks (from `app/`, at `8b621af`)

`npm run check`:

```
 Test Files  107 passed (107)
      Tests  1651 passed (1651)
```

`npm run build`:

```
✓ 154 modules transformed.
✓ built in 298ms
```

(plus vite's existing "Some chunks are larger than 500 kB" warning).

### Stack switch

Only the backend was switched (LiveKit and `tailscale serve` untouched), not `deploy/stop-local.ps1` / `start-local.ps1`.

- Before: the only established link on 7880/8443/3100 was the definitive backend's own link to LiveKit
  (`127.0.0.1:64773` → `7880`, pid 3416); no call, no friend. Port 1420 free.
- 18:14:56 stopped the definitive backend (pid 3416, `--config backend\config.local.toml`).
- 18:14:57 started the test backend hidden from the main checkout (pid 33484, `--config backend\config.e2e.local.toml`),
  logs `%TEMP%\nightjar-stack-logs\qa-listen-only-e2e.*.log`: `listening on 127.0.0.1:3100`.
- 18:24:42 stopped the test backend (after `ui-shots.ps1 -Stop`: vite and both clients stopped).
- 18:24:43 started the definitive backend hidden (pid 39864), logs `qa-listen-only-main.*.log`:
  `listening on 127.0.0.1:3100`; `GET /api/setup` → `200 {"needs_first_user":false}`.

Test-database side effect: A was server-muted and unmuted again by B (person menu); the flag is off at the end.

### Steps

Publications were read from `RTCPeerConnection.getStats()` (a CDP hook that records the page's peer connections before
the join); sound and call logs from a `console` hook (`call sound (dry run): ...`, `call: ...`).

| Step | Result | What I saw |
|---|---|---|
| 2. Join with `NotFoundError` | pass | `getUserMedia` called once; log `call: joined listen-only (missing)` then `selfJoin`. Stage notice (info) "Você entrou só para ouvir: nenhum microfone encontrado. Conecte um e clique no microfone."; dock pill `dock-mic off`, label "Sem microfone", title "Sem microfone. Clique para tentar de novo.", `aria-pressed=false`, not `aria-disabled`; me-bar icon button same title and `aria-label` (`01`). A hears B: `inbound-rtp` audio (1091 packets) and one attached `<audio>`; no `outbound-rtp` audio. B: A with the grey mark in the channel list and the perch, "microfone desligado", no ring (`02`). |
| 2. Call row, chat band | pass | In `geral` (stage-in-call) the call row shows the connection and room; the me-bar mic is the only mic control there and says "Sem microfone" (`03`). Room chat: the band's mic `band-cb off` with the same title (`04`). |
| 2. Share while listen-only | pass | A shares the fake screen (dialog → "Escolher o que compartilhar"); A keeps "Sem microfone" and shows "Compartilhando" with 1 viewer (`05-a`); B watches it, `<video>` 1920x1080 playing (`05-b`). Share audio not checked (needs `share-clients.ps1 -RealMedia`). |
| 3. Click retry, override on | pass | One more `getUserMedia` call; log `call: mic retry failed (missing)`; same notice, still "Sem microfone", no `outbound-rtp` audio, no sound (`06`). See finding S1. |
| 3. Restore + `devicechange` | pass | 687 ms after the event the dock still said "Sem microfone" (debounce); by ~3 s: log `call: mic retry started the mic`, `call sound (dry run): unmute` (once), `outbound-rtp` audio, sender audio `enabled=true`, notice "Microfone conectado. Os outros já podem ouvir você.", dock "Microfone" / "Silenciar microfone" (`07`). B sees A with no mark and a speaking ring (`08`). The share kept running through the retry. |
| 3. `NotAllowedError` | pass | Notice "Você entrou só para ouvir: o acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone e clique no microfone." (`09`). `devicechange`: no `getUserMedia` call, no log, notice unchanged. Click with the original restored: published unmuted, notice cleared, `unmute` once (`10`). |
| 3. `NotReadableError` | pass | Notice "Você entrou só para ouvir: não foi possível ligar o microfone. Clique no microfone para tentar de novo." (`11`). Extra: A self-muted before the join; restore + `devicechange` → "Microfone conectado. Você continua silenciado.", published with `enabled=false`, no sound, dock "Microfone" muted (`12`). |
| Extra: server mute while listen-only | pass | B server-mutes A: both mic controls locked (`aria-disabled=true`), title "Silenciado no servidor", dock label "Microfone", red marks (`17`). Lifted: back to "Sem microfone", clickable. See N1. |
| 4. Settings out of a call | pass | `NotFoundError`: "Nenhum microfone encontrado. Conecte um para medir o nível." (`13`); `NotAllowedError`: "O acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança › Microfone." (`14`, `15`). "Testar microfone" `disabled` in both. Extra, in a listen-only call (`NotReadableError`): "Não foi possível ligar o microfone para medir o nível.", "Testar microfone" disabled (`16`). |
| 4. 960x600 | pass | People column open: the dock pill is icon only (label kept for screen readers), off style; the notice fits beside the column (`18`). Column closed: "Sem microfone" label shown, dock fits (`19`). |

Not run here: the mid-call "lost" path (`onInputLost(null)`), push-to-talk and the tray (Tauri only), a real device.

### Design findings

No blocker. Judged against the spec's "Visual identity" and `ui/shell.css`; the branch changes no CSS.

Should-fix:

- **S1. A failed click retry gives no feedback when the cause is the same** (A's stage, `06`). The click sets the notice to
  the text that is already there and the button never changes, so nothing on screen (and nothing for a screen reader)
  shows that the retry ran. A person who just plugged in a headset that Windows has not picked up yet cannot tell the
  click did anything. Suggestion: a distinct text for a click retry that fails (e.g. "Ainda sem microfone: ..."), or clear
  the notice at the click and set it again, so the banner visibly changes and is announced again.
- **S2. Listen-only notices stay for the whole call and cannot be closed** (`03`, `04`, `07`, `12`). The stage notice has
  no close and no timeout (existing `notice` behaviour), so a friend without a headset keeps the banner for the whole
  call; in a text channel or the room's chat it floats over the top of the message list. The success texts ("Microfone
  conectado...") also stay until leave. Suggestion: let the two "Microfone conectado..." texts clear after a few seconds,
  and give the listen-only banner a close (or show it once and rely on the "Sem microfone" pill). Touches the shared
  notice, so a small follow-up item.

Nits:

- **N1.** Server-muted while listen-only, the notice still says "Clique no microfone para tentar de novo." while every mic
  control is locked (`17`). Rare (an admin muting a listen-only person).
- **N2.** In the me-bar, the chat band and the icon-only dock at 960 px, listen-only looks exactly like self-muted (red
  mic-off); only the tooltip differs. As the spec says; the dock pill's label and the notice carry the difference.
- **N3. Pre-existing:** the chat band's badge (`.band-badge`, `color: var(--danger)`) is red for any mute, so a listen-only
  or self-muted person is red in the band (`04z`) and grey everywhere else, against the "own mute grey, server mute red"
  rule.
- **N4. Pre-existing:** "Voz e áudio" repeats the cause under the meter and under "Testar microfone" (`15`); with the long
  blocked sentence the repeat is noticeable.
- **N5. Copy:** the blocked notice ends "› Microfone e clique no microfone": the path's last word and the instruction run
  together. E.g. "...› Microfone. Depois clique no microfone." (spec text, so the orchestrator's call).
- **N6. Docs:** the spec, the M1 list above and this file say "Silenciado pelo servidor"; the app's (existing) text is
  "Silenciado no servidor".

Seen, outside this branch: after each leave one empty hidden `<audio autoplay>` stays in the page (A had 1, 2, then 3
across three calls); the `track.detach()` code in `room.ts` is unchanged by this branch. Not investigated further.

## QA fixes (orquestrador's choices, 2026-11-14)

| Commit | Fix |
|---|---|
| `bfb992c` | **S1:** a click retry that fails with the cause shown before the click says `copy.stage.listenOnly.still[cause]` ("Ainda sem microfone: ..."); a new cause gets its listen-only text (`clickRetryDone` takes `before`). **S2 (partial):** the two "Microfone conectado..." texts clear after `NOTICE_CLEAR_MS` (5 s) when still shown (`noticeClearMs`; a Shell effect keyed on the notice, so leave and unmount clear the timer); no close button. **N1:** while the server locks the mic the stage shows `noticeForLock(notice, true)`: each cause without "clique no microfone" (`copy.stage.listenOnly.locked`), and the full text again once the lock goes. **N5:** the blocked text ends "› Microfone. Depois clique no microfone." |
| (next) | **N6** and this section: the spec and the M1 list say "Silenciado no servidor", like the app. The spec also gains the S1, N1 and S2 texts and rules. QA's findings above stay as written. |

RED lines (verbatim), `npx vitest run src/ui/listen-only.test.ts src/ui/shell-model.test.ts` → `Tests  5 failed | 116 passed (121)`:

- `a_failed_click_retry_with_the_same_cause_says_still`: `AssertionError: expected { kind: 'set', …(1) } to deeply equal { kind: 'set', …(1) }`
- `a_success_clears_the_still_texts_too`: `TypeError: Cannot read properties of undefined (reading 'missing')`
- `only_the_two_success_texts_clear_by_themselves`: `AssertionError: expected undefined to be 5000 // Object.is equality`
- `while_server_muted_the_notice_has_no_click_instruction`: `TypeError: noticeForLock is not a function`
- `listen_only_notice_per_cause` (N5 literal): `AssertionError: expected 'Você entrou só para ouvir: o acesso a…' to be 'Você entrou só para ouvir: o acesso a…' // Object.is equality`

Checks after `bfb992c` (from `app/`):

```
 Test Files  107 passed (107)
      Tests  1655 passed (1655)
```

```
✓ 154 modules transformed.
✓ built in 356ms
```

Not re-checked headless after these fixes: the "Ainda sem microfone" banner, the 5 s clear and the locked notice (unit
tests only). QA can repeat its steps 3 and 6.
