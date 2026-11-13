# Call sounds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Nightjar plays ten short "Poleiro" sounds (me joining/leaving, others joining/leaving my room, my
mute/deafen, others' screen shares), audible while minimized or behind a game, with an on/off switch and a volume.

**Architecture:**
- **Decision logic (pure, TDD):** `voice/call-sounds.ts` turns `CallView` snapshots and my mute/deafen toggles into
  sound names: a `CallSoundTracker` keeps the last "connected" snapshot and diffs against it, which also covers
  room switches, drops and LiveKit's full reconnect.
- **Sound (Web Audio):** `voice/poleiro.ts` holds the patterns and schedules the synthesized notes on any
  `BaseAudioContext`; `voice/call-sound-player.ts` gates (switch, volume, 250 ms repeat, dry run), opens an
  `AudioContext` only while sounds play and sends it through an `<audio>` element with `setSinkId`.
- **Wiring:** `Shell.tsx` feeds the tracker from `call.onChange`, plays the mute/deafen sound in the one
  `applyAudio` path, and plays "Eu saí" from the leave button. Voz e áudio gets a "Sons da chamada" group.
- **Rust:** one command, `call_sounds_dry_run`, reads `NIGHTJAR_SOUNDS_DRY_RUN` so agent checks never play a sound.

**Tech Stack:** Tauri 2 (`@tauri-apps/api` `invoke`/`isTauri`), React 19 + TypeScript, vitest (node environment,
no DOM, no Web Audio: tests use fakes), livekit-client 2.23.0, Rust.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`, "Voice" → "Call sounds (user-approved
2026-11-12)". The listening spike `spikes/call-sounds/index.html` ("Poleiro" column: `FAMILIES.madeira.note`,
`whistle`, `FAMILIES.poleiro`) holds the exact envelopes; reimplement them, never copy the spike file in.

**Base:** branch `feature/call-sounds` from `main` at `3ddd389`, in the worktree `.claude/worktrees/call-sounds`.
The presence-panel feature runs in another session and may touch `Shell.tsx`, `copy.ts` and `settings.ts` too:
conflicts would be textual; whoever merges second re-runs the checks.

## Global Constraints

- **Dependencies:** no new npm package, crate, Tauri plugin or asset file.
- **UI text** in pt-BR, from `app/src/copy.ts`; code, identifiers, logs and commits in English.
- **Styling:** `app/src/ui/shell.css`, class-based on the tokens; no inline styles or CSS-in-JS; reuse existing
  classes (`btn`, `hint`, `small`, the `Toggle` component, the range inputs of Voz e áudio). The accent is never
  text; font sizes only from `--t-*` / `--d-*` (guarded by `ui/shell-css.test.ts`).
- **Settings:** global `settings.v1`, keys `callSounds` (boolean, default `true`) and `callSoundsVolume` (integer
  0–100, default `50`).
- **Sound numbers:** root 440 Hz; patterns, partials, click, chirp, reverb (1.1 s, wet 0.175, dry 0.91),
  compressor (−12 dB, 3:1, 3 ms, 120 ms) and level `0.55 × (volume / 100)²` exactly as in the spec.
- **Repeat window:** the same sound within 250 ms plays once.
- **Dry run:** log line exactly `call sound (dry run): {sound}`; env var `NIGHTJAR_SOUNDS_DRY_RUN` (Rust, value
  exactly `1`), `VITE_NIGHTJAR_SOUNDS_DRY_RUN` (vite-served pages, value `1`). Every agent check sets both.
- **Agent checks:** only against the test stack (`backend/config.e2e.local.toml`); starting the Tauri app or any
  window needs the user's ok in chat for each run, after checking and telling the user which processes are open
  (no game, no anti-cheat). Leave the definitive stack running at the end. Quit the installed Nightjar from the
  tray before a harness run (single instance). Edge always with a temporary profile, `--disable-sync`,
  `--disable-features=msImplicitSignin`.
- **Untouchable:** `device_event_filter(DeviceEventFilter::Always)`, `on_new_window` denying every URL,
  `"decorations": false`, `"theme": "Dark"`, `"dragDropEnabled": false`.
- **Commits:** one per task on `feature/call-sounds`, only after the user's ok in chat (asked once for this plan's
  task commits); never merge, push or delete a branch without asking.

## Review Focus

1. **My own full reconnect** must play nothing. In livekit-client 2.23.0 the restart's `applyJoinResponse`
   restores `remoteParticipants` (with their publications) before `RoomEvent.Reconnected`, so the first
   "connected" view after it is complete. Pinned in Task 2 by `reconnect that restores everyone plays nothing`.
2. **A switch to another room** must play only "Eu entrei", and a failed switch nothing (status goes
   `connecting` → `idle` with no drop). Pinned in Task 2.
3. **Toggles while deafened:** unmute while deafened also undeafens (`toggleMute`): it must play "Voltei a
   ouvir", not "Desmutei". Pinned in Task 2.
4. **Settings switched off or volume 0 mid-call:** no sound and no `AudioContext` opened. Pinned in Task 3.
5. **Output device unplugged or changed between sounds:** the next sound goes to the new device, a missing one
   to the system default (`routeToOutput` from `voice/mic-test.ts`), never an error banner. Pinned in Task 3.

---

### Task 1: Settings keys

**Files:**
- Modify: `app/src/settings/settings.ts` (type `Settings`, `defaultSettings`, `loadSettings`)
- Test: `app/src/settings/settings.test.ts`

**Interfaces:**
- Produces: `Settings.callSounds: boolean`, `Settings.callSoundsVolume: number`;
  `setCallSoundsVolume(s: Settings, pct: number): Settings`.

- [ ] **Step 1: Write the failing tests** in `settings.test.ts`:
  - `call sounds default on at 50 %`: `loadSettings(emptyStorage)` has `callSounds: true`, `callSoundsVolume: 50`.
  - `call sounds load and clamp`: stored `{ callSounds: false, callSoundsVolume: 150 }` → `false`, `100`;
    `callSoundsVolume: -5` → `0`; `"x"` → `50`; `callSounds: "no"` → `true`.
  - `setCallSoundsVolume rounds and clamps`: `42.6` → `43`; `120` → `100`; `NaN` keeps the old value.
- [ ] **Step 2:** `cd app; npx vitest run src/settings/settings.test.ts` → the three new tests FAIL.
- [ ] **Step 3:** Add the keys (with `bool` / `num(…, 0, 100)` in `loadSettings`, rounded to an integer) and
  `setCallSoundsVolume` next to `setPttRelease`, same shape.
- [ ] **Step 4:** Same command → PASS; `npx tsc --noEmit` → no errors.
- [ ] **Step 5: Commit** `feat(app): call sound settings`.

### Task 2: Which sounds play (decision logic)

**Files:**
- Create: `app/src/voice/call-sounds.ts`
- Test: `app/src/voice/call-sounds.test.ts`

**Interfaces:**
- Consumes: `CallView`, `CallStatus` (`voice/room.ts`); `Audio` (`voice/call-state.ts`).
- Produces:
  ```ts
  export type CallSound = "selfJoin" | "selfLeave" | "otherJoin" | "otherLeave" | "mute" | "unmute"
    | "deafen" | "undeafen" | "shareStart" | "shareStop";
  export type SoundSnapshot = { channelId: number | null; status: CallStatus;
    others: ReadonlySet<number>; sharing: ReadonlySet<number>; dropped: boolean };
  export function snapshotOf(view: CallView, meId: number): SoundSnapshot;
  export class CallSoundTracker { update(s: SoundSnapshot): CallSound[]; leaveByUser(): CallSound[] }
  export function audioSound(prev: Audio, next: Audio): CallSound | null;
  ```

Rules (`CallSoundTracker` keeps `base`, the last snapshot seen with status `connected`, or null):
- `connected` and (`base` null or another `channelId`) → `["selfJoin"]`, `base = s` (people already there: silent).
- `connected`, same channel → diff against `base`, then `base = s`: anyone in `s.others` not in `base.others` →
  `otherJoin`; the reverse → `otherLeave`; in `s.sharing` not in `base.sharing` and not just joined →
  `shareStart`; in `base.sharing` not in `s.sharing` and not just left → `shareStop`. At most one of each kind,
  in the order otherLeave, otherJoin, shareStop, shareStart.
- `connecting` / `reconnecting` → `[]`, `base` kept.
- `idle` → `["selfLeave"]` if `base` was not null and `s.dropped`, else `[]`; `base = null`.
- `leaveByUser()` → `["selfLeave"]` if `base` was not null, else `[]`; `base = null` (Shell calls it before
  `call.leave()`, so the idle that follows finds `base` null).
- `snapshotOf`: `others` = participant ids minus `meId`; `sharing` = those with `sharing: true`, minus `meId`;
  `dropped` = `view.lastDrop !== null`.
- `audioSound`: `deafened` changed → `deafen` / `undeafen`; else `micMuted` changed → `mute` / `unmute`; else null.

- [ ] **Step 1: Write the failing tests** (build snapshots with a small `snap({...})` helper):
  - `first connected snapshot plays selfJoin and nothing for people already there`
  - `someone connecting plays otherJoin; leaving plays otherLeave`
  - `two people arriving in one update play one otherJoin`
  - `share published plays shareStart; unpublished plays shareStop`
  - `someone leaving while sharing plays only otherLeave; arriving sharing plays only otherJoin`
  - `my own share never plays` (`snapshotOf` with me sharing → `sharing` lacks me)
  - `reconnect that restores everyone plays nothing` (connected A{1,2}, reconnecting {}, connected A{1,2} → `[]`)
  - `reconnect that lost someone plays otherLeave once` (connected {1,2} → reconnecting → connected {1})
  - `switch to another room plays only selfJoin` (connected A → connecting B → connected B)
  - `failed switch plays nothing` (connected A → connecting B → idle, dropped false)
  - `drop plays selfLeave` (connected → idle dropped) and `drop after reconnecting plays selfLeave`
  - `leaveByUser plays selfLeave once; the idle after it plays nothing`
  - `leaveByUser outside a call plays nothing`
  - `audioSound`: mute → `mute`; unmute → `unmute`; deafen (also mutes) → `deafen`; undeafen → `undeafen`;
    unmute while deafened (`toggleMute` undeafens) → `undeafen`; no change → `null`.
- [ ] **Step 2:** `cd app; npx vitest run src/voice/call-sounds.test.ts` → FAIL (module missing). Keep 2–3 lines of
  this output for the report.
- [ ] **Step 3:** Implement `call-sounds.ts` per the rules above.
- [ ] **Step 4:** Same command → PASS.
- [ ] **Step 5: Commit** `feat(app): decide which call sounds play`.

### Task 3: The Poleiro sound and its player

**Files:**
- Create: `app/src/voice/poleiro.ts`, `app/src/voice/call-sound-player.ts`
- Test: `app/src/voice/poleiro.test.ts`, `app/src/voice/call-sound-player.test.ts`

**Interfaces:**
- Consumes: `CallSound` (Task 2); `Settings` (Task 1); `routeToOutput` (`voice/mic-test.ts`).
- Produces:
  ```ts
  // poleiro.ts
  export const ROOT_HZ = 440;
  export type Note = { freq: number; at: number; velocity: number };
  export function notesFor(sound: CallSound): Note[];          // the spec's table, freq = 440 × 2^(st/12)
  export function levelFor(volumePct: number): number;          // 0.55 × (pct/100)²
  /** Schedules the notes, the chirp and the room on `dest`; returns the time the sound has died out. */
  export function schedulePoleiro(ctx: BaseAudioContext, dest: AudioNode, sound: CallSound,
    t0: number, volumePct: number): number;
  // call-sound-player.ts
  export type SoundOut = { ctx: BaseAudioContext; input: AudioNode;
    setOutput(deviceId: string | null): Promise<void>; close(): void };
  export const REPEAT_MS = 250;
  export const IDLE_CLOSE_MS = 5000;
  export type CallSoundPlayer = { play(sound: CallSound): void; preview(): void; dispose(): void };
  export function createCallSoundPlayer(deps: {
    settings: () => Settings; dryRun: Promise<boolean>;
    open?: () => SoundOut; schedule?: typeof schedulePoleiro; now?: () => number }): CallSoundPlayer;
  export function openSoundOut(): SoundOut;                    // the real graph, not unit tested
  ```
- Player behaviour: `play` does nothing when `callSounds` is false or `callSoundsVolume` is 0; drops a sound equal
  to one played less than `REPEAT_MS` ago; when `dryRun` resolved true it only logs
  `call sound (dry run): {sound}`; otherwise opens a `SoundOut` if none is open, calls
  `setOutput(settings().outputDeviceId)` when the device differs from the last one routed, schedules at
  `ctx.currentTime + 0.02`, and closes the `SoundOut` `IDLE_CLOSE_MS` after the last scheduled sound ends (a new
  sound cancels the close). `preview()` plays `otherJoin` ignoring the switch and the repeat window (the button is
  disabled while the switch is off). `dispose()` closes at once.
- `openSoundOut`: `new AudioContext({ sampleRate: 48000, latencyHint: "interactive" })` → compressor →
  `createMediaStreamDestination()`; an `<audio>` element (not in the DOM) with `srcObject` = that stream, `play()`
  called on open; `setOutput` = `routeToOutput(el, deviceId)`; `close` pauses the element, drops `srcObject` and
  closes the context. A failed `play()`/route is logged with `console.warn("call sound: …")`, never thrown.
  `schedulePoleiro` builds the reverb from a decaying-noise impulse per call (or cached per context; builder's
  choice).

- [ ] **Step 1: Write the failing tests:**
  - `poleiro.test.ts`: `notesFor("selfJoin")` → freqs `[440, 659.26, 880]` (±0.01), `at` `[0, 0.09, 0.18]`,
    velocities `[0.8, 0.85, 1]`; `notesFor("deafen")` → `[329.63, 220]`; every `CallSound` has 2 or 3 notes;
    `levelFor(100)` = 0.55, `levelFor(50)` = 0.1375, `levelFor(0)` = 0.
  - `call-sound-player.test.ts` (fake `open`/`schedule`/`now`, vitest fake timers):
    `switched off plays nothing and opens nothing`; `volume 0 plays nothing`;
    `same sound within 250 ms plays once, after 250 ms twice`; `different sounds within 250 ms both play`;
    `dry run logs and never opens`; `routes to the saved output once, again when it changes`;
    `closes 5 s after the last sound ends; a sound before that keeps it open`; `preview plays otherJoin while off`.
- [ ] **Step 2:** `cd app; npx vitest run src/voice/poleiro.test.ts src/voice/call-sound-player.test.ts` → FAIL.
- [ ] **Step 3:** Implement both files. Note envelopes from the spike: partials (1, 3.93, 9.2) peaks 0.3·v ×
  (1, 0.22, 0.05), 2 ms attack, decays (420, 90, 30) ms, 3.2 kHz low-pass; click 12 ms band-pass 3f Q 2, peak
  0.06·v, 1 ms attack, 8 ms decay; chirp 50 ms after the last note at 2.5 × its frequency, from 0.9× (pattern
  rises) or 1.1× (falls), level 0.12, 2nd harmonic 0.03, vibrato 6.5 Hz ± 1.2 %, gone 0.2 s after it starts.
- [ ] **Step 4:** Same command → PASS; `npx tsc --noEmit` → clean.
- [ ] **Step 5: Commit** `feat(app): poleiro call sounds and their player`.

### Task 4: Dry run for agent checks

**Files:**
- Create: `app/src-tauri/src/call_sounds.rs`, `app/src/lib/sounds-dry-run.ts`
- Modify: `app/src-tauri/src/lib.rs` (`mod call_sounds;` and `call_sounds::call_sounds_dry_run` in
  `generate_handler!`), `app/src/vite-env.d.ts` (`ImportMetaEnv.VITE_NIGHTJAR_SOUNDS_DRY_RUN?: string`),
  `app/scripts/share-clients.ps1`, `app/scripts/ui-shots.ps1` (set `$env:NIGHTJAR_SOUNDS_DRY_RUN = '1'` and
  `$env:VITE_NIGHTJAR_SOUNDS_DRY_RUN = '1'` before starting anything), `app/README.md` (one line per script).

**Interfaces:**
- Produces: Rust `#[tauri::command] pub fn call_sounds_dry_run() -> bool`; TS
  `export function soundsDryRun(): Promise<boolean>` = `import.meta.env.VITE_NIGHTJAR_SOUNDS_DRY_RUN === "1"` or,
  in Tauri, the command's answer (a failed invoke counts as false and is logged).

- [ ] **Step 1: Write the failing Rust tests** in `call_sounds.rs` (`#[cfg(test)]`), mirroring `open_url.rs`:
  `dry_run_only_for_exact_one` (`Some("1")` true; `None`, `Some("0")`, `Some("true")`, `Some(" 1")` false) and
  `env_name_is_pinned` (`DRY_RUN_ENV == "NIGHTJAR_SOUNDS_DRY_RUN"`).
- [ ] **Step 2:** `cd app/src-tauri; cargo test call_sounds` → FAIL (does not compile).
- [ ] **Step 3:** Implement the module (`fn dry_run(env_value: Option<&str>) -> bool`, the command reads the env
  each call) and register it; write `sounds-dry-run.ts`; set the env vars in the two harness scripts.
- [ ] **Step 4:** `cargo test call_sounds` → PASS; `cargo clippy --all-targets -- -D warnings` and
  `cargo fmt --check` → clean (Windows App Control `os error 4551`: see CLAUDE.md, fresh `CARGO_TARGET_DIR`).
- [ ] **Step 5: Commit** `feat(app): dry run for call sounds in agent checks`.

### Task 5: Wire the sounds into the shell and the settings

**Files:**
- Modify: `app/src/ui/Shell.tsx`, `app/src/ui/SettingsDialog.tsx`, `app/src/ui/VoiceSettings.tsx`, `app/src/copy.ts`
- Test: `app/src/copy.test.ts` only if it enumerates keys; no new component test (node environment)

**Interfaces:**
- Consumes: Tasks 1–4.
- Shell:
  - one `CallSoundPlayer` per login, created in the `useMemo` that makes `call` with
    `createCallSoundPlayer({ settings: settings.get, dryRun: soundsDryRun() })`, disposed on unmount;
  - an effect that makes a `CallSoundTracker` and subscribes `call.onChange((v) => tracker.update(snapshotOf(v,
    me.id)).forEach(player.play))`; the tracker lives in a ref so `leave` can reach it (an effect, so StrictMode's
    second mount gets a fresh tracker);
  - `applyAudio`: `const s = audioSound(audioRef.current, next)` before updating the ref, then `if (s) player.play(s)`
    (the mute-failure rollback in `onMicMuteFailed` stays silent);
  - `leave` (the call band's button): `tracker.leaveByUser().forEach(player.play)` before `call.leave()`; the tray
    quit, logout and unmount paths stay silent;
  - pass `onPreviewSound={() => player.preview()}` through `SettingsDialog` to `VoiceSettings`.
- VoiceSettings: a `<section>` after "Testar microfone", before "Janela": `<h3>` "Sons da chamada", a hint, the
  `Toggle` for `callSounds`, the volume range (0–100, step 1, `aria-valuetext` "{n} %", disabled while off,
  saved with `setCallSoundsVolume`), and a `btn` "Ouvir exemplo" (disabled while off).
- Copy (`copy.voiceSettings`): `groups.sounds: "Sons da chamada"`, `callSounds: "Tocar sons da chamada"`,
  `callSoundsHint: "Avisa quando alguém entra ou sai da sua sala, quando você muta ou ensurdece e quando alguém
  compartilha a tela. Toca também com o Nightjar minimizado."`, `callSoundsVolume: "Volume dos sons"`,
  `callSoundsVolumeValue: (n: number) => \`${n} %\``, `callSoundsPreview: "Ouvir exemplo"`.

- [ ] **Step 1:** Implement the wiring and the group (visual: no TDD; logic is already pinned by Tasks 2–3).
- [ ] **Step 2:** `cd app; npm run check` → tsc clean, all vitest files pass (including `shell-css.test.ts`,
  `copy.test.ts`).
- [ ] **Step 3:** `cd app; npm run build` → succeeds.
- [ ] **Step 4:** From the repo root: `node design/tools/contrast.mjs --css app/src/theme/tokens.css` → exit 0.
- [ ] **Step 5: Commit** `feat(app): call sounds in the shell and Voz e áudio`.

### Task 6: Agent check (dry run), installer and results

**Files:**
- Create: `docs/plans/2026-11-12-plan-call-sounds-results.md`

- [ ] **Step 1:** Ask the user for the ok to run `app/scripts/share-clients.ps1 -Start` against the test stack
  (list the open processes first; no game, no anti-cheat; installed Nightjar quit from the tray). With the ok,
  log both clients in with test accounts and, through CDP, check the console of each:
  - A joins → A logs `call sound (dry run): selfJoin`; B joins → A logs `otherJoin`, B logs `selfJoin`;
  - A mutes, unmutes, deafens, undeafens → `mute`, `unmute`, `deafen`, `undeafen`;
  - B shares and stops → A logs `shareStart`, `shareStop`; B leaves with the button → A `otherLeave`, B `selfLeave`;
  - minimize A, B joins again → A still logs `otherJoin`.
  Stop the harness and restart the definitive stack (`deploy/start-local.ps1`).
- [ ] **Step 2:** Full checks, outputs kept for the results: `cd app; npm run check`, `npm run build`;
  `cd app/src-tauri; cargo test`, `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`; the contrast gate.
- [ ] **Step 3:** Build the installer for M1: `cd app; npm run tauri build -- --bundles nsis` (fresh
  `CARGO_TARGET_DIR` if App Control blocks a build output). Record the path, size and the commit it came from.
- [ ] **Step 4:** Write the results file: what was built, the checks' raw output, the dry-run log lines, the
  installer, known items (the reconnect pair heard from others' reconnects and share republishes, volume default to
  retune by ear), and the M1 script for the user: in a call with a friend, hear the ten sounds, minimized and with a
  game in front; switch and volume; "Ouvir exemplo"; the sounds on the chosen output device; whether the friend
  hears the sounds through a mic without headphones.
- [ ] **Step 5: Commit** `docs(call-sounds): results` and stop for the user's M1 and the merge decision.
