# Call sounds — results

Plan: `docs/plans/2026-11-12-plan-call-sounds.md`. Spec: "Call sounds (user-approved 2026-11-12)" in
`docs/superpowers/specs/2026-11-07-voice-chat-app-design.md`. Branch `feature/call-sounds` (worktree
`.claude/worktrees/call-sounds`), from `main` at `3ddd389`. App only: no backend change, no migration, no deploy.

## What was built
| Commit | What |
|---|---|
| `f203bba` | spec amendment, listening spike (`spikes/call-sounds/index.html`), plan |
| `a6b5d35` | settings `callSounds` (default on) and `callSoundsVolume` (0–100, default 50) in `settings.v1` |
| `be960fe` | `voice/call-sounds.ts`: which sound plays (`CallSoundTracker`, `snapshotOf`, `audioSound`) |
| `eda362b` | `voice/poleiro.ts` (the "Poleiro" sound, root 440 Hz) and `voice/call-sound-player.ts` (switch, volume, 250 ms repeat window, dry run, idle close after 5 s, `<audio>` + `setSinkId` output) |
| `e5cb5cc` | dry run: Rust command `call_sounds_dry_run` (`NIGHTJAR_SOUNDS_DRY_RUN=1`), `lib/sounds-dry-run.ts`, harness scripts set it |
| `6e0801e` | Shell wiring (tracker on `call.onChange`, mute/deafen in `applyAudio`, "Eu saí" on the leave button) and the "Sons da chamada" group in Voz e áudio |
| `a394429` | final-review follow-ups: back to "Padrão do sistema" resets the sink; the Vite dry-run flag only in dev builds; "arrives already sharing" plays only "Alguém entrou"; logged resume/close failures; settings tidy |

Process: subagent-driven; each task had a spec + quality review (all approved), then one whole-branch review
("with fixes": 2 Important, fixed in `a394429`) and a scoped re-review (all addressed, nothing new).

## Rulings (Claude's, during execution)
- The chirp keeps the spike's exact timing (ends 0.25 s after it starts) and dry gain 0.9125; the spec's "about
  0.2 s" and "0.91" are roundings.
- "Ouvir exemplo" ignores the switch and the repeat window, plays nothing at volume 0.
- The player is created in the Shell effect that creates the tracker, not in the `call` memo (StrictMode's test
  unmount would leave a memo-made player disposed).
- Someone who arrives already sharing: LiveKit emits the participant before its publications, so "Começou" is
  suppressed for 2 s after that person's "Alguém entrou". No sound is ever delayed.
- `VITE_NIGHTJAR_SOUNDS_DRY_RUN` counts only in dev builds, so a release build can never inherit it.
- The whole-branch review and its fixes ran before Task 6, so the installer includes them.

## Checks (2026-11-13, at `a394429`)
- `npm run check`: `Test Files  75 passed (75)`, `Tests  1172 passed (1172)` (baseline before the branch: 71 / 1129).
- `npm run build`: built (only the old chunk-size warning).
- `cargo test`: `test result: ok. 108 passed; 0 failed`; `cargo clippy --all-targets -- -D warnings`: clean;
  `cargo fmt --check`: exit 0.
- Contrast gate (`node design/tools/contrast.mjs --css app/src/theme/tokens.css`): exit 0.

## Agent check with two clients (dry run, test stack; user's ok 2026-11-13)
`share-clients.ps1 -Start` (A = Tauri dev `e2e-admin`, B = Edge on vite `e2e-member`), test database, a
console probe collecting the `call sound (dry run): …` lines. No sound played.

| Step | A logged | B logged |
|---|---|---|
| A mutes / unmutes out of a call | `mute`, `unmute` | — |
| A joins E2E voice | `selfJoin` | — |
| B joins | `otherJoin` | `selfJoin` |
| A mute, unmute, deafen, undeafen, deafen, unmute while deafened | `mute`, `unmute`, `deafen`, `undeafen`, `deafen`, `undeafen` | — |
| B starts a share, then stops it | `shareStart`, `shareStop` | — |
| A minimized (`is_minimized` = true); B leaves with the button and joins again | `otherLeave`, `otherJoin` | `selfLeave`, `selfJoin` |
| A leaves with the button | `selfLeave` | `otherLeave` |
| B: Configurações → "Ouvir exemplo" | — | `otherJoin` |

The "Sons da chamada" group shows the switch (on), its hint, "Volume dos sons 50 %" and "Ouvir exemplo", after
"Testar microfone". Afterwards the harness was stopped and the definitive stack restarted (terminal tab, `data/main`).

Not checked by the agent: a real sound (timbre, level, device), my own drop and reconnect, a friend's reconnect.

## Installer for M1
`app\src-tauri\target\release\bundle\nsis\Nightjar_0.1.0_x64-setup-call-sounds-a394429.exe` in the main checkout
(1.98 MiB, built from `a394429`, without the dry-run variables; SHA-256 starts `BCE0AEB4DC79D48F`). A fresh
`CARGO_TARGET_DIR` hit Windows App Control twice (`web_atoms`, `vswhom-sys` build scripts, `os error 4551`), so it
was built with the main checkout's build cache.

## Known items
- A friend's connection that does a full reconnect plays "Alguém saiu" then "Alguém entrou"; a share republished by
  the encoder watchdog plays "Parou" then "Começou" (user, 2026-11-12: no delay; accepted).
- WebView2 autoplay: a sound before any click in the window (e.g. a tray mute right after the app starts) may be
  blocked; it is logged as `call sound: resume failed` / `output failed`.
- If I join a room where someone's share arrives a moment after them, "Começou" may play (unlikely).
- Volume default 50 % to retune by ear; whether a friend without headphones hears the sounds through the mic
  depends on echo cancellation.
- Not in this change: sounds when someone starts or stops watching my share (needs the backend; a later step).

## M1 (user, with a friend)
In a call with a friend, installer above:
1. Hear the ten sounds: join, leave (button and a drop, e.g. Wi-Fi off), friend joins/leaves, mute/unmute,
   deafen/undeafen, friend starts/stops a share.
2. Minimized, in the tray and with a game in front: the friend's join and leave are heard.
3. Configurações → Voz e áudio → Sons da chamada: switch off (silence), volume, "Ouvir exemplo".
4. Change the output device (and back to "Padrão do sistema"): the sounds follow.
5. Whether the friend hears my sounds through my mic (without headphones).

M1 result (user, 2026-11-13, installer from `a394429`): the sounds work. One remark: the sounds seemed to start
late (see "After M1: the delay"). One request: a choice of sound type (see "Sound type").

## After M1: the delay (2026-11-13)
Investigated before any change (systematic debugging), all silent: headless Edge 157 (WebView2's engine), a
temporary profile, nothing scheduled.
- Opening the output from scratch (new `AudioContext`, `<audio>` playing, `setSinkId("")` settled) took 18–60 ms;
  `baseLatency` 10 ms, `outputLatency` 32 ms. The tracker and `applyAudio` play at once; "Eu entrei" waits, by design,
  for "connected" (token, connect, mic publish).
- A throwaway A/B page (direct `ctx.destination` vs the `<audio>` route, cold vs open output; deleted afterwards):
  the user heard all four as instant, and the app again as fine. No change made.
- Finding: `AudioContext.setSinkId` exists in Edge 157. The spec's reason for the `<audio>` route came from the
  Claude browser pane (Chrome 156); the spec now says so. The route stays.

## Sound type (2026-11-13)
Plan: `docs/plans/2026-11-13-plan-call-sounds-kind.md`; spec bullet "Sound type". Executed inline, one whole-branch
review at the end.

| Commit | What |
|---|---|
| `6786322` | spec amendment ("Sound type", the output note), plan |
| `b339241` | setting `callSoundsKind` (`"madeira"` default, `"poleiro"`; anything else loads as `"madeira"`) |
| `cc2b662` | `schedulePoleiro(…, kind)`: the chirp only for "poleiro"; the player reads the kind with the volume when a sound is asked for |
| `0f3be01` | "Tipo de som" (Madeira / Poleiro) between the switch and the volume, the chosen option's hint, dimmed while the switch is off |

Ruling: disabled `.seg` buttons are struck through (the style for an unavailable option, share dialog); this row
instead dims like the volume row (`toggle-row.disabled`) and its buttons drop the strike.

Checks (at `0f3be01`): `npm run check` `Test Files  75 passed (75)`, `Tests  1178 passed (1178)`; `npm run build`
built; `cargo test` `108 passed; 0 failed`, clippy clean, `cargo fmt --check` exit 0 (Rust through the main
checkout's `CARGO_TARGET_DIR`: App Control `os error 4551` on the worktree's cache); contrast gate exit 0.

Silent visual check (test stack, `ui-shots.ps1`, dry run): the group shows "Tipo de som" with "Madeira" chosen and
"Marimba de madeira."; choosing "Poleiro" logs nothing, switches the hint, is stored and survives a reload; "Ouvir
exemplo" logs `call sound (dry run): otherJoin`; with the switch off both options are disabled and dimmed. The
definitive stack was restarted afterwards.

Final review (most capable model): ready to merge, no Critical or Important. Deferred minors: with the switch off
both option labels take the row's colour (only the raised background marks the choice); `poleiro.ts` /
`schedulePoleiro` keep the name "Poleiro" though they also make "Madeira"; no automated test for the disabled state
(no component tests in the node test setup).

Installer: `app\src-tauri\target\release\bundle\nsis\Nightjar_0.1.0_x64-setup-call-sounds-0f3be01.exe` in the main
checkout (1.98 MiB, from `0f3be01`, without the dry-run variables; SHA-256 starts `A07D3F469D7A342E`).

M1 (user): Configurações → Voz e áudio → Sons da chamada:
1. "Tipo de som" shows "Madeira" chosen (also after updating from the earlier installer).
2. "Ouvir exemplo" with each type: Madeira without the chirp, Poleiro with it.
3. In a call, a few sounds with each type (mute/unmute is enough).
4. Switch off: the choice is dimmed and kept.

M1 result: ok (user, 2026-11-13, installer from `0f3be01`); the user decided the merge into `main`.
