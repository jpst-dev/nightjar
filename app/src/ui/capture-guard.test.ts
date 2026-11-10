import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCaptureGuard, GUARD_AFTER_MS, GUARD_MAX_MS } from "./capture-guard";

describe("createCaptureGuard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ends once the capture answered and its keys are up", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.key("keydown", "Space");
    guard.settle();
    vi.advanceTimersByTime(GUARD_AFTER_MS * 2);
    expect(done).not.toHaveBeenCalled();
    guard.key("keyup", "Space");
    vi.advanceTimersByTime(GUARD_AFTER_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("does not end while the capture still waits", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.key("keydown", "KeyV");
    guard.key("keyup", "KeyV");
    vi.advanceTimersByTime(GUARD_MAX_MS * 2);
    expect(done).not.toHaveBeenCalled();
  });

  it("forgets held keys when the window loses focus (their key-up goes elsewhere)", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    // Alt+Tab: the keydowns reach the page, the key-ups the other window.
    guard.key("keydown", "AltLeft");
    guard.key("keydown", "Tab");
    guard.blur();
    guard.settle();
    vi.advanceTimersByTime(GUARD_AFTER_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("a blur after the answer also ends it", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.key("keydown", "AltLeft");
    guard.settle();
    vi.advanceTimersByTime(GUARD_AFTER_MS);
    expect(done).not.toHaveBeenCalled();
    guard.blur();
    vi.advanceTimersByTime(GUARD_AFTER_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("ends at the latest GUARD_MAX_MS after the answer, whatever is held", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.key("keydown", "ShiftLeft");
    guard.settle();
    vi.advanceTimersByTime(GUARD_MAX_MS - 1);
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(done).toHaveBeenCalledTimes(1);
    // Once only.
    guard.key("keyup", "ShiftLeft");
    vi.advanceTimersByTime(GUARD_MAX_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("a disposed guard never ends", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.settle();
    guard.dispose();
    vi.advanceTimersByTime(GUARD_MAX_MS * 2);
    expect(done).not.toHaveBeenCalled();
  });
});
