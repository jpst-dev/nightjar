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

  it("past GUARD_MAX_MS it ends on the next key-up, while the chosen key is still held", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    // Enter chosen and held: its auto-repeat must not press the focused button.
    guard.key("keydown", "Enter");
    guard.settle();
    for (let t = 0; t < GUARD_MAX_MS * 3; t += 50) {
      guard.key("keydown", "Enter");
      vi.advanceTimersByTime(50);
    }
    expect(done).not.toHaveBeenCalled();
    guard.key("keyup", "Enter");
    expect(done).toHaveBeenCalledTimes(1);
    // Once only.
    guard.key("keydown", "Enter");
    guard.key("keyup", "Enter");
    vi.advanceTimersByTime(GUARD_MAX_MS);
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("past GUARD_MAX_MS any key-up ends it, even one the page never saw go down", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.key("keydown", "ShiftLeft");
    guard.key("keydown", "KeyX");
    guard.settle();
    vi.advanceTimersByTime(GUARD_MAX_MS);
    expect(done).not.toHaveBeenCalled();
    guard.key("keyup", "ControlLeft");
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("past GUARD_MAX_MS a blur still ends it", () => {
    const done = vi.fn();
    const guard = createCaptureGuard(done);
    guard.key("keydown", "Enter");
    guard.settle();
    vi.advanceTimersByTime(GUARD_MAX_MS);
    guard.blur();
    vi.advanceTimersByTime(GUARD_AFTER_MS);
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
