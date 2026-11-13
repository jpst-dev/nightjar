# Call sounds: sound type ("Madeira" / "Poleiro") Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the user pick the call sounds' type: "Madeira" (default, no chirp) or "Poleiro" (with the chirp).

**Architecture:** A new global setting `callSoundsKind` in `settings.v1`; the synthesis (`voice/poleiro.ts`) takes the
kind and skips the chirp for "madeira"; the player reads the kind from the settings when a sound plays and passes it
on; Voz e áudio gets a two-option control in "Sons da chamada". App only: no backend, migration or deploy.

**Tech Stack:** React 19 + TypeScript, vitest (node environment), Web Audio.

**Spec:** `docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`, "Call sounds", bullet "Sound type" (amended
2026-11-13). Branch `feature/call-sounds` (worktree `.claude/worktrees/call-sounds`), on top of the call-sounds work.

## Global Constraints
- `type CallSoundKind = "madeira" | "poleiro"`; `defaultSettings.callSoundsKind = "madeira"`; a missing or unknown
  stored value loads as `"madeira"`. Global `settings.v1`, not per server.
- "Madeira" = the notes and the room exactly as today, without the chirp. "Poleiro" = today's sound, unchanged.
- Every one of the ten sounds and "Ouvir exemplo" follow the chosen kind; choosing an option plays nothing.
- UI copy (pt-BR), in `copy.voiceSettings`:
  - `callSoundsKind: "Tipo de som"`
  - `callSoundsMadeira: "Madeira"`, `callSoundsMadeiraHint: "Marimba de madeira."`
  - `callSoundsPoleiro: "Poleiro"`, `callSoundsPoleiroHint: "Marimba de madeira com um pio curto no fim."`
- The control is the `.seg` radiogroup used by "Supressão de ruído", options in the order Madeira, Poleiro, the
  chosen option's hint under the label, placed between the switch and the volume, disabled while `callSounds` is off.
- Styling only through `ui/shell.css` classes (no inline style); no new dependency.
- Agent checks stay silent (dry run); a real sound on the user's PC needs the user's ok.

## Review Focus
- Old `settings.v1` without `callSoundsKind` (every current install) → "madeira", other settings untouched.
- A kind changed while a sound plays → the next sound uses the new kind; the playing one is not cut.
- "Ouvir exemplo" right after switching the kind → plays the new kind (the player reads the settings at play time).
- Switch off → the control is disabled and keeps its value.
- A stored junk value (`"x"`, `1`, `null`) → "madeira".

---

### Task 1: Setting `callSoundsKind`

**Files:**
- Modify: `app/src/settings/settings.ts`
- Test: `app/src/settings/settings.test.ts`

**Interfaces:**
- Produces: `export type CallSoundKind = "madeira" | "poleiro"`; `Settings.callSoundsKind: CallSoundKind`;
  `defaultSettings.callSoundsKind === "madeira"`.

- [ ] **Step 1: Failing tests** in `settings.test.ts`, next to the `callSounds` load tests:
  - defaults: `expect(defaultSettings.callSoundsKind).toBe("madeira")`, and a load of `{}` gives `"madeira"`;
  - `load({ callSoundsKind: "poleiro" }).callSoundsKind` is `"poleiro"`;
  - `load({ callSoundsKind: "x" })`, `load({ callSoundsKind: 1 })`, `load({ callSoundsKind: null })` → `"madeira"`;
  - add `callSoundsKind: "madeira"` to the full-settings literals the file already compares (lines ~51 and ~193).
- [ ] **Step 2:** `npx vitest run src/settings/settings.test.ts` from `app/` → FAIL (`callSoundsKind` undefined).
- [ ] **Step 3:** add the type, the field (with a one-line doc comment like its neighbours), the default and the
  load line `r.callSoundsKind === "madeira" || r.callSoundsKind === "poleiro" ? r.callSoundsKind : d.callSoundsKind`.
- [ ] **Step 4:** the same command → PASS; `npm run check` from `app/` → green (type errors elsewhere show here).
- [ ] **Step 5:** commit `feat(app): call sound kind setting` (ask the user first only if not already approved for
  this plan's per-task commits).

### Task 2: The synthesis and the player follow the kind

**Files:**
- Modify: `app/src/voice/poleiro.ts`, `app/src/voice/call-sound-player.ts`
- Test: `app/src/voice/poleiro.test.ts`, `app/src/voice/call-sound-player.test.ts`

**Interfaces:**
- Consumes: `CallSoundKind` (Task 1).
- Produces: `schedulePoleiro(ctx, dest, sound, t0, volumePct, kind: CallSoundKind): number` (new last parameter,
  required). The player passes `deps.settings().callSoundsKind` read when `play`/`preview` is called (with the
  volume, in `emit`).

- [ ] **Step 1: Failing tests.**
  - `poleiro.test.ts`, `describe("schedulePoleiro")` with a small recording fake `BaseAudioContext` (only the
    factory methods and `AudioParam` methods `schedulePoleiro` calls, `sampleRate`, and `createBuffer` returning
    writable channel data; it counts `createOscillator` calls):
    - `"madeira" has no chirp`: for `otherJoin` (2 notes), oscillators created === 3 × 2;
    - `"poleiro" adds the chirp`: for `otherJoin`, oscillators created > 3 × 2;
    - both return a finite end time > `t0`.
  - `call-sound-player.test.ts`: the fake `schedule` also records its 6th argument `kind`;
    - `play` with `callSoundsKind: "poleiro"` schedules with `"poleiro"`; with the default, `"madeira"`;
    - `preview` after `set({ callSoundsKind: "poleiro" })` schedules `otherJoin` with `"poleiro"`.
- [ ] **Step 2:** `npx vitest run src/voice/poleiro.test.ts src/voice/call-sound-player.test.ts` → FAIL.
- [ ] **Step 3:** in `schedulePoleiro`, schedule the chirp only when `kind === "poleiro"`; update the file's header
  comment to say the chirp belongs to "Poleiro" only. In the player, carry `kind` through `emit` → `start` →
  `schedule(...)`, read at the same moment as the volume.
- [ ] **Step 4:** the same command → PASS; `npm run check` → green.
- [ ] **Step 5:** commit `feat(app): madeira call sounds without the chirp`.

### Task 3: "Tipo de som" in Voz e áudio

**Files:**
- Modify: `app/src/ui/VoiceSettings.tsx`, `app/src/copy.ts`

**Interfaces:**
- Consumes: `CallSoundKind`, `Settings.callSoundsKind` (Task 1).

- [ ] **Step 1:** add the copy strings (Global Constraints) to `copy.voiceSettings`.
- [ ] **Step 2:** in the "Sons da chamada" section, between the `Toggle` and the volume `gain-row`, a `toggle-row`
  built like the "Supressão de ruído" row: a title `div` with id `${ids}-kind` and the chosen option's hint, then
  `<div className="seg" role="radiogroup" aria-labelledby={`${ids}-kind`}>` with one `role="radio"` button per kind
  from `const SOUND_KINDS = ["madeira", "poleiro"] as const satisfies readonly CallSoundKind[]` and a
  `SOUND_KIND: Record<CallSoundKind, { label; hint }>` beside `NOISE`. Buttons are `disabled={!s.callSounds}`;
  a click on another kind saves `{ ...settings.get(), callSoundsKind: k }` with `settings.save` (as the switch
  does), nothing else.
- [ ] **Step 3:** `npm run check` and `npm run build` from `app/` → green.
- [ ] **Step 4: visual check (silent):** test stack only (`deploy/stop-local.ps1`, then
  `deploy/start-local.ps1 -Config backend\config.e2e.local.toml`), `app/scripts/ui-shots.ps1 -Start` (dry run set by
  the script), log in as the e2e admin, open Configurações → Voz e áudio, screenshot "Sons da chamada" with the
  switch on and off; click "Poleiro", reload, the choice stays; "Ouvir exemplo" logs `call sound (dry run):
  otherJoin`. Then stop the harness and restart the definitive stack (`deploy/start-local.ps1`).
- [ ] **Step 5:** commit `feat(app): sound type choice in Sons da chamada`.

### After the tasks
- Checks with output: `npm run check`, `npm run build`, `cargo test` / `cargo clippy --all-targets -- -D warnings` /
  `cargo fmt --check` (no Rust change expected, run anyway), the contrast gate.
- One whole-branch review of this plan's commits (most capable model), its fix wave if any.
- Installer (`npm run tauri build -- --bundles nsis`, the main checkout's build cache if App Control blocks a fresh
  one), copied to `Nightjar_0.1.0_x64-setup-call-sounds-<sha>.exe`.
- Results: update `docs/plans/2026-11-12-plan-call-sounds-results.md` (commits, the delay finding of 2026-11-13,
  checks, installer, M1 steps for the sound type). M1 with the user, then the user's merge decision.
