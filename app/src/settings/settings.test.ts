import { describe, expect, it, vi } from "vitest";
import {
  clearSession,
  createSettingsStore,
  defaultSettings,
  loadSession,
  loadSettings,
  saveSession,
  saveSettings,
  setMicGain,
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
      outputDeviceId: null,
      gateMode: "auto",
      manualThresholdDb: -50,
      micGainPct: 100,
      autoGainControl: true,
      echoCancellation: true,
      noiseSuppression: true,
      shareCodec: null,
    });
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
    store.save({ ...store.get(), inputDeviceId: null }); // join fallback (Shell)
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
