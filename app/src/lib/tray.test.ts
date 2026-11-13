import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { quitAfterLeave, runAfterLeave, setTrayHandlers } from "./tray";

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe("quitAfterLeave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("quit leaves the call then calls quit_now", async () => {
    const order: string[] = [];
    let finishLeave: () => void = () => {};
    const leave = vi.fn(
      () =>
        new Promise<void>((r) => {
          order.push("leave");
          finishLeave = () => {
            order.push("left");
            r();
          };
        }),
    );
    const quitNow = vi.fn(async () => {
      order.push("quit_now");
    });
    const done = quitAfterLeave({ leave, quitNow });
    await flush();
    expect(leave).toHaveBeenCalledTimes(1);
    expect(quitNow).not.toHaveBeenCalled();
    finishLeave();
    await done;
    expect(order).toEqual(["leave", "left", "quit_now"]);
  });

  it("quit calls quit_now after 2000 ms if leave hangs", async () => {
    const quitNow = vi.fn(async () => {});
    void quitAfterLeave({ leave: () => new Promise<void>(() => {}), quitNow });
    await vi.advanceTimersByTimeAsync(1999);
    expect(quitNow).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(quitNow).toHaveBeenCalledTimes(1);
  });

  it("a failed leave still quits at once", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const quitNow = vi.fn(async () => {});
    await quitAfterLeave({ leave: () => Promise.reject(new Error("boom")), quitNow });
    expect(quitNow).toHaveBeenCalledTimes(1);
  });

  it("a leave that throws synchronously still quits", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const quitNow = vi.fn(async () => {});
    await quitAfterLeave({
      leave: () => {
        throw new Error("boom");
      },
      quitNow,
    });
    expect(quitNow).toHaveBeenCalledTimes(1);
  });
});

describe("runAfterLeave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runAfterLeave runs fn after the leave, and after 2000 ms when the leave hangs", async () => {
    const order: string[] = [];
    let finishLeave: () => void = () => {};
    const clear = setTrayHandlers({
      leave: () =>
        new Promise<void>((r) => {
          order.push("leave");
          finishLeave = () => {
            order.push("left");
            r();
          };
        }),
      toggleMute: () => {},
    });
    const done = runAfterLeave(async () => {
      order.push("fn");
    });
    await flush();
    expect(order).toEqual(["leave"]);
    finishLeave();
    await done;
    expect(order).toEqual(["leave", "left", "fn"]);
    clear();

    const fn = vi.fn(async () => {});
    const clearHang = setTrayHandlers({ leave: () => new Promise<void>(() => {}), toggleMute: () => {} });
    void runAfterLeave(fn);
    await vi.advanceTimersByTimeAsync(1999);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
    clearHang();

    // Without a call screen there is nothing to leave: fn runs at once.
    const alone = vi.fn(async () => {});
    await runAfterLeave(alone);
    expect(alone).toHaveBeenCalledTimes(1);
  });
});
