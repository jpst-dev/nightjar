import { describe, expect, it } from "vitest";
import { nextStallAction, StallDetector, type StallSample } from "./watchdog";

/** Samples every 2 s from `t0`: source +`src` and encoded +`enc` per sample. */
function run(d: StallDetector, n: number, o: { t0?: number; src: number; enc: number; active?: boolean; s0?: number; e0?: number }) {
  const out: ("ok" | "stall")[] = [];
  for (let i = 0; i < n; i++) {
    const s: StallSample = {
      t: (o.t0 ?? 0) + i * 2000,
      sourceFrames: (o.s0 ?? 100) + i * o.src,
      framesEncoded: (o.e0 ?? 100) + i * o.enc,
      active: o.active ?? true,
    };
    out.push(d.push(s));
  }
  return out;
}

describe("StallDetector", () => {
  it("encoder_flat_with_source_moving_is_stall", () => {
    const r = run(new StallDetector(0), 5, { src: 10, enc: 0 });
    expect(r.slice(0, 4)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(r[4]).toBe("stall");
  });
  it("still_source_never_stalls", () => {
    expect(run(new StallDetector(0), 20, { src: 0, enc: 0 })).not.toContain("stall");
  });
  it("no_subscriber_never_stalls", () => {
    expect(run(new StallDetector(0), 20, { src: 10, enc: 0, active: false })).not.toContain("stall");
  });
  it("slow_source_below_threshold_is_not_stall", () => {
    // +14 across the 8 s window (4 intervals): 14 total, not 15.
    const d = new StallDetector(0);
    const src = [100, 104, 108, 111, 114];
    const r = src.map((f, i) => d.push({ t: i * 2000, sourceFrames: f, framesEncoded: 5, active: true }));
    expect(r).not.toContain("stall");
  });
  it("grace_after_reset", () => {
    const d = new StallDetector(0);
    run(d, 3, { src: 10, enc: 5 });
    d.reset();
    const r = run(d, 5, { t0: 10_000, src: 10, enc: 0 });
    expect(r.slice(0, 4)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(r[4]).toBe("stall");
  });
  it("grace_10s_after_start", () => {
    const d = new StallDetector();
    expect(run(d, 5, { src: 10, enc: 0 })).not.toContain("stall"); // t = 0..8 s
    const d2 = new StallDetector();
    const early = [0, 2000, 4000, 6000, 8000, 9900].map((t, i) =>
      d2.push({ t, sourceFrames: 100 + i * 10, framesEncoded: 100, active: true }),
    );
    expect(early).not.toContain("stall");
    const late = run(d2, 5, { t0: 10_000, s0: 200, src: 10, enc: 0, e0: 100 });
    expect(late[4]).toBe("stall");
  });
  it("counter_drop_resets_history", () => {
    const d = new StallDetector(0);
    run(d, 4, { src: 10, enc: 0 });
    expect(d.push({ t: 8000, sourceFrames: 0, framesEncoded: 0, active: true })).toBe("ok");
    const r = run(d, 3, { t0: 10_000, s0: 10, e0: 0, src: 10, enc: 0 });
    expect(r).not.toContain("stall");
  });
  it("fires_once_until_reset", () => {
    const d = new StallDetector(0);
    const r = run(d, 9, { src: 10, enc: 0 });
    expect(r.filter((x) => x === "stall")).toHaveLength(1);
    d.reset();
    expect(run(d, 5, { t0: 20_000, src: 10, enc: 0 })[4]).toBe("stall");
  });
  it("second_stall_stops", () => {
    expect(nextStallAction(0)).toBe("switch-codec");
    expect(nextStallAction(1)).toBe("stop");
  });
});
