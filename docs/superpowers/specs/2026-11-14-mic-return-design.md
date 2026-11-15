# Remember the chosen mic and go back to it (design)

Status: Approved (orquestrador, provisional, 2026-11-14). Every decision here is the orchestrator's and provisional until the
user reviews it. Audit row: D6 in `docs/plans/2026-11-14-ux-audit.md` ("When the chosen mic goes away, the fallback
**erases the choice**: plugging the headset back in does not bring it back").

## Intent

A friend picks a USB headset in "Voz e áudio". Mid-call the cable comes out: the app falls back to the system default, as
it does today, so the call keeps a mic. When the headset is plugged back in, the call goes back to it by itself, through
the serialized capture swap (`voice/input-swap.ts`), with the published track unchanged. The saved choice is never
overwritten by a fallback.

## Today (what breaks)

Four paths save `inputDeviceId: null` when the chosen device is missing:

- the join's start fallback (`Shell.tsx`, `startMicCaughtUp(..., fb => settings.save(fb))`);
- a capture that ends mid-call (`Shell.tsx`, `m.onInputLost(lost => settings.save({... inputDeviceId: null}))`);
- the preview Mic of "Voz e áudio" (start fallback, `lateFallback`, and its own `onInputLost`);
- a pick in "Voz e áudio" whose device is gone (`push` → `withInputFallback` → `onFallback` saves).

Inside the Mic, the mid-call recovery also rewrites `wanted.inputDeviceId = null`, so even the running Mic forgets.
Nothing listens to `devicechange` while a Mic runs (only the listen-only retry and the dialog's device list do).

## Approaches considered

1. **The Mic owns "choice vs capture" (chosen).** `wanted.inputDeviceId` in the Mic is always the choice; the attached
   capture may be the default while the choice is missing. Every swap tries the choice and falls back to the default
   in the same queue. The Mic watches `devicechange` and goes back by a weak swap. Callers stop saving the fallback.
   One place for the call Mic and the preview Mic; the logic sits in pure, tested functions.
2. **Callers keep an "effective settings" overlay** (settings with the device swapped for null while missing) and diff
   that instead. Two copies (Shell and the dialog), and every `applyToMic` caller has to know. Rejected.
3. **Save the fallback as today, plus a separate "preferred" field to restore.** Two sources of truth for one choice,
   and every reader of `inputDeviceId` would have to learn which one wins. Rejected.

## Decisions

All (orquestrador, provisional, 2026-11-14).

### The saved choice
- `settings.v1.inputDeviceId` is the person's choice and only a pick changes it (plus the re-plug under a new id, below).
  No fallback writes it: not the join, not the preview, not a lost capture, not a pick whose device vanished.
- New field `settings.v1.inputDeviceLabel: string | null`: the picked device's label, saved with the pick (null for
  "Padrão do sistema" or an unnamed device). Older settings read it as null. It only feeds the label match.
- While the choice is missing, "Voz e áudio" keeps showing it (the existing "Dispositivo desconectado" option), not
  "Padrão do sistema".

### What "the same device" is (`findChosen`, `voice/mic-return.ts`)
1. An `audioinput` whose `deviceId` equals the choice.
2. Else, when a label is known: the **one** `audioinput` whose normalized label equals the chosen one. Normalized = trimmed,
   and Windows' instance prefix after the first parenthesis dropped (`"Microfone (2- HyperX)"` → `"Microfone (HyperX)"`),
   because a re-plug in another USB port can change both the endpoint id and that prefix. Chromium's `(vid:pid)` suffix
   stays, which keeps the match specific. The pseudo-devices `default` and `communications` and empty ids never match;
   two matches are ambiguous and count as none.
- The known label is the saved `inputDeviceLabel`, else the label of the chosen capture's own track, learned by the Mic
  while it ran on the choice (covers choices saved before this version, in the session where the plug happens).
- A match under a new id: the Mic adopts the new id, and the owner saves it as the choice (only if the settings still
  hold the old id: `returnedSettings`). The label stays.

- **Review fix (orquestrador, provisional, 2026-11-14):** the label match only adopts ids that were **not listed when
  the choice went missing** (a snapshot taken by `createInputReturn.missing`), so a second mic of the same model that
  stayed plugged is never adopted. With no snapshot yet, only the id matches. Consequence: a headset that is already
  plugged under a new id when the app starts is not adopted (it cannot be told from a second identical mic); it returns
  on its next plug. `communications` is left out of the label match only: a chosen `communications` entry matches by id.

### When it checks (`createInputReturn`)
- **1000 ms after the last `devicechange`** (Windows fires several per plug; same delay as the listen-only retry,
  `AUTO_RETRY_MS`). One check per burst.
- (The first version also checked 1000 ms after a fallback; the review fix above made it useless, so it is gone.)
- A check does nothing (and does not enumerate) unless the choice is not null and the attached capture is not on it.
- A failed attempt (the open fails) is quiet: a `console.warn`, the default stays, and the next `devicechange` tries again.
- **Review fix (orquestrador, provisional, 2026-11-14), a flapping headset:** never return to a device whose capture ended
  less than `RECOVERY_MIN_INTERVAL_MS` (5 s) ago; the check waits out the rest (`EndedRecovery.holdMs`) and checks again.
  The recovery's rate limit now applies to the default only: a chosen device that dies again always falls back to the
  default, never listen-only.

### How it switches back
- `swapper.weak(choice settings, applies)`: queued behind running swaps, dropped if the person's own swap is queued
  meanwhile or the choice changed, so a pick always wins. A different device opens first, then attaches, then closes the
  default (`swapInput`'s existing order): no gap, and a failed open leaves the default running. Same EC/NS/AGC as the
  running capture (the noise plan's capture NS).
- The Mic's published track (`dest`) is never touched, as in every swap.
- **Review fix (orquestrador, provisional, 2026-11-14):** "choice, else default" is one turn of the swap queue
  (`createInputSwapper.toChosen`), so a pick made while the choice fails as missing wins; the fallback is skipped.
- A swap of the person's (a `setInput` or a noise change) that lands back on the same choice counts as a return
  (`swapOutcome` "returned": the return notice replaces "…até ele voltar"); a pick of another device clears that notice.

### "Padrão do sistema"
- A null choice has nothing to return to: no check runs. When Windows changes its default device mid-call, the capture
  stays where it was opened (as today). Following the Windows default is a separate item, not D6 (recorded below).

### Notices (pt-BR)
- Fallback (changed text, same key): **"O microfone escolhido não está conectado. Usando o microfone padrão do sistema até
  ele voltar."**
- Return (new, `copy.voiceSettings.deviceBack`): **"O microfone escolhido foi reconectado e voltou a ser usado."** On the
  stage notice (it replaces the fallback text) and in "Voz e áudio"'s banner while open. On the stage it clears by itself
  after `NOTICE_CLEAR_MS` (5 s), like "Microfone conectado".
- "Voz e áudio" now also shows the fallback text when the call Mic falls back while it is open (before, only a pick did).

### Interactions
- **Listen-only** (no Mic): nothing runs; the watcher lives in the Mic. The listen-only `devicechange` retry starts a Mic
  from the kept choice: the headset if it is back, else the default (and later a return when it comes).
- **Mute** (mine, saved `audio.v1`; server mute): unchanged. The swap never touches the publication or its mute: a
  muted person stays muted.
- **Push-to-talk**: the talk state lives in the gate worklet, after the capture; a swap keeps it. Hooks are unchanged.
- **Testar microfone**: a return stops the test, as a loss does (a recording across two mics says nothing; `stop()`
  releases the playback hold).
- **Noise gate / RNNoise**: the source node changes, the chain after it (gain, RNNoise, gate) stays. The gate's floor
  re-learns from the new device as after any device change.
- **Moderation / server deafen**: unchanged (the track and its permissions are not touched).

### Outside a call
- The preview Mic of "Voz e áudio" is a Mic: the same fallback and return, with the dialog's banner. With the dialog
  closed and no call, nothing runs; the next join or preview opens the kept choice.

## Not in this item (recorded)
- Following the Windows default device when "Padrão do sistema" is picked.
- Saving the label for choices made before this version without a new pick (they match by id only across app starts).
- Voz e áudio's banner keeps the fallback text while the fallback lasts (known item, review 2026-11-14).
- A second attempt when a re-plugged device lists but cannot open yet (watch for it in the live test).

## Tests
- Pure: `findChosen`, `normalizeLabel`, `returnTarget`, `createInputReturn` (debounce, no enumerate when not on fallback,
  quiet failure, stop), `swapToChosen` (fallback order), `returnedSettings`, settings load of the new field,
  `noticeClearMs` for the new text.
- Ordering: the return through `createInputSwapper.weak`: open headset → attach → close default; dropped behind a user
  swap; a failed open leaves the default attached.
