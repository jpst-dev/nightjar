import { describe, expect, it, vi } from "vitest";
import {
  autoInstallAllowed,
  CHECK_LIMIT_MS,
  DOWNLOAD_LIMIT_MS,
  runLaunch,
  type LaunchDeps,
  type LaunchPhase,
} from "./launch";
import type { Tried } from "./tried";

const H = 3_600_000;
const NOW = 1_000_000_000_000;

describe("autoInstallAllowed", () => {
  it("never tried → true", () => {
    expect(autoInstallAllowed("0.3.0", null, NOW)).toBe(true);
  });
  it("another version tried → true", () => {
    expect(autoInstallAllowed("0.3.0", { version: "0.2.9", at: NOW - 1 }, NOW)).toBe(true);
  });
  it("same version tried 23 h 59 min ago → false", () => {
    expect(autoInstallAllowed("0.3.0", { version: "0.3.0", at: NOW - (24 * H - 60_000) }, NOW)).toBe(false);
  });
  it("same version tried 24 h ago → true", () => {
    expect(autoInstallAllowed("0.3.0", { version: "0.3.0", at: NOW - 24 * H }, NOW)).toBe(true);
  });
  it("an attempt dated in the future still counts as tried", () => {
    expect(autoInstallAllowed("0.3.0", { version: "0.3.0", at: NOW + 1 }, NOW)).toBe(false);
  });
});

type Timer = { ms: number; fire: () => void };

function setup(over: Partial<LaunchDeps> = {}, tried: Tried | null = null) {
  const calls: string[] = [];
  const phases: LaunchPhase[] = [];
  const saved: Tried[] = [];
  const timers: Timer[] = [];
  const deps: LaunchDeps = {
    status: async () => ({ enabled: true, version: "0.2.0" }),
    check: async () => {
      calls.push("check");
      return "0.3.0";
    },
    download: async () => {
      calls.push("download");
      return "0.3.0";
    },
    install: () => {
      calls.push("install");
      return new Promise<void>(() => {}); // the process ends: never settles
    },
    loadTried: () => tried,
    saveTried: (t) => {
      calls.push("saveTried");
      saved.push(t);
    },
    now: () => NOW,
    onPhase: (p) => phases.push(p),
    sleep: (ms) => new Promise<void>((resolve) => timers.push({ ms, fire: resolve })),
    ...over,
  };
  return { deps, calls, phases, saved, timers };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("runLaunch", () => {
  it("disabled goes on at once", async () => {
    const t = setup({ status: async () => ({ enabled: false, version: "0.2.0" }) });
    const r = await runLaunch(t.deps);
    expect(r).toEqual({ enabled: false, version: "0.2.0", offer: null, limitHit: false });
    expect(t.calls).toEqual([]);
    expect(t.phases).toEqual([]);
  });

  it("a failing status goes on disabled", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const t = setup({ status: () => Promise.reject(new Error("no command")) });
    const r = await runLaunch(t.deps);
    expect(r).toEqual({ enabled: false, version: "", offer: null, limitHit: false });
    expect(warn).toHaveBeenCalledWith("update: status failed", expect.any(Error));
    warn.mockRestore();
    expect(t.calls).toEqual([]);
    expect(t.phases).toEqual([]);
  });

  it("no update goes on", async () => {
    const t = setup({
      check: async () => {
        t.calls.push("check");
        return null;
      },
    });
    const r = await runLaunch(t.deps);
    expect(r).toEqual({ enabled: true, version: "0.2.0", offer: null, limitHit: false });
    expect(t.phases).toEqual([{ kind: "checking" }]);
    expect(t.calls).toEqual(["check"]);
  });

  it("an update installs", async () => {
    const t = setup();
    void runLaunch(t.deps);
    await tick();
    expect(t.calls).toEqual(["check", "download", "saveTried", "install"]);
    expect(t.phases).toEqual([{ kind: "checking" }, { kind: "updating", version: "0.3.0" }]);
    expect(t.saved).toEqual([{ version: "0.3.0", at: NOW }]);
  });

  it("the same version already tried goes straight in with an offer", async () => {
    const t = setup({}, { version: "0.3.0", at: NOW - H });
    const r = await runLaunch(t.deps);
    expect(r.offer).toEqual({ version: "0.3.0", tried: true });
    expect(t.calls).toEqual(["check"]);
  });

  it("a failed check goes on", async () => {
    const t = setup({ check: () => Promise.reject("check_failed") });
    const r = await runLaunch(t.deps);
    expect(r).toEqual({ enabled: true, version: "0.2.0", offer: null, limitHit: false });
    expect(t.calls).toEqual([]);
  });

  it("a failed download goes on with nothing saved", async () => {
    const t = setup({ download: () => Promise.reject("download_failed") });
    const r = await runLaunch(t.deps);
    expect(r.offer).toBeNull();
    expect(t.saved).toEqual([]);
    expect(t.calls).not.toContain("install");
  });

  it("an install that comes back goes on with a tried offer", async () => {
    const t = setup({
      install: async () => {
        t.calls.push("install");
      },
    });
    const r = await runLaunch(t.deps);
    expect(r.offer).toEqual({ version: "0.3.0", tried: true });
    expect(t.calls).toEqual(["check", "download", "saveTried", "install"]);
  });

  it("a check slower than the limit goes on", async () => {
    const t = setup({ check: () => new Promise<string | null>(() => {}) });
    const p = runLaunch(t.deps);
    await tick();
    expect(t.timers.map((x) => x.ms)).toEqual([CHECK_LIMIT_MS]);
    t.timers[0].fire();
    expect(await p).toEqual({ enabled: true, version: "0.2.0", offer: null, limitHit: true });
  });

  it("a check that answers after the limit is ignored", async () => {
    let answer: (v: string | null) => void = () => {};
    const t = setup({
      check: () => new Promise<string | null>((r) => (answer = r)),
    });
    const p = runLaunch(t.deps);
    await tick();
    t.timers[0].fire();
    await p;
    answer("0.3.0");
    await tick();
    expect(t.calls).toEqual([]);
    expect(t.phases).toEqual([{ kind: "checking" }]);
  });

  it("a download slower than the limit goes on", async () => {
    const t = setup({ download: () => new Promise<string>(() => {}) });
    const p = runLaunch(t.deps);
    await tick();
    expect(t.timers.map((x) => x.ms)).toEqual([CHECK_LIMIT_MS, DOWNLOAD_LIMIT_MS]);
    t.timers[1].fire();
    const r = await p;
    expect(r.offer).toBeNull();
    expect(r.limitHit).toBe(true);
    expect(t.saved).toEqual([]);
    expect(t.calls).not.toContain("install");
  });

  it("a rejection is not a limit hit", async () => {
    const failed = setup({ download: () => Promise.reject("download_failed") });
    expect((await runLaunch(failed.deps)).limitHit).toBe(false);
    const cameBack = setup({ install: async () => {} });
    expect(await runLaunch(cameBack.deps)).toEqual({
      enabled: true,
      version: "0.2.0",
      offer: { version: "0.3.0", tried: true },
      limitHit: false,
    });
  });
});
