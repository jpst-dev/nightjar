# Global hotkeys for mute and deafen (design)

Status: Approved (orquestrador, provisional, 2026-11-14). The user chose the item (audit D3, top 5 #2); every decision
here is the orchestrator's and provisional until the user reviews it. Audit row: D3 in `docs/plans/2026-11-14-ux-audit.md`.

## Intent

TeamSpeak users mute and deafen from inside a game every day. Nightjar has only push-to-talk as a global key; muting
means alt-tabbing or the tray menu. This adds **one global key that toggles the mic mute and one that toggles deafen**,
working while a game (or any other program) has the focus.

Each key does exactly what the mute/deafen buttons do, sounds and server locks included: it goes through the same
functions the buttons use, never a second path.

## Approaches considered

1. **Extend the push-to-talk worker (chosen).** `ptt.rs` already owns the only low-level hooks, their thread, the
   bounded re-install, the injected-input rule and the exit path. The toggles become two more bindings the same worker
   matches; the hooks installed are the union of the devices the three bindings need. One hook per device, one thread,
   one shutdown.
2. **A second hook module for the toggles.** Two `WH_KEYBOARD_LL` hooks of our own in every key event's path, two
   re-install machines, two shutdowns on `RunEvent::Exit`. Rejected.
3. **`RegisterHotKey`.** Not reached by games that read raw input and refused for keys another program registered;
   it also swallows the key, and it cannot bind the side mouse buttons. Rejected.

## Decisions

All (orquestrador, provisional, 2026-11-14).

### Behaviour
- **Two actions:** "mute" (the mic button) and "deafen" (the audio button). No other action in this change.
- **Only during a call**, like push-to-talk: the page sends the bindings only while the call is not idle (connecting
  included) and sends none when it leaves. Outside a call no hook exists for them. While a "Definir tecla" capture
  waits (for push-to-talk or a hotkey) the toggles do nothing.
- **Default: no key** for both. There is no on/off switch: a key set is on, "Remover" clears it. (Push-to-talk has a
  switch because the mode changes how the mic opens; a toggle key changes nothing until pressed.)
- **What a press does:** the mute key calls the shell's `micClick`, the function the dock, me-bar, call row, chat band
  and the tray's "Silenciar" call: a server mic lock does nothing, listen-only retries the mic ("turn my mic on"),
  otherwise it toggles mute with the mute/unmute sound. The deafen key calls the shell's `toggleAudio("deafen")`, the
  function every deafen button calls: a server deafen lock does nothing, otherwise it toggles deafen with its sound.
- **One action per press.** The action fires on the key-down; the key's auto-repeat does nothing; the next action
  needs a key-up first. A key-up the hook missed is found by the 100 ms read of the key's real state that push-to-talk
  already uses for a held key.
- **The key is never swallowed**: the game or program in front also gets it (same as push-to-talk). The settings text
  says so and suggests keys games leave alone.
- **Injected input is ignored** (`SendInput`, macro tools, Stream Deck), as for push-to-talk;
  `NIGHTJAR_PTT_ALLOW_INJECTED=1` (harness only) makes the hooks accept it for both.
- **A dropped hook.** The worker's re-install covers the toggles too: a hook thread that ends is installed again for
  all bindings, and the idle reads that notice a hook Windows removed also watch the toggle keys (two reads in a row with
  the key down and no press from the hook → re-install). A press found that way never fires an action (only a hook
  event does); the key just counts as held until it is up. A key the fresh hook also misses (injected input) turns these
  reads off for the toggles until the page sends the bindings again, like push-to-talk's `idle_off`. Known limit: a tap
  shorter than two reads (≈ 250–500 ms) on a silently removed hook is not noticed.
- **Lost for good.** When the re-install gives up, the toggles are dropped with push-to-talk and the page gets
  `hotkeys_lost`; "Voz e áudio" then shows "Os atalhos pararam de funcionar. Tente de novo." with "Tentar de novo"
  (sends the bindings again). The dock shows nothing: a lost toggle changes no audio state.

### Keys
- **One key or one side/middle mouse button**, the same `PttBinding` JSON and the same capture ("Definir tecla",
  `ptt_capture_next`, only with Nightjar in front, Esc cancels) as push-to-talk. Left and right Ctrl/Shift/Alt are
  distinct keys and can be chosen alone (e.g. "Ctrl direito").
- **No modifier combinations** (Ctrl+M) in this change: the capture resolves on the first key-down, so a combination
  needs a new capture mode and modifier tracking in the worker. Left for a later item; the hint points to keys games
  leave alone (F13–F24, the numeric keypad, a side mouse button).
- **Conflicts.** A key is used by at most one of push-to-talk, mute and deafen. The push-to-talk key counts while
  push-to-talk is off too (its key is kept). A capture that returns a key already in use saves nothing and says
  "Essa tecla já é usada pelo apertar para falar. Escolha outra." (or "pelo atalho do microfone" / "pelo atalho do
  áudio"); the push-to-talk capture refuses a hotkey's key the same way. A `settings.v1` that holds a conflict anyway
  (edited by hand) is read with the later binding dropped, in the order push-to-talk, mute, deafen; every save of the
  settings store drops one the same way, so none can be written back.
  Rust also guards it: `hotkeys_set` with the same key for both answers `"conflict"`, and a toggle on the push-to-talk
  key never fires (push-to-talk wins).

### Settings UI (Voz e áudio, Tauri only)
New group **"Atalhos"**, right after "Apertar para falar":
- hint: "Funcionam durante uma chamada, mesmo com um jogo ou outro programa na frente. A tecla também chega a esse
  programa: escolha uma que ele não use, como F13 a F24, o teclado numérico ou um botão lateral do mouse. Não dá para
  combinar com Ctrl, Alt ou Shift: vale uma tecla só." (the last sentence added after the review, provisional)
- row "Silenciar ou ligar o microfone", row "Desligar ou ligar o áudio". Each row: the key in a `kbd` ("Nenhuma tecla"
  when none, "Aperte a tecla ou botão…" while waiting, with "Esc cancela" under the label), "Definir tecla", and
  "Remover" when a key is set.
- errors: the conflict text above; a failed capture "Não foi possível ler a tecla. Tente de novo." (the existing
  push-to-talk text); the lost banner above.
- Only one capture at a time in the dialog: a new one cancels the older one (the native side already does this), and
  the older row goes back to its key.

### Storage
`settings.v1` gets `hotkeyMute` and `hotkeyDeafen`, each `PttBinding | null`, default `null`; anything invalid reads as
`null`; conflicts are dropped as above. Global (not per server), like the push-to-talk key.

### Native interface
- Command `hotkeys_set({ mute, deafen })` (each a binding or `null`): replaces both toggles; same answers as
  `ptt_set_binding` (`hook_failed`, `busy`, `closed`) plus `conflict`; the same bindings again change nothing; it
  cancels a waiting capture, like `ptt_set_binding`.
- Event `hotkey` with `{ "action": "mute" | "deafen" }`, once per press. Event `hotkeys_lost`, no payload.
- `hotkeys_set` failing leaves push-to-talk as it was where it can: the toggles are dropped and the remaining
  binding's hooks are re-installed through the bounded re-install (its failure is `ptt_hook_lost`).
- No log line names a key or a press.

### Accessibility
- Each row's label names its `kbd` (`aria-labelledby`) and describes its two buttons (`aria-describedby`), so a screen
  reader hears "Definir tecla, Silenciar ou ligar o microfone". The `kbd` is `aria-live="polite"`, as push-to-talk's.
- The capture uses the same keyboard guard as push-to-talk (`CaptureKeyGuard`): the chosen key does not also press the
  focused button or close the dialog.
- A hotkey press is heard through the existing mute/deafen sounds (when call sounds are on) and seen on the dock's
  pressed buttons; no new live region (a spoken line on every mute would chatter over the game).

## Not in this change
Modifier combinations; more actions (leave, share); a tray or dock hint showing the keys; per-server keys.

## Acceptance criteria
1. With mute set to a key and a call running, pressing it with another program in front toggles the mic exactly like
   the dock's mic button: same sound, same state on the others' screens; holding it toggles once.
2. Same for deafen and the audio button, including "undeafen restores the mute from before".
3. Server mute locks the mute key (no change, no sound); server deafen locks both keys' effect as it locks the buttons.
   Listen-only: the mute key retries the mic like a click.
4. Outside a call neither key does anything and no hook is installed for them; leaving a call removes them.
5. A key used by push-to-talk or the other hotkey cannot be chosen (message shown, nothing saved), in both directions.
6. Injected input does not toggle anything unless the app runs with `NIGHTJAR_PTT_ALLOW_INJECTED=1`.
7. `device_event_filter(DeviceEventFilter::Always)` stays; the hooks still go on `RunEvent::Exit`; no
   `std::process::exit`.
8. Defaults: both keys empty; older `settings.v1` reads with both `null`.
9. All checks green: `npm run check`, `npm run build`, `cargo test`, `cargo clippy --all-targets -- -D warnings`,
   `cargo fmt --check`.
