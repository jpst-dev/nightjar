# Global Hotkeys (Mute / Deafen) — Results

Plan: `docs/plans/2026-11-14-plan-global-hotkeys.md`. Spec: `docs/superpowers/specs/2026-11-14-global-hotkeys-design.md`
(orquestrador, provisional, 2026-11-14). Branch `feature/global-hotkeys` from `main` `0732301`. Tasks 1–8 done here; the
live test below is not run (no app run, no input injection by this agent).

## What changed

- `app/src-tauri/src/hotkeys.rs` (new): `HotkeyAction`, `HotkeyEvent`, `HotkeyBindings`, and `Toggles`, the pure state:
  one action per fresh key-down, auto-repeat ignored, push-to-talk's key wins, same key for both = `PttError::Conflict`
  (`"conflict"`), held-key poll, idle reads that never fire.
- `app/src-tauri/src/ptt.rs`: the worker owns `toggles` next to push-to-talk. `hooks_for` installs the union of the
  devices of all bound keys (one hook per device). New `Msg::SetHotkeys` / `set_hotkeys` (cancels a capture like
  `set_binding`; same keys = no-op; a key already down when set counts as held). During a capture the toggles fire
  nothing but still see key-ups. `poll_toggles` reads held toggle keys every 100 ms; a missed key-up schedules the same
  graced re-install as push-to-talk. The idle reads also watch toggle keys (re-install only, never an action; a key the
  fresh hook also misses turns them off until the page sends the keys again). `apply_hooks(part, now)`: a failed install
  drops only the requesting part and gives the rest the bounded re-install. `give_up` drops the toggles too and calls
  `hotkeys_lost`. `Ptt::start` takes `hotkey` and `hotkeys_lost`. New command `hotkeys_set(mute, deafen)`.
- `app/src-tauri/src/lib.rs`: `hotkeys_set` registered; events `hotkey` (`{"action":"mute"|"deafen"}`) and
  `hotkeys_lost`. `device_event_filter(DeviceEventFilter::Always)` and the `RunEvent::Exit` shutdown untouched; a guard
  test pins them. `updater.rs`'s no-process-exit guard covers `hotkeys.rs`.
- `app/src/settings/settings.ts`: `hotkeyMute`, `hotkeyDeafen` (`PttBinding | null`, default `null`), `KeySlot`,
  `bindingOwner`; conflicts dropped at load (ptt, then mute, then deafen).
- `app/src/voice/hotkeys.ts` (new): `createHotkeys` (keys sent only in a call, `failed` view, resync, names) and
  `dispatchHotkey`. `app/src/lib/ptt-native.ts`: `nativeHotkeyDeps()` (serialized `hotkeys_set`).
- `app/src/ui/Shell.tsx`: `hotkeyButtonsRef.current = { mute: micClick, deafen: () => toggleAudio("deafen") }`, the
  controller's `act` is `dispatchHotkey(action, hotkeyButtonsRef.current)`, `setInCall(pttInCall)` like push-to-talk.
  `SettingsDialog` / `VoiceSettings` take an optional `hotkeys`.
- `app/src/ui/VoiceSettings.tsx`: group "Atalhos" after "Apertar para falar" (Tauri only), two rows with `kbd`,
  "Definir tecla", "Remover"; the push-to-talk capture now refuses a hotkey's key. `app/src/copy.ts`: the spec's texts.
  No CSS change (reuses `.toggle-row`, `.ptt-key`).

Deviation from the plan: Tasks 6 and 7 landed in one commit (`be55107`): the `hotkeys` prop chain only type-checks
(`noUnusedParameters`) together with its consumer in `VoiceSettings`.

## Commits

`b10beea` spec + plan · `beacc23` toggle state · `ab1e85f` worker · `f0d483e` command + events · `94d67be` settings ·
`8567f21` controller + bridge · `be55107` Atalhos + Shell wiring · `03936dc` fmt/clippy.

## RED lines (before implementing)

Task 1, `cargo test --lib hotkeys` (distinct lines of the 35 errors):

```
error[E0425]: cannot find type `Binding` in this scope
error[E0425]: cannot find type `Toggles` in this scope
error[E0422]: cannot find struct, variant or union type `HotkeyBindings` in this scope
error[E0433]: cannot find type `PttError` in this scope
error[E0422]: cannot find struct, variant or union type `HotkeyEvent` in this scope
error[E0433]: cannot find type `HotkeyAction` in this scope
error: could not compile `patio` (lib test) due to 35 previous errors; 1 warning emitted
```

Task 2, `cargo test --lib ptt`:

```
error[E0308]: mismatched types
error[E0599]: no method named `with_hotkeys` found for struct `ptt::Worker<H>` in the current scope
error[E0599]: no variant, associated function, or constant named `SetHotkeys` found for enum `ptt::Msg` in the current scope
error: could not compile `patio` (lib test) due to 7 previous errors
```

Task 3, `cargo test --lib`:

```
error[E0061]: this function takes 2 arguments but 4 arguments were supplied
error: could not compile `patio` (lib test) due to 1 previous error
```

Task 4, `npx vitest run src/settings/settings.test.ts`:

```
 ❯ src/settings/settings.test.ts (32 tests | 6 failed) 14ms
 FAIL  src/settings/settings.test.ts > settings > defaults_when_missing_or_corrupt
AssertionError: expected { serverUrl: null, …(18) } to deeply equal { serverUrl: null, …(20) }
 FAIL  src/settings/settings.test.ts > settings > hotkeys_read_a_key_or_a_mouse_button_and_nothing_else
AssertionError: expected { serverUrl: null, …(18) } to match object { …(2) }
 FAIL  src/settings/settings.test.ts > settings > hotkey_conflicts_are_dropped_in_the_order_ptt_mute_deafen
AssertionError: expected { serverUrl: null, …(18) } to match object { …(3) }
 FAIL  src/settings/settings.test.ts > settings > binding_owner_names_the_other_user_of_a_key
TypeError: bindingOwner is not a function
 FAIL  src/settings/settings.test.ts > settings > round-trip keeps every new field
 FAIL  src/settings/settings.test.ts > settings > a full settings.v1 saved by 3b keeps every old value
      Tests  6 failed | 26 passed (32)
```

Task 5, `npx vitest run src/voice/hotkeys.test.ts`:

```
 FAIL  src/voice/hotkeys.test.ts [ src/voice/hotkeys.test.ts ]
Error: Cannot find module './hotkeys' imported from .../app/src/voice/hotkeys.test.ts
 Test Files  1 failed (1)
      Tests  no tests
```

Task 6, `npx vitest run src/ui/hotkeys-wiring.test.ts`:

```
 ❯ src/ui/hotkeys-wiring.test.ts (3 tests | 3 failed) 9ms
 FAIL  src/ui/hotkeys-wiring.test.ts > hotkeys wiring in the shell > the_keys_run_the_mic_and_audio_buttons_functions
AssertionError: expected 'import { useCallback, useEffect, useM…' to contain 'hotkeyButtonsRef.current = { mute: mi…'
```

Task 7, `npx vitest run src/ui/hotkeys-section.test.tsx`:

```
 ❯ src/ui/hotkeys-section.test.tsx (5 tests | 5 failed) 17ms
 FAIL  src/ui/hotkeys-section.test.tsx > Atalhos > shows_both_rows_with_the_hint_only_with_a_controller
AssertionError: expected '<section><h3>Dispositivos</h3><div cl…' to contain '>undefined</h3>'
 FAIL  src/ui/hotkeys-section.test.tsx > Atalhos > each_row_shows_its_key_and_remover_only_with_one
AssertionError: expected '<section><h3>Dispositivos</h3><div cl…' to contain '>F13</kbd>'
 FAIL  src/ui/hotkeys-section.test.tsx > Atalhos > the_row_label_names_the_key_and_describes_the_buttons
AssertionError: expected null not to be null
 FAIL  src/ui/hotkeys-section.test.tsx > Atalhos > a_lost_hook_shows_the_banner_with_a_retry
AssertionError: expected '<section><h3>Dispositivos</h3><div cl…' to include undefined
 FAIL  src/ui/hotkeys-section.test.tsx > Atalhos > texts_are_the_spec_s
AssertionError: expected undefined to be 'Atalhos' // Object.is equality
      Tests  5 failed (5)
```

GREEN after each: Task 1 `test result: ok. 11 passed; 0 failed; 0 ignored; 0 measured; 128 filtered out`; Task 2
`test result: ok. 156 passed`; Task 3 `test result: ok. 157 passed`; Task 4 `Tests  60 passed (60)` (`src/settings`);
Task 5 `Tests  9 passed (9)`; Tasks 6–7 `Tests  9 passed (9)` (section + wiring; the section's sixth test, the
both-directions conflict guard, was added after its RED).

## Checks (Task 8)

From `app/`:

```
npm run check
 Test Files  120 passed (120)
      Tests  1814 passed (1814)
npm run build
✓ built in 273ms
(!) Some chunks are larger than 500 kB after minification. Consider:
```

(The chunk-size warning is the existing one, also in the listen-only, offline-home and friend-kit results.)

From `app/src-tauri`, with `CARGO_TARGET_DIR=C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target`:

```
cargo test
test result: ok. 157 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
cargo clippy --all-targets -- -D warnings
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.55s
cargo fmt --check
(no output, exit 0)
```

The first clippy run failed on three `redundant_closure` lints in `ptt.rs` (`|binding| is_down(binding)`); fixed in
`03936dc`, with `cargo fmt`, before the lines above.

## Review fixes

From the final review. Nothing in it was blocking.

1. **Should-fix (`9ee03bb`): a hotkey key that ends a "Definir tecla" capture no longer fires on its auto-repeat.** During
   a capture the worker now passes every key event to `Toggles::on_input` and drops the action, so the key-down that ends
   the capture marks the key held. New test `a_capture_ended_by_a_hotkey_key_does_not_fire_on_its_auto_repeat`.
   RED, `cargo test --lib auto_repeat`:

   ```
   test ptt::tests::a_capture_ended_by_a_hotkey_key_does_not_fire_on_its_auto_repeat ... FAILED
   thread 'ptt::tests::a_capture_ended_by_a_hotkey_key_does_not_fire_on_its_auto_repeat' (21420) panicked at src\ptt.rs:2951:9:
   assertion failed: rig.fired().is_empty()
   test result: FAILED. 0 passed; 1 failed; 0 ignored; 0 measured; 157 filtered out; finished in 0.00s
   ```

   GREEN: `test result: ok. 158 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out`.
2. **Behaviour tests in place of the source greps (`4cb649e`).**
   - Acceptance criterion 5: `assignKey(settings, slot, binding)` in `settings.ts` (`{ settings }` or `{ inUse }`) is now
     what both captures in `VoiceSettings.tsx` call. `assign_key_saves_a_free_key_and_refuses_one_in_use` tests it. The
     grep test `both_captures_refuse_a_key_in_use` is gone.
   - Acceptance criterion 3: `voice/hotkeys.test.ts` › "a hotkey does what its button does". It runs `dispatchHotkey`
     against a fake shell built on the real `micClickAction` and `guardToggle`, and compares each press with the same
     button click. Cases: free, server mute, server deafen, listen-only retry. These tests passed on the first run: they
     pin behaviour that already held, so they have no RED.
   - Kept: the guard that `Shell` wires `micClick` and `toggleAudio("deafen")` (`hotkeys-wiring.test.ts`).
3. **`save` drops conflicts (`4cb649e`).** `createSettingsStore().save` stores `withoutConflicts(s)`, which returns `s`
   itself when nothing conflicts, so the snapshot identity holds. Test `save_drops_a_conflict_too`.
4. **Hint (`4cb649e`, provisional).** "Atalhos" ends with "Não dá para combinar com Ctrl, Alt ou Shift: vale uma tecla
   só." The spec is updated.

RED for items 3 and 4, `npx vitest run src/settings/settings.test.ts src/voice/hotkeys.test.ts src/ui/hotkeys-section.test.tsx`:

```
 FAIL  src/settings/settings.test.ts > settings > assign_key_saves_a_free_key_and_refuses_one_in_use
TypeError: assignKey is not a function
 FAIL  src/settings/settings.test.ts > settings store conflicts > save_drops_a_conflict_too
AssertionError: expected { serverUrl: null, …(20) } to match object { …(3) }
 FAIL  src/ui/hotkeys-section.test.tsx > Atalhos > texts_are_the_spec_s
AssertionError: expected 'Funcionam durante uma chamada, mesmo …' to be 'Funcionam durante uma chamada, mesmo …' // Object.is equality
      Tests  3 failed | 49 passed (52)
```

GREEN: `Tests  52 passed (52)`.

Checks after the fixes:

```
npm run check
 Test Files  120 passed (120)
      Tests  1819 passed (1819)
npm run build
✓ built in 16.79s
(!) Some chunks are larger than 500 kB after minification. Consider:
cargo test
test result: ok. 158 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.52s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
test result: ok. 0 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
cargo clippy --all-targets -- -D warnings
    Finished `dev` profile [unoptimized + debuginfo] target(s) in 1.88s
cargo fmt --check
(no output, exit 0)
```

Live test addition (after step 3): with mute = `F13` in a call, open "Definir tecla" on the deafen row and inject
`-Hold F13 -Ms 1500 -RepeatMs 33` with A in front. Expected: the conflict banner shows, and no `mute` sound is in
`window.__s`.

## Not checked here

- Nothing ran in a window: the "Atalhos" layout (label + `kbd` + two buttons in one `.toggle-row`) is checked only by the
  server render. At the dialog's narrowest width the row may wrap badly; look at it in the live test (step 3).
- No real key, no game, no anti-cheat: everything native is covered by the worker tests with fake hooks.

## For the live test

Run by the orchestrator, **only after the user's explicit ok in chat for this run**, never while a game or anti-cheat
runs (`CLAUDE.md`, 2026-11-10). Before starting, list the processes and tell the user what is open.

1. **Setup.**
   - The user quits the installed Nightjar from the tray (`Sair`): single instance.
   - Test stack only: `deploy\stop-local.ps1`, then `deploy\start-local.ps1 -Config backend\config.e2e.local.toml`.
   - `$env:NIGHTJAR_PTT_ALLOW_INJECTED = '1'`, then `pwsh app/scripts/share-clients.ps1 -Start` (client A = Tauri on CDP
     9222, client B = Edge on 9223; the script sets both sound dry runs).
   - Log both into test accounts (B = the e2e admin) and join the same voice room on both.
   - On A, record the sounds: `node app/scripts/cdp.mjs 9222 eval "window.__s=[];const o=console.info;console.info=(...a)=>{window.__s.push(a.join(' '));o(...a)};1"`.
2. **Choose the keys.** On A: Configurações → Voz e áudio → Atalhos → "Definir tecla" on "Silenciar ou ligar o
   microfone" (`node app/scripts/cdp.mjs 9222 click "<selector of that button>"`), then
   `pwsh app/scripts/ptt-input.ps1 -Foreground patio -UserConfirmedNoGame -Hold F13 -Ms 200` → the row shows `F13`,
   "Remover" appears. Same for "Desligar ou ligar o áudio" with `F14` → `F14`.
3. **Conflicts and layout.** "Definir tecla" on the deafen row, inject `F13` → banner "Essa tecla já é usada pelo atalho do
   microfone. Escolha outra.", the row keeps `F14`. Turn "Apertar para falar" on, "Definir tecla", inject `F14` → "Essa
   tecla já é usada pelo atalho do áudio. Escolha outra.", push-to-talk stays off; then inject `F15` → push-to-talk on
   `F15`. Screenshot the "Atalhos" group (`cdp.mjs 9222 screenshot`) at the default and the smallest window size.
4. **Toggle from another program.** Close the settings. Open Notepad and bring it to the front. Then
   `pwsh app/scripts/ptt-input.ps1 -Foreground notepad -UserConfirmedNoGame -Hold F13 -Ms 1500 -RepeatMs 33`
   (auto-repeat for 1.5 s).
   - A: one mute. `node app/scripts/cdp.mjs 9222 eval "window.__s"` gives `["call sound (dry run): mute"]`, and the mic
     button reads "Ligar microfone".
   - B shows A's muted mark.
   - Again → `unmute`, the mark goes.
5. **Deafen.** Same with `F14`: `deafen` sound, A muted and deafened, B shows both marks. `F13` while deafened → unmute +
   undeafen (as the button). Deafen and undeafen with `F14` → the mute from before comes back.
6. **Server locks.** B (admin) server-mutes A from A's person menu ("Silenciar no servidor"). `F13` on A → no sound, no
   change. Lift it, then server-deafen A: `F13` and `F14` both change nothing. Lift it.
7. **Only in a call.** A leaves the room. `F13`/`F14` from Notepad → no sound, no change. A debug build logs
   `ptt: hooks removed (...)` on the leave.
8. **Injected input ignored.** `share-clients.ps1 -Stop`. Start again without `NIGHTJAR_PTT_ALLOW_INJECTED`, join, and
   inject `F13` with `-Ms 100` → nothing. A held `-Ms 1500` may swap the hook once (debug log), never toggles.
9. **Mouse button.** Remove the mute key, set it to `x2` (`-Hold x2 -Ms 100`, A in front). From Notepad, `-Hold x2`
   toggles mute once.
10. **End.** `share-clients.ps1 -Stop` (quits A through `quit_now`; no key stuck), `deploy\stop-local.ps1`, then
    `deploy\start-local.ps1` (definitive stack running again). Never touch `tailscale serve`.

The M1 with the group (real keys inside a real game, with the user) stays with the user.

## Live test (2026-11-14)

Run by a QA agent on `215d124`, with the user's ok relayed by the orchestrator (focus-taking windows and
`ptt-input.ps1 -UserConfirmedNoGame`). No game or anti-cheat was open; each injection re-checked the process list and
`ptt-input.ps1`'s own four checks. Only F13, F14, F15 and mouse `x2` were injected, with Nightjar (A) or Notepad in front.

Setup: the definitive backend was stopped and the test backend started (same exe, `--config backend\config.e2e.local.toml`);
LiveKit was not touched, so `deploy\stop-local.ps1` / `start-local.ps1` were not used. `share-clients.ps1 -Start` (tauri dev,
debug, `CARGO_TARGET_DIR` = main checkout's target) with `NIGHTJAR_PTT_ALLOW_INJECTED=1`. A = `e2e-member` (Tauri), B =
`e2e-admin` (Edge), both in "E2E voice". Sounds read from `window.__s` (`call sound (dry run): …`).

| Step | Result | Evidence |
|---|---|---|
| 2 Choose keys | pass | Mute row `F13` + "Remover", deafen row `F14`; `settings.v1` `hotkeyMute {vk:124}`, `hotkeyDeafen {vk:125}`; no sound during capture |
| 3 Conflicts | pass | Deafen capture + `F13` held 1500 ms / repeat 33 ms: banner "Essa tecla já é usada pelo atalho do microfone. Escolha outra.", row keeps `F14`, `__s` has no `mute`. PTT on + `F14`: "…atalho do áudio…", `pttEnabled` false; then `F15` → PTT on `F15` |
| 3 Layout | pass | "Atalhos" at 1280x800 and at 960x600 (min): label, `kbd`, "Definir tecla", "Remover" on one line, no wrap |
| 4 From Notepad | pass | `F13` held 1.5 s → `["call sound (dry run): mute"]` once, button "Ligar microfone", B shows "microfone desligado"; again → `unmute`, mark gone |
| 5 Deafen | pass* | `F14` → `deafen`, "Ligar microfone" + "Ligar áudio"; `F13` while deafened → `undeafen`, both back on (the buttons give the same); mute, `F14`, `F14` → mute kept ("Ligar microfone") |
| 6 Server locks | pass | Server mute: `F13` → no sound, mic stays "Silenciado no servidor". Server deafen: `F13`, `F14` → no sound, no change. Lifted: back to free |
| 7 Only in a call | pass | Leave logs `ptt: hooks removed (events=432 …)` and `(events=0 …)`; `F13`/`F14` after → only the leave's `selfLeave`, nothing else |
| 8 Injected ignored | pass | Restarted without the variable: `F13` 100 ms, `F13` held 1.5 s, `F14` 100 ms → no sound, no change; one hook swap (`ptt: hooks removed (events=9 …)`) |
| 9 Mouse button | pass | Mute → `x2` ("Botão lateral 2", `{kind:"mouse",button:"x2"}`); `x2` from Notepad → `mute`, again → `unmute`; B mark follows |
| 10 End | pass | `-Stop`: A quit by itself (650–900 ms); F13/F14/F15/X2 not down after; test backend stopped, definitive back, `/health` 200 |

A single hotkey press does not reinstall the hooks (no new `ptt:` log line across two presses).

Findings (none blocking):

- *Step 5's "B shows both marks" does not match the app: others never see a self-deafen mark (`statusMarks` gets
  `deafened` only for the local person; the "Desligar áudio" button gives the same picture on B). A plan wording issue,
  not a hotkey bug.
- Low, cosmetic: the "Atalhos" conflict banner stays after a later successful push-to-talk capture in the same dialog; it
  goes on the next "Atalhos" capture or when the dialog closes.

The harness WebView2 profile's hotkeys and push-to-talk were reset to off at the end.
