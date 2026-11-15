# Plan: remember the chosen mic and go back to it (D6)

Status: Approved (orquestrador, provisional, 2026-11-14). Design: `docs/superpowers/specs/2026-11-14-mic-return-design.md`.
Branch `feature/mic-return` from `main` `35a9aae` (worktree `.claude/worktrees/mic-return`). App only: no Rust, no backend,
no migration, no new dependency, no CSS change. Checks from `app/`: `npm run check`, `npm run build`. The app, servers and
Edge are not run by the developer (QA and the live test are listed in the results).

## Task 1 — `voice/mic-return.ts` (pure, TDD)
- `normalizeLabel(label)`: trim; drop Windows' `N- ` instance prefix after the first `(`.
- `findChosen(devices, chosen)`: the choice's id if listed as `audioinput`; else the one `audioinput` (no `default`,
  `communications`, empty id) with the same normalized non-empty label; else null.
- `returnTarget({ chosen, attachedId, devices })`: the id to go back to, or null (null choice; already on it; not found).
- `createInputReturn(deps, delayMs = RETURN_DELAY_MS)`: `event()` debounced; a check reads `chosen()` / `attachedId()`,
  skips `enumerate()` when not on fallback, calls `returnTo(id)`, then `onReturned({ from, to })` when applied; errors go to
  `onError`; `dispose()` clears the timer; nothing after `stopped()`.
- `returnedSettings(current, from, to)`: settings with `inputDeviceId: to` when they still hold `from` and `from !== to`,
  else null.
- RED first (`npx vitest run src/voice/mic-return.test.ts`), then GREEN.

## Task 2 — `swapToChosen` and the return's ordering (`voice/input-swap.ts`, TDD)
- `swapToChosen(swap, want, isMissing)`: `swap(want)`; on a missing-device error with a non-null id, `swap(default)` with
  the same EC/NS/AGC and resolve `"fallback"`; other errors (and a null id) rethrow. `"chosen"` otherwise.
- Ordering tests on `createInputSwapper`: the weak return opens the headset, attaches it, then closes the default; a user
  swap queued meanwhile drops it; a failed open leaves the default attached.

## Task 3 — settings and copy (TDD)
- `Settings.inputDeviceLabel: string | null` (default null, `str()` on load); update the defaults / full-settings tests.
- `copy.voiceSettings.deviceGone` new text; `copy.voiceSettings.deviceBack`; `noticeClearMs` clears `deviceBack` too.

## Task 4 — the Mic (`voice/mic.ts`)
- `wanted.inputDeviceId` stays the choice: the ended recovery's `onFallback` no longer rewrites it.
- `setInput`, the noise plan's `captureNs` go through `swapToChosen` (missing → default, resolves). A fallback that moved
  the capture off a device fires `onInputLost(fallback)`; every fallback schedules a return check.
- A `devicechange` listener (added at start, removed in `stop()`) feeds `createInputReturn`. `returnTo(id)` is a
  `swap.weak` that applies only while the choice is unchanged and not attached; a new id is adopted in `wanted`.
- `chosen()` label: `s.inputDeviceLabel`, else the learned label of the chosen capture's track.
- New `Mic.onInputReturned(fn({ from, to }))`; the `room.test.ts` fake Mic gets it.

## Task 5 — callers
- `Shell.tsx`: the start fallback and `onInputLost` no longer save; `onInputReturned` saves `returnedSettings` and sets
  `deviceBack`.
- `VoiceSettings.tsx`: a pick saves `inputDeviceLabel` with the id; no fallback saves (`lateFallback` path gone, the
  function and its test removed); `push` no longer wraps `withInputFallback` (the Mic falls back itself); any Mic's
  `onInputLost` stops the test and (with a fallback) shows `deviceGone`; `onInputReturned` stops the test, shows
  `deviceBack`, and for the preview Mic saves `returnedSettings`.
- `npm run check`, `npm run build`.

## Task 6 — results
- `docs/plans/2026-11-14-plan-mic-return-results.md`: commits, RED lines verbatim, check lines verbatim, "For QA"
  (headless, CDP-faked `enumerateDevices` / `devicechange` / `getUserMedia`), "For the live test" (real headset unplug).
