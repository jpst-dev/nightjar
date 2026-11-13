import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createIdleReporter, isIdle } from "./input-idle";

describe("isIdle", () => {
  it("applies the threshold, the call and unknown idle time", () => {
    expect(isIdle(599, false)).toBe(false);
    expect(isIdle(600, false)).toBe(true);
    expect(isIdle(9999, true)).toBe(false);
    expect(isIdle(null, false)).toBe(false);
  });
});

describe("createIdleReporter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = (poll: () => Promise<number | null>) => {
    const onIdle = vi.fn();
    const reporter = createIdleReporter({ poll, onIdle, intervalMs: 5000 });
    return { onIdle, reporter };
  };
  const tick = () => vi.advanceTimersByTimeAsync(5000);

  it("reports_true_once_after_the_threshold", async () => {
    const { onIdle, reporter } = setup(async () => 700);
    await tick();
    await tick();
    expect(onIdle.mock.calls).toEqual([[true]]);
    reporter.stop();
  });

  it("reports_false_on_the_next_active_poll", async () => {
    let secs = 700;
    const { onIdle, reporter } = setup(async () => secs);
    await tick();
    secs = 1;
    await tick();
    expect(onIdle.mock.calls).toEqual([[true], [false]]);
    reporter.stop();
  });

  it("setInCall_true_reports_false_at_once", async () => {
    const { onIdle, reporter } = setup(async () => 700);
    await tick();
    reporter.setInCall(true);
    expect(onIdle.mock.calls).toEqual([[true], [false]]);
    await tick();
    expect(onIdle).toHaveBeenCalledTimes(2);
    reporter.stop();
  });

  it("never_reports_when_poll_returns_null", async () => {
    const { onIdle, reporter } = setup(async () => null);
    await tick();
    await tick();
    expect(onIdle).not.toHaveBeenCalled();
    reporter.stop();
  });

  it("stop_prevents_later_reports", async () => {
    const { onIdle, reporter } = setup(async () => 700);
    reporter.stop();
    await tick();
    await tick();
    expect(onIdle).not.toHaveBeenCalled();
  });

  it("a_new_reporter_after_stop_reports_again", async () => {
    const poll = async () => 700;
    const onIdle = vi.fn();
    createIdleReporter({ poll, onIdle, intervalMs: 5000 }).stop();
    const second = createIdleReporter({ poll, onIdle, intervalMs: 5000 });
    await tick();
    expect(onIdle.mock.calls).toEqual([[true]]);
    second.stop();
  });
});
