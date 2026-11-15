# Global Hotkeys (Mute / Deafen) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (or subagent-driven-development) to implement
> this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

Status: Approved (orquestrador, provisional, 2026-11-14).

**Goal:** One global key toggles the mic mute and one toggles deafen during a call, through the push-to-talk hooks and
the buttons' own functions.

**Architecture:** The pure toggle matching lives in a new `app/src-tauri/src/hotkeys.rs` (`Toggles`). The push-to-talk
worker in `ptt.rs` owns a `Toggles` next to its `PttState`: it installs the union of the hooks the three bindings need,
emits `hotkey` on a fresh key-down, polls held toggle keys like the held push-to-talk key, extends the idle reads and
the bounded re-install to them, and emits `hotkeys_lost` on give-up. A new command `hotkeys_set` feeds it. On the page,
`voice/hotkeys.ts` (`createHotkeys`) sends the bindings only in a call and maps `hotkey` to the shell's `micClick` /
`toggleAudio("deafen")`; `settings.v1` gets `hotkeyMute` / `hotkeyDeafen`; "Voz e áudio" gets the "Atalhos" group.

**Tech Stack:** Rust (Tauri 2, `windows-sys =0.61.2`, features already enabled), React + TypeScript (vitest).
No backend, no new dependency, no new crate feature, no capability change.

**Spec:** `docs/superpowers/specs/2026-11-14-global-hotkeys-design.md` (texts there are exact).

**Worktree:** `C:\Users\João Teixeira\Documents\www\discord-clone\.claude\worktrees\global-hotkeys`, branch
`feature/global-hotkeys`.

## Global constraints
- Binding rules of `CLAUDE.md` plan 3c: `device_event_filter(DeviceEventFilter::Always)` stays; hooks only during a call
  (and a capture); injected input ignored unless `NIGHTJAR_PTT_ALLOW_INJECTED=1`; `RunEvent::Exit` shuts the worker down;
  never `std::process::exit`.
- The callbacks stay as they are: queue the raw event, `CallNextHookEx`, never swallow.
- Rust checks with `CARGO_TARGET_DIR=C:\Users\João Teixeira\Documents\www\discord-clone\app\src-tauri\target`.
- No app run, no input injection, no server start by the implementing agent.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (`git commit -F <tempfile>`).

## Review focus
1. One hook per device for all three bindings (`hooks_for`), and the hotkeys never fire during a capture.
2. One action per press (repeat, held poll, missed key-up), never from a key-state read.
3. The page calls `micClick` / `toggleAudio("deafen")` and nothing else (guard test on `Shell.tsx`).
4. Conflicts refused in both directions and dropped at load.

---

### Task 1: Rust — `hotkeys.rs`, the pure toggle state
**Files:** create `app/src-tauri/src/hotkeys.rs`; modify `ptt.rs` (make `InputEvent` `pub(crate)`), `lib.rs` (`mod hotkeys;`),
`updater.rs` (add the file to `our_code_never_ends_the_process_itself`).
- [ ] Write tests first: `a_toggle_fires_once_per_press` (down, repeats, up, down → two actions),
  `other_keys_and_releases_fire_nothing`, `the_ptt_key_wins_over_a_toggle`, `same_key_for_both_is_a_conflict`,
  `no_keys_is_no_toggles`, `poll_releases_a_held_key_and_reports_a_missed_key_up`,
  `idle_reads_need_two_downs_and_never_fire`, `a_key_the_fresh_hook_misses_turns_idle_reads_off`,
  `release_forgets_held_keys`, `hotkey_json_matches_the_page_shape`. Run `cargo test hotkeys` → RED (module items missing).
- [ ] Implement `HotkeyAction { Mute, Deafen }` (serde lowercase), `HotkeyBindings { mute, deafen }`,
  `HotkeyEvent { action }`, `Toggles::new(bindings) -> Result<Option<Toggles>, PttError>`, `on_input(ev, ptt)`,
  `bindings()`, `any_held()`, `poll_held(is_down) -> bool` (true = a missed key-up that should re-install),
  `idle_watch()`, `idle_read(is_down, ptt) -> bool` (true = re-install), `reset_idle()`, `release()`.
  `PttError::Conflict` (`"conflict"`). GREEN.
- [ ] Commit `feat(tauri): pure toggle state for the mute and deafen hotkeys`.

### Task 2: Rust — the worker serves the toggles
**Files:** modify `app/src-tauri/src/ptt.rs`.
- [ ] Tests first (Rig gets `hotkeys` / `hotkeys_lost` recorders, a per-binding key state, `set_hotkeys`):
  `hooks_for_is_the_union_of_the_bindings` (replaces `only_the_hook_the_binding_needs`),
  `hotkeys_install_their_hooks_and_none_removes_them`, `a_hotkey_press_reaches_the_page_once`,
  `hotkeys_do_nothing_during_a_capture`, `same_hotkeys_again_leave_the_hooks_alone`,
  `set_hotkeys_cancels_a_pending_capture`, `a_hotkey_conflict_is_refused_and_changes_nothing`,
  `a_held_hotkey_whose_key_up_was_missed_is_released_and_reinstalls`,
  `a_dead_hook_is_noticed_from_a_hotkey_key_without_firing`, `a_failed_hotkeys_install_keeps_ptt`,
  `give_up_drops_the_hotkeys_and_tells_the_page`, `close_forgets_the_hotkeys`. RED.
- [ ] Implement: `Msg::SetHotkeys`, `Worker::toggles`, `Worker::with_hotkeys(hotkey, hotkeys_lost)`, `bound()`,
  `hooks_for(capturing, bindings)`, toggle dispatch in `on_input`, `toggle_poll_due` in `poll`/`next_due`,
  toggle idle reads in `idle_poll`, `apply_hooks(part, now)` (failure drops only that part and schedules the re-install
  for the rest), `give_up` / `release` / `close` cover the toggles. GREEN, existing tests green.
- [ ] Commit `feat(tauri): push-to-talk worker serves the mute and deafen hotkeys`.

### Task 3: Rust — command, events, wiring
**Files:** modify `ptt.rs` (`hotkeys_set`, `Ptt::start` takes `hotkey` and `hotkeys_lost`), `lib.rs`.
- [ ] Tests: `ptt_answers_until_shutdown_and_closed_after_it` covers `SetHotkeys`; `hotkey_event_json`;
  `the_exit_path_and_the_device_filter_stay` (guard on `lib.rs`: `DeviceEventFilter::Always`, `RunEvent::Exit` →
  `shutdown`, `hotkeys_set` registered, events `hotkey` and `hotkeys_lost` emitted). RED, then GREEN.
- [ ] Commit `feat(tauri): hotkeys_set command and hotkey events`.

### Task 4: Page — settings
**Files:** modify `app/src/settings/settings.ts`, `settings.test.ts`.
- [ ] Tests: defaults null; valid / invalid read; conflicts dropped in the order ptt, mute, deafen; `bindingOwner`.
  RED → GREEN. Commit `feat(app): hotkeyMute and hotkeyDeafen in settings.v1`.

### Task 5: Page — hotkeys controller and native bridge
**Files:** create `app/src/voice/hotkeys.ts`, `hotkeys.test.ts`; modify `app/src/lib/ptt-native.ts`.
- [ ] Tests: sends `null, null` outside a call and the keys in one; settings changes resend; leave sends none;
  failed send / lost → `failed`, resync clears; actions ignored outside a call or when failed; `dispatchHotkey` maps
  mute → `mute()`, deafen → `deafen()`; key names resolved; dispose sends none. RED → GREEN.
- [ ] Commit `feat(app): hotkeys controller and native bridge`.

### Task 6: Page — Shell wiring
**Files:** modify `app/src/ui/Shell.tsx`, `SettingsDialog.tsx`; test `app/src/ui/hotkeys-wiring.test.ts` (guard: the
`act` handlers are `micClick` and `toggleAudio("deafen")`, `setInCall(pttInCall)`).
- [ ] RED → GREEN. Commit `feat(app): wire the hotkeys to the mic and audio buttons' functions`.

### Task 7: Page — "Atalhos" in Voz e áudio, push-to-talk conflict
**Files:** modify `app/src/copy.ts`, `app/src/ui/VoiceSettings.tsx`, `app/src/ui/shell.css` only if a rule is missing;
test `app/src/ui/hotkeys-section.test.tsx` (server render: rows, labels, aria wiring, "Remover" only with a key).
- [ ] RED → GREEN. Commit `feat(app): Atalhos settings group`.

### Task 8: Checks and results
- [ ] `npm run check`, `npm run build` (in `app/`); `cargo test`, `cargo clippy --all-targets -- -D warnings`,
  `cargo fmt --check` (in `app/src-tauri`). Write `docs/plans/2026-11-14-plan-global-hotkeys-results.md` with RED lines,
  check lines and "For the live test". Commit `docs: global hotkeys results`.
