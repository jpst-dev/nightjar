import { describe, expect, it } from "vitest";
import shellSource from "./Shell.tsx?raw";
import settingsDialogSource from "./SettingsDialog.tsx?raw";

// Guard: a hotkey does exactly what the buttons do, through their own functions, never a second path
// (spec `docs/superpowers/specs/2026-11-14-global-hotkeys-design.md`).
describe("hotkeys wiring in the shell", () => {
  it("the_keys_run_the_mic_and_audio_buttons_functions", () => {
    // The mute key is the mic button's `micClick` (locks, listen-only retry, sound); the deafen key is the
    // audio button's `toggleAudio("deafen")`. Kept in a ref so a press always runs the latest ones.
    expect(shellSource).toContain('hotkeyButtonsRef.current = { mute: micClick, deafen: () => toggleAudio("deafen") };');
    expect(shellSource).toContain("act: (action) => dispatchHotkey(action, hotkeyButtonsRef.current)");
    // Nothing else reacts to the native `hotkey` event.
    expect(shellSource).not.toContain('"hotkey"');
    expect(shellSource.match(/createHotkeys\(/g)).toHaveLength(1);
  });

  it("the_keys_exist_only_during_a_call_like_push_to_talk", () => {
    expect(shellSource).toContain("useEffect(() => hotkeys?.setInCall(pttInCall), [hotkeys, pttInCall]);");
    expect(shellSource).toContain('const pttInCall = view.status !== "idle";');
  });

  it("the_settings_dialog_gets_the_controller", () => {
    expect(shellSource).toContain("hotkeys={hotkeys}");
    expect(settingsDialogSource).toContain("hotkeys={hotkeys}");
  });
});
