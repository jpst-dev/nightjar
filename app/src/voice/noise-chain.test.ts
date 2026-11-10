import { afterEach, describe, expect, it, vi } from "vitest";
import type { NoiseMode } from "../settings/settings";
import { createNoiseControl, noisePlan } from "./noise-chain";

describe("noisePlan", () => {
  it("strong with RNNoise available: RNNoise on, the capture's own suppression off", () => {
    expect(noisePlan("strong", true)).toEqual({ captureNs: false, rnnoise: true, fellBack: false });
  });

  it("strong without RNNoise falls back to the capture's own suppression", () => {
    expect(noisePlan("strong", false)).toEqual({ captureNs: true, rnnoise: false, fellBack: true });
  });

  it("standard uses the capture's own suppression, whatever RNNoise's state", () => {
    expect(noisePlan("standard", true)).toEqual({ captureNs: true, rnnoise: false, fellBack: false });
    expect(noisePlan("standard", false)).toEqual({ captureNs: true, rnnoise: false, fellBack: false });
  });

  it("off uses neither", () => {
    expect(noisePlan("off", true)).toEqual({ captureNs: false, rnnoise: false, fellBack: false });
    expect(noisePlan("off", false)).toEqual({ captureNs: false, rnnoise: false, fellBack: false });
  });
});

function deferred(): { promise: Promise<void>; resolve(): void; reject(e: unknown): void } {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(initial: NoiseMode, load: () => Promise<void> = async () => {}) {
  const calls: string[] = [];
  let stopped = false;
  const loadFn = vi.fn(load);
  const control = createNoiseControl(
    {
      load: loadFn,
      route: (on) => calls.push(`route:${on}`),
      captureNs: async (on) => {
        calls.push(`captureNs:${on}`);
      },
      onFallback: () => calls.push("fallback"),
      stopped: () => stopped,
    },
    initial,
  );
  return { calls, control, load: loadFn, stop: () => (stopped = true) };
}

describe("createNoiseControl", () => {
  afterEach(() => vi.restoreAllMocks());

  it("starting on standard or off never loads RNNoise", async () => {
    for (const mode of ["standard", "off"] as const) {
      const t = setup(mode);
      await t.control.start();
      expect(t.load).not.toHaveBeenCalled();
      expect(t.calls).toEqual([`captureNs:${mode === "standard"}`, "route:false"]);
    }
  });

  it("strong loads RNNoise, routes through it, then turns the capture's suppression off", async () => {
    const t = setup("standard");
    await t.control.start();
    t.calls.length = 0;
    await t.control.set("strong");
    expect(t.load).toHaveBeenCalledTimes(1);
    expect(t.calls).toEqual(["route:true", "captureNs:false"]);
  });

  it("leaving strong turns the capture's suppression on before routing around RNNoise", async () => {
    const t = setup("strong");
    await t.control.start();
    t.calls.length = 0;
    await t.control.set("standard");
    expect(t.calls).toEqual(["captureNs:true", "route:false"]);
  });

  it("going back to strong does not load again", async () => {
    const t = setup("strong");
    await t.control.start();
    await t.control.set("standard");
    await t.control.set("strong");
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("a failed load falls back to the capture's suppression, reports it and warns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = new Error("wasm blocked");
    const t = setup("standard", () => Promise.reject(err));
    await t.control.start();
    t.calls.length = 0;
    await t.control.set("strong");
    expect(warn).toHaveBeenCalledWith("denoise: load failed", err);
    expect(t.calls).toEqual(["fallback", "captureNs:true", "route:false"]);
    expect(t.control.plan()).toEqual({ captureNs: true, rnnoise: false, fellBack: true });
  });

  it("a failed load at start falls back too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = setup("strong", () => Promise.reject(new Error("x")));
    await t.control.start();
    expect(t.calls).toEqual(["fallback", "captureNs:true", "route:false"]);
  });

  it("after a failed load, strong is not retried and reports the fallback each time it is chosen", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = setup("strong", () => Promise.reject(new Error("x")));
    await t.control.start();
    await t.control.set("off");
    t.calls.length = 0;
    await t.control.set("strong");
    expect(t.load).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(t.calls).toEqual(["fallback", "captureNs:true", "route:false"]);
  });

  it("setting the current mode again changes nothing (no second fallback notice)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = setup("strong", () => Promise.reject(new Error("x")));
    await t.control.start();
    t.calls.length = 0;
    await t.control.set("strong");
    expect(t.calls).toEqual([]);
  });

  it("a mode chosen while RNNoise is still loading wins; the older request does nothing", async () => {
    const d = deferred();
    const t = setup("standard", () => d.promise);
    await t.control.start();
    t.calls.length = 0;
    const strong = t.control.set("strong");
    const off = t.control.set("off");
    await off;
    d.resolve();
    await strong;
    expect(t.calls).toEqual(["captureNs:false", "route:false"]);
  });

  it("a load that fails after the user left strong reports nothing until strong is chosen again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const d = deferred();
    const t = setup("standard", () => d.promise);
    await t.control.start();
    const strong = t.control.set("strong");
    await t.control.set("standard");
    d.reject(new Error("x"));
    await strong;
    expect(t.calls).not.toContain("fallback");
    await t.control.set("strong");
    expect(t.calls.slice(-3)).toEqual(["fallback", "captureNs:true", "route:false"]);
  });

  it("does nothing once stopped, even if the load finishes or fails later", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const settle of ["resolve", "reject"] as const) {
      const d = deferred();
      const t = setup("standard", () => d.promise);
      await t.control.start();
      t.calls.length = 0;
      const strong = t.control.set("strong");
      t.stop();
      if (settle === "resolve") d.resolve();
      else d.reject(new Error("x"));
      await strong;
      expect(t.calls).toEqual([]);
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it("a capture swap that fails while leaving strong still routes around RNNoise, and rejects", async () => {
    const calls: string[] = [];
    const control = createNoiseControl(
      {
        load: async () => {},
        route: (on) => calls.push(`route:${on}`),
        captureNs: async (on) => {
          if (on) throw new Error("getUserMedia failed");
        },
        onFallback: () => {},
        stopped: () => false,
      },
      "strong",
    );
    await control.start();
    calls.length = 0;
    await expect(control.set("standard")).rejects.toThrow("getUserMedia failed");
    expect(calls).toEqual(["route:false"]);
    await expect(control.set("standard")).resolves.toBeUndefined();
  });
});
