# Listen-only Join Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: Approved (orquestrador, provisional, 2026-11-14).

**Goal:** A join whose Mic cannot start lands listen-only (hears, watches, shares, shown muted to everyone) instead of failing, with the cause said, a retry from the mic button and an automatic retry when a device appears.

**Architecture:** `Call` (`app/src/voice/room.ts`) starts the Mic in parallel with the token and the connect; a rejected start sets `micProblem` and the join continues without publishing (the shape of today's server-mute listen-only). `retryMic(muted)` starts the Mic and publishes it through `republishMic`. Shell lays the missing mic over the person's own `Audio` with `effectiveAudio(audio, block, noMic)`, routes every mic click (dock, me-bar, call row, chat band, tray) through one `micClick`, and owns the notices, the `devicechange` retry and the "unmute" sound.

**Tech Stack:** React + TypeScript (vitest), `livekit-client`. No Rust, no backend.

**Spec:** `docs/superpowers/specs/2026-11-14-listen-only-design.md`. Read it before any task; the pt-BR texts there are exact.

**Branch / worktree:** `feature/listen-only` in `.claude/worktrees/listen-only`.

## Global Constraints

- UI text in pt-BR, exactly as in the spec, in `app/src/copy.ts`; code, identifiers, logs and commits in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No new dependency, no Rust change, no backend change, no new CSS pattern (reuse `.off`; class-based CSS in `ui/shell.css` only if a rule is really missing).
- The person's own `Audio` is never changed by a missing mic, except by the click retry (`retryAudio`), reverted when it fails.
- `micProblem` is runtime state only: never saved to storage.
- Agent checks only on the test stack (`backend/config.e2e.local.toml`, `data/e2e`), never real accounts; headless only (`app/scripts/ui-shots.ps1`, which sets the sound dry-run variables); no input injection; leave the definitive stack running at the end (`deploy/start-local.ps1` default config); never touch `tailscale serve`.
- Commit on the branch freely; merge needs the user's (or the manager's) ok.

## Review Focus

1. **A retry racing a leave or a switch** must keep nothing: a Mic that resolves after `leave()` is stopped and never published into the new room. → Task 2: `a_retry_that_finishes_after_leave_keeps_nothing`.
2. **Deafened + click on "Sem microfone"** must not undeafen; the mic comes back muted. → Task 1: `retryAudio` table; Task 4 relies on it.
3. **A server mute while listen-only**: the button is locked, the click does not retry, and lifting the mute leaves "Sem microfone" without a republish attempt that throws. → Task 2: `lifting_a_server_mute_without_a_mic_publishes_nothing`; Task 4: `micClick` reads the lock first.
4. **Remote participants mid-join** (connected, mic not yet published) show muted, then unmuted once `TrackPublished` arrives, without a stale mark. → Task 2: `a_remote_without_a_mic_publication_is_shown_muted`.
5. **The settings dialog open in a listen-only call**: no "O nível aparece quando a chamada terminar de conectar." forever; the cause is shown and "Testar microfone" stays disabled. → Task 3: `micProblemMeterText`; Task 4 Step 4.

---

### Task 1: Pure helpers — cause, retry audio, effective audio

**Files:**
- Create: `app/src/voice/mic-problem.ts`, `app/src/voice/mic-problem.test.ts`
- Modify: `app/src/voice/call-state.ts` (+ `call-state.test.ts`), `app/src/voice/moderation.ts` (+ `moderation.test.ts`)

**Interfaces:**
- Produces:
  - `export type MicProblem = "missing" | "blocked" | "failed";`
  - `export function micProblem(e: unknown): MicProblem` — by `(e as {name}).name`: `NotFoundError` → `"missing"`; `NotAllowedError`, `SecurityError` → `"blocked"`; anything else (incl. non-objects) → `"failed"`.
  - `export function autoRetries(p: MicProblem): boolean` — `p !== "blocked"`.
  - `export const AUTO_RETRY_MS = 1000;`
  - `call-state.ts`: `export function retryAudio(a: Audio): Audio` — deafened → `a` unchanged; else `{ ...a, micMuted: false }`.
  - `moderation.ts`: `effectiveAudio(a: Audio, b: ServerBlock, noMic = false): EffectiveAudio`; `EffectiveAudio` gains `micMissing: boolean` (= `noMic && !b.mic`); `micMuted` = `a.micMuted || b.mic || noMic`.

- [ ] **Step 1: Write the failing tests**
  - `mic-problem.test.ts`: `classifies_getUserMedia_errors` — `new DOMException("x","NotFoundError")` → `"missing"`; `NotAllowedError` and `SecurityError` → `"blocked"`; `NotReadableError`, `AbortError`, `new Error("worklet")`, `"x"`, `undefined` → `"failed"`. `auto_retry_only_when_not_blocked` — `autoRetries("missing")`, `autoRetries("failed")` true; `autoRetries("blocked")` false.
  - `call-state.test.ts`: `retryAudio_turns_the_mic_on_but_never_undeafens` — `{micMuted:true,deafened:false,mutedBeforeDeafen:false}` → `micMuted:false`; `{micMuted:false,...}` → equal; `{micMuted:true,deafened:true,mutedBeforeDeafen:false}` → the same object.
  - `moderation.test.ts`: `a_missing_mic_shows_muted_without_touching_the_choice` — `effectiveAudio(open, none, true)` → `{micMuted:true, deafened:false, micLocked:false, audioLocked:false, micMissing:true}`; `effectiveAudio(open, {mic:true,receive:false}, true).micMissing` → false (the server lock wins); `effectiveAudio(open, none)` → `micMissing:false`. Existing `effectiveAudio` expectations gain `micMissing: false`.
- [ ] **Step 2: Run them, expect FAIL** — from `app/`: `npx vitest run src/voice/mic-problem.test.ts src/voice/call-state.test.ts src/voice/moderation.test.ts` (missing module / exports).
- [ ] **Step 3: Implement** the signatures above (no copy import in `voice/`).
- [ ] **Step 4: Run them, expect PASS** (same command), then `npx tsc --noEmit` (every `EffectiveAudio` literal compiles).
- [ ] **Step 5: Commit** — `feat(app): mic problem causes and listen-only audio helpers`.

### Task 2: `Call` — listen-only join, retry, mic lost mid-call

**Files:**
- Modify: `app/src/voice/room.ts`
- Test: `app/src/voice/room.test.ts` (`setup(getDisplayMedia?, storage?, startMic?)` gains an optional third argument `startMic?: () => Promise<Mic>`; the default stays `async () => fakeMic()`)

**Interfaces:**
- Consumes: `MicProblem`, `micProblem(e)` (Task 1).
- Produces:
  - `CallView.micProblem: MicProblem | null` — null when idle (`buildView` forces it), while the Mic starts and while it runs.
  - `Call.retryMic(muted: boolean): Promise<boolean>` — only with a current connected room and `micProblem !== null`; otherwise resolves `false` and changes nothing. Sets the Call's mute to `muted`, starts the Mic (`ensureMic`), clears `micProblem`, emits, and `republishMic(room)` (which already skips while server-muted). On a start failure: `micProblem = micProblem(e)`, the Call's previous mute value is restored, emits, resolves `false`. A Mic resolving after the room changed (leave, switch, drop) is released and nothing is published (resolves `false`). Concurrent calls return the same promise.
  - Remote participants: `micMuted: pub ? pub.isMuted : true` (no mic publication = muted). Local participant: `micMuted: true` while `micValue === null`.

- [ ] **Step 1: Write the failing tests** (`describe("listen-only")`), with `startMic` rejecting `new DOMException("x", "NotFoundError")` unless stated:
  - `a_mic_that_cannot_start_joins_listen_only` — status `"connected"`, `room.micPublishes` empty, `call.mic` null, `call.current.micProblem === "missing"`; the local participant `micMuted: true`; `NotAllowedError` gives `"blocked"`.
  - `the_mic_starts_before_the_connect_resolves` — `startMic` is called once before `room.pending.resolve()`.
  - `a_failed_token_still_fails_the_join_and_releases_the_mic` — `api.post` rejects: `join` rejects, status `"idle"`, the started fake Mic's `stop` was called.
  - `retry_publishes_the_mic_with_the_given_mute` — `startMic` rejects once then resolves: `await call.retryMic(false)` → `true`, one mic publish with `enabled: true`, `micProblem` null; with `retryMic(true)` the publication ends muted.
  - `a_failed_retry_keeps_the_new_cause` — the second start rejects `NotAllowedError`: `false`, `micProblem === "blocked"`, no publish.
  - `retry_outside_a_connected_call_does_nothing` — idle: `false`, `startMic` not called.
  - `a_retry_that_finishes_after_leave_keeps_nothing` — the retry's start is a deferred promise; `leave()`, then resolve it: no publish, that Mic's `stop` called, `call.mic` null.
  - `lifting_a_server_mute_without_a_mic_publishes_nothing` — join with `canPublishSources: [SCREEN]` and a rejecting `startMic`, then `setPermissions(room, [MIC, SCREEN, SHARE_AUDIO])`: no publish, no throw, `micProblem` still `"missing"`.
  - `a_mic_lost_mid_call_goes_listen_only` — the fake Mic's `onInputLost` stores its listener; call it with `null`: the mic track is in `room.unpublished`, the Mic's `stop` called, `micProblem === "failed"`, status still `"connected"`. Called with a fallback object: nothing changes.
  - `leave_and_a_new_join_reset_the_problem` — after a listen-only join: `leave()` → `micProblem` null; a join whose Mic starts → null.
  - `a_remote_without_a_mic_publication_is_shown_muted` — `fakeRemote({})` → `micMuted: true`; after adding a microphone pub (unmuted) and emitting `TrackPublished` → `micMuted: false`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/voice/room.test.ts`.
- [ ] **Step 3: Implement.** In `join`, right after the teardown's ticket check, start `const micStart = this.ensureMic().then((mic) => ({ mic }), (e: unknown) => ({ problem: micProblem(e) }))` and await it where `ensureMic()` is awaited today; a problem sets `this.micProblem`, skips the `mic.track.enabled` line and the publish, and the join goes on to `"connected"`. `join` resets `micProblem` to null at its start; `leave` and the `Disconnected` handler too. In `ensureMic`'s success callback subscribe `m.onInputLost((fb) => { if (fb === null && this.micValue === m) this.dropMic(); })`; private `dropMic()` unpublishes `micTrack` from the current room (`unpublishTrack(track, false)`, errors ignored), nulls `micTrack`, `releaseMic()`, sets `micProblem = "failed"`, emits. Existing tests whose remotes have no mic pub and assert `micMuted: false` are updated to the new rule.
- [ ] **Step 4: Run, expect PASS** — `npx vitest run src/voice/room.test.ts`, then `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `feat(app): join listen-only when the mic cannot start`.

### Task 3: Copy and text models

**Files:**
- Modify: `app/src/copy.ts`, `app/src/ui/shell-model.ts`, `app/src/ui/shell-model.test.ts`

**Interfaces:**
- Consumes: `MicProblem` (Task 1).
- Produces:
  - `copy.stage.listenOnly = { missing, blocked, failed, lost, back, backMuted }`, `copy.stage.dock.noMic = "Sem microfone"`, `copy.shell.noMic = "Sem microfone. Clique para tentar de novo."`, `copy.voiceSettings.meterMissing`, `copy.voiceSettings.meterBlocked` — texts verbatim from the spec (`back` = "Microfone conectado. Os outros já podem ouvir você.", `backMuted` = "Microfone conectado. Você continua silenciado.").
  - Removed: `copy.stage.micDenied`, `copy.stage.micMissing` (here) and `copy.stage.micLost` (Task 4).
  - `listenOnlyNotice(p: MicProblem): string` → `copy.stage.listenOnly[p]`.
  - `micProblemMeterText(p: MicProblem): string` → missing `meterMissing`, blocked `meterBlocked`, failed `meterUnavailable`.
  - `joinErrorText` without the `DOMException` branch.

- [ ] **Step 1: Write the failing tests** — `listen_only_notice_per_cause` (three causes → the three spec texts, asserted as literal strings), `meter_text_per_cause`; in `describe("joinErrorText")` replace the two `DOMException` lines with `expect(joinErrorText(new DOMException("x", "NotFoundError"))).toBe(copy.stage.joinFailed)`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/ui/shell-model.test.ts`.
- [ ] **Step 3: Implement** the copy and the two functions; delete `micDenied` and `micMissing` here. `micLost` stays until Task 4 replaces its one use in `Shell.tsx` and deletes it, so `npx tsc --noEmit` passes after every task.
- [ ] **Step 4: Run, expect PASS** — same command.
- [ ] **Step 5: Commit** — `feat(app): listen-only texts`.

### Task 4: UI wiring — mic button, Shell, settings

**Files:**
- Modify: `app/src/ui/Sidebar.tsx` (`ShownAudio`, `MicButton`), `app/src/ui/Stage.tsx` (dock label), `app/src/ui/Shell.tsx`, `app/src/ui/VoiceSettings.tsx`
- Test: `app/src/ui/Sidebar.test.tsx`

**Interfaces:**
- Consumes: Task 1 (`effectiveAudio(..., noMic)`, `retryAudio`, `autoRetries`, `AUTO_RETRY_MS`, `micProblem`), Task 2 (`view.micProblem`, `call.retryMic`), Task 3 (texts).
- Produces: `ShownAudio.micMissing?: boolean`; `MicButton` with `micMissing` (and not `micLocked`): class `off`, icon `micOff`, `title` and (icon button) `aria-label` = `copy.shell.noMic`, not `aria-disabled`, click calls `onClick`.

- [ ] **Step 1: Write the failing test** — `Sidebar.test.tsx`: `a_missing_mic_button_says_so_and_stays_clickable` — `MicButton({ audio: { micMuted: true, deafened: false, micMissing: true }, onClick, className: "btn" })`: `title === copy.shell.noMic`, `aria-disabled` undefined, `onClick` set; with `micLocked: true` too, the title is `copy.moderation.serverMuted` and the click is undefined.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/ui/Sidebar.test.tsx`.
- [ ] **Step 3: Implement `MicButton`**; in `Stage.tsx` the dock label is `copy.stage.dock.noMic` when `p.audio.micMissing`, else as today.
- [ ] **Step 4: Wire Shell and VoiceSettings** (no new unit test; checked in Task 5):
  - `const noMic = view.micProblem !== null;` `eff = effectiveAudio(audio, block, noMic)`; `pushAudio` and the block-sync effect pass `call.current.micProblem !== null` as `noMic` and the effect's deps gain `noMic`.
  - `micClick()` (a `useCallback` reading refs and `call.current`): if `blockRef.current.mic` → nothing; if `call.current.micProblem === null` → `toggleAudio("mute")`; else the click retry: `prev = audioRef.current`, `next = retryAudio(prev)`, set `audioRef`/`setAudio(next)` without a sound, `call.retryMic(effectiveAudio(next, blockRef.current).micMuted)`; on `true` → notice `null` if the mic ended open, else `copy.stage.listenOnly.backMuted`; on `false` → put `prev` back if `audioRef.current === next`, notice `listenOnlyNotice(call.current.micProblem!)`. The dock, me-bar, call row, chat band (`onToggleMute` props, lines ~880, ~1164, ~1213) and the tray's `toggleMute` all call `micClick`.
  - Sound: after a successful retry (click or automatic) whose effective mic is open, `soundPlayerRef.current?.play("unmute")` once.
  - Notice on landing listen-only: in the `join` handler's `.then`, if `call.current.micProblem` is set, `setNotice(listenOnlyNotice(...))`. The `onInputLost(null)` branch in `start` becomes `setNotice(copy.stage.listenOnly.lost)`; delete `copy.stage.micLost`.
  - Automatic retry: an effect on `[call, view.status, view.micProblem]` that, when `status === "connected"` and `micProblem !== null && autoRetries(micProblem)`, listens to `navigator.mediaDevices` `devicechange`, debounces `AUTO_RETRY_MS`, then `call.retryMic(effectiveAudio(audioRef.current, blockRef.current).micMuted)`; success → notice `back` or `backMuted` and the sound rule; failure → nothing. Cleanup removes the listener and the timer.
  - `VoiceSettings.tsx`: `Preview` failed state carries `problem: MicProblem` (`micProblem(e)` in the preview's `.catch`; `onInputLost(null)` → `"failed"`); `meterNote` in a call is `view.micProblem ? micProblemMeterText(view.micProblem) : copy.voiceSettings.meterWaiting` when there is no Mic; out of a call a failed preview gives `micProblemMeterText(preview.problem)`.
- [ ] **Step 5: Run** — `npx vitest run src/ui/Sidebar.test.tsx` PASS, then `npm run check` PASS.
- [ ] **Step 6: Commit** — `feat(app): listen-only mic button, retry and notices`.

### Task 5: Checks, visual check, results

**Files:**
- Create: `docs/plans/2026-11-14-plan-listen-only-results.md`

- [ ] **Step 1: Full checks** — from `app/`: `npm run check` and `npm run build`; both exit 0 (paste the summary lines in the results). No Rust changed, so no cargo step.
- [ ] **Step 2: Test stack and two headless clients** — `deploy/stop-local.ps1`; `deploy/start-local.ps1 -Config backend\config.e2e.local.toml`; `pwsh app/scripts/ui-shots.ps1 -Start -Clients 2`. Log A (9231) and B (9232) in with test accounts (tokens via `backend/scripts/e2e.ps1`); B joins a room.
- [ ] **Step 3: Simulate "no mic" on A** before A's "Entrar", over CDP:
  `node app/scripts/cdp.mjs 9231 eval "window.__gum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('x', 'NotFoundError')); true"`.
  A joins B's room. Screenshots (`cdp.mjs <port> screenshot <out.png>`): A's stage (notice, dock "Sem microfone"), A's me-bar/call row, B's perch and channel list (A with the grey mark). Over CDP on A, confirm A hears B: B's mic publication is subscribed (`TrackSubscribed` seen / an attached `<audio>` element). A starts a share (the fake screen, no picker) while listen-only; B watches it.
- [ ] **Step 4: Retry paths** — click A's dock mic (`cdp.mjs 9231 click ".dock-mic"`) with the override still on: notice again, nothing published. Then restore (`navigator.mediaDevices.getUserMedia = window.__gum`) and fire `navigator.mediaDevices.dispatchEvent(new Event('devicechange'))`: after ~1 s A publishes, notice "Microfone conectado. Os outros já podem ouvir você.", log `call sound (dry run): unmute`; B sees A unmuted. Repeat Step 3 with `NotAllowedError` (blocked text; `devicechange` does nothing; a click with the override restored brings the mic back unmuted) and `NotReadableError` (failed text).
- [ ] **Step 5: Out of a call** — leave on A, set the override (`NotFoundError`, then `NotAllowedError`), open "Configurações" → "Voz e áudio": screenshot of each meter text; "Testar microfone" disabled. Also at 960x600 (`-Size 960x600`) for the dock with "Sem microfone".
- [ ] **Step 6: Results file** — what was built, the check outputs, the screenshots' folder, deviations, and the items left: N8's settings link (Rust command); not checked headless (Tauri only): push-to-talk and the tray item while listen-only, a real device unplugged mid-call; the M1 with a friend without a headset (user).
- [ ] **Step 7: Put the definitive stack back** — `pwsh app/scripts/ui-shots.ps1 -Stop`, `deploy/stop-local.ps1`, `deploy/start-local.ps1`. Commit — `docs: listen-only results`.
