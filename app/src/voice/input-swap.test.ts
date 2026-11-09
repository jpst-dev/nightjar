import { afterEach, describe, expect, it, vi } from "vitest";
import { createInputSwapper, OPEN_TIMEOUT_MS, openWithTimeout, swapInput, type CaptureSettings } from "./input-swap";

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

/** Fake whose open() calls stay pending until released; tracks open streams. */
function gated(failing: number[] = []) {
  const log: string[] = [];
  const gates: Array<() => void> = [];
  let opens = 0;
  let live = 0;
  let maxLive = 0;
  let stopped = false;
  let attached: Fake | null = { name: "old" };
  live = 1;
  let settings = base;
  const deps = {
    current: () => attached,
    settings: () => settings,
    stopped: () => stopped,
    open: async (_s: CaptureSettings): Promise<Fake> => {
      const n = ++opens;
      log.push(`open#${n}`);
      await new Promise<void>((r) => gates.push(r));
      if (failing.includes(n)) throw new Error(`open#${n} failed`);
      live++;
      maxLive = Math.max(maxLive, live);
      return { name: `fresh#${n}` };
    },
    close: (c: Fake) => {
      log.push(`close:${c.name}`);
      live--;
      if (c === attached) attached = null;
    },
    attach: (c: Fake, s: CaptureSettings) => {
      log.push(`attach:${c.name}`);
      attached = c;
      settings = s;
    },
  };
  const release = async (i: number) => {
    gates[i]();
    for (let k = 0; k < 10; k++) await Promise.resolve();
  };
  return { log, deps, release, stop: () => (stopped = true), maxLive: () => maxLive, attached: () => attached };
}
const tick = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe("createInputSwapper", () => {
  it("quick_same_device_toggles_never_overlap_captures", async () => {
    const t = gated();
    const swap = createInputSwapper(t.deps);
    const p1 = swap({ ...base, noiseSuppression: false });
    await tick();
    const p2 = swap({ ...base, noiseSuppression: true });
    await tick();
    expect(t.log).toEqual(["close:old", "open#1"]); // second waits for the first
    await t.release(0); // first resolves but is superseded: fresh closed
    await tick();
    expect(t.log).toEqual(["close:old", "open#1", "close:fresh#1", "open#2"]);
    await t.release(1);
    await Promise.all([p1, p2]);
    expect(t.log.at(-1)).toBe("attach:fresh#2");
    expect(t.maxLive()).toBe(1);
  });

  it("queued_call_superseded_before_its_turn_does_not_open", async () => {
    const t = gated();
    const swap = createInputSwapper(t.deps);
    const p1 = swap({ ...base, noiseSuppression: false });
    await tick();
    const p2 = swap({ ...base, autoGainControl: false });
    const p3 = swap({ ...base, echoCancellation: false });
    await t.release(0);
    await tick();
    await t.release(1);
    await Promise.all([p1, p2, p3]);
    expect(t.log.filter((l) => l.startsWith("open"))).toEqual(["open#1", "open#2"]);
  });

  it("failure_while_superseded_does_not_retry", async () => {
    const t = gated([1]);
    const swap = createInputSwapper(t.deps);
    const p1 = swap({ ...base, noiseSuppression: false });
    const e1 = p1.catch((e: unknown) => e);
    await tick();
    const p2 = swap({ ...base, autoGainControl: false });
    await t.release(0);
    expect(await e1).toBeInstanceOf(Error);
    await tick();
    await t.release(1);
    await p2;
    expect(t.log.filter((l) => l.startsWith("open"))).toEqual(["open#1", "open#2"]);
  });

  it("stop_during_retry_closes_the_retry_stream", async () => {
    const t = gated([1]);
    const swap = createInputSwapper(t.deps);
    const p = swap({ ...base, noiseSuppression: false });
    const e = p.catch((x: unknown) => x);
    await tick();
    await t.release(0); // open#1 fails, retry open#2 pending
    t.stop();
    await t.release(1);
    expect(await e).toBeInstanceOf(Error);
    expect(t.log).toEqual(["close:old", "open#1", "open#2", "close:fresh#2"]);
    expect(t.attached()).toBeNull();
  });

  it("identical_settings_with_a_capture_attached_are_a_no_op", async () => {
    const t = gated();
    const swap = createInputSwapper(t.deps);
    await swap({ ...base });
    expect(t.log).toEqual([]);
    expect(t.attached()).toEqual({ name: "old" });
  });

  it("identical_is_judged_against_the_settings_attached_when_it_runs", async () => {
    const t = gated();
    const swap = createInputSwapper(t.deps);
    const p1 = swap({ ...base, noiseSuppression: false });
    await tick();
    await t.release(0);
    await p1;
    await swap({ ...base, noiseSuppression: false }); // same as what p1 attached
    expect(t.log.filter((l) => l.startsWith("open"))).toEqual(["open#1"]);
    const p3 = swap({ ...base }); // differs from the attached settings now
    await tick();
    await t.release(1);
    await p3;
    expect(t.log.filter((l) => l.startsWith("open"))).toEqual(["open#1", "open#2"]);
  });

  it("identical_settings_without_a_capture_still_reopen", async () => {
    const t = gated();
    t.deps.close(t.attached()!);
    const swap = createInputSwapper(t.deps);
    const p = swap({ ...base });
    await tick();
    await t.release(0);
    await p;
    expect(t.log).toEqual(["close:old", "open#1", "attach:fresh#1"]);
  });

  it("set_input_after_stop_does_not_open", async () => {
    const t = gated();
    const swap = createInputSwapper(t.deps);
    t.stop();
    await swap({ ...base, noiseSuppression: false });
    expect(t.log).toEqual([]);
  });

  it("stop_releases_calls_queued_behind_a_hung_open", async () => {
    const t = gated();
    const swap = createInputSwapper(t.deps);
    void swap({ ...base, noiseSuppression: false }).catch(() => {});
    await tick();
    expect(t.log).toEqual(["close:old", "open#1"]); // open#1 never settles
    let done = false;
    const p2 = swap({ ...base, autoGainControl: false }).then(() => (done = true));
    await tick();
    expect(done).toBe(false);
    t.stop();
    swap.stop();
    await tick();
    expect(done).toBe(true);
    await p2;
    expect(t.log.filter((l) => l.startsWith("open"))).toEqual(["open#1"]);
  });
});

describe("openWithTimeout", () => {
  afterEach(() => vi.useRealTimers());

  it("is_ten_seconds", () => {
    expect(OPEN_TIMEOUT_MS).toBe(10_000);
  });

  it("resolves_with_a_capture_that_arrives_in_time", async () => {
    vi.useFakeTimers();
    const close = vi.fn();
    const p = openWithTimeout(Promise.resolve("cap"), 10_000, close);
    await expect(p).resolves.toBe("cap");
    vi.advanceTimersByTime(20_000);
    expect(close).not.toHaveBeenCalled();
  });

  it("rejects_a_hung_open_and_closes_it_if_it_arrives_later", async () => {
    vi.useFakeTimers();
    let resolveLate!: (v: string) => void;
    const late = new Promise<string>((r) => (resolveLate = r));
    const close = vi.fn();
    const p = openWithTimeout(late, 10_000, close);
    const e = p.catch((x: unknown) => x);
    vi.advanceTimersByTime(9_999);
    await Promise.resolve();
    expect(close).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    const err = await e;
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe("TimeoutError");
    resolveLate("cap");
    await Promise.resolve();
    await Promise.resolve();
    expect(close).toHaveBeenCalledWith("cap");
  });

  it("passes_an_open_failure_through", async () => {
    const p = openWithTimeout(Promise.reject(new Error("denied")), 10_000, vi.fn());
    await expect(p).rejects.toThrow("denied");
  });
});
