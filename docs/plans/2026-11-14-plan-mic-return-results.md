# Mic return (D6) — Results

Plan: `docs/plans/2026-11-14-plan-mic-return.md`. Design: `docs/superpowers/specs/2026-11-14-mic-return-design.md`
(orquestrador, provisional, 2026-11-14). Branch `feature/mic-return` from `main` `35a9aae` (worktree
`.claude/worktrees/mic-return`). App only: no Rust change, no backend change, no migration, no new dependency, no CSS
change. The developer did not run the app, the servers or Edge: the QA and live checks are listed below.

## Commits

| Commit | Task |
|---|---|
| `0974e5c` | Design and plan |
| `b530ed8` | 1. `voice/mic-return.ts`: `normalizeLabel`, `findChosen`, `returnTarget`, `returnedSettings`, `createInputReturn` (`RETURN_DELAY_MS` 1000) |
| `2dde372` | 2. `swapToChosen` in `voice/input-swap.ts`; ordering tests for the return through `createInputSwapper.weak` |
| `2368984` | 3. `settings.v1.inputDeviceLabel`; `copy.voiceSettings.deviceGone` (new text), `deviceBack`; `noticeClearMs` clears `deviceBack` |
| `57b82f8` | 4. The Mic keeps the choice (`wanted`), every swap goes through `swapToChosen`, `devicechange` → return; `Mic.onInputReturned` |
| `3eafc0b` | 5. Shell and Voz e áudio: no fallback saves; `pickedInput` saves the label; `deviceBack` notice; test stopped on a return; `lateFallback` removed |
| (next) | This file |

## Decisions (summary; the design has the reasons)

- **The choice** (`settings.v1.inputDeviceId`) changes only on a pick, or when the chosen device comes back under a new
  id. No fallback writes it (join start, lost capture, preview, a pick whose device vanished). The Mic keeps it in
  `wanted` while the capture runs on the default.
- **Same device**: the same `deviceId`; else the one `audioinput` with the same normalized label (trimmed, Windows'
  `N- ` instance prefix dropped; `default`/`communications`/empty ids never; two matches = none). The label is the saved
  `inputDeviceLabel` (new, saved with a pick), else the chosen capture's own track label learned by the Mic.
- **Debounce**: one check 1000 ms after the last `devicechange` (same as the listen-only retry). (The check after a
  fallback was dropped in the review fixes, below.) A check does not enumerate unless the capture is off the choice. A failed open is a `console.warn`; the next `devicechange` tries again.
- **Swap**: `swapper.weak` (a pick queued meanwhile or a new choice drops it); a different device opens first, attaches,
  then closes the default; the Mic's published track is never touched.
- **"Padrão do sistema"**: nothing to return to (following a Windows default change is not D6).
- **Notices**: fallback "O microfone escolhido não está conectado. Usando o microfone padrão do sistema até ele voltar.";
  return "O microfone escolhido foi reconectado e voltou a ser usado." (stage notice, clears after 5 s; and the Voz e
  áudio banner).
- **Listen-only**: no Mic, so no return; the listen-only retry now starts from the kept choice. **Mute** and server mute:
  unchanged (the publication is not touched). **PTT**: the talk state is in the worklet, unchanged. **Testar microfone**:
  a return (like a loss) stops the test, which releases the hold.
- **Outside a call**: the preview Mic does the same, with the dialog's banner; the select keeps showing the missing
  choice as "Dispositivo desconectado".

## TDD (RED lines, verbatim)

- Task 1 (`npx vitest run src/voice/mic-return.test.ts`):
  - `Error: Cannot find module './mic-return' imported from C:/Users/João Teixeira/Documents/www/discord-clone/.claude/worktrees/mic-return/app/src/voice/mic-return.test.ts`
  - then GREEN: `Tests  18 passed (18)`
- Task 2 (`npx vitest run src/voice/input-swap.test.ts`): `src/voice/input-swap.test.ts (39 tests | 4 failed)`, each
  - `TypeError: swapToChosen is not a function`
  - The four ordering tests of the weak return passed on the first run: they pin the existing `createInputSwapper.weak` /
    `swapInput` order the return relies on (no new swapper code was needed). GREEN: `Tests  39 passed (39)`.
- Task 3 (`npx vitest run src/settings/settings.test.ts src/ui/listen-only.test.ts`): `Failed Tests 4`
  - `AssertionError: expected { serverUrl: null, …(18) } to deeply equal { serverUrl: null, …(19) }`
  - `AssertionError: expected { …(19) } to deeply equal { …(20) }`
  - `AssertionError: expected { serverUrl: null, …(18) } to match object { inputDeviceId: 'hs-1', …(1) }`
  - `AssertionError: expected null to be 5000 // Object.is equality`
  - GREEN: `Tests  51 passed (51)`
- Task 5 (`npx vitest run src/ui/settings-model.test.ts`): `src/ui/settings-model.test.ts (22 tests | 3 failed)`
  - `TypeError: pickedInput is not a function`
  - GREEN: `Tests  22 passed (22)`
- Task 4 (`voice/mic.ts`) is wiring over WebAudio / `getUserMedia` with no unit harness (as before); its decisions are the
  tested pure functions above. `room.test.ts`'s fake Mic gained `onInputReturned`.

## Checks (from `app/`, after the last code commit `3eafc0b`)

`npm run check` (tsc + vitest):

```
 Test Files  118 passed (118)
      Tests  1821 passed (1821)
```

`npm run build` (tsc + vite build):

```
✓ 163 modules transformed.
✓ built in 325ms
```

The build also prints vite's "Some chunks are larger than 500 kB" warning (not from this branch). No Rust touched, so no
cargo step.

## For QA (headless, test stack only)

`app/scripts/ui-shots.ps1 -Start` (headless Edge on vite, temporary profile; sounds dry run). Fake the devices over CDP
before the Mic starts, e.g. with `Runtime.evaluate` on a new document:

- Wrap `navigator.mediaDevices.enumerateDevices` to return a list you control (`audioinput` entries `hs-1`
  "Microfone (HyperX Cloud II) (0951:16a4)" and `bi-1` "Microfone (Realtek(R) Audio)", plus a `default` entry).
- Wrap `getUserMedia`: `deviceId.exact` of a device not in the list rejects with
  `new DOMException("x", "OverconstrainedError")`; otherwise return the fake media stream (`--use-fake-device-for-media-stream`)
  and keep a handle on its audio track.
- Unplug = remove `hs-1` from the list, `track.stop()` is not enough (it does not fire `ended`): dispatch
  `track.dispatchEvent(new Event("ended"))` on the attached track, then `navigator.mediaDevices.dispatchEvent(new Event("devicechange"))`.
- Re-plug = put `hs-1` (or `hs-2` with the label "Microfone (2- HyperX Cloud II) (0951:16a4)") back, dispatch
  `devicechange` two or three times within 300 ms.

Check:
1. Pick `hs-1` in Voz e áudio: `settings.v1` has `inputDeviceId: "hs-1"` and `inputDeviceLabel` set.
2. In a call, unplug: the stage says the new fallback text; `settings.v1.inputDeviceId` is still `"hs-1"`; the select
   shows "Dispositivo desconectado"; the published mic track id (`room.localParticipant` audio publication) is unchanged.
3. Re-plug (`hs-1`): about 1 s after the last event, one `getUserMedia` with `exact: "hs-1"` (not one per event), the
   stage shows "O microfone escolhido foi reconectado e voltou a ser usado." and it clears after 5 s; the publication's
   track id is the same; `debugInfo().captureSettings.deviceId` is the fake's `hs-1`.
4. Re-plug as `hs-2` (same label with the `2- ` prefix): the capture opens `hs-2` and `settings.v1.inputDeviceId`
   becomes `"hs-2"`, label unchanged.
5. Muted before the unplug: still muted after the return (button and LiveKit publication `isMuted`).
6. "Padrão do sistema" picked: unplug/re-plug of any device opens nothing (no `getUserMedia` call on `devicechange`).
7. Out of a call, Voz e áudio open: the same unplug/re-plug on the preview meter, with the dialog banner.
8. Testar microfone recording when the device returns: the test stops (no stuck "Gravando...").
9. App started with `hs-1` missing: fallback text at the join; `settings.v1` still `"hs-1"`; then re-plug returns.
10. Listen-only (no device at all): plug `hs-1` → the listen-only retry opens `hs-1` (the kept choice).

## For the live test (user, real headset)

Needs a real USB headset picked in Voz e áudio, in a call with a friend (or a second app on the test build):
1. Unplug the headset mid-call: the call keeps going on the PC's default mic; the friend still hears you (the laptop or
   webcam mic); the notice says it will come back.
2. Plug it back in the same port: within about 1–2 s the friend hears you through the headset again, with no drop or
   rejoin; the notice says it was reconnected.
3. Unplug, then plug into another USB port: same as step 2 (this is the label match; the friend's ear is the check).
4. Muted, unplug and re-plug: still muted. With push-to-talk on: talking still needs the key after the return.
5. Quit Nightjar with the headset unplugged, start it, join: fallback notice; plug the headset: it returns.
6. Watch for a re-plug where the headset lists but does not open in time (the stage keeps the fallback text and nothing
   returns until the next plug event): if it happens, note it (a second attempt is a recorded follow-up).

## Not done here (recorded)

- Following the Windows default device when "Padrão do sistema" is picked.
- A choice saved before this version has no label until it is picked again (it matches by id across app starts; within
  a session the Mic learns the label from the capture).
- A second attempt for a re-plugged device that lists before it can open.

## Review fixes

From the final review of `feature/mic-return` (nothing blocking). All decisions (orquestrador, provisional, 2026-11-14);
the design has them in place.

| Commit | Fix |
|---|---|
| `27df66e` | 1–4: flapping headset, queued fallback, same-model mic, logic out of `mic.ts` |
| `8f0ad06` | 5: a new pick clears the fallback notice; `PasswordForm` formatting |
| (next) | Design and this section |

1. **A flapping headset ended in listen-only.** The headset died, came back, then died again within 5 s. The per-device
   rate limit sent the second death to `onError`, so the call dropped the mic. Now:
   - the return never goes back to a device whose capture ended less than `RECOVERY_MIN_INTERVAL_MS` ago. The check
     waits out the rest (`EndedRecovery.holdMs`) and checks again;
   - the rate limit applies to the default only. A chosen device that dies again always falls back to the default.
2. **The fallback could supersede a pick.** `swapToChosen` made two queued swaps; a pick queued between them was
   dropped. It is replaced by `createInputSwapper.toChosen`, which tries the choice and then the default in one turn of
   the queue. A pick made meanwhile wins (`"skipped"`), and it does not reopen a default that is already attached.
3. **The label match could adopt a second mic of the same model.** `createInputReturn.missing(fresh)` notes the inputs
   listed when the choice went missing. The label match never adopts those ids, and with no snapshot only the id
   matches. Consequence (design): a headset already plugged under a new id at app start is not adopted; it returns on
   its next plug.
4. **Logic out of `mic.ts`**, into `voice/mic-return.ts`, all tested:
   - `swapOutcome` (the lost / returned notify condition);
   - `returnApplies` and `adoptReturned` (the weak return's predicate and the new-id adoption);
   - `chosenOf` (saved label, else the label learned for that id).
5. **Nits:**
   - `communications` is left out of the label match only (the id match still finds it);
   - a swap that lands back on the same choice reports a return (stage: "reconectado"), and a pick of another device
     clears "…até ele voltar" (`dropDeviceGone`, Shell);
   - `PasswordForm = {` formatting;
   - **known item, left:** Voz e áudio's banner keeps the fallback text while the fallback lasts.

### RED lines (verbatim)

- `npx vitest run src/voice/mic-return.test.ts`: `src/voice/mic-return.test.ts (33 tests | 16 failed)`
  - `AssertionError: expected 'hs-2' to be null`
  - `AssertionError: expected 'hs-9' to be null`
  - `AssertionError: expected null to be 'communications' // Object.is equality`
  - `TypeError: chosenOf is not a function`
  - `TypeError: swapOutcome is not a function`
  - `TypeError: returnApplies is not a function`
  - `TypeError: adoptReturned is not a function`
  - `TypeError: t.r.missing is not a function`
  - `AssertionError: expected "vi.fn()" to not be called at all, but actually been called 1 times` (the hold)
  - GREEN: `Tests  33 passed (33)`
- `npx vitest run src/voice/input-swap.test.ts`: `Tests  7 failed | 35 passed (42)`
  - `AssertionError: expected 1 to be 2 // Object.is equality` (the second death went to `onError`)
  - `TypeError: t.recover.holdMs is not a function`
  - `TypeError: swap.toChosen is not a function`
  - `TypeError: createInputSwapper(...).toChosen is not a function`
  - GREEN: `Tests  42 passed (42)`
- `npx vitest run src/ui/listen-only.test.ts`: `Tests  1 failed | 21 passed (22)`
  - `TypeError: dropDeviceGone is not a function`
  - GREEN: `Tests  22 passed (22)`

### Checks (from `app/`, after `8f0ad06`)

`npm run check`:

```
 Test Files  118 passed (118)
      Tests  1840 passed (1840)
```

`npm run build`:

```
✓ 163 modules transformed.
✓ built in 234ms
```

The build also prints vite's "Some chunks are larger than 500 kB" warning (not from this branch).

### For QA (additions)

- **Flapping:** unplug `hs-1`, re-plug it, and within 5 s of the first unplug fire `ended` on its track again. The call
  stays on the default and is never listen-only. The return to `hs-1` comes only 5 s after the last death, with no new
  `devicechange` needed.
- **Same model:** list `hs-1` and `hs-9` with the same label, pick `hs-1`, then unplug it. `hs-9` is never opened.
  Re-plug as `hs-2` with that label: `hs-2` is opened.
- **Pick during a fallback:** with `getUserMedia` for `hs-1` held and then rejected `OverconstrainedError`, pick the
  built-in mic meanwhile. The built-in mic ends attached and the default is not opened.
- **Notice:** while "…até ele voltar" shows, pick another mic in Voz e áudio; the stage notice clears.
- QA step 4 above (re-plug as `hs-2`) needs the unplug to happen mid-session, so that the snapshot is taken.

## QA visual (2026-11-14)

Headless, test stack only (`ui-shots.ps1 -Start -Clients 2`, 1280x800 then 960x600; accounts from `e2e.ps1`; sounds dry
run). Devices faked over CDP: `enumerateDevices` returns a controlled list, `getUserMedia` with an `exact` id not listed
rejects `OverconstrainedError`, otherwise the fake device (its track's label and `getSettings().deviceId` set to the
asked device). Unplug = remove from the list, `ended` on the attached track, `devicechange`; re-plug = list it again,
three `devicechange` within 280 ms. The published track was read from the `RTCPeerConnection` senders.

| Check | Result |
|---|---|
| Pick `hs-1`: `settings.v1` gets id and label | Pass |
| Loss in a call: default attached, stage notice "…até ele voltar" (top of the stage, under the head), `settings.v1` still `hs-1`, select "Dispositivo desconectado", sender track id unchanged | Pass |
| Return by the same id: one `getUserMedia` `exact: "hs-1"` 1002 ms after the last event, "reconectado" notice, cleared within 5 s, sender unchanged | Pass |
| Return by a new id (`hs-2`, "Microfone (2- HyperX…)"): `hs-2` opened, saved id `hs-2`, label unchanged | Pass |
| Same model: `hs-9` (same normalized label) listed when the choice went missing is never opened (also after a later `devicechange`); `hs-3` plugged afterwards is adopted | Pass |
| Flapping: death 1, re-plug at +0.3 s → return at exactly +5.0 s; death 2 at +0.2 s after the return → default (no listen-only), return 5.0 s after death 2 with no new event | Pass |
| Pick during the fallback (plain, and while the return's open is in flight) wins; no "reconectado"; a later re-plug does not switch back | Pass |
| Pick during the fallback while a noise-mode swap is still opening the missing choice | **Fail** (below) |
| Mute across a return: button, sender `enabled: false` and the friend's "microfone desligado" unchanged | Pass |
| "…até ele voltar" clears on a pick of another mic | Pass |
| Outside a call, Voz e áudio preview: fallback banner, "Dispositivo desconectado", return with banner | Pass |
| "Padrão do sistema": unplug / re-plug opens nothing | Pass |
| Layout 1280x800 and 960x600 (stage notice, dialog banner, two lines at 960) | Pass |

**Fail (should-fix): a pick can lose to a stale `setInput` from a noise-mode change.** Repro: choice `hs-3` unplugged
(on the default); in Voz e áudio click "Desligada" while the open of `hs-3` is still pending; pick `bi-1`; the open then
fails. `getUserMedia` order: `hs-3` (rejected), `bi-1` (ok), `hs-3` (rejected), `default` (ok). End state: saved choice
`bi-1`, select `bi-1`, capture on the default, and the Mic's `wanted` is `hs-3`: plugging `hs-3` later switched the call to
it with "O microfone escolhido foi reconectado…", a mic the person had moved away from. Cause: `applyToMic` (noise click)
awaits `setNoiseMode`, then calls `mic.setInput(next)` with the settings taken at the click (`captureChanged` is true for
the NS change), after the newer pick. The order is older than this branch, but D6 makes it stick (`wanted` is the
choice). Needs a pick within one open after a noise change: rare. Any later swap from the dialog repairs it.

**Nits:** Voz e áudio opened after a fallback shows "Dispositivo desconectado" with no banner (the banner shows only for
a fallback while it is open). The dialog's "reconectado" banner does not clear (as designed).

Screenshots (scratch, not in the repo): `01-preview-gone-1280`, `02-preview-back-1280`, `03-call-gone-1280`,
`04-call-back-1280`, `05-dialog-in-call-fallback-1280`, `06-call-gone-960`, `07-call-back-960`, `08-dialog-gone-960`,
`09-dialog-back-960`.

## QA fixes

From the QA on `feature/mic-return` (merged with `main` at `f9b3abb`, QA section `4f9156e`): everything passed except one
should-fix. Decisions (orquestrador, provisional, 2026-11-14).

| Commit | Fix |
|---|---|
| `9f75c44` | The late `setInput` after a noise change reads the latest settings |
| (next) | This section |

- **Should-fix: a pick lost to a late `setInput` from a noise-mode change.**
  - Steps: with `hs-3` gone, the person clicks "Desligada" while the `hs-3` open is pending, then picks `bi-1`, and
    the pending open fails.
  - What happened: `bi-1` was saved, but the capture stayed on the default and the Mic's `wanted` stayed `hs-3`
    ("reconectado" on its re-plug).
  - Cause: `applyToMic` awaited `setNoiseMode`, then called `mic.setInput(next)` with the settings from the click,
    which the pick had made stale.
  - Fix: `applyToMic(mic, prev, next, latest)` and `applyAllToMic(mic, s, latest)` give `setInput` `latest()`, the
    store's settings at the time it runs. Every caller passes the store's getter: `applyNoiseMode`, `startMicCaughtUp`,
    and Voz e áudio's `push`. The late step never re-applies a stale device. The default (`() => next`) keeps the
    old behaviour for callers without a store.
- **Nit, left as a known item:** Voz e áudio opened during a fallback still shows no "…até ele voltar" banner. It is not
  a one-line reuse: the dialog cannot tell that the Mic runs on the default without a new Mic getter.

### RED lines (verbatim)

`npx vitest run src/voice/apply-settings.test.ts`: `src/voice/apply-settings.test.ts (34 tests | 3 failed)`
- `AssertionError: expected [ 'input:bi-1:true:false:true', …(1) ] to deeply equal [ 'input:bi-1:true:false:true', …(1) ]`
  (received second entry `"input:hs-3:true:false:true"`; the order above)
- `AssertionError: expected [ 'input:hs-3:true:false:true' ] to deeply equal [ 'input:bi-1:true:false:true' ]` (`applyNoiseMode`)
- `AssertionError: expected [ 'input:hs-3:true:true:true' ] to deeply equal [ 'input:bi-1:true:true:true' ]` (`applyAllToMic`)
- GREEN: `Tests  34 passed (34)`

### Checks (from `app/`, after `9f75c44`)

`npm run check`:

```
 Test Files  123 passed (123)
      Tests  1883 passed (1883)
```

`npm run build`:

```
✓ 166 modules transformed.
✓ built in 233ms
```

### For QA (re-check)

- Repeat the steps above. `bi-1` ends attached (`debugInfo().captureSettings.deviceId`), and re-plugging `hs-3` opens
  nothing and shows no "reconectado".
- The same with the noise click from the call row (`applyNoiseMode`) instead of Voz e áudio.
