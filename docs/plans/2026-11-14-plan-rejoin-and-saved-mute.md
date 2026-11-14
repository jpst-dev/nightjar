# Saved Mute and Rejoin After a Drop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: Approved (orquestrador, provisional, 2026-11-14).

**Goal:** Mute and deafen survive app restarts and logins (D5), and after a call drop or a server restart the app goes back to the same room by itself for 2 minutes, with the saved mute (D4).

**Architecture:** A tiny global store `audio.v1` (`settings/saved-audio.ts`) seeds and follows Shell's `Audio` state. A pure `RejoinPolicy` (`voice/rejoin.ts`, injected clock, no timers) decides when to attempt, when to give up and what phase to show; Shell feeds it the drops (`dropOf`), the server connection and an in-call "alive" tick, keeps one timer on `wakeAt()`, and runs each attempt through the same join function as a click (`runJoin(..., { auto: true })`). The stage shows an info banner with "Cancelar" while it tries and a danger banner when it gives up.

**Tech Stack:** React + TypeScript (vitest), `livekit-client`. No Rust, no backend.

**Spec:** `docs/superpowers/specs/2026-11-14-rejoin-and-saved-mute-design.md`. Read it before any task; the pt-BR texts and the numbers there are exact. It builds on `docs/superpowers/specs/2026-11-14-listen-only-design.md`.

**Branch / worktree:** `feature/rejoin-mute` in `.claude/worktrees/rejoin-mute`. Run every command from the worktree, with absolute paths.

## Global Constraints

- UI text in pt-BR, exactly as in the spec, in `app/src/copy.ts`; code, identifiers, logs and commits in English. Every commit ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- No new dependency, no Rust change, no backend change, no new CSS (the banner with a button already exists: `Banner` `action`, `.btn`).
- Saved: only the person's own `Audio`, under the global key `audio.v1`; never the effective state (server block, missing mic, hold). The last room is never saved.
- Rejoin only for `DropReason` `"server-restart"` and `"reconnect-failed"`; window `120000` ms from the drop; delays `[1000, 2000, 4000, 8000, 15000]` (last repeats); attempts only while the server connection is `"online"`; `STABLE_MS = 30000`; `ALIVE_TICK_MS = 10000`; `SLEEP_GAP_MS = 90000`.
- `voice/` never imports `copy` or `ui/`.
- Agent checks only on the test stack (`backend/config.e2e.local.toml`, `data/e2e`), never real accounts; headless only (`app/scripts/ui-shots.ps1`, which sets the sound dry-run variables); no input injection; leave the definitive stack running at the end (`deploy/start-local.ps1` default config); never touch `tailscale serve`.
- Commit on the branch freely; merge needs the user's (or the manager's) ok.

## Review Focus

1. **A user action racing an attempt:** a click on another room, or "Sair", while an attempt is connecting must win; the attempt's late result must not restart the rejoin. → Task 2: `a_late_attempt_result_after_cancel_is_ignored`; Task 4 cancels before `call.join`/`call.leave`.
2. **An attempt that drops before it is connected** (`Call.join` resolves silently with `lastDrop` set) must count as a failed attempt, not as "superseded". → Task 2: `join_outcome_of_a_dropped_attempt`.
3. **A flapping server** must not rejoin forever with a sound pair every few seconds. → Task 2: `a_drop_soon_after_a_rejoin_keeps_the_first_deadline`.
4. **Waking the PC from sleep** must not put the person into a room they left long ago. → Task 2: `a_drop_after_a_sleep_gap_does_not_rejoin`.
5. **The saved mute at the first join after a start:** the `Call` must know the saved mute before the join, so the mic is published disabled and muted. → Task 4 Step 2 (`pushAudio` on mount); Task 5 Step 3 checks B never sees A unmuted.

---

### Task 0: Merge `main` (with listen-only) into this branch

- [ ] **Step 1:** `git -C <worktree> merge main`. `main` must already contain `feature/listen-only`; if `git -C <worktree> log main --oneline | Select-String "listen-only"` finds nothing, stop and report (this plan assumes `view.micProblem`, `effectiveAudio(audio, block, noMic)`, `retryAudio` and the listen-only notice in Shell's join success branch).
- [ ] **Step 2:** Resolve conflicts (expected only in the main spec's Voice section: keep both pointers). From `app/`: `npm run check` → exit 0.
- [ ] **Step 3:** Commit the merge (`git commit --no-edit` plus the trailer if the merge needed edits).

### Task 1: Saved audio store

**Files:**
- Create: `app/src/settings/saved-audio.ts`, `app/src/settings/saved-audio.test.ts`

**Interfaces:**
- Consumes: `Audio` (`voice/call-state.ts`), `StorageLike`, `safeSetItem` (`settings/settings.ts`).
- Produces:
  - `export const AUDIO_KEY = "audio.v1";`
  - `export function loadAudio(storage: StorageLike): Audio` — missing, unparsable or non-boolean fields → `{ micMuted: false, deafened: false, mutedBeforeDeafen: false }` field by field; then normalized: `deafened` → `micMuted: true`; not `deafened` → `mutedBeforeDeafen: false`.
  - `export function saveAudio(storage: StorageLike, a: Audio): void` — `safeSetItem(storage, AUDIO_KEY, JSON.stringify({ micMuted, deafened, mutedBeforeDeafen }))` (only those three fields).

- [ ] **Step 1: Write the failing tests** (a `Map`-backed `StorageLike` as in `settings.test.ts`):
  - `defaults_to_unmuted` — empty storage, `"x"` and `"[]"` → all three false.
  - `round_trips_the_persons_choice` — `saveAudio(s, {micMuted:true,deafened:false,mutedBeforeDeafen:false})`, then `loadAudio(s)` equals it; same for `{micMuted:true,deafened:true,mutedBeforeDeafen:false}`; `s.getItem("audio.v1")` parses to exactly those three keys.
  - `normalizes_impossible_states` — stored `{"deafened":true,"micMuted":false}` → `micMuted:true, deafened:true, mutedBeforeDeafen:false`; stored `{"micMuted":false,"deafened":false,"mutedBeforeDeafen":true}` → `mutedBeforeDeafen:false`; stored `{"micMuted":"yes"}` → `micMuted:false`.
  - `a_failing_storage_never_throws` — `setItem` throws → `saveAudio` returns.
- [ ] **Step 2: Run, expect FAIL** — from `app/`: `npx vitest run src/settings/saved-audio.test.ts` (module missing).
- [ ] **Step 3: Implement** the two functions.
- [ ] **Step 4: Run, expect PASS** — same command.
- [ ] **Step 5: Commit** — `feat(app): saved mute and deafen store (audio.v1)`.

### Task 2: Rejoin policy (pure, injected clock)

**Files:**
- Create: `app/src/voice/rejoin.ts`, `app/src/voice/rejoin.test.ts`

**Interfaces:**
- Consumes: `DropReason` (`voice/call-state.ts`), `AppError` shape (`{ kind: "unreachable" } | { kind: "unauthorized" } | { kind: "api", status, code }`, `lib/api.ts`; import the type only).
- Produces:
  - Constants: `REJOIN_WINDOW_MS = 120000`, `REJOIN_DELAYS_MS = [1000, 2000, 4000, 8000, 15000] as const`, `STABLE_MS = 30000`, `ALIVE_TICK_MS = 10000`, `SLEEP_GAP_MS = 90000`.
  - `export type RejoinReason = "server-restart" | "reconnect-failed";`
  - `export function rejoinable(r: DropReason): r is RejoinReason`
  - `export type RejoinView =`
    `| { phase: "off" }`
    `| { phase: "waiting"; channelId: number; reason: RejoinReason; deadline: number; nextAt: number }`
    `| { phase: "joining"; channelId: number; reason: RejoinReason; deadline: number }`
    `| { phase: "gave-up"; channelId: number; reason: RejoinReason; why: "timeout" | "channel-gone" };`
  - `export type AttemptOutcome = "joined" | "retry" | "refused" | "superseded";`
  - `export type CallEnd = { status: CallStatus; channelId: number | null; lastDrop: DropReason | null };` (a `CallView` fits it)
  - `export function dropOf(prev: CallEnd, next: CallEnd): { channelId: number; reason: DropReason } | null` — non-null only when `prev.status` is `"connected"` or `"reconnecting"`, `prev.channelId !== null`, `next.status === "idle"` and `next.lastDrop !== null`.
  - `export function joinOutcome(now: CallEnd, channelId: number): AttemptOutcome` — for a resolved `join`: `status === "connected" && channelId` matches → `"joined"` (same rule as `joinSucceeded`); else `lastDrop !== null` → `rejoinable(lastDrop) ? "retry" : "refused"`; else `"superseded"`.
  - `export function joinErrorOutcome(e: unknown): "retry" | "refused"` — `{kind:"unreachable"}` → retry; `{kind:"api"}` with `status >= 500 || status === 429` → retry; other `api` and `unauthorized` → refused; anything that is not an `AppError` (LiveKit errors, `Error`) → retry.
  - `export class RejoinPolicy` — `constructor(now: () => number)`; `get view(): RejoinView` (a new object on every change, `{ phase: "off" }` initially); `subscribe(fn: () => void): () => void` (called after each change); `alive(): void`; `dropped(channelId: number, reason: DropReason): void`; `setOnline(online: boolean): void` (initially offline); `wakeAt(): number | null`; `tick(isVoiceRoom: (id: number) => boolean): number | null`; `attemptEnded(o: AttemptOutcome): void`; `cancel(): void`.

Behaviour (the tests below pin it):
- `dropped`: a non-rejoinable reason → `off`. A drop more than `SLEEP_GAP_MS` after the last `alive()` → `off`. Otherwise `waiting` with `nextAt = now + 1000` and `deadline = now + 120000`, except when the last `"joined"` was less than `STABLE_MS` ago: then the deadline of that earlier chain is kept. A `dropped` while `joining` (rejoinable) is a failed attempt (as `attemptEnded("retry")`).
- `wakeAt`: `waiting` → `online ? min(nextAt, deadline) : deadline`; any other phase → `null`.
- `tick`: only in `waiting`, else `null`. `now >= deadline` → `gave-up`/`timeout`, `null`. Offline or `now < nextAt` → `null`. `!isVoiceRoom(channelId)` → `gave-up`/`channel-gone`, `null`. Else → `joining`, returns `channelId`.
- `setOnline(true)` while `waiting` → `nextAt = min(nextAt, now)`. A `setOnline` that flips the flag while `waiting` notifies (new `view` object), so the driver reschedules on `wakeAt()`.
- `attemptEnded`: ignored unless `joining`. `"joined"` → `off` (remember the time and the deadline for the chain). `"retry"` → `now >= deadline` ? `gave-up`/`timeout` : `waiting` with the next delay (`REJOIN_DELAYS_MS[min(n, 4)]` where `n` = failed attempts so far, so 2000, 4000, 8000, 15000, 15000...). `"refused"` / `"superseded"` → `off`.
- `cancel` → `off` from any phase (also `gave-up`).

- [ ] **Step 1: Write the failing tests** (a `let t = 0; const p = new RejoinPolicy(() => t)`):
  - `only_server_restart_and_failed_reconnect_rejoin` — for `"removed"`, `"channel-deleted"`, `"elsewhere"`: `view.phase === "off"`; for `"server-restart"` and `"reconnect-failed"` at `t = 5000`: `{ phase: "waiting", channelId: 7, deadline: 125000, nextAt: 6000 }`.
  - `attempts_only_online_and_when_due` — after the drop at 0: `setOnline(false)`; `t = 1000`: `tick(() => true) === null`, `wakeAt() === 120000`; `setOnline(true)`: `wakeAt() === 1000`, `tick(() => true) === 7`, `view.phase === "joining"`.
  - `coming_online_makes_the_attempt_due_at_once` — drop at 0, a failure leaves `nextAt` 15000 ahead; `setOnline(false)`, `setOnline(true)` at `t` → `wakeAt() === t`.
  - `backoff_schedule` — online; drop at 0; loop: `t = view.nextAt; tick(); attemptEnded("retry")` and collect `nextAt - t`: `[2000, 4000, 8000, 15000, 15000]`.
  - `gives_up_at_two_minutes` — offline; drop at 0; `t = 119999`: `tick()` → null, still `waiting`; `t = 120000`: `tick()` → null and `{ phase: "gave-up", why: "timeout", reason }`. Separately, online, an attempt started at 119000 that ends `"retry"` at `t = 121000` → `gave-up`/`timeout`.
  - `an_attempt_in_flight_at_the_deadline_may_still_join` — `tick()` at 119000 returns 7; `t = 125000`, `attemptEnded("joined")` → `off`.
  - `a_room_that_is_gone_ends_it` — online; `t = 1000`; `tick(() => false)` → `{ phase: "gave-up", why: "channel-gone" }`.
  - `refused_and_superseded_end_it` — each from `joining` → `off`.
  - `cancel_ends_every_phase` — from `waiting`, `joining` and `gave-up` → `off`.
  - `a_late_attempt_result_after_cancel_is_ignored` — `joining`, `cancel()`, `attemptEnded("retry")` → still `off`.
  - `a_drop_soon_after_a_rejoin_keeps_the_first_deadline` — online; drop at 0, attempt at 1000, `"joined"` at 3000, drop again at 32999 → `deadline === 120000`; a second policy with the second drop at 33000 → `deadline === 153000`.
  - `a_drop_after_a_sleep_gap_does_not_rejoin` — `alive()` at 0; drop at 90001 → `off`; `alive()` at 0, drop at 90000 → `waiting`; never `alive()` → `waiting`.
  - `a_drop_while_joining_is_a_failed_attempt` — `joining` (deadline 120000), `dropped(7, "reconnect-failed")` at 2000 → `waiting`, `deadline === 120000`, `nextAt === 4000`.
  - `notifies_subscribers_on_change` — a subscriber counts calls: `dropped` 1, `tick` that starts an attempt 1, `cancel` 1; a `tick` that changes nothing 0.
  - `drop_of_a_connected_call_only` — `dropOf({status:"connected",channelId:7,lastDrop:null}, {status:"idle",channelId:null,lastDrop:"server-restart"})` → `{channelId:7, reason:"server-restart"}`; same from `"reconnecting"`; `null` from `"connecting"`, and `null` when `next.lastDrop === null` (a leave).
  - `join_outcome_of_a_dropped_attempt` — `joinOutcome({status:"connected",channelId:7,lastDrop:null}, 7)` → `"joined"`; `{status:"idle",channelId:null,lastDrop:"reconnect-failed"}` → `"retry"`; `lastDrop:"elsewhere"` → `"refused"`; `{status:"connecting",channelId:9,lastDrop:null}` → `"superseded"`.
  - `join_error_outcome` — `{kind:"unreachable"}` retry; `{kind:"api",status:503,code:"x"}` retry; `{kind:"api",status:429,code:"x"}` retry; `{kind:"api",status:403,code:"x"}` refused; `{kind:"unauthorized"}` refused; `new Error("could not establish signal connection")` retry.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/voice/rejoin.test.ts`.
- [ ] **Step 3: Implement** `voice/rejoin.ts` (no timers, no `Date.now` inside: only the injected `now`).
- [ ] **Step 4: Run, expect PASS** — same command.
- [ ] **Step 5: Commit** — `feat(app): rejoin policy after a call drop`.

### Task 3: Texts, banner model, Stage banner

**Files:**
- Modify: `app/src/copy.ts` (`stage`), `app/src/ui/shell-model.ts`, `app/src/ui/Stage.tsx`
- Test: `app/src/ui/shell-model.test.ts`, `app/src/ui/ChatBand.test.tsx` (where the `stage(...)` render helper lives)

**Interfaces:**
- Consumes: `RejoinView`, `RejoinReason` (Task 2), `DropReason`.
- Produces:
  - `copy.stage.rejoin`:
    ```ts
    rejoin: {
      back: {
        "server-restart": (room: string) => `O servidor reiniciou. Voltando para ${room}...`,
        "reconnect-failed": (room: string) => `A chamada caiu. Voltando para ${room}...`,
      },
      theRoom: "a sala",
      cancel: "Cancelar",
      gaveUp: {
        "server-restart": "A chamada caiu porque o servidor reiniciou, e não deu para voltar em 2 minutos. Entre de novo no canal.",
        "reconnect-failed": "A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal.",
      },
    },
    ```
  - `shell-model.ts`: `export function dropBanners(r: RejoinView, lastDrop: DropReason | null, roomName: string | null): { drop: string | null; rejoin: string | null }` — `waiting`/`joining` → `{ drop: null, rejoin: back[reason](roomName ?? theRoom) }`; `gave-up` `timeout` → `{ drop: gaveUp[reason], rejoin: null }`; `gave-up` `channel-gone` → `{ drop: copy.stage.drop["channel-deleted"], rejoin: null }`; `off` → `{ drop: lastDrop ? copy.stage.drop[lastDrop] : null, rejoin: null }`.
  - `StageProps.rejoin?: { text: string; onCancel: () => void } | null` — rendered right after the `dropText` banner as `<Banner tone="info" text={...} action={<button type="button" className="btn" onClick={onCancel}>{copy.stage.rejoin.cancel}</button>} />` inside a `.stage-banner`.

- [ ] **Step 1: Write the failing tests**
  - `shell-model.test.ts`: `drop_banners_per_rejoin_phase` — waiting `server-restart`, room `"Geral"` → `rejoin === "O servidor reiniciou. Voltando para Geral..."`, `drop === null` even with `lastDrop: "server-restart"`; joining `reconnect-failed`, room `null` → `"A chamada caiu. Voltando para a sala..."`; gave-up timeout `reconnect-failed` → `drop === "A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal."`; gave-up `channel-gone` → `"A chamada terminou porque o canal foi apagado."`; off + `lastDrop: "removed"` → `drop === "Você foi removido da chamada."`; off + `null` → both null.
  - `ChatBand.test.tsx`: `the_rejoin_banner_has_a_cancel_button` — `stage(null, { rejoin: { text: "Voltando", onCancel: () => {} } })` contains `role="status"`, `Voltando` and `>Cancelar</button>`; `stage(null)` contains no `Cancelar`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/ui/shell-model.test.ts src/ui/ChatBand.test.tsx`.
- [ ] **Step 3: Implement** the copy, `dropBanners` and the `rejoin` prop.
- [ ] **Step 4: Run, expect PASS** — same command, then `npx tsc --noEmit`.
- [ ] **Step 5: Commit** — `feat(app): rejoin texts and stage banner`.

### Task 4: Shell wiring (saved audio + rejoin driver)

**Files:**
- Modify: `app/src/ui/Shell.tsx`

**Interfaces:**
- Consumes: Task 1 (`loadAudio`, `saveAudio`), Task 2 (`RejoinPolicy`, `dropOf`, `joinOutcome`, `joinErrorOutcome`, `ALIVE_TICK_MS`), Task 3 (`dropBanners`, `StageProps.rejoin`).
- Produces: nothing new for other tasks (checked in Task 5).

- [ ] **Step 1: Saved audio.** `useState<Audio>(() => loadAudio(storage))` (the module's `storage = window.localStorage`); `useEffect(() => saveAudio(storage, audio), [audio])`.
- [ ] **Step 2: The Call knows the saved state before any join.** `useEffect(() => pushAudio(audioRef.current), [pushAudio])` right after `pushAudio` is defined (runs on mount; sets `call.setMicMuted`/`setDeafened` and `sentRef`). Push-to-talk already starts from `audioRef.current`.
- [ ] **Step 3: One join function for clicks and attempts.** Rename today's `join` body into `runJoin(channelId: number, o: { fromChat?: boolean; auto?: boolean } = {}): void`:
  - both: `setPage("stage")`, `joinAction` check, `setError(null)`, `setNotice(null)`, `call.join(channelId)`; the success branch stays shared (chat place, and the listen-only notice merged in Task 0);
  - `auto`: `.then(() => rejoin.attemptEnded(joinOutcome(call.current, channelId)))` (after the shared success branch) and `.catch((e) => { const o = joinErrorOutcome(e); rejoin.attemptEnded(o); if (o === "refused" && !isUnauthorized(e)) setError(joinErrorText(e)); })`;
  - not `auto`: `.catch` as today (`setError(joinErrorText(e))`).
  - `join(channelId, fromChat = false)` (sidebar, home, chat band, `voice_move`) = `rejoin.cancel()` then `runJoin(channelId, { fromChat })`. `leave()` and the tray's `leave` handler call `rejoin.cancel()` first.
- [ ] **Step 4: The driver.**
  - `const rejoin = useMemo(() => new RejoinPolicy(Date.now), [call]);` `const rejoinView = useSyncExternalStore(rejoin.subscribe, () => rejoin.view);` (bind `subscribe` in the class or wrap it in `useCallback`).
  - Drops: an effect on `[call, rejoin]` that keeps `prev = call.current` and on `call.onChange(v)` calls `rejoin.dropped(d.channelId, d.reason)` when `dropOf(prev, v)` is non-null, then `prev = v`.
  - Alive: an effect on `[inCall, rejoin]`: while `inCall`, `rejoin.alive()` at once and every `ALIVE_TICK_MS` (`setInterval`, cleared on cleanup).
  - Online: `useEffect(() => rejoin.setOnline(props.status === "online"), [rejoin, props.status])`.
  - Timer: an effect on `[rejoin, rejoinView]` (plus a `useReducer` tick bumped after each wake) that, when `rejoin.wakeAt()` is non-null, sets one `setTimeout(…, Math.max(0, at - Date.now()))` calling `const id = rejoin.tick((c) => serverStore.get()?.channels.get(c)?.kind === "voice")` and `runJoin(id, { auto: true })` when `id !== null`; cleanup clears it. Use a ref for `runJoin` (as `joinRef` does today) so the effect does not restart every render.
  - Unmount: `useEffect(() => () => rejoin.cancel(), [rejoin])`.
- [ ] **Step 5: Banners.** `const rejoinRoom = rejoinView.phase === "off" ? null : (state?.channels.get(rejoinView.channelId)?.name ?? null);` `const banners = dropBanners(rejoinView, view.lastDrop, rejoinRoom);` Stage gets `dropText={banners.drop}` and `rejoin={banners.rejoin !== null ? { text: banners.rejoin, onCancel: () => rejoin.cancel() } : null}`.
- [ ] **Step 6: Run** — from `app/`: `npm run check` → exit 0.
- [ ] **Step 7: Commit** — `feat(app): keep mute across starts and rejoin the room after a drop`.

### Task 5: Checks, headless QA on the test stack, results

**Files:**
- Create: `docs/plans/2026-11-14-plan-rejoin-and-saved-mute-results.md`

- [ ] **Step 1: Full checks** — from `app/`: `npm run check` and `npm run build`; both exit 0 (paste the summary lines in the results). No Rust changed: no cargo step.
- [ ] **Step 2: Test stack and two headless clients** — `deploy/stop-local.ps1`; `deploy/start-local.ps1 -Config backend\config.e2e.local.toml` (in the background, as in earlier QA); `pwsh app/scripts/ui-shots.ps1 -Start -Clients 2`. Log A (9231) and B (9232) in with test accounts (tokens and the admin session token from `backend/scripts/e2e.ps1`).
- [ ] **Step 3: Saved mute (D5)** — on A click the me-bar mic (`node app/scripts/cdp.mjs 9231 click "<me-bar mic selector>"`), then `cdp.mjs 9231 eval "localStorage.getItem('audio.v1')"` → `{"micMuted":true,"deafened":false,"mutedBeforeDeafen":false}`; `cdp.mjs 9231 eval "location.reload(); true"`, log in again if asked; screenshot of A's me-bar (muted, out of a call) and no `call sound (dry run)` line in A's console. A joins B's room: screenshot B's channel list and perch right after (A muted; if an open mark flashes before the mute, note it, it is pre-existing). Same with deafen. Unmute A at the end (back to the default).
- [ ] **Step 4: A LiveKit drop forced over CDP** (the app's own `/ws` stays online). Before A joins, install a recorder that can refuse LiveKit's signal sockets:
  `cdp.mjs 9231 eval "window.__ws=[]; const W=window.WebSocket; window.WebSocket=new Proxy(W,{construct(T,a){ const u=String(a[0]); const s=new T(window.__blockRtc && u.includes('/rtc') ? 'ws://127.0.0.1:9/rtc' : u, ...a.slice(1)); window.__ws.push(s); return s; }}); true"`.
  A joins; then `cdp.mjs 9231 eval "window.__blockRtc=true; window.__ws.filter(s=>s.url.includes('/rtc')).forEach(s=>s.close()); true"`. Wait for the banner: `cdp.mjs 9231 wait "document.body.innerText.includes('Voltando para')" 120000`; screenshot; console has `call sound (dry run): selfLeave`. Restore: `cdp.mjs 9231 eval "window.__blockRtc=false; true"`; `wait "!document.body.innerText.includes('Voltando para')" 30000`; A is in the same room (screenshot of A's stage and B's list), A's mute as before, console `call sound (dry run): selfJoin`, and `cdp.mjs 9231 eval "[...document.querySelectorAll('audio')].map(a=>a.paused)"` → all `false` (playback without a click). If LiveKit never reports the drop within 120 s, record it and rely on Step 5.
  Then repeat the drop and click "Cancelar" (`cdp.mjs 9231 click ".stage-banner .banner .btn"`): the banner goes, and after restoring the sockets A stays out of the call for 30 s.
- [ ] **Step 5: Stack restart** — A and B in a room; `deploy/stop-local.ps1`; after 15 s screenshot of A (banner, stage head "Sem conexão"); `deploy/start-local.ps1 -Config backend\config.e2e.local.toml` in the background; both clients back in the room within 60 s of the stack being up (screenshots, sound lines).
- [ ] **Step 6: Give-up** — A in a room; `deploy/stop-local.ps1`; wait until 130 s after the banner appeared; screenshot of the danger banner ("... não deu para voltar em 2 minutos ..."); start the test stack again; after 60 s A is still out of the call.
- [ ] **Step 7: No rejoin when it must not** — A in a room: `Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3100/api/users/<A id>/voice-disconnect -Headers @{ Authorization = "Bearer <admin token>" }` → A shows "Você foi removido da chamada.", no "Voltando" for 20 s. A in a room, A clicks "Sair": no banner. Reload A while waiting in Step 4's drop: after the reload A is out of the call and stays out (never on app open).
- [ ] **Step 8: Results file** — what was built, the check outputs, the screenshots' folder, deviations, the items left: not checked headless (Tauri only): the tray icon with a saved mute in a call, push-to-talk with a saved mute, a graceful LiveKit stop (`SERVER_SHUTDOWN` text) and a real PC sleep; the M1 with the user (a real home-server restart during a call with a friend).
- [ ] **Step 9: Put the definitive stack back** — `pwsh app/scripts/ui-shots.ps1 -Stop`, `deploy/stop-local.ps1`, `deploy/start-local.ps1`. Commit — `docs: rejoin and saved mute results`.
