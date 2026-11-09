import { describe, expect, it } from "vitest";
import { NoiseGate } from "./gate";
import { GateWindow } from "./gate-window";

const SR = 48000;
const Q = 128;

function run(w: GateWindow, gen: (i: number) => number, samples: number): Float32Array {
  const out = new Float32Array(samples);
  const inBuf = new Float32Array(Q);
  const outBuf = new Float32Array(Q);
  for (let pos = 0; pos < samples; pos += Q) {
    const n = Math.min(Q, samples - pos);
    const inp = inBuf.subarray(0, n);
    for (let i = 0; i < n; i++) inp[i] = gen(pos + i);
    w.process(inp, outBuf.subarray(0, n));
    out.set(outBuf.subarray(0, n), pos);
  }
  return out;
}

const loud = (i: number) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR);

describe("GateWindow", () => {
  it("windows span render quanta boundaries", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    run(w, loud, 480 * 3);
    // 1440 samples = exactly 3 windows even though 1440 is not a multiple of 128
    expect(w.levelDb).toBeCloseTo(20 * Math.log10(0.5 / Math.SQRT2), 0);
    expect(w.open).toBe(true);
  });

  it("ramps gain without steps larger than 1/480 per sample", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const out = run(w, () => 1, 480 * 6);
    let maxStep = 0;
    for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
    expect(maxStep).toBeLessThanOrEqual(1 / 480 + 1e-6);
  });

  it("passes loud input at unity gain after open", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const out = run(w, () => 0.5, 480 * 10);
    for (let i = 480 * 3; i < out.length; i++) expect(out[i]).toBeCloseTo(0.5, 5);
  });

  it("stays silent after close", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    run(w, () => 0.5, 480 * 10);
    const out = run(w, () => 0.0001, SR * 2);
    for (let i = SR * 1; i < out.length; i++) expect(Math.abs(out[i])).toBeLessThan(1e-9);
    expect(w.open).toBe(false);
  });

  it("starts closed on silence", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const out = run(w, () => 0, 4800);
    expect(Math.max(...out.map(Math.abs))).toBe(0);
    expect(w.levelDb).toBe(-100);
  });
});
