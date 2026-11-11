# Plan 3c addendum — speaking ring computed in the app

Decided by the user on 2026-11-10, after the investigation in
`.superpowers/sdd/2026-11-09-plan-3c-extras/speaking-border-report.md`.
Branch `plan-3/extras`, before M1. TDD. Harness check without keyboard or mouse injection.
**The LiveKit config does not change.**

## Root cause (measured)

The green ring (`speaking`) comes only from livekit-server's speaker updates (`p.isSpeaking` /
`local.isSpeaking`, `room.ts` `buildView`). The server's defaults (livekit-server 1.13.11, no `audio:`
block) add two stages:

- a 400 ms level window that needs 160 ms of audio at or above −35 dBov (~330 ms median);
- a 400 ms update loop (0–400 ms).

Result: the ring lights 505–534 ms after the speech starts (median; p90 764–887 ms, up to 1.1 s), while the
other person hears the voice after 82–131 ms.

## Decision

- **My own ring:** follows my mic gate opening (gate open and not muted). With push-to-talk on, it keeps
  following the talk state (`withMySpeaking`, unchanged).
- **The others' rings:** a level detector on each remote **microphone** track, fed from the received
  `MediaStreamTrack` itself, so it sees the audio before the per-person volume and deafen. The `ScreenShareAudio`
  track never counts.
  - On at ≥ −45 dBFS, measured on 10 ms blocks.
  - Off after a **500 ms hangover** (user; the prototype used 300 ms).
  - The server's `isSpeaking` no longer drives the ring (one source of truth).
- **Sidebar, rooms I am not in:** they never showed who is speaking, because `sidebarChannels` only reads
  `call.participants` for the room I am in. That stays as it is. No server signal is needed there, because no
  audio arrives.
- **Change events only:** the view is emitted when a ring turns on or off, not on every block.

## Tests (TDD, vitest; RED lines go in the report)

1. **Detector (pure, `voice/speaking.ts` or similar):**
   - on at the first block at or above the threshold;
   - stays on through pauses shorter than 500 ms;
   - off 500 ms after the last block above the threshold;
   - no output while nothing changes.
2. **Own ring:**
   - gate open → speaking;
   - gate closed → not;
   - muted → not, even with the gate open;
   - push-to-talk keeps using the talk state.
3. **Others:**
   - the detector's state drives `participants.get(id).speaking`, not `p.isSpeaking`;
   - remote mic muted → off;
   - unsubscribe, participant leaving, my own leave or a switch → the detector is removed (nodes disconnected,
     no leak) and the ring is off.
4. **User cases (2026-11-10):**
   - **Deafened:** the others' rings still work (the detector reads the received track, not what plays).
   - **Volume 0 %:** that person's ring still lights.
   - **Share audio:** a person with only share audio playing never gets the ring.
5. **Sidebar:** a person in a room I am not in never shows speaking (current behaviour, pinned by a test).

## Live check (harness, test stack, release exe, `-MicFileA` / `-MicFileB`, no keyboard or mouse injection)

- **Onset times:** measured as in the investigation, over ≥ 20 onsets each way.
  - Own ring − t0. Target: about the gate's 10–60 ms.
  - Remote ring − t0 and remote ring − audio arrival. Target: about 120 ms and about 20–30 ms.
- **Off delay and flicker:** off delay after speech (expected about 500 ms + arrival) and flicker per phrase,
  compared with the server baseline in the report.
- **Deafen on B:** A's ring still lights on B.
- **A's volume at 0 % on B:** A's ring still lights.
- **Share with audio from A:** the share audio does not light A's ring on B.
- **CPU and RAM:** `measure-call-load.ps1 -Seconds 30` on the receiver, compared with the baseline in the report.
- **At the end:** leave the definitive stack running. Never use `ptt-input.ps1`.

## Files (expected)

`app/src/voice/` (new detector, `mic.ts` and the gate worklet if the gate needs a change event, `room.ts`),
`app/src/ui/shell-model.ts` (only if needed), and the tests next to them. No new dependency. No change in
`deploy/`.
