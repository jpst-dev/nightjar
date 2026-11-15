import { describe, expect, it, vi } from "vitest";
import {
  assignKey,
  bindingOwner,
  captureNoiseSuppression,
  clearSession,
  createSettingsStore,
  defaultSettings,
  loadSession,
  loadSettings,
  saveSession,
  saveSettings,
  setMicGain,
  setCallSoundsVolume,
  setPttRelease,
  type StorageLike,
} from "./settings";

function fakeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("settings", () => {
  it("defaults_when_missing_or_corrupt", () => {
    const s = fakeStorage();
    expect(loadSettings(s)).toEqual(defaultSettings);
    s.setItem("settings.v1", "{not json");
    expect(loadSettings(s)).toEqual(defaultSettings);
    s.setItem("settings.v1", "42");
    expect(loadSettings(s)).toEqual(defaultSettings);
    expect(defaultSettings).toEqual({
      serverUrl: null,
      inputDeviceId: null,
      inputDeviceLabel: null,
      outputDeviceId: null,
      gateMode: "auto",
      manualThresholdDb: -50,
      micGainPct: 100,
      autoGainControl: true,
      echoCancellation: true,
      noiseMode: "standard",
      shareCodec: null,
      pttEnabled: false,
      pttBinding: null,
      pttReleaseMs: 200,
      closeToTray: true,
      chatOpenInCall: false,
      peopleOpen: true,
      callSounds: true,
      callSoundsVolume: 50,
      callSoundsKind: "madeira",
      hotkeyMute: null,
      hotkeyDeafen: null,
    });
  });

  it("old settings.v1 with noiseSuppression false reads noiseMode off, true standard, missing standard", () => {
    const s = fakeStorage();
    for (const [stored, want] of [
      [{ noiseSuppression: false }, "off"],
      [{ noiseSuppression: true }, "standard"],
      [{}, "standard"],
    ] as const) {
      s.setItem("settings.v1", JSON.stringify(stored));
      expect(loadSettings(s).noiseMode).toBe(want);
    }
  });

  it("invalid noiseMode falls back to standard", () => {
    const s = fakeStorage();
    for (const v of ["loud", 1, null, true]) {
      s.setItem("settings.v1", JSON.stringify({ noiseMode: v }));
      expect(loadSettings(s).noiseMode).toBe("standard");
    }
    for (const v of ["off", "standard", "strong"] as const) {
      s.setItem("settings.v1", JSON.stringify({ noiseMode: v }));
      expect(loadSettings(s).noiseMode).toBe(v);
    }
  });

  it("pttReleaseMs clamps to 0-1000", () => {
    const s = fakeStorage();
    for (const [v, want] of [[5000, 1000], [-3, 0], [350, 350], ["x", 200]] as const) {
      s.setItem("settings.v1", JSON.stringify({ pttReleaseMs: v }));
      expect(loadSettings(s).pttReleaseMs).toBe(want);
    }
  });

  it("call sounds default on at 50 %", () => {
    const loaded = loadSettings(fakeStorage());
    expect(loaded.callSounds).toBe(true);
    expect(loaded.callSoundsVolume).toBe(50);
  });

  it("call sounds load and clamp", () => {
    const s = fakeStorage();
    const load = (v: unknown) => {
      s.setItem("settings.v1", JSON.stringify(v));
      return loadSettings(s);
    };
    expect(load({ callSounds: false, callSoundsVolume: 150 })).toMatchObject({ callSounds: false, callSoundsVolume: 100 });
    expect(load({ callSoundsVolume: -5 }).callSoundsVolume).toBe(0);
    expect(load({ callSoundsVolume: "x" }).callSoundsVolume).toBe(50);
    expect(load({ callSounds: "no" }).callSounds).toBe(true);
  });

  it("call sound kind defaults to madeira", () => {
    expect(defaultSettings.callSoundsKind).toBe("madeira");
    expect(loadSettings(fakeStorage()).callSoundsKind).toBe("madeira");
  });

  it("call sound kind loads poleiro and falls back to madeira on anything else", () => {
    const s = fakeStorage();
    const kind = (v: unknown) => {
      s.setItem("settings.v1", JSON.stringify({ callSoundsKind: v }));
      return loadSettings(s).callSoundsKind;
    };
    expect(kind("poleiro")).toBe("poleiro");
    expect(kind("madeira")).toBe("madeira");
    for (const v of ["x", 1, null, true]) expect(kind(v)).toBe("madeira");
  });

  it("pttBinding accepts a key or a mouse button and rejects anything else", () => {
    const s = fakeStorage();
    const ok = [
      { kind: "key", vk: 0x56 },
      { kind: "key", vk: 1 },
      { kind: "key", vk: 255 },
      { kind: "mouse", button: "x1" },
      { kind: "mouse", button: "x2" },
      { kind: "mouse", button: "middle" },
    ];
    for (const b of ok) {
      s.setItem("settings.v1", JSON.stringify({ pttBinding: b }));
      expect(loadSettings(s).pttBinding).toEqual(b);
    }
    const bad = [
      { kind: "key", vk: 0 },
      { kind: "key", vk: 256 },
      { kind: "key", vk: 86.5 },
      { kind: "key", vk: "86" },
      { kind: "mouse", button: "x3" },
      { kind: "pad", vk: 86 },
      "v",
      86,
      [],
      null,
    ];
    for (const b of bad) {
      s.setItem("settings.v1", JSON.stringify({ pttBinding: b }));
      expect(loadSettings(s).pttBinding).toBeNull();
    }
  });

  it("pttBinding keeps only the fields of its kind", () => {
    const s = fakeStorage();
    s.setItem("settings.v1", JSON.stringify({ pttBinding: { kind: "key", vk: 86, button: "x1" } }));
    expect(loadSettings(s).pttBinding).toEqual({ kind: "key", vk: 86 });
  });

  it("hotkeys_read_a_key_or_a_mouse_button_and_nothing_else", () => {
    const s = fakeStorage();
    s.setItem(
      "settings.v1",
      JSON.stringify({ hotkeyMute: { kind: "key", vk: 124 }, hotkeyDeafen: { kind: "mouse", button: "x2" } }),
    );
    expect(loadSettings(s)).toMatchObject({
      hotkeyMute: { kind: "key", vk: 124 },
      hotkeyDeafen: { kind: "mouse", button: "x2" },
    });
    for (const bad of [{ kind: "key", vk: 0 }, { kind: "mouse", button: "left" }, "F13", 124, true]) {
      s.setItem("settings.v1", JSON.stringify({ hotkeyMute: bad, hotkeyDeafen: bad }));
      expect(loadSettings(s)).toMatchObject({ hotkeyMute: null, hotkeyDeafen: null });
    }
  });

  it("hotkey_conflicts_are_dropped_in_the_order_ptt_mute_deafen", () => {
    const s = fakeStorage();
    const f13 = { kind: "key", vk: 124 } as const;
    const f14 = { kind: "key", vk: 125 } as const;
    // The push-to-talk key counts while push-to-talk is off too.
    s.setItem("settings.v1", JSON.stringify({ pttEnabled: false, pttBinding: f13, hotkeyMute: f13, hotkeyDeafen: f13 }));
    expect(loadSettings(s)).toMatchObject({ pttBinding: f13, hotkeyMute: null, hotkeyDeafen: null });
    s.setItem("settings.v1", JSON.stringify({ pttBinding: f14, hotkeyMute: f13, hotkeyDeafen: f13 }));
    expect(loadSettings(s)).toMatchObject({ pttBinding: f14, hotkeyMute: f13, hotkeyDeafen: null });
    s.setItem("settings.v1", JSON.stringify({ pttBinding: f14, hotkeyMute: null, hotkeyDeafen: f14 }));
    expect(loadSettings(s)).toMatchObject({ hotkeyMute: null, hotkeyDeafen: null });
  });

  it("binding_owner_names_the_other_user_of_a_key", () => {
    const f13 = { kind: "key", vk: 124 } as const;
    const x2 = { kind: "mouse", button: "x2" } as const;
    const st = { ...defaultSettings, pttBinding: f13, hotkeyDeafen: x2 };
    expect(bindingOwner(st, f13, "mute")).toBe("ptt");
    expect(bindingOwner(st, x2, "mute")).toBe("deafen");
    expect(bindingOwner(st, x2, "ptt")).toBe("deafen");
    // Its own slot does not count: choosing the same key again is fine.
    expect(bindingOwner(st, x2, "deafen")).toBeNull();
    expect(bindingOwner(st, f13, "ptt")).toBeNull();
    expect(bindingOwner(st, { kind: "key", vk: 125 }, "mute")).toBeNull();
    expect(bindingOwner({ ...st, hotkeyMute: { kind: "key", vk: 125 } }, { kind: "key", vk: 125 }, "ptt")).toBe("mute");
  });

  it("assign_key_saves_a_free_key_and_refuses_one_in_use", () => {
    const f13 = { kind: "key", vk: 124 } as const;
    const f14 = { kind: "key", vk: 125 } as const;
    const x2 = { kind: "mouse", button: "x2" } as const;
    const st = { ...defaultSettings, pttBinding: f13, hotkeyDeafen: x2 };
    // A capture that returns a key in use saves nothing and names the owner.
    expect(assignKey(st, "mute", f13)).toEqual({ inUse: "ptt" });
    expect(assignKey(st, "ptt", x2)).toEqual({ inUse: "deafen" });
    expect(assignKey({ ...st, hotkeyMute: f14 }, "deafen", f14)).toEqual({ inUse: "mute" });
    // A free key, or the row's own key again, is saved.
    expect(assignKey(st, "mute", f14)).toEqual({ settings: { ...st, hotkeyMute: f14 } });
    expect(assignKey(st, "deafen", x2)).toEqual({ settings: st });
    // Push-to-talk's capture also turns push-to-talk on.
    expect(assignKey(st, "ptt", f14)).toEqual({ settings: { ...st, pttEnabled: true, pttBinding: f14 } });
  });

  it("round-trip keeps every new field", () => {
    const s = fakeStorage();
    const saved = {
      ...defaultSettings,
      noiseMode: "strong" as const,
      pttEnabled: true,
      pttBinding: { kind: "mouse" as const, button: "x1" as const },
      pttReleaseMs: 450,
      closeToTray: false,
      hotkeyMute: { kind: "key" as const, vk: 124 },
      hotkeyDeafen: { kind: "mouse" as const, button: "x2" as const },
    };
    saveSettings(s, saved);
    expect(loadSettings(s)).toEqual(saved);
  });

  it("a full settings.v1 saved by 3b keeps every old value", () => {
    const s = fakeStorage();
    // Every field the 3b build wrote, each at a non-default value.
    s.setItem(
      "settings.v1",
      JSON.stringify({
        serverUrl: "https://home.example.ts.net",
        inputDeviceId: "mic-123",
        outputDeviceId: "spk-456",
        gateMode: "manual",
        manualThresholdDb: -42,
        micGainPct: 130,
        autoGainControl: false,
        echoCancellation: false,
        noiseSuppression: false,
        shareCodec: "h264",
      }),
    );
    const loaded = loadSettings(s);
    expect(loaded).toEqual({
      serverUrl: "https://home.example.ts.net",
      inputDeviceId: "mic-123",
      inputDeviceLabel: null,
      outputDeviceId: "spk-456",
      gateMode: "manual",
      manualThresholdDb: -42,
      micGainPct: 130,
      autoGainControl: false,
      echoCancellation: false,
      noiseMode: "off",
      shareCodec: "h264",
      pttEnabled: false,
      pttBinding: null,
      pttReleaseMs: 200,
      closeToTray: true,
      chatOpenInCall: false,
      peopleOpen: true,
      callSounds: true,
      callSoundsVolume: 50,
      callSoundsKind: "madeira",
      hotkeyMute: null,
      hotkeyDeafen: null,
    });
    saveSettings(s, loaded);
    const written = JSON.parse(s.map.get("settings.v1")!) as Record<string, unknown>;
    expect("noiseSuppression" in written).toBe(false);
    expect(loadSettings(s)).toEqual(loaded);
  });

  it("captureNoiseSuppression is on only in standard mode", () => {
    expect(captureNoiseSuppression({ ...defaultSettings, noiseMode: "standard" })).toBe(true);
    expect(captureNoiseSuppression({ ...defaultSettings, noiseMode: "off" })).toBe(false);
    expect(captureNoiseSuppression({ ...defaultSettings, noiseMode: "strong" })).toBe(false);
  });

  it("chatOpenInCall_defaults_to_false_and_round_trips", () => {
    const s = fakeStorage();
    // First call: minimized. Settings saved before plan 4 have no value: minimized too.
    expect(defaultSettings.chatOpenInCall).toBe(false);
    expect(loadSettings(s).chatOpenInCall).toBe(false);
    s.setItem("settings.v1", JSON.stringify({ closeToTray: false }));
    expect(loadSettings(s).chatOpenInCall).toBe(false);
    for (const v of [true, false]) {
      saveSettings(s, { ...defaultSettings, chatOpenInCall: v });
      expect(loadSettings(s).chatOpenInCall).toBe(v);
    }
    // Garbage falls back to minimized.
    for (const v of ["true", 1, null]) {
      s.setItem("settings.v1", JSON.stringify({ chatOpenInCall: v }));
      expect(loadSettings(s).chatOpenInCall).toBe(false);
    }
  });

  it("peopleOpen_defaults_to_true_and_parses", () => {
    const s = fakeStorage();
    expect(defaultSettings.peopleOpen).toBe(true);
    expect(loadSettings(s).peopleOpen).toBe(true);
    // Settings saved before online presence have no value: open.
    s.setItem("settings.v1", JSON.stringify({ closeToTray: false }));
    expect(loadSettings(s).peopleOpen).toBe(true);
    for (const v of [true, false]) {
      saveSettings(s, { ...defaultSettings, peopleOpen: v });
      expect(loadSettings(s).peopleOpen).toBe(v);
    }
    // Garbage falls back to open.
    for (const v of ["false", 0, null]) {
      s.setItem("settings.v1", JSON.stringify({ peopleOpen: v }));
      expect(loadSettings(s).peopleOpen).toBe(true);
    }
  });

  it("share_codec_defaults_to_null_and_rejects_garbage", () => {
    const s = fakeStorage();
    expect(loadSettings(s).shareCodec).toBeNull();
    for (const [v, want] of [["h264", "h264"], ["av1", "av1"], ["vp9", null], [5, null], [null, null]] as const) {
      s.setItem("settings.v1", JSON.stringify({ shareCodec: v }));
      expect(loadSettings(s).shareCodec).toBe(want);
    }
  });

  it("round_trips_and_fills_missing_fields", () => {
    const s = fakeStorage();
    saveSettings(s, { ...defaultSettings, gateMode: "manual", serverUrl: "https://a" });
    expect(loadSettings(s).gateMode).toBe("manual");
    s.setItem("settings.v1", JSON.stringify({ micGainPct: 150 }));
    expect(loadSettings(s)).toEqual({ ...defaultSettings, micGainPct: 150 });
  });

  it("rejects_wrong_types_per_field", () => {
    const s = fakeStorage();
    s.setItem(
      "settings.v1",
      JSON.stringify({
        serverUrl: 5,
        gateMode: "loud",
        manualThresholdDb: "x",
        micGainPct: null,
        autoGainControl: "yes",
        echoCancellation: false,
        inputDeviceId: "mic1",
      }),
    );
    expect(loadSettings(s)).toEqual({
      ...defaultSettings,
      echoCancellation: false,
      inputDeviceId: "mic1",
    });
  });

  it("the chosen mic's label is kept; anything but a string or null reads null", () => {
    const s = fakeStorage();
    s.setItem("settings.v1", JSON.stringify({ inputDeviceId: "hs-1", inputDeviceLabel: "Microfone (HyperX)" }));
    expect(loadSettings(s)).toMatchObject({ inputDeviceId: "hs-1", inputDeviceLabel: "Microfone (HyperX)" });
    s.setItem("settings.v1", JSON.stringify({ inputDeviceId: "hs-1", inputDeviceLabel: 7 }));
    expect(loadSettings(s).inputDeviceLabel).toBeNull();
  });

  it("clamps_out_of_range", () => {
    const s = fakeStorage();
    s.setItem("settings.v1", JSON.stringify({ manualThresholdDb: -200, micGainPct: 999 }));
    expect(loadSettings(s)).toMatchObject({ manualThresholdDb: -80, micGainPct: 200 });
    s.setItem("settings.v1", JSON.stringify({ manualThresholdDb: 0, micGainPct: -5 }));
    expect(loadSettings(s)).toMatchObject({ manualThresholdDb: -10, micGainPct: 0 });
  });

  it("gain_change_turns_agc_off_once", () => {
    const first = setMicGain(defaultSettings, 150);
    expect(first.settings.micGainPct).toBe(150);
    expect(first.settings.autoGainControl).toBe(false);
    expect(first.agcTurnedOff).toBe(true);
    const second = setMicGain(first.settings, 120);
    expect(second.settings.autoGainControl).toBe(false);
    expect(second.agcTurnedOff).toBe(false);
    const reset = setMicGain(defaultSettings, 100);
    expect(reset.settings.autoGainControl).toBe(true);
    expect(reset.agcTurnedOff).toBe(false);
    expect(setMicGain(defaultSettings, 999).settings.micGainPct).toBe(200);
    expect(setMicGain(defaultSettings, 99.6).settings.micGainPct).toBe(100);
  });

  it("ptt_release_from_the_slider_is_a_whole_number_of_ms_in_range", () => {
    expect(setPttRelease(defaultSettings, 249.6).pttReleaseMs).toBe(250);
    expect(setPttRelease(defaultSettings, 1000.4).pttReleaseMs).toBe(1000);
    expect(setPttRelease(defaultSettings, 5000).pttReleaseMs).toBe(1000);
    expect(setPttRelease(defaultSettings, -3).pttReleaseMs).toBe(0);
    expect(setPttRelease({ ...defaultSettings, pttReleaseMs: 300 }, Number.NaN).pttReleaseMs).toBe(300);
    // Nothing else changes.
    expect(setPttRelease(defaultSettings, 10)).toEqual({ ...defaultSettings, pttReleaseMs: 10 });
  });

  it("setCallSoundsVolume rounds and clamps", () => {
    expect(setCallSoundsVolume(defaultSettings, 42.6).callSoundsVolume).toBe(43);
    expect(setCallSoundsVolume(defaultSettings, 120).callSoundsVolume).toBe(100);
    expect(setCallSoundsVolume({ ...defaultSettings, callSoundsVolume: 30 }, Number.NaN).callSoundsVolume).toBe(30);
  });
});

describe("session", () => {
  it("round_trips_and_clears", () => {
    const s = fakeStorage();
    expect(loadSession(s)).toBeNull();
    const sess = { serverUrl: "https://x", token: "t", userId: 3 };
    saveSession(s, sess);
    expect(loadSession(s)).toEqual(sess);
    clearSession(s);
    expect(loadSession(s)).toBeNull();
  });

  it("corrupt_or_wrong_shape_is_null", () => {
    const s = fakeStorage();
    s.setItem("session.v1", "{bad");
    expect(loadSession(s)).toBeNull();
    s.setItem("session.v1", JSON.stringify({ serverUrl: "u", token: "t", userId: "3" }));
    expect(loadSession(s)).toBeNull();
    s.setItem("session.v1", "null");
    expect(loadSession(s)).toBeNull();
  });
});

describe("settings store conflicts", () => {
  it("save_drops_a_conflict_too", () => {
    const f13 = { kind: "key", vk: 124 } as const;
    const s = fakeStorage();
    const store = createSettingsStore(s);
    store.save({ ...defaultSettings, pttBinding: f13, hotkeyMute: f13, hotkeyDeafen: f13 });
    expect(store.get()).toMatchObject({ pttBinding: f13, hotkeyMute: null, hotkeyDeafen: null });
    expect(JSON.parse(s.map.get("settings.v1")!)).toMatchObject({ hotkeyMute: null, hotkeyDeafen: null });
    // Without a conflict the saved object is kept as it is.
    const clean = { ...defaultSettings, hotkeyMute: f13 };
    store.save(clean);
    expect(store.get()).toBe(clean);
  });
});

describe("settings store", () => {
  it("loads once, saves to storage and notifies subscribers with the saved object", () => {
    const st = fakeStorage();
    saveSettings(st, { ...defaultSettings, inputDeviceId: "gone" });
    const store = createSettingsStore(st);
    expect(store.get().inputDeviceId).toBe("gone");
    const seen: (string | null)[] = [];
    const off = store.subscribe(() => seen.push(store.get().inputDeviceId));
    const fb = { ...store.get(), inputDeviceId: null };
    store.save(fb);
    expect(store.get()).toBe(fb);
    expect(loadSettings(st).inputDeviceId).toBeNull();
    expect(seen).toEqual([null]);
    off();
    store.save({ ...fb, micGainPct: 120 });
    expect(seen).toEqual([null]);
  });

  it("a stale holder that re-reads after the notice does not resave the old device", () => {
    // The dialog re-reads on notify; its next edit starts from the fallback settings.
    const st = fakeStorage();
    saveSettings(st, { ...defaultSettings, inputDeviceId: "gone" });
    const store = createSettingsStore(st);
    let dialog = store.get();
    store.subscribe(() => (dialog = store.get()));
    store.save({ ...store.get(), inputDeviceId: null }); // a save from elsewhere (Shell)
    store.save({ ...dialog, micGainPct: 130 }); // next edit in the dialog
    expect(loadSettings(st)).toMatchObject({ inputDeviceId: null, micGainPct: 130 });
  });
});

describe("storage write failures", () => {
  function throwingStorage(): StorageLike {
    return {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("quota", "QuotaExceededError");
      },
      removeItem: () => {},
    };
  }

  it("save_settings_does_not_throw_when_storage_write_fails", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => saveSettings(throwingStorage(), defaultSettings)).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("save_session_does_not_throw_when_storage_write_fails", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => saveSession(throwingStorage(), { serverUrl: "https://h", token: "t", userId: 1 })).not.toThrow();
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("settings_store_keeps_the_value_in_memory_and_notifies_when_write_fails", () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const store = createSettingsStore(throwingStorage());
    let notified = 0;
    store.subscribe(() => notified++);
    store.save({ ...defaultSettings, micGainPct: 120 });
    expect(store.get().micGainPct).toBe(120);
    expect(notified).toBe(1);
    err.mockRestore();
  });
});
