import { describe, expect, it, vi } from "vitest";
import { createSettingsStore, defaultSettings, type PttBinding, type Settings } from "../settings/settings";
import { createHotkeys, dispatchHotkey, type HotkeyAction, type HotkeysDeps } from "./hotkeys";

const F13: PttBinding = { kind: "key", vk: 0x7c };
const X2: PttBinding = { kind: "mouse", button: "x2" };

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

/** A controller with fake native calls; `fire`/`lose` play the native events. */
function rig(initial: Partial<Settings> = {}, opts: { inCall?: boolean } = {}) {
  const settings = createSettingsStore(memoryStorage());
  settings.save({ ...defaultSettings, ...initial });
  const sent: [PttBinding | null, PttBinding | null][] = [];
  const acted: HotkeyAction[] = [];
  let failNext: string | null = null;
  let action: ((a: HotkeyAction) => void) | null = null;
  let lost: (() => void) | null = null;
  const deps: HotkeysDeps = {
    settings,
    setKeys: async (mute, deafen) => {
      sent.push([mute, deafen]);
      if (failNext) {
        const code = failNext;
        failNext = null;
        throw code;
      }
    },
    keyName: async (b) => (b.kind === "key" ? `vk${b.vk}` : b.button),
    onAction: (fn) => {
      action = fn;
      return () => {
        action = null;
      };
    },
    onLost: (fn) => {
      lost = fn;
      return () => {
        lost = null;
      };
    },
    act: (a) => acted.push(a),
  };
  const hotkeys = createHotkeys(deps);
  if (opts.inCall ?? true) hotkeys.setInCall(true);
  return {
    hotkeys,
    settings,
    sent,
    acted,
    failNextSend: (code: string) => {
      failNext = code;
    },
    fire: (a: HotkeyAction) => action?.(a),
    lose: () => lost?.(),
    listening: () => action !== null && lost !== null,
  };
}

describe("createHotkeys", () => {
  it("sends_the_keys_only_during_a_call", async () => {
    const r = rig({ hotkeyMute: F13, hotkeyDeafen: X2 }, { inCall: false });
    // Outside a call the native side gets none (no hook exists for them).
    expect(r.sent).toEqual([[null, null]]);
    r.hotkeys.setInCall(true);
    expect(r.sent.at(-1)).toEqual([F13, X2]);
    r.hotkeys.setInCall(false);
    expect(r.sent.at(-1)).toEqual([null, null]);
    await flush();
    expect(r.sent).toHaveLength(3);
  });

  it("a_settings_change_sends_the_new_keys_once", async () => {
    const r = rig({ hotkeyMute: F13 });
    expect(r.sent).toEqual([[null, null], [F13, null]]);
    r.settings.save({ ...r.settings.get(), hotkeyDeafen: X2 });
    expect(r.sent.at(-1)).toEqual([F13, X2]);
    // Another setting: nothing to send.
    r.settings.save({ ...r.settings.get(), callSoundsVolume: 10 });
    expect(r.sent).toHaveLength(3);
  });

  it("actions_run_only_during_a_call", () => {
    const r = rig({ hotkeyMute: F13, hotkeyDeafen: X2 });
    r.fire("mute");
    r.fire("deafen");
    r.hotkeys.setInCall(false);
    // A stale event from just before the leave.
    r.fire("mute");
    expect(r.acted).toEqual(["mute", "deafen"]);
  });

  it("a_failed_send_or_a_lost_hook_shows_failed_until_a_resync_works", async () => {
    const r = rig({ hotkeyMute: F13 }, { inCall: false });
    r.failNextSend("hook_failed");
    r.hotkeys.setInCall(true);
    await flush();
    expect(r.hotkeys.view().failed).toBe(true);
    r.hotkeys.resync();
    await flush();
    expect(r.hotkeys.view().failed).toBe(false);
    expect(r.sent.at(-1)).toEqual([F13, null]);
    r.lose();
    expect(r.hotkeys.view().failed).toBe(true);
    // Out of a call nothing is hooked, so nothing is failed.
    r.hotkeys.setInCall(false);
    expect(r.hotkeys.view().failed).toBe(false);
  });

  it("removing_every_key_is_never_failed", async () => {
    const r = rig({});
    r.failNextSend("busy");
    r.settings.save({ ...r.settings.get(), callSounds: false });
    r.hotkeys.resync();
    await flush();
    expect(r.hotkeys.view().failed).toBe(false);
  });

  it("names_each_key", async () => {
    const r = rig({ hotkeyMute: F13, hotkeyDeafen: X2 });
    await flush();
    expect(r.hotkeys.view()).toMatchObject({ muteName: "vk124", deafenName: "x2" });
    r.settings.save({ ...r.settings.get(), hotkeyMute: null });
    await flush();
    expect(r.hotkeys.view()).toMatchObject({ muteName: null, deafenName: "x2" });
  });

  it("notifies_on_view_changes", async () => {
    const r = rig({ hotkeyMute: F13 });
    const seen = vi.fn();
    r.hotkeys.subscribe(seen);
    await flush();
    expect(seen).toHaveBeenCalled();
  });

  it("dispose_stops_listening_and_sends_none", () => {
    const r = rig({ hotkeyMute: F13 });
    r.hotkeys.dispose();
    expect(r.sent.at(-1)).toEqual([null, null]);
    expect(r.listening()).toBe(false);
  });
});

describe("dispatchHotkey", () => {
  it("mute_is_the_mic_button_and_deafen_the_audio_button", () => {
    const calls: string[] = [];
    const buttons = { mute: () => calls.push("mic"), deafen: () => calls.push("audio") };
    dispatchHotkey("mute", buttons);
    dispatchHotkey("deafen", buttons);
    expect(calls).toEqual(["mic", "audio"]);
  });
});
