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

M1 result: pending.
