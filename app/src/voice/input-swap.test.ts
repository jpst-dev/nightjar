import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createEndedRecovery,
  createInputSwapper,
  OPEN_TIMEOUT_MS,
  openWithTimeout,
  RECOVERY_MIN_INTERVAL_MS,
  swapInput,
  watchEnded,
  type CaptureSettings,
} from "./input-swap";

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

/** A capture track: an EventTarget with a readyState, like MediaStreamTrack. */
function fakeTrack() {
  const t = new EventTarget() as EventTarget & { readyState: "live" | "ended" };
  t.readyState = "live";
  return Object.assign(t, {
    end() {
      t.readyState = "ended";
      t.dispatchEvent(new Event("ended"));
    },
  });
}

describe("watchEnded", () => {
  it("calls_back_once_when_the_track_ends", () => {
    const track = fakeTrack();
    const onEnded = vi.fn();
    watchEnded(track, onEnded);
    track.end();
    track.end();
    expect(onEnded).toHaveBeenCalledTimes(1);
  });

  it("does_nothing_after_unwatch_which_is_what_a_swap_or_stop_does", () => {
    const track = fakeTrack();
    const onEnded = vi.fn();
    const unwatch = watchEnded(track, onEnded);
    unwatch();
    track.end();
    expect(onEnded).not.toHaveBeenCalled();
  });
});

type Cap = Fake & { dev: string | null };

describe("createEndedRecovery", () => {
  function harness(opts: { failOpen?: boolean; stopped?: boolean } = {}) {
    const log: string[] = [];
    const open = new Set<string>(); // captures currently open
    const gates = new Map<string, () => void>();
    const hold = new Set<string>(); // device names whose open waits for gates.get(name)()
    let now = 1_000;
    const stopped = opts.stopped ?? false;
    const dead: Cap = { name: "A", dev: "dev-a" };
    let current: Cap | null = dead;
    open.add("A");
    let settings: CaptureSettings = base;
    const nameOf = (id: string | null) => (id === null ? "default" : id === "dev-b" ? "B" : "A");
    const swap = createInputSwapper<Cap>({
      current: () => current,
      settings: () => settings,
      stopped: () => stopped,
      open: async (s) => {
        const name = nameOf(s.inputDeviceId);
        log.push(`open:${name}`);
        if (hold.has(name)) await new Promise<void>((r) => gates.set(name, r));
        else await Promise.resolve();
        if (opts.failOpen) throw new Error("no default mic");
        open.add(name);
        return { name, dev: s.inputDeviceId };
      },
      close: (c) => {
        log.push(`close:${c.name}`);
        open.delete(c.name);
        if (current === c) current = null;
      },
      attach: (c, s) => {
        log.push(`attach:${c.name}`);
        current = c;
        settings = s;
      },
    });
    const onFallback = vi.fn();
    const onError = vi.fn();
    const recover = createEndedRecovery<Cap>({
      stopped: () => stopped,
      isCurrent: (c) => current === c,
      settings: () => settings,
      swapper: swap,
      now: () => now,
      onFallback,
      onError,
    });
    return {
      log,
      open,
      hold,
      gates,
      swap,
      recover,
      onFallback,
      onError,
      dead,
      advance: (ms: number) => (now += ms),
      device: () => current?.dev,
      settings: () => settings,
      opens: (name: string) => log.filter((l) => l === `open:${name}`).length,
      /** Makes `c` the attached capture (as if the user had picked it). */
      attached: (c: Cap) => {
        current = c;
        settings = { ...base, inputDeviceId: c.dev };
      },
    };
  }

  it("ended_active_track_reopens_once_on_the_default_device_keeping_processing", async () => {
    const t = harness();
    await t.recover(t.dead);
    expect(t.log).toEqual(["open:default", "attach:default", "close:A"]);
    expect(t.settings()).toEqual({ ...base, inputDeviceId: null });
    expect(t.onFallback).toHaveBeenCalledTimes(1);
    expect(t.onFallback).toHaveBeenCalledWith({ ...base, inputDeviceId: null });
    expect(t.onError).not.toHaveBeenCalled();
  });

  it("reopen_failure_reports_the_error_and_no_fallback", async () => {
    const t = harness({ failOpen: true });
    await t.recover(t.dead);
    expect(t.onError).toHaveBeenCalledTimes(1);
    expect(t.onFallback).not.toHaveBeenCalled();
  });

  it("after_stop_nothing_happens", async () => {
    const t = harness({ stopped: true });
    await t.recover(t.dead);
    expect(t.log).toEqual([]);
    expect(t.onFallback).not.toHaveBeenCalled();
    expect(t.onError).not.toHaveBeenCalled();
  });

  it("recovery_and_swap_are_serialized", async () => {
    const t = harness();
    t.hold.add("B");
    // The user switches A -> B; while B opens, A ends.
    const userSwap = t.swap({ ...base, inputDeviceId: "dev-b" });
    for (let k = 0; k < 5; k++) await Promise.resolve();
    const recovery = t.recover(t.dead);
    t.gates.get("B")?.();
    await userSwap;
    await recovery;
    expect(t.device()).toBe("dev-b");
    expect([...t.open]).toEqual(["B"]); // one capture open
    expect(t.opens("default")).toBe(0);
    expect(t.onFallback).not.toHaveBeenCalled();
    expect(t.onError).not.toHaveBeenCalled();
  });

  it("a_swap_queued_after_the_ended_is_not_overwritten_by_the_recovery", async () => {
    const t = harness();
    const recovery = t.recover(t.dead);
    const userSwap = t.swap({ ...base, inputDeviceId: "dev-b" }); // newer: drops the recovery
    await Promise.all([recovery, userSwap]);
    expect(t.device()).toBe("dev-b");
    expect([...t.open]).toEqual(["B"]);
    expect(t.opens("default")).toBe(0);
  });

  it("recovery_rate_limited", async () => {
    const t = harness();
    const d1: Cap = { name: "D1", dev: null };
    t.attached(d1);
    await t.recover(d1); // default ended: reopened
    expect(t.opens("default")).toBe(1);
    const d2: Cap = { name: "D2", dev: null };
    t.attached(d2);
    t.advance(4_999);
    await t.recover(d2); // the same device again within 5 s: not reopened
    expect(t.opens("default")).toBe(1);
    expect(t.onError).toHaveBeenCalledTimes(1);
    t.advance(1);
    await t.recover(d2); // 5 s after the first one
    expect(t.opens("default")).toBe(2);
  });

  it("a_chosen_device_that_dies_again_within_5_s_still_falls_back_to_the_default", async () => {
    const t = harness();
    await t.recover(t.dead); // the headset (A) died: default
    const back: Cap = { name: "A2", dev: "dev-a" };
    t.attached(back); // it came back
    t.advance(1_000);
    await t.recover(back); // and died again within 5 s: the default again, never listen-only
    expect(t.opens("default")).toBe(2);
    expect(t.onFallback).toHaveBeenCalledTimes(2);
    expect(t.onError).not.toHaveBeenCalled();
  });

  it("holdMs_is_the_time_left_before_a_return_to_a_device_that_ended", async () => {
    const t = harness();
    await t.recover(t.dead);
    expect(t.recover.holdMs("dev-a")).toBe(RECOVERY_MIN_INTERVAL_MS);
    t.advance(4_000);
    expect(t.recover.holdMs("dev-a")).toBe(1_000);
    t.advance(1_000);
    expect(t.recover.holdMs("dev-a")).toBe(0);
    expect(t.recover.holdMs("dev-z")).toBe(0);
  });});

const missing = () => new DOMException("no such device", "OverconstrainedError");
const isMissing = (e: unknown) => e instanceof DOMException && e.name === "OverconstrainedError";

/** The capture runs on `start` (default: the system default; the choice "dev-a" went away); opens log the device. */
function onDefault(o: string[] | { failing?: string[]; missingIds?: string[]; hold?: string[]; start?: string } = []) {
  const opts = Array.isArray(o) ? { failing: o } : o;
  const log: string[] = [];
  const gates = new Map<string, () => void>();
  let attached: Fake | null = { name: opts.start ?? "default" };
  let settings: CaptureSettings = { ...base, inputDeviceId: opts.start ?? null };
  const deps = {
    current: () => attached,
    settings: () => settings,
    stopped: () => false,
    open: async (s: CaptureSettings): Promise<Fake> => {
      const name = s.inputDeviceId ?? "default";
      log.push(`open:${name}`);
      if (opts.hold?.includes(name)) await new Promise<void>((r) => gates.set(name, r));
      else await Promise.resolve();
      if (opts.missingIds?.includes(name)) throw missing();
      if (opts.failing?.includes(name)) throw new DOMException("busy", "NotReadableError");
      return { name };
    },
    close: (c: Fake) => {
      log.push(`close:${c.name}`);
      if (c === attached) attached = null;
    },
    attach: (c: Fake, s: CaptureSettings) => {
      log.push(`attach:${c.name}`);
      attached = c;
      settings = s;
    },
  };
  return { log, deps, gates, attached: () => attached, settings: () => settings };
}

describe("createInputSwapper.toChosen", () => {
  it("chosen_present_is_one_swap", async () => {
    const t = onDefault();
    const swap = createInputSwapper(t.deps);
    await expect(swap.toChosen(base, isMissing)).resolves.toBe("chosen");
    expect(t.log).toEqual(["open:dev-a", "attach:dev-a", "close:default"]);
  });

  it("missing_choice_moves_to_the_default_with_the_same_capture_options", async () => {
    const t = onDefault({ missingIds: ["dev-a"], start: "dev-b" });
    const swap = createInputSwapper(t.deps);
    const want = { ...base, echoCancellation: false };
    await expect(swap.toChosen(want, isMissing)).resolves.toBe("fallback");
    expect(t.log).toEqual(["open:dev-a", "open:default", "attach:default", "close:dev-b"]);
    expect(t.settings()).toEqual({ ...want, inputDeviceId: null });
  });

  it("missing_while_already_on_that_default_reopens_nothing", async () => {
    const t = onDefault({ missingIds: ["dev-a"] });
    const swap = createInputSwapper(t.deps);
    await expect(swap.toChosen(base, isMissing)).resolves.toBe("fallback");
    expect(t.log).toEqual(["open:dev-a"]);
  });

  it("another_error_or_a_null_choice_rethrows_without_a_fallback", async () => {
    const busy = onDefault({ failing: ["dev-a"] });
    await expect(createInputSwapper(busy.deps).toChosen(base, isMissing)).rejects.toMatchObject({ name: "NotReadableError" });
    expect(busy.log).toEqual(["open:dev-a"]);
    const none = onDefault({ missingIds: ["default"], start: "dev-b" });
    await expect(
      createInputSwapper(none.deps).toChosen({ ...base, inputDeviceId: null }, isMissing),
    ).rejects.toMatchObject({ name: "OverconstrainedError" });
    expect(none.log).toEqual(["open:default"]);
  });

  it("a_pick_made_while_the_choice_fails_as_missing_wins_over_the_fallback", async () => {
    const t = onDefault({ missingIds: ["dev-a"], hold: ["dev-a"], start: "dev-c" });
    const swap = createInputSwapper(t.deps);
    const chosen = swap.toChosen(base, isMissing);
    await tick();
    expect(t.log).toEqual(["open:dev-a"]);
    const pick = swap({ ...base, inputDeviceId: "dev-b" }); // the person picks B while A opens
    t.gates.get("dev-a")?.(); // A turns out missing
    await expect(chosen).resolves.toBe("skipped");
    await pick;
    expect(t.log).toEqual(["open:dev-a", "open:dev-b", "attach:dev-b", "close:dev-c"]);
    expect(t.attached()).toEqual({ name: "dev-b" });
  });
});

describe("return to the chosen input (weak swap)", () => {
  const offChoice = (t: ReturnType<typeof onDefault>) => () => t.settings().inputDeviceId !== "dev-a";

  it("opens_the_headset_then_attaches_it_then_closes_the_default", async () => {
    const t = onDefault();
    const swap = createInputSwapper(t.deps);
    await expect(swap.weak(base, offChoice(t))).resolves.toBe(true);
    expect(t.log).toEqual(["open:dev-a", "attach:dev-a", "close:default"]);
    expect(t.settings()).toEqual(base);
  });

  it("a_user_swap_queued_meanwhile_drops_it", async () => {
    const t = onDefault();
    const swap = createInputSwapper(t.deps);
    const back = swap.weak(base, offChoice(t));
    const user = swap({ ...base, inputDeviceId: "dev-b" });
    await expect(back).resolves.toBe(false);
    await user;
    expect(t.log).toEqual(["open:dev-b", "attach:dev-b", "close:default"]);
  });

  it("already_back_when_its_turn_comes_does_nothing", async () => {
    const t = onDefault();
    const swap = createInputSwapper(t.deps);
    const user = swap(base); // the person picked the headset again
    const back = swap.weak(base, offChoice(t));
    await user;
    await expect(back).resolves.toBe(false);
    expect(t.log.filter((l) => l.startsWith("open"))).toEqual(["open:dev-a"]);
  });

  it("a_failed_open_leaves_the_default_attached", async () => {
    const t = onDefault(["dev-a"]);
    const swap = createInputSwapper(t.deps);
    await expect(swap.weak(base, offChoice(t))).rejects.toMatchObject({ name: "NotReadableError" });
    expect(t.log).toEqual(["open:dev-a"]);
    expect(t.attached()).toEqual({ name: "default" });
  });
});
