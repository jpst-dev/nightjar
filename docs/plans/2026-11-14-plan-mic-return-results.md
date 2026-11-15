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
- **Debounce**: one check 1000 ms after the last `devicechange` (same as the listen-only retry), and one 1000 ms after a
  swap fell back (finds a headset already plugged under a new id at a join). A check does not enumerate unless the capture
  is off the choice. A failed open is a `console.warn`; the next `devicechange` tries again.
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
