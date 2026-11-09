import { describe, expect, it } from "vitest";
import { swapInput, type CaptureSettings } from "./input-swap";

const base: CaptureSettings = {
  inputDeviceId: "dev-a",
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

type Fake = { name: string };

function setup(opts: { failOpen?: (s: CaptureSettings, n: number) => boolean } = {}) {
  const log: string[] = [];
  let opens = 0;
  const old: Fake = { name: "old" };
  let current: Fake | null = old;
  let superseded = false;
  const deps = {
    current: () => current,
    open: async (s: CaptureSettings): Promise<Fake> => {
      const n = ++opens;
      log.push(`open#${n}`);
      await Promise.resolve();
      if (opts.failOpen?.(s, n)) throw new Error(`open#${n} failed`);
      return { name: `fresh#${n}` };
    },
    close: (c: Fake) => {
      log.push(`close:${c.name}`);
      if (c === current) current = null;
    },
    attach: (c: Fake) => {
      log.push(`attach:${c.name}`);
      current = c;
    },
    superseded: () => superseded,
  };
  return { log, deps, old, setSuperseded: (v: boolean) => (superseded = v) };
}

describe("swapInput", () => {
  it.each([
    ["noiseSuppression", { noiseSuppression: false }],
    ["autoGainControl", { autoGainControl: false }],
    ["echoCancellation", { echoCancellation: false }],
  ])("same_device_%s_changed_closes_old_before_opening", async (_n, change) => {
    const t = setup();
    await swapInput(t.deps, base, { ...base, ...change });
    expect(t.log).toEqual(["close:old", "open#1", "attach:fresh#1"]);
  });

  it("device_changed_opens_new_before_closing_old", async () => {
    const t = setup();
    await swapInput(t.deps, base, { ...base, inputDeviceId: "dev-b" });
    expect(t.log).toEqual(["open#1", "attach:fresh#1", "close:old"]);
  });

  it("device_changed_to_default_counts_as_changed", async () => {
    const t = setup();
    await swapInput(t.deps, base, { ...base, inputDeviceId: null });
    expect(t.log[0]).toBe("open#1");
  });

  it("device_changed_open_failure_keeps_old_and_rejects", async () => {
    const t = setup({ failOpen: () => true });
    await expect(swapInput(t.deps, base, { ...base, inputDeviceId: "dev-b" })).rejects.toThrow("open#1 failed");
    expect(t.log).toEqual(["open#1"]);
    expect(t.deps.current()).toBe(t.old);
  });

  it("close_first_open_failure_retries_with_previous_settings_and_rejects_with_original", async () => {
    const seen: CaptureSettings[] = [];
    const t = setup({
      failOpen: (s, n) => {
        seen.push(s);
        return n === 1;
      },
    });
    const next = { ...base, noiseSuppression: false };
    await expect(swapInput(t.deps, base, next)).rejects.toThrow("open#1 failed");
    expect(t.log).toEqual(["close:old", "open#1", "open#2", "attach:fresh#2"]);
    expect(seen).toEqual([next, base]);
  });

  it("close_first_both_fail_rejects_with_original_and_attaches_nothing", async () => {
    const t = setup({ failOpen: () => true });
    await expect(swapInput(t.deps, base, { ...base, noiseSuppression: false })).rejects.toThrow("open#1 failed");
    expect(t.log).toEqual(["close:old", "open#1", "open#2"]);
    expect(t.deps.current()).toBeNull();
  });

  it("superseded_while_pending_closes_the_fresh_stream", async () => {
    const t = setup();
    const p = swapInput(t.deps, base, { ...base, inputDeviceId: "dev-b" });
    t.setSuperseded(true);
    await p;
    expect(t.log).toEqual(["open#1", "close:fresh#1"]);
    expect(t.deps.current()).toBe(t.old);
  });

  it("superseded_in_close_first_closes_the_fresh_stream", async () => {
    const t = setup();
    const p = swapInput(t.deps, base, { ...base, noiseSuppression: false });
    t.setSuperseded(true);
    await p;
    expect(t.log).toEqual(["close:old", "open#1", "close:fresh#1"]);
    expect(t.deps.current()).toBeNull();
  });
});
