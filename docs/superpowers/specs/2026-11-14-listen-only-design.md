# Join a room listening only (design)

Status: Approved (orquestrador, provisional, 2026-11-14). The user decided the item itself; every other decision here is
the orchestrator's and provisional until the user reviews it. Audit rows: N7 (and the texts of N8) in
`docs/plans/2026-11-14-ux-audit.md`.

## Intent

Today a join fails when the microphone cannot be opened: `Call.join` (`app/src/voice/room.ts`) awaits `ensureMic()` before
publishing, and a rejected `getUserMedia` ends the join with "Nenhum microfone encontrado..." or "O microfone foi
bloqueado...". A friend without a headset, or with mic access off in Windows, cannot even listen. This is the one
confirmed hard block inside the app (audit, top 5).

**Joining without a working mic: yes (user, 2026-11-14).** The person joins, hears everyone, can watch and share screens,
and is shown as muted. The mic can be tried again from the mic button, and comes back by itself when a device appears.

Later items that touch this one (user, 2026-11-14), designed for, not built here: mute and deafen persisted across app
starts (D5), and rejoining the room after a drop (D4).

## Approaches considered

1. **Listen-only as a Call state (chosen).** A failed Mic start no longer fails the join: the Call connects, publishes
   nothing, and records why (`micProblem`). Others see a person with no microphone publication as muted. A retry starts
   the Mic and publishes it through the existing `republishMic` path, the same one a lifted server mute uses. Small,
   app only, reuses the server-mute listen-only shape.
2. **A silent placeholder track published muted.** Older apps would show the muted mark by themselves, but the published
   track would have to be swapped when the real Mic arrives, which breaks "the published track never changes"
   (`voice/input-swap.ts`, the Mic's one destination track) and adds LiveKit edge cases (mute of a fake track, swaps
   across reconnects). Rejected.
3. **Ask first ("Entrar só para ouvir?").** A dialog when the mic fails. One more click for the person who is most likely
   to be lost already, and it still needs approach 1 underneath. Rejected.

## Decisions

All (orquestrador, provisional, 2026-11-14) unless marked otherwise.

### The join
- Any failure to start the Mic (no device, access blocked, device busy, the audio worklet failing) lands the join
  listen-only instead of failing it. A token, connect or mic-publish failure while the server allows the mic still fails
  the join as today (`a_join_publish_that_fails_while_allowed_still_fails_the_join` stays).
- The Mic starts with the join, right after the old room's teardown and in parallel with the token request and the
  connect (today it starts after the connect). Two reasons: every join gets faster, and the time others see a newcomer
  with no mic publication (shown muted, see below) shrinks to the publish itself. A join that fails or is superseded
  releases the Mic exactly as today.
- Three causes, from the `getUserMedia` / start error's `name` (`micProblem(e)`):
  - `"missing"`: `NotFoundError` (also what is left after the saved-device fallback finds no default device either);
  - `"blocked"`: `NotAllowedError`, `SecurityError`;
  - `"failed"`: anything else (`NotReadableError` = busy or a driver error, `AbortError`, a worklet or RNNoise start error).
- `CallView.micProblem: MicProblem | null`: null while idle, while the Mic is starting and while it runs. It is runtime
  state only, never saved. Each join (a switch too) tries the Mic again; leave and a drop reset it.

### What I see
- The person's own mute choice (`Audio.micMuted`) is never changed by a missing mic: the mic is shown muted through
  `effectiveAudio(audio, block, noMic)`, the same way a server block is laid over it. D5 (persisted mute) then persists
  only the person's choice, never the missing mic.
- The mic buttons (dock pill, me-bar, call row, chat band) show the muted icon with the `off` style, are **not** locked
  (a click retries), and say:
  - dock pill label: **"Sem microfone"**;
  - title / accessible name: **"Sem microfone. Clique para tentar de novo."**
  - A server mute or deafen wins: the button is locked and says "Silenciado no servidor" as today; no retry from it.
- My tile and my name in the lists show the grey muted mark ("microfone desligado"); my speaking ring stays off (no Mic,
  no gate).
- The tray shows the muted state; its mute item does what the mic button does (retry).
- An info notice on the stage (the existing `notice` banner, tone info: the join worked) says why, set when the join
  lands listen-only and after each failed retry by click:
  - missing: **"Você entrou só para ouvir: nenhum microfone encontrado. Conecte um e clique no microfone."**
  - blocked: **"Você entrou só para ouvir: o acesso ao microfone está bloqueado. Libere em Configurações do Windows ›
    Privacidade e segurança › Microfone. Depois clique no microfone."**
  - failed: **"Você entrou só para ouvir: não foi possível ligar o microfone. Clique no microfone para tentar de novo."**
  - A click retry that fails with the cause already shown says it again with **"Ainda sem microfone: "** in place of
    "Você entrou só para ouvir: " (the banner changes, so it is seen and announced); a new cause gets its own text above
    (QA S1, orquestrador, 2026-11-14).
  - While the server locks the mic, the notice shows the same cause without the click instruction (missing: "Você entrou
    só para ouvir: nenhum microfone encontrado."; blocked: the text up to "› Microfone."; failed: "Você entrou só para
    ouvir: não foi possível ligar o microfone."; lost: "O microfone parou de funcionar. Você continua na chamada só para
    ouvir."), and the full text again once the lock is lifted (QA N1).
- The old stage errors "O microfone foi bloqueado..." and "Nenhum microfone encontrado..." go away (a join no longer
  fails on the mic); `joinErrorText` loses its `DOMException` branch.

### What the others see
- A participant with **no microphone publication** is shown muted (`micMuted: true`) with the grey mark and "microfone
  desligado"; no speaking ring (no track, no detector). A server-muted person has no publication either; their red
  server mark wins as today (`statusMarks`).
- Accepted: between a newcomer's connect and their mic publish, others see the muted mark for a moment (made short by
  the parallel Mic start). Apps older than this change show a listen-only person with no mark (all friends update).
- No backend change, no new message: the mark comes from LiveKit's publications only.

### Trying again
- A click on the mic button while `micProblem` is set (and the server does not lock the mic) calls `call.retryMic()`,
  never a mute toggle. One retry at a time (a second click while one runs joins it). Only in a connected call.
- A **click** retry means "turn my mic on": the person's own state becomes `retryAudio(audio)` (unmuted) as the retry
  starts, so the Mic is published with the right mute at once. While deafened the click does not undeafen (the mic stays
  muted by the deafen; undeafening with no answer from the mic would be a surprise): `retryAudio` leaves a deafened
  state as it is.
- Success: the Mic runs and is published (`retryMic(muted)` publishes through `republishMic`; nothing is published
  while server-muted, the Mic waits as today). The notice clears (click) or shows "Microfone conectado..." (automatic,
  below; also a click that ends muted because of a deafen).
- Failure: the person's state goes back to what it was before the click, the notice shows the new cause; no sound.
- **Automatic retry**: while in a connected call with `micProblem` `"missing"` or `"failed"`, a `devicechange` on
  `navigator.mediaDevices` starts one retry, 1 s after the last event (Windows fires several per plug). Never for
  `"blocked"` (turning Windows' privacy switch on fires no `devicechange`; the person clicks). An automatic retry keeps
  the person's own mute choice and shows, on success:
  - open mic: **"Microfone conectado. Os outros já podem ouvir você."**
  - self-muted: **"Microfone conectado. Você continua silenciado."**
  - A failed automatic retry stays quiet (the notice already there stays).
  - The two "Microfone conectado..." texts clear by themselves after 5 s, only while still shown (QA S2, partial,
    orquestrador, 2026-11-14). The listen-only notices stay; a close button on the shared notice is a later item.
- Sounds: entering listen-only plays nothing besides the usual "selfJoin". When a retry (click or automatic) ends with
  the mic open, the "unmute" sound plays once, so a person in a game hears that they are on the air. A retry that ends
  muted plays nothing.

### A mic that stops mid-call
- Today the device going away with no fallback (`onInputLost(null)`) shows "O microfone parou de funcionar... Saia da
  chamada e entre de novo." while a silent but unmuted track stays published: others see an open mic that says nothing.
- Now the Call goes listen-only: it unpublishes the mic, stops the Mic, sets `micProblem` `"failed"`, and the stage notice
  says **"O microfone parou de funcionar. Você continua na chamada só para ouvir; clique no microfone para tentar de
  novo."** The automatic retry above applies (a replugged headset comes back by itself). A device that goes away while
  another one is there keeps today's fallback and notice ("O microfone escolhido não está mais conectado...").

### Push-to-talk, "Testar microfone", the meter
- Push-to-talk: the effective mute is on, so the key does nothing (as while muted). Pressing it never retries.
- "Testar microfone" in a call without a Mic: the button is disabled (already `disabled={!mic}`); the note under it and
  under the meter gives the cause instead of "O nível aparece quando a chamada terminar de conectar."
- Out of a call, the preview Mic's failure (N8) says which cause:
  - missing: **"Nenhum microfone encontrado. Conecte um para medir o nível."**
  - blocked: **"O acesso ao microfone está bloqueado. Libere em Configurações do Windows › Privacidade e segurança ›
    Microfone."**
  - failed: the current **"Não foi possível ligar o microfone para medir o nível."**
  The same three texts serve the in-call note. The preview does not retry on `devicechange` (reopening the settings
  does).

### Out of this item
- N8's "Abrir configurações do Windows" link (`ms-settings:privacy-microphone`): needs a new Rust command (`open_url`
  takes only http/https). No new crate or feature would be needed (`Win32_UI_Shell` is enabled), but it is kept out to
  keep this item small; the texts name the path instead. Its own small item later.
- Whether WebView2 shows its own permission prompt on the installed origin, and what a "block" there does (audit N8):
  not investigated here; a WebView2 block surfaces as `NotAllowedError` and gets the "blocked" text either way.

## Fit with the later items
- **D5 (persisted mute/deafen):** only `Audio` would be saved; `micProblem` is runtime. For a person who saved "muted" and
  joins with no mic, a click retry turns the mic on (`retryAudio`) and an automatic retry keeps the saved choice.
  Nothing to change here.
- **D4 (rejoin after a drop):** a rejoin is a `join()`, so it tries the Mic again and lands listen-only the same way. A
  rejoin without a user gesture may need `room.startAudio()` to be allowed to play; that belongs to D4's checks.

## Acceptance criteria
- [ ] With `getUserMedia` rejecting `NotFoundError`, "Entrar" connects: status "connected", no mic publication, I hear
      the others, the stage shows the "missing" notice, the dock pill says "Sem microfone".
- [ ] Same with `NotAllowedError` (the "blocked" notice) and with `NotReadableError` (the "failed" notice).
- [ ] The others see me with the grey muted mark and no speaking ring; a server-muted listen-only person shows the red
      mark.
- [ ] A click on the mic with the device back publishes the mic, unmuted, plays "unmute" once and clears the notice; with
      the device still missing it shows the notice again and plays nothing.
- [ ] A `devicechange` with a device back publishes the mic by itself (after 1 s), keeping my own mute choice, with the
      "Microfone conectado..." notice; never for "blocked".
- [ ] A server mute while listen-only locks the button ("Silenciado no servidor"); lifting it leaves "Sem microfone".
- [ ] The device going away mid-call with no fallback unpublishes the mic and shows the "lost" notice; others then see
      me muted.
- [ ] Leaving, switching rooms and a drop reset `micProblem`; each join tries the Mic again.
- [ ] Out of a call, "Voz e áudio" names the cause (missing / blocked / failed) under the meter; "Testar microfone" is
      disabled without a Mic, in and out of a call.
- [ ] A share (with its audio) works while listen-only.
- [ ] Push-to-talk while listen-only does nothing; my ring stays off.
- [ ] No backend change, no new dependency, no Rust change.

## Non-goals
- A "join listening only" choice when a mic works (a person who wants to listen just mutes).
- Telling others *why* someone has no mic, or a distinct "no mic" icon for others.
- The Windows-settings link (N8 link), WebView2 permission handling.
- Retrying the settings preview on `devicechange`; retrying from the push-to-talk key.

## Checks
- From `app/`: `npm run check` (tsc + vitest) and `npm run build`.
- Headless visual check on the test stack with `app/scripts/ui-shots.ps1 -Start -Clients 2`: on client A, over CDP
  before "Entrar", replace `navigator.mediaDevices.getUserMedia` with one that rejects
  `new DOMException("x", "NotFoundError")` (then `NotAllowedError`, `NotReadableError`); screenshots of A's stage,
  dock and me-bar, and of B's view of A; restore the original and dispatch `devicechange` for the automatic retry; out
  of a call, "Voz e áudio" with each cause. The plan has the exact steps.
