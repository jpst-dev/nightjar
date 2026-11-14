# Saved mute and rejoin after a drop (design)

Status: Approved (orquestrador, provisional, 2026-11-14). The user decided the item itself (below, marked "user"); every
other decision here is the orchestrator's and provisional until the user reviews it. Audit rows: D5 and D4 in
`docs/plans/2026-11-14-ux-audit.md`.

Built on top of the listen-only join (`docs/superpowers/specs/2026-11-14-listen-only-design.md`, branch
`feature/listen-only`): the implementation starts after that branch is merged into `main`. This design uses only what
that design fixes: `micProblem` is runtime state, `effectiveAudio(audio, block, noMic)` lays a missing mic over the
person's own `Audio`, `retryAudio` changes the person's own `Audio` on a click retry, and a join that cannot start the mic
lands listen-only instead of failing.

## Intent

- **D5.** Today the app always starts unmuted: `Shell.tsx` starts from `{ micMuted: false, deafened: false, ... }` and
  never saves it. A person who left muted comes back with an open mic after an app restart or a new login (a privacy
  surprise).
- **D4.** Today a drop ends the call: the stage says "A chamada caiu porque o servidor reiniciou. Entre de novo no
  canal." and everyone clicks the room again after every restart of the home server or a network blip.

User decisions (user, 2026-11-14):
- **Persist mute and deafen: yes.**
- **Go back to the room only after a call drop or a server restart**, within **about 2 minutes**, **never when the app
  opens**, and **always respecting the saved mute**.

## Approaches considered

1. **A pure rejoin policy in `voice/`, driven by Shell through the same join path as a click (chosen).** A small state
   machine with an injected clock decides when to try, when to give up and what to show; Shell owns one timer and calls
   its own `join` with an `auto` flag, so chat placement, the listen-only notice, sounds and errors stay in one place.
   App only.
2. **Rejoin inside `Call` (`voice/room.ts`).** `Call` does not know the server connection, the channel list or the
   stage texts, and `room.ts` is already the largest voice file. Rejoined calls would also skip Shell's join success
   branch (chat placement, listen-only notice). Rejected.
3. **Lean on LiveKit's own reconnect (longer reconnect policy).** A LiveKit restart ends the session (`SERVER_SHUTDOWN`
   or a dead signal) and needs a new token and a new room; no client reconnect policy covers it. Rejected.

For D5 the alternatives were `settings.v1` (global) or a per-server key. Chosen: **its own global key `audio.v1`** (below).

## Decisions

All (orquestrador, provisional, 2026-11-14) unless marked "(user, 2026-11-14)".

### Saved mute and deafen (D5)
- **What is saved:** the person's own `Audio` (`micMuted`, `deafened`, `mutedBeforeDeafen`), never the effective state:
  never a server mute or deafen, never a missing mic (`micProblem`), never the "Testar microfone" hold.
- **Where:** its own key **`audio.v1`** in `localStorage`, **global** (not under `srv:<origin>:`): the mic and the
  speakers are this PC's, and the person expects "I left muted" to hold whatever server they open. Not inside
  `settings.v1`: that object is rewritten whole by several writers that may hold an older copy (the mic fallback, the
  settings dialog), and a stale copy would bring back an old mute state.
- **Read:** `loadAudio(storage)`; anything invalid gives the default (unmuted, not deafened). It is normalized: deafened
  implies `micMuted: true`; not deafened implies `mutedBeforeDeafen: false`.
- **When written:** every time the person's own `Audio` changes, whatever the path (dock, me-bar, call row, chat band,
  tray, push of a failed mute through `applyMuteFailure`, listen-only's `retryAudio` and its rollback). One effect on
  Shell's `audio` state writes it.
- **What the app starts with:** the saved state, at app start and after every login (a new Shell), **in or out of a
  call**: the me-bar shows the muted and deafened icons at once; nothing plays (no sound on load). The `Call` is given the
  saved mute before any join, so the first join publishes the mic already disabled and mutes it right after the publish
  (the existing join path; no audio leaks). Push-to-talk starts muted when saved muted (muted wins over the key, as
  today).
- **Tray:** its three states are unchanged: out of a call it shows "out of a call" even when saved muted; in a call it
  shows muted at once when the saved state is muted.
- **Logout keeps it** (it is the PC's state). Another account logging in on the same PC starts from it (accepted: one
  person per PC in this group).

### What counts as a drop (D4)
A rejoin starts **only** when a call that had reached `connected` (or was `reconnecting`) ends on its own with one of
these `DropReason`s:
- `"server-restart"` (LiveKit's `SERVER_SHUTDOWN`: a graceful LiveKit stop or restart);
- `"reconnect-failed"` (any other unrequested end: the signal died and LiveKit's own reconnect gave up — a killed
  LiveKit, the home PC rebooting, a network blip on either side).

Never a rejoin for:
- `"removed"`: an admin's "Desconectar da chamada", the move fallback after 10 s, a disabled account (all are LiveKit's
  `PARTICIPANT_REMOVED`);
- `"channel-deleted"`: the room was deleted;
- `"elsewhere"`: the same account joined from another app (a rejoin would throw that one out, back and forth);
- anything the person or the app asked for: "Sair", a switch, an admin's move (the app joins the target itself),
  logout, quit, the version gate (`4000`), a lost login (`4001`) — these go through `leave()`, a new `join()` or the
  Shell's unmount and never reach the drop path;
- a drop during the person's own join, before it was ever `connected` (the stage shows the drop text as today).

**What a "server restart" looks like from the app.** A backend-only restart does not drop the call: LiveKit keeps the
room, the app's WebSocket reconnects and the reconcile keeps the `voice-<id>` rooms it knows. A LiveKit restart (alone or
with the backend, e.g. the home PC) drops it, as `"server-restart"` when LiveKit says so, else as `"reconnect-failed"`
once LiveKit's own reconnect gives up. Both get the rejoin. No backend change.

### When the app tries again
- **Window: 2 minutes from the drop** (`REJOIN_WINDOW_MS = 120000`; the drop = the moment `Call` reports it). An attempt
  starts only before the deadline; one in flight at the deadline is allowed to finish.
- **Schedule:** the first attempt 1 s after the drop, then 2 s, 4 s, 8 s and 15 s after each failed attempt, then every
  15 s (`REJOIN_DELAYS_MS = [1000, 2000, 4000, 8000, 15000]`, the last one repeating).
- **Only while the app's server connection is online** (after `hello_ok`): that is how the app knows the backend is back.
  When it comes back online while waiting, the next attempt is due at once. LiveKit not yet back shows as a failed
  connect and is simply tried again.
- **The room must still exist:** at each attempt, with the connection online, a room the fresh state does not hold as a
  voice channel ends the rejoin with the existing "A chamada terminou porque o canal foi apagado."
- **Which failures are retried:** the server unreachable, an HTTP 5xx or 429, a LiveKit connect failure or a drop of the
  attempt itself with a rejoinable reason. **Not retried** (the rejoin ends): any other 4xx (e.g. the room is no longer
  allowed), the login lost (`unauthorized`; the app logs out as today), a drop of the attempt with a non-rejoinable
  reason (its drop text shows).
- **Cancelled by:** the "Cancelar" button on the banner, a click on any room (the same one too: a normal join), the
  "Sair" button during an attempt, the Shell going away (logout, version gate, lost login, quit). A cancel shows nothing.
- **Never when the app opens (user, 2026-11-14):** the last room is never saved; the rejoin lives in memory in one Shell
  only. A restart of the app, or a new login, during the wait ends it.
- **A call that keeps dropping:** a drop less than 30 s after a successful rejoin (`STABLE_MS = 30000`) keeps the
  first drop's deadline instead of opening a new 2 minutes, so a flapping server gives up within about 2 minutes.
- **After the PC slept:** while in a call the app notes "alive" every 10 s (`ALIVE_TICK_MS = 10000`); a drop seen more than
  90 s after the last note (`SLEEP_GAP_MS = 90000`) is a PC that slept or a frozen app, and does not rejoin (the drop text
  shows as today). The rule fails safe: a throttled timer can only cost a rejoin, never add one.

### Mute, deafen, listen-only, push-to-talk on a rejoin
- **The saved mute is always respected (user, 2026-11-14):** a rejoin is a normal `join()` with the person's current
  `Audio` (the saved state, or what the person changed while waiting; the mute and deafen buttons work out of a call).
- A server mute or deafen stays: the token and LiveKit's permissions carry it, the `User` flags lock the buttons.
- A rejoin tries the mic again like any join and may land listen-only, with its notice.
- Push-to-talk: the hooks exist only during the attempt and the call, as for any join.
- Playback: a rejoin has no click of its own; the page already had the person's click when they first joined (sticky
  user activation), so `room.startAudio()` is expected to succeed. Checked in QA.

### What is shown (exact pt-BR texts, `copy.stage.rejoin`)
- While waiting and during an attempt, an **info banner** on the stage, with a **"Cancelar"** button:
  - server restart: **"O servidor reiniciou. Voltando para {sala}..."**
  - other drops: **"A chamada caiu. Voltando para {sala}..."**
  - `{sala}` is the room's name, or **"a sala"** when the app does not know it.
  - The drop text of that drop is not shown meanwhile. During an attempt the stage head says "Entrando na chamada..."
    (as for any join); a failed attempt goes back to the out-of-call screen with the banner.
- When the 2 minutes end, a **danger banner** (until the next join):
  - server restart: **"A chamada caiu porque o servidor reiniciou, e não deu para voltar em 2 minutos. Entre de novo no
    canal."**
  - other drops: **"A chamada caiu e não deu para voltar em 2 minutos. Entre de novo no canal."**
- Room gone: "A chamada terminou porque o canal foi apagado." (existing). A refused attempt: the join error text, as for a
  click (`joinErrorText`).

### Call sounds
- The drop plays "Eu saí" (`selfLeave`) as today.
- A failed attempt plays nothing; giving up plays nothing; a cancel plays nothing.
- **A successful rejoin plays "Eu entrei" (`selfJoin`)**, as any join: a person in a game hears that they are back. No
  change to `CallSoundTracker` (an attempt that fails never reaches `connected`).

## Acceptance criteria
- [ ] Muted (and separately deafened), then reload / restart / log out and in: the me-bar shows the same state before any
      call; nothing plays; `audio.v1` holds the person's own state.
- [ ] Joining with a saved mute: the others never hear me; I show muted in my room for the whole call; push-to-talk does
      nothing until I unmute.
- [ ] A server mute or a missing mic is never saved: after it is lifted (or the mic is back), my own choice applies.
- [ ] A LiveKit restart on the test stack drops the call ("Eu saí"), shows "... Voltando para {sala}..." and brings me back
      into the same room by itself once the stack is up, with my mute as it was, playing "Eu entrei", hearing the others.
- [ ] A drop of the LiveKit connection with the app's server connection still online rejoins within a few seconds.
- [ ] No rejoin after "Desconectar da chamada" by an admin, a move, "Sair", the room deleted, the account in use
      elsewhere, a disabled account, logout, quit, the version gate, or an app start.
- [ ] "Cancelar" and a click on another room stop the rejoin at once; no banner stays after "Cancelar".
- [ ] With the stack down for more than 2 minutes, the app stops trying and shows the "não deu para voltar em 2 minutos"
      banner; it never joins after that by itself.
- [ ] No backend change, no new dependency, no Rust change.

## Non-goals
- Rejoining when the app starts, or after a new login (user, 2026-11-14).
- Saving the last room; rejoining a text channel or a chat position.
- A rejoin after an admin's disconnect or move, or after "elsewhere".
- Restoring a running screen share or the watched shares after a rejoin (the person shares again or clicks "Assistir").
- Per-server mute state.
- Fixing the brief open-mic mark others may see between a muted join's publish and its mute (pre-existing; recorded in
  QA if seen).

## Checks
- From `app/`: `npm run check` (tsc + vitest) and `npm run build`.
- Test-driven: the saved-audio load/normalize/save, the rejoin policy (every reason, the schedule, the window, online
  gating, the room gone, cancel, the flapping chain, the sleep gap) with an injected clock, the outcome classifiers and
  the banner texts.
- Headless QA on the test stack with `app/scripts/ui-shots.ps1 -Start -Clients 2` (the plan has the steps): saved state
  over a reload; a LiveKit drop forced from CDP; a stack restart; the give-up; an admin disconnect that must not rejoin.
- M1 with the user (later): a real restart of the home server during a call with a friend.
