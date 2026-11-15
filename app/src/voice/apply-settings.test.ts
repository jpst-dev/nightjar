import { describe, expect, it, vi } from "vitest";
import { captureNoiseSuppression, defaultSettings, type Settings } from "../settings/settings";
import {
  applyAllToMic,
  applyNoiseMode,
  applyToMic,
  createMicTarget,
  gateModeOf,
  isMissingDevice,
  rampGain,
  startMicCaughtUp,
  withInputFallback,
  type MicControls,
} from "./apply-settings";

function fakeMic(): MicControls & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    setInput: vi.fn(async (s: Settings) => {
      calls.push(`input:${s.inputDeviceId}:${s.echoCancellation}:${captureNoiseSuppression(s)}:${s.autoGainControl}`);
    }),
    setGain: vi.fn((pct: number) => {
      calls.push(`gain:${pct}`);
    }),
    setGateMode: vi.fn((m) => {
      calls.push(m.kind === "auto" ? "gate:auto" : `gate:manual:${m.thresholdDb}`);
    }),
    // Not in `calls`: asserted on the mock itself.
    setNoiseMode: vi.fn(async () => {}),
  };
}

const base: Settings = { ...defaultSettings, inputDeviceId: "a" };

function overconstrained(): Error {
  const e = new Error("constraint deviceId");
  e.name = "OverconstrainedError";
  return e;
}

describe("gateModeOf", () => {
  it("maps auto and manual", () => {
    expect(gateModeOf(base)).toEqual({ kind: "auto" });
    expect(gateModeOf({ ...base, gateMode: "manual", manualThresholdDb: -42 })).toEqual({
      kind: "manual",
      thresholdDb: -42,
    });
  });
});

describe("applyToMic", () => {
  it("does nothing when nothing changed", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base });
    expect(mic.calls).toEqual([]);
  });

  it("gain only calls setGain", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base, micGainPct: 130 });
    expect(mic.calls).toEqual(["gain:130"]);
  });

  it("device, EC, NS and AGC each go through setInput with the full settings", async () => {
    for (const patch of [
      { inputDeviceId: "b" },
      { echoCancellation: false },
      { noiseMode: "off" },
      { autoGainControl: false },
    ] satisfies Partial<Settings>[]) {
      const mic = fakeMic();
      const next = { ...base, ...patch };
      await applyToMic(mic, base, next);
      expect(mic.setInput).toHaveBeenCalledTimes(1);
      expect(mic.setInput).toHaveBeenCalledWith(next);
      expect(mic.setGain).not.toHaveBeenCalled();
    }
  });

  it("noise mode standard -> off swaps the capture with noiseSuppression false", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base, noiseMode: "off" });
    expect(mic.calls).toEqual(["input:a:true:false:true"]);
  });

  it("standard -> strong calls setNoiseMode(\"strong\") and swaps capture with noiseSuppression false", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base, noiseMode: "strong" });
    expect(mic.setNoiseMode).toHaveBeenCalledTimes(1);
    expect(mic.setNoiseMode).toHaveBeenCalledWith("strong");
    expect(mic.calls).toEqual(["input:a:true:false:true"]);
    // RNNoise is in the chain before the capture loses its own suppression.
    const noiseAt = vi.mocked(mic.setNoiseMode).mock.invocationCallOrder[0]!;
    const inputAt = vi.mocked(mic.setInput).mock.invocationCallOrder[0]!;
    expect(noiseAt).toBeLessThan(inputAt);
  });

  it("strong -> off calls setNoiseMode(\"off\") and does not swap capture", async () => {
    const mic = fakeMic();
    const strong = { ...base, noiseMode: "strong" as const };
    await applyToMic(mic, strong, { ...strong, noiseMode: "off" });
    expect(mic.setNoiseMode).toHaveBeenCalledTimes(1);
    expect(mic.setNoiseMode).toHaveBeenCalledWith("off");
    expect(mic.setInput).not.toHaveBeenCalled();
  });

  it("strong -> strong does nothing", async () => {
    const mic = fakeMic();
    const strong = { ...base, noiseMode: "strong" as const };
    await applyToMic(mic, strong, { ...strong });
    expect(mic.setNoiseMode).not.toHaveBeenCalled();
    expect(mic.calls).toEqual([]);
  });

  it("gate mode switch and manual threshold change call setGateMode", async () => {
    const mic = fakeMic();
    const manual = { ...base, gateMode: "manual" as const, manualThresholdDb: -50 };
    await applyToMic(mic, base, manual);
    await applyToMic(mic, manual, { ...manual, manualThresholdDb: -30 });
    await applyToMic(mic, manual, base);
    expect(mic.calls).toEqual(["gate:manual:-50", "gate:manual:-30", "gate:auto"]);
  });

  it("threshold change in auto mode does not touch the gate", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base, manualThresholdDb: -30 });
    expect(mic.calls).toEqual([]);
  });

  it("output device and server url never touch the mic", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base, outputDeviceId: "spk", serverUrl: "https://x" });
    expect(mic.calls).toEqual([]);
  });

  it("gain that turned AGC off sets the gain and swaps the input", async () => {
    const mic = fakeMic();
    await applyToMic(mic, base, { ...base, micGainPct: 150, autoGainControl: false });
    expect(mic.calls).toEqual(["gain:150", "input:a:true:true:false"]);
  });

  it("propagates setInput errors", async () => {
    const mic = fakeMic();
    mic.setInput = vi.fn().mockRejectedValue(overconstrained());
    await expect(applyToMic(mic, base, { ...base, inputDeviceId: "b" })).rejects.toMatchObject({
      name: "OverconstrainedError",
    });
  });
});

describe("isMissingDevice", () => {
  it("is true only for OverconstrainedError", () => {
    expect(isMissingDevice(overconstrained())).toBe(true);
    expect(isMissingDevice(new DOMException("x", "NotAllowedError"))).toBe(false);
    expect(isMissingDevice(new DOMException("x", "OverconstrainedError"))).toBe(true);
    expect(isMissingDevice({ name: "OverconstrainedError" })).toBe(true);
    expect(isMissingDevice(null)).toBe(false);
    expect(isMissingDevice("OverconstrainedError")).toBe(false);
  });
});

describe("withInputFallback", () => {
  it("returns the result without falling back on success", async () => {
    const run = vi.fn().mockResolvedValue("mic");
    const onFallback = vi.fn();
    await expect(withInputFallback(base, run, onFallback)).resolves.toBe("mic");
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(base);
    expect(onFallback).not.toHaveBeenCalled();
  });

  it("missing saved device retries with the default device and reports the new settings", async () => {
    const run = vi.fn().mockRejectedValueOnce(overconstrained()).mockResolvedValueOnce("mic");
    const onFallback = vi.fn();
    await expect(withInputFallback(base, run, onFallback)).resolves.toBe("mic");
    expect(run).toHaveBeenCalledTimes(2);
    expect(run.mock.calls[1]![0]).toEqual({ ...base, inputDeviceId: null });
    expect(onFallback).toHaveBeenCalledWith({ ...base, inputDeviceId: null });
  });

  it("reports the fallback before the retry, so it is saved even if the retry fails", async () => {
    const order: string[] = [];
    const run = vi.fn(async (s: Settings) => {
      order.push(`run:${s.inputDeviceId}`);
      throw s.inputDeviceId === null ? new DOMException("x", "NotFoundError") : overconstrained();
    });
    await expect(withInputFallback(base, run, () => order.push("fallback"))).rejects.toMatchObject({
      name: "NotFoundError",
    });
    expect(order).toEqual(["run:a", "fallback", "run:null"]);
  });

  it("does not retry other errors", async () => {
    const err = new DOMException("x", "NotAllowedError");
    const run = vi.fn().mockRejectedValue(err);
    const onFallback = vi.fn();
    await expect(withInputFallback(base, run, onFallback)).rejects.toBe(err);
    expect(run).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
  });

  it("does not retry when already on the default device", async () => {
    const err = overconstrained();
    const run = vi.fn().mockRejectedValue(err);
    const onFallback = vi.fn();
    await expect(withInputFallback({ ...base, inputDeviceId: null }, run, onFallback)).rejects.toBe(err);
    expect(run).toHaveBeenCalledTimes(1);
    expect(onFallback).not.toHaveBeenCalled();
  });
});

describe("applyAllToMic", () => {
  it("applies gain, gate and capture from the full settings", async () => {
    const mic = fakeMic();
    const s = { ...base, gateMode: "manual" as const, manualThresholdDb: -40, micGainPct: 130 };
    await applyAllToMic(mic, s);
    expect(mic.calls).toEqual(["gain:130", "gate:manual:-40", "input:a:true:true:true"]);
    expect(mic.setInput).toHaveBeenCalledWith(s);
  });

  it("applies the noise mode before the capture", async () => {
    const mic = fakeMic();
    const s = { ...base, noiseMode: "strong" as const };
    await applyAllToMic(mic, s);
    expect(mic.setNoiseMode).toHaveBeenCalledWith("strong");
    expect(mic.calls).toEqual(["gain:100", "gate:auto", "input:a:true:false:true"]);
    const noiseAt = vi.mocked(mic.setNoiseMode).mock.invocationCallOrder[0]!;
    const inputAt = vi.mocked(mic.setInput).mock.invocationCallOrder[0]!;
    expect(noiseAt).toBeLessThan(inputAt);
  });
});

describe("createMicTarget", () => {
  it("a mic that appears gets the full current settings once", async () => {
    const t = createMicTarget<MicControls>();
    const mic = fakeMic();
    expect(t.set(null)).toBe(false);
    expect(t.set(mic)).toBe(true); // caller applies everything
    expect(t.set(mic)).toBe(false); // same mic: only diffs from now on
    expect(t.current()).toBe(mic);
  });

  it("a different mic (call mic after preview, or a new call) is a new target", () => {
    const t = createMicTarget<MicControls>();
    const a = fakeMic();
    const b = fakeMic();
    t.set(a);
    expect(t.set(b)).toBe(true);
    expect(t.set(null)).toBe(false);
    expect(t.current()).toBeNull();
    expect(t.set(b)).toBe(true); // came back after going away: apply again
  });
});

describe("rampGain", () => {
  it("glides_to_the_new_gain_instead_of_jumping", () => {
    const param = { setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() };
    rampGain(param, 12.5, 150);
    expect(param.cancelScheduledValues).toHaveBeenCalledWith(12.5);
    expect(param.setTargetAtTime).toHaveBeenCalledWith(1.5, 12.5, 0.01);
  });
});

describe("applyNoiseMode", () => {
  const storeOf = (s: Settings) => {
    let cur = s;
    let saves = 0;
    return {
      get: () => cur,
      save: (n: Settings) => {
        cur = n;
        saves++;
      },
      saves: () => saves,
    };
  };

  it("same_mode_does_nothing", async () => {
    const mic = fakeMic();
    const store = storeOf(base);
    await applyNoiseMode(store, mic, "standard");
    expect(store.saves()).toBe(0);
    expect(mic.setNoiseMode).not.toHaveBeenCalled();
    expect(mic.calls).toEqual([]);
  });
  it("strong_saves_and_applies_the_diff", async () => {
    const mic = fakeMic();
    const store = storeOf(base);
    await applyNoiseMode(store, mic, "strong");
    expect(store.get().noiseMode).toBe("strong");
    expect(mic.setNoiseMode).toHaveBeenCalledWith("strong");
    // standard -> strong: the capture loses its own suppression (a new capture).
    expect(mic.calls).toEqual(["input:a:true:false:true"]);
  });
  it("saves_without_a_mic", async () => {
    const store = storeOf(base);
    await applyNoiseMode(store, null, "off");
    expect(store.get().noiseMode).toBe("off");
  });
});

describe("startMicCaughtUp", () => {
  const storeOf = (s: Settings) => {
    let cur = s;
    return { get: () => cur, set: (n: Settings) => (cur = n) };
  };

  it("a noise mode picked while the mic starts reaches that mic", async () => {
    const mic = fakeMic();
    const store = storeOf(base);
    const run = vi.fn(async (_s: Settings) => {
      store.set({ ...store.get(), noiseMode: "strong" });
      return mic;
    });
    await expect(startMicCaughtUp(store, run, vi.fn())).resolves.toBe(mic);
    expect(run).toHaveBeenCalledWith(base);
    expect(mic.setNoiseMode).toHaveBeenCalledWith("strong");
  });

  it("nothing changed while starting: no calls on the mic", async () => {
    const mic = fakeMic();
    const store = storeOf(base);
    await startMicCaughtUp(store, async () => mic, vi.fn());
    expect(mic.setNoiseMode).not.toHaveBeenCalled();
    expect(mic.setInput).not.toHaveBeenCalled();
    expect(mic.calls).toEqual([]);
  });

  it("compares with the fallback settings the mic was started with", async () => {
    const mic = fakeMic();
    const store = storeOf(base);
    const run = vi.fn(async (s: Settings) => {
      if (s.inputDeviceId !== null) throw overconstrained();
      return mic;
    });
    await startMicCaughtUp(store, run, (fb) => store.set(fb));
    expect(mic.calls).toEqual([]);
  });

  it("a failed catch-up still returns the mic", async () => {
    const mic = fakeMic();
    vi.mocked(mic.setNoiseMode).mockRejectedValue(new Error("boom"));
    const store = storeOf(base);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      startMicCaughtUp(store, async () => {
        store.set({ ...store.get(), noiseMode: "strong" });
        return mic;
      }, vi.fn()),
    ).resolves.toBe(mic);
    warn.mockRestore();
  });
});

describe("a pick saved while a noise change is still loading (QA, mic return)", () => {
  function slowNoise() {
    const mic = fakeMic();
    let release!: () => void;
    mic.setNoiseMode = vi.fn(() => new Promise<void>((r) => (release = r)));
    return { mic, release: () => release(), inputs: () => mic.calls.filter((c) => c.startsWith("input:")) };
  }

  it("applyToMic_late_setInput_reads_the_latest_settings_never_the_stale_device", async () => {
    const t = slowNoise();
    const prev: Settings = { ...base, inputDeviceId: "hs-3" };
    let stored: Settings = { ...prev, noiseMode: "off" }; // 1. "Desligada" while hs-3's open is pending
    const noise = applyToMic(t.mic, prev, stored, () => stored);
    const atPick = stored;
    stored = { ...stored, inputDeviceId: "bi-1" }; // 2. pick bi-1: its own apply
    await applyToMic(t.mic, atPick, stored, () => stored);
    t.release(); // 3. the noise step ends late
    await noise;
    expect(t.inputs()).toEqual(["input:bi-1:true:false:true", "input:bi-1:true:false:true"]);
  });

  it("applyNoiseMode_reads_the_store_when_its_setInput_runs", async () => {
    const t = slowNoise();
    let stored: Settings = { ...base, inputDeviceId: "hs-3" };
    const store = { get: () => stored, save: (s: Settings) => (stored = s) };
    const noise = applyNoiseMode(store, t.mic, "off");
    store.save({ ...stored, inputDeviceId: "bi-1" });
    t.release();
    await noise;
    expect(t.inputs()).toEqual(["input:bi-1:true:false:true"]);
  });

  it("applyAllToMic_reads_the_latest_settings_for_its_setInput", async () => {
    const t = slowNoise();
    let stored: Settings = { ...base, inputDeviceId: "hs-3" };
    const all = applyAllToMic(t.mic, stored, () => stored);
    stored = { ...stored, inputDeviceId: "bi-1" };
    t.release();
    await all;
    expect(t.inputs()).toEqual(["input:bi-1:true:true:true"]);
  });
});