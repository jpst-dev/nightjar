import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUpdateController } from "./controller";
import { RECHECK_MS, type Offer, type UpdateNative } from "./launch";
import { noticeView } from "./notice";
import type { Tried } from "./tried";

const NOW = 1_000_000_000_000;

type Interval = { fn: () => void; ms: number; cleared: boolean };

function setup() {
  const calls: string[] = [];
  const saved: Tried[] = [];
  const intervals: Interval[] = [];
  // Swapped by the tests; the wrappers below record every call.
  const impl = {
    check: async (): Promise<string | null> => "0.3.0",
    download: async (): Promise<string> => "0.3.0",
    install: (): Promise<void> => new Promise<void>(() => {}), // the process ends: never settles
  };
  const native: UpdateNative = {
    status: async () => ({ enabled: true, version: "0.2.0" }),
    check: () => {
      calls.push("check");
      return impl.check();
    },
    download: () => {
      calls.push("download");
      return impl.download();
    },
    install: () => {
      calls.push("install");
      return impl.install();
    },
  };
  const c = createUpdateController({
    native,
    saveTried: (t) => {
      calls.push("saveTried");
      saved.push(t);
    },
    now: () => NOW,
    afterLeave: async (fn) => {
      calls.push("afterLeave");
      await fn();
    },
    setInterval: (fn, ms) => {
      const h: Interval = { fn, ms, cleared: false };
      intervals.push(h);
      return h;
    },
    clearInterval: (h) => {
      (h as Interval).cleared = true;
    },
  });
  const start = (offer: Offer | null = null) => c.start({ enabled: true, version: "0.2.0", offer });
  const fire = async () => {
    intervals[0].fn();
    await flush();
  };
  const view = () => noticeView(c.get().notice);
  return { c, calls, saved, intervals, impl, start, fire, view };
}

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe("update controller", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
  });

  it("start with an offer shows it", () => {
    const t = setup();
    t.start({ version: "0.3.0", tried: false });
    expect(t.c.get()).toMatchObject({ enabled: true, version: "0.2.0" });
    expect(t.view()).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: false });
    expect(t.intervals.map((i) => i.ms)).toEqual([RECHECK_MS]);
    expect(t.calls).toEqual([]);
  });

  it("start disabled never sets a timer", () => {
    const t = setup();
    t.c.start({ enabled: false, version: "", offer: null });
    expect(t.intervals).toEqual([]);
    expect(t.c.get()).toMatchObject({ enabled: false, version: "" });
    expect(t.view()).toBeNull();
  });

  it("subscribers hear every change, and stop clears the timer", async () => {
    const t = setup();
    const heard = vi.fn();
    const off = t.c.subscribe(heard);
    t.start();
    await t.fire();
    expect(heard).toHaveBeenCalled();
    off();
    heard.mockClear();
    t.c.dispatch({ type: "later" });
    expect(heard).not.toHaveBeenCalled();
    t.c.stop();
    expect(t.intervals[0].cleared).toBe(true);
  });

  it("the timer checks, downloads and offers", async () => {
    const t = setup();
    t.start();
    expect(t.view()).toBeNull();
    await t.fire();
    expect(t.calls).toEqual(["check", "download"]);
    expect(t.view()).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: false });
  });

  it("a failed periodic check changes nothing", async () => {
    const t = setup();
    t.start({ version: "0.3.0", tried: false });
    const before = t.c.get();
    t.impl.check = () => Promise.reject("check_failed");
    await t.fire();
    expect(t.c.get()).toBe(before);
    expect(t.calls).toEqual(["check"]);
  });

  it("checkNow reports latest, offer and failed", async () => {
    const t = setup();
    t.start();
    t.impl.check = async () => null;
    await expect(t.c.checkNow()).resolves.toBe("latest");
    expect(t.view()).toBeNull();
    t.impl.check = () => Promise.reject("check_failed");
    await expect(t.c.checkNow()).resolves.toBe("failed");
    expect(t.view()).toBeNull();
    t.impl.check = async () => "0.3.0";
    await expect(t.c.checkNow()).resolves.toBe("offer");
    expect(t.view()).toMatchObject({ kind: "ready", text: "O Nightjar 0.3.0 está pronto." });
  });

  it("a found version whose download fails offers the download link", async () => {
    // Periodic tick: the newer version replaces the waiting offer, as tried.
    const t = setup();
    t.start({ version: "0.3.0", tried: false });
    t.impl.check = async () => "0.4.0";
    t.impl.download = () => Promise.reject("download_failed");
    await t.fire();
    expect(t.calls).toEqual(["check", "download"]);
    expect(t.view()).toEqual({ kind: "ready", text: "O Nightjar 0.4.0 está pronto.", download: true });
    // Only an install records an attempt (update.v1).
    expect(t.saved).toEqual([]);

    // checkNow: the check worked, so it is not "failed"; the notice carries the link.
    const n = setup();
    n.start();
    n.impl.download = () => Promise.reject("download_failed");
    await expect(n.c.checkNow()).resolves.toBe("download-failed");
    expect(n.view()).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: true });
    expect(n.saved).toEqual([]);
    // Its install downloads first.
    n.impl.download = async () => "0.3.0";
    n.calls.length = 0;
    n.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(n.calls).toEqual(["afterLeave", "download", "saveTried", "install"]);
  });

  it("a launch that hit a limit checks once in the background right after start", async () => {
    const t = setup();
    t.c.start({ enabled: true, version: "0.2.0", offer: null, limitHit: true });
    await flush();
    expect(t.calls).toEqual(["check", "download"]);
    expect(t.view()).toMatchObject({ kind: "ready", text: "O Nightjar 0.3.0 está pronto." });
    // Disabled: nothing.
    const d = setup();
    d.c.start({ enabled: false, version: "", offer: null, limitHit: true });
    await flush();
    expect(d.calls).toEqual([]);
  });

  it("installing shows while an install runs", async () => {
    const t = setup(); // its install never settles: the process ends
    t.start({ version: "0.3.0", tried: false });
    expect(t.c.get().installing).toBe(false);
    t.c.dispatch({ type: "install", inCall: false });
    expect(t.c.get().installing).toBe(true);
    await flush();
    expect(t.c.get().installing).toBe(true);
    // An install that comes back ends it.
    const b = setup();
    b.impl.install = async () => {};
    b.start({ version: "0.3.0", tried: false });
    b.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(b.c.get().installing).toBe(false);
  });

  it("an install that downloads a newer kept version records that version", async () => {
    // A tried 0.3.0 from the launch; the Rust side meanwhile keeps 0.4.0 (a check found it).
    const t = setup();
    t.start({ version: "0.3.0", tried: true });
    t.impl.download = async () => "0.4.0";
    t.impl.install = async () => {}; // comes back, so the notice shows again
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "download", "saveTried", "install"]);
    expect(t.saved).toEqual([{ version: "0.4.0", at: NOW }]);
    expect(t.view()).toEqual({ kind: "ready", text: "O Nightjar 0.4.0 está pronto.", download: true });
  });

  it("install leaves the call, saves the attempt, then installs", async () => {
    const t = setup();
    t.start();
    await t.fire();
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "saveTried", "install"]);
    expect(t.saved).toEqual([{ version: "0.3.0", at: NOW }]);
  });

  it("install in a call waits for Atualizar agora", async () => {
    const t = setup();
    t.start();
    await t.fire();
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: true });
    await flush();
    expect(t.calls).toEqual([]);
    expect(t.view()).toMatchObject({ kind: "confirm" });
    t.c.dispatch({ type: "confirm" });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "saveTried", "install"]);
  });

  it("a tried offer from the launch is downloaded before it installs", async () => {
    const t = setup();
    t.start({ version: "0.3.0", tried: true });
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "download", "saveTried", "install"]);

    // A failed download there ends as failed: no install, nothing recorded, the notice shows again.
    const f = setup();
    f.start({ version: "0.3.0", tried: true });
    f.impl.download = () => Promise.reject("download_failed");
    f.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(f.calls).toEqual(["afterLeave", "download"]);
    expect(f.saved).toEqual([]);
    expect(f.view()).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: true });
  });

  it("a tick that finds the same version shows the notice again after Depois, without a second download", async () => {
    const t = setup();
    t.start();
    await t.fire();
    t.c.dispatch({ type: "later" });
    expect(t.view()).toBeNull();
    t.calls.length = 0;
    await t.fire();
    expect(t.calls).toEqual(["check"]);
    expect(t.view()).toMatchObject({ kind: "ready", text: "O Nightjar 0.3.0 está pronto." });
  });

  it("a tick that finds the same version never touches a visible notice or the in-call question", async () => {
    const t = setup();
    t.start({ version: "0.3.0", tried: true });
    const shown = t.c.get();
    await t.fire();
    expect(t.c.get()).toBe(shown);
    t.c.dispatch({ type: "install", inCall: true });
    const asking = t.c.get();
    await t.fire();
    expect(t.c.get()).toBe(asking);
    expect(t.view()).toMatchObject({ kind: "confirm" });
    expect(t.calls).toEqual(["check", "check"]);
  });

  it("an install after a check that found the same version downloads first", async () => {
    // The check replaced the kept update on the Rust side, and dropped its bytes.
    const t = setup();
    t.start();
    await t.fire();
    await t.fire();
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "download", "saveTried", "install"]);
  });

  it("install runs once", async () => {
    const t = setup();
    t.start();
    await t.fire();
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: false });
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls.filter((x) => x === "install")).toEqual(["install"]);
    expect(t.calls.filter((x) => x === "afterLeave")).toEqual(["afterLeave"]);
  });

  it("no check runs while an install does", async () => {
    const t = setup();
    t.start();
    await t.fire();
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    await t.fire();
    await expect(t.c.checkNow()).resolves.toBe("offer");
    expect(t.calls).toEqual(["afterLeave", "saveTried", "install"]);
  });

  it("an install that comes back marks the offer as tried and allows another try", async () => {
    const t = setup();
    t.impl.install = async () => {}; // the install did not happen
    t.start();
    await t.fire();
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "saveTried", "install"]);
    expect(t.view()).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: true });
    // The Rust side dropped the bytes: the second try downloads again before it installs.
    t.calls.length = 0;
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["afterLeave", "download", "saveTried", "install"]);
  });

  it("a newer version replaces the waiting one", async () => {
    const t = setup();
    t.start();
    await t.fire();
    t.impl.check = async () => "0.4.0";
    t.impl.download = async () => "0.4.0";
    t.calls.length = 0;
    await t.fire();
    expect(t.calls).toEqual(["check", "download"]);
    expect(t.c.get().notice.offer).toEqual({ version: "0.4.0", tried: false });
    t.calls.length = 0;
    await t.fire();
    expect(t.calls).toEqual(["check"]);
    expect(t.c.get().notice.offer).toEqual({ version: "0.4.0", tried: false });
  });

  it("checks do not overlap", async () => {
    const t = setup();
    t.start();
    const answer = deferred<string | null>();
    t.impl.check = () => answer.promise;
    const first = t.c.checkNow();
    await t.fire();
    const second = t.c.checkNow();
    expect(t.calls).toEqual(["check"]);
    answer.resolve("0.3.0");
    await expect(first).resolves.toBe("offer");
    await expect(second).resolves.toBe("offer");
    expect(t.calls).toEqual(["check", "download"]);
  });

  it("an install waits for a check in flight", async () => {
    const t = setup();
    t.start({ version: "0.3.0", tried: true });
    const answer = deferred<string | null>();
    t.impl.check = () => answer.promise;
    void t.c.checkNow();
    t.c.dispatch({ type: "install", inCall: false });
    await flush();
    expect(t.calls).toEqual(["check", "afterLeave"]);
    answer.resolve("0.4.0");
    t.impl.download = async () => "0.4.0";
    await flush();
    // The check found and downloaded 0.4.0: that is the version installed (no second download).
    expect(t.calls).toEqual(["check", "afterLeave", "download", "saveTried", "install"]);
    expect(t.saved).toEqual([{ version: "0.4.0", at: NOW }]);
  });
});
