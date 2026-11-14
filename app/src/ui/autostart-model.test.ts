import { describe, expect, it, vi } from "vitest";
import type { AutostartNative, AutostartStatus } from "../lib/autostart";
import { createAutostart } from "./autostart-model";

function native(over: Partial<AutostartNative> = {}): AutostartNative {
  return {
    status: vi.fn(async (): Promise<AutostartStatus> => ({ available: true, on: true })),
    set: vi.fn(async (on: boolean): Promise<AutostartStatus> => ({ available: true, on })),
    ...over,
  };
}

describe("createAutostart", () => {
  it("starts loading, then shows what the registry holds", async () => {
    const store = createAutostart(native());
    expect(store.view()).toEqual({ kind: "loading" });
    await store.load();
    expect(store.view()).toEqual({ kind: "ready", on: true, busy: false, failed: null });
  });

  it("is unavailable outside an installed Nightjar", async () => {
    const store = createAutostart(native({ status: async () => ({ available: false, on: false }) }));
    await store.load();
    expect(store.view()).toEqual({ kind: "unavailable" });
  });

  it("a status that fails says the read failed (no change claimed), off, and lets the user try", async () => {
    const store = createAutostart(native({ status: () => Promise.reject("failed") }));
    await store.load();
    expect(store.view()).toEqual({ kind: "ready", on: false, busy: false, failed: "read" });
  });

  it("toggle is busy, then shows the state read back", async () => {
    const n = native();
    const store = createAutostart(n);
    await store.load();
    const seen: unknown[] = [];
    store.subscribe(() => seen.push(store.view()));
    await store.toggle();
    expect(n.set).toHaveBeenCalledWith(false);
    expect(seen).toEqual([
      { kind: "ready", on: true, busy: true, failed: null },
      { kind: "ready", on: false, busy: false, failed: null },
    ]);
  });

  it("a failed set says so and shows the registry again", async () => {
    const status = vi.fn(async (): Promise<AutostartStatus> => ({ available: true, on: true }));
    const store = createAutostart(native({ status, set: () => Promise.reject("failed") }));
    await store.load();
    await store.toggle();
    expect(status).toHaveBeenCalledTimes(2);
    expect(store.view()).toEqual({ kind: "ready", on: true, busy: false, failed: "change" });
  });

  it("a failed set whose re-read fails too keeps the previous state", async () => {
    let reads = 0;
    const store = createAutostart(
      native({
        status: async () => {
          reads++;
          if (reads > 1) throw new Error("read failed");
          return { available: true, on: false };
        },
        set: () => Promise.reject("failed"),
      }),
    );
    await store.load();
    await store.toggle();
    expect(store.view()).toEqual({ kind: "ready", on: false, busy: false, failed: "change" });
  });

  it("a toggle while busy, loading or unavailable is ignored", async () => {
    let finish: (s: AutostartStatus) => void = () => {};
    const set = vi.fn(() => new Promise<AutostartStatus>((r) => (finish = r)));
    const store = createAutostart(native({ set }));
    await store.toggle(); // still loading
    expect(set).not.toHaveBeenCalled();
    await store.load();
    const first = store.toggle();
    await store.toggle(); // busy
    expect(set).toHaveBeenCalledTimes(1);
    finish({ available: true, on: false });
    await first;
    expect(store.view()).toEqual({ kind: "ready", on: false, busy: false, failed: null });

    const off = createAutostart(native({ status: async () => ({ available: false, on: false }), set }));
    await off.load();
    await off.toggle();
    expect(set).toHaveBeenCalledTimes(1);
  });

  it("a later success clears the failure", async () => {
    let fail = true;
    const store = createAutostart(
      native({
        set: async (on) => {
          if (fail) throw new Error("failed");
          return { available: true, on };
        },
      }),
    );
    await store.load();
    await store.toggle();
    expect(store.view()).toMatchObject({ failed: "change" });
    fail = false;
    await store.toggle();
    expect(store.view()).toEqual({ kind: "ready", on: false, busy: false, failed: null });
  });

  it("unsubscribe stops the calls", async () => {
    const store = createAutostart(native());
    const fn = vi.fn();
    const off = store.subscribe(fn);
    off();
    await store.load();
    expect(fn).not.toHaveBeenCalled();
  });
});
