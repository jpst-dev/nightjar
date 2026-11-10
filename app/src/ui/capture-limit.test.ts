import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAPTURE_MAX_MS, limitCapture } from "./capture-limit";

/**
 * A fake `watchWindowHidden`: `set(hidden)` calls back like a window change would. It keeps
 * calling back after the unwatch, so the helper's own "ended" check is what is tested.
 */
function fakeWindow() {
  let cb: ((hidden: boolean) => void) | null = null;
  const unwatch = vi.fn();
  return {
    watch: (fn: (hidden: boolean) => void) => {
      cb = fn;
      return unwatch;
    },
    set: (hidden: boolean) => cb?.(hidden),
    unwatch,
  };
}

describe("limitCapture", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends the capture when the window gets hidden", () => {
    const win = fakeWindow();
    const expire = vi.fn();
    limitCapture(win.watch, expire);
    win.set(true);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(win.unwatch).toHaveBeenCalledTimes(1);
  });

  it("ignores the window coming back", () => {
    const win = fakeWindow();
    const expire = vi.fn();
    limitCapture(win.watch, expire);
    win.set(false);
    expect(expire).not.toHaveBeenCalled();
  });

  it("ends the capture after CAPTURE_MAX_MS of waiting", () => {
    const win = fakeWindow();
    const expire = vi.fn();
    limitCapture(win.watch, expire);
    vi.advanceTimersByTime(CAPTURE_MAX_MS - 1);
    expect(expire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(expire).toHaveBeenCalledTimes(1);
    expect(win.unwatch).toHaveBeenCalledTimes(1);
  });

  it("caps a waiting capture at 30 s", () => {
    expect(CAPTURE_MAX_MS).toBe(30_000);
  });

  it("ends it once, even when hidden and then timed out", () => {
    const win = fakeWindow();
    const expire = vi.fn();
    limitCapture(win.watch, expire);
    win.set(true);
    vi.advanceTimersByTime(CAPTURE_MAX_MS);
    expect(expire).toHaveBeenCalledTimes(1);
  });

  it("does nothing after the stop (the capture answered first)", () => {
    const win = fakeWindow();
    const expire = vi.fn();
    const stop = limitCapture(win.watch, expire);
    stop();
    expect(win.unwatch).toHaveBeenCalledTimes(1);
    win.set(true);
    vi.advanceTimersByTime(CAPTURE_MAX_MS * 2);
    expect(expire).not.toHaveBeenCalled();
    stop();
    expect(win.unwatch).toHaveBeenCalledTimes(1);
  });
});
