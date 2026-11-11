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

  it("ramps gain down without steps larger than 1/480 per sample", () => {
    const gate = new NoiseGate({ kind: "manual", thresholdDb: -40 });
    const w = new GateWindow(gate, SR);
    const amp = 0.1; // -20 dB: open at -40, below the close threshold once the gate is at -10
    const first = run(w, () => amp, 480 * 6);
    gate.setMode({ kind: "manual", thresholdDb: -10 });
    const second = run(w, () => amp, SR);
    const out = new Float32Array(first.length + second.length);
    out.set(first);
    out.set(second, first.length);
    let maxDrop = 0;
    for (let i = 1; i < out.length; i++) maxDrop = Math.max(maxDrop, out[i - 1] - out[i]);
    expect(maxDrop).toBeGreaterThan(0);
    // the rise at the start reaches unity within 48 samples, in steps of at most 1/48
    let maxRise = 0;
    for (let i = 1; i < out.length; i++) maxRise = Math.max(maxRise, out[i] - out[i - 1]);
    expect(maxRise).toBeLessThanOrEqual(amp / 48 + 1e-6);
    expect(out[1440 + 48]).toBeCloseTo(amp, 5);
    expect(maxDrop).toBeLessThanOrEqual(amp / 480 + 1e-6);
    expect(out[out.length - 1]).toBe(0);
  });

  it("delays the output by exactly 1440 samples", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const out = run(w, loud, 480 * 10);
    for (let i = 0; i < 1440; i++) expect(out[i]).toBe(0);
    for (let i = 1440 + 48; i < out.length; i++) expect(out[i]).toBeCloseTo(Math.fround(loud(i - 1440)), 5);
  });

  it("does not cut the onset of a burst after silence", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const start = 4800;
    const out = run(w, (i) => (i < start ? 0 : 0.5), start + 480 * 10);
    for (let i = 0; i < start + 1440; i++) expect(out[i]).toBe(0);
    for (let i = start + 1440 + 48; i < out.length; i++) expect(out[i]).toBeGreaterThanOrEqual(0.99 * 0.5);
  });

  it("handles a burst starting off a window boundary", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const start = 4800 + 200;
    const out = run(w, (i) => (i < start ? 0 : 0.5), start + 480 * 10);
    // The burst touches windows 10, 11 and 12 (the first only partly), so the gate opens at the
    // end of window 12 (sample 6240) and the gain is 1 from 6240 + 48. The output is delayed by
    // 1440, so the gain is already 1 when the onset (input 5000) comes out at 6440: nothing is cut.
    expect(out[start + 1440 - 1]).toBe(0);
    for (let i = start + 1440; i < out.length; i++) expect(out[i]).toBeCloseTo(0.5, 5);
    // After the onset itself (a step in the signal, not in the gain) nothing jumps.
    for (let i = start + 1440 + 1; i < out.length; i++) {
      expect(Math.abs(out[i] - out[i - 1])).toBeLessThanOrEqual(0.5 / 48 + 1e-6);
    }
  });

  it("passes loud input at unity gain after open", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const out = run(w, () => 0.5, 480 * 10);
    for (let i = 480 * 3 + 48; i < out.length; i++) expect(out[i]).toBeCloseTo(0.5, 5);
  });

  it("stays silent after close", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    run(w, () => 0.5, 480 * 10);
    const out = run(w, () => 0.0001, SR * 2);
    for (let i = SR * 1; i < out.length; i++) expect(Math.abs(out[i])).toBeLessThan(1e-9);
    expect(w.open).toBe(false);
  });

  it("counts as closed while it has no input, and decides again when input comes back", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    run(w, loud, 480 * 10);
    expect(w.open).toBe(true);
    // A capture swap gap or an unplugged device: the worklet gets no input at all.
    const out = new Float32Array(Q).fill(1);
    w.idle(out);
    expect(w.open).toBe(false);
    expect(Math.max(...out.map(Math.abs))).toBe(0);
    run(w, loud, Q);
    expect(w.open).toBe(true);
  });

  describe("setHold", () => {
    const open = () => {
      const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
      run(w, loud, 480 * 10);
      expect(w.open).toBe(true);
      return w;
    };

    it("silences a loud input within one window and counts as closed", () => {
      const w = open();
      w.setHold(true);
      expect(w.open).toBe(false);
      const fall = run(w, loud, 480);
      expect(Math.max(...fall.map(Math.abs))).toBeGreaterThan(0);
      const held = run(w, loud, SR);
      for (let i = 0; i < held.length; i++) expect(Math.abs(held[i]!)).toBe(0);
      expect(w.open).toBe(false);
    });

    it("falls within one window from any point of a window, on the gate's own ramp", () => {
      const amp = 0.5;
      const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
      run(w, () => amp, 480 * 10 + 200); // 200 samples into a window
      w.setHold(true);
      const fall = run(w, () => amp, 480);
      expect(fall[0]).toBeCloseTo(amp, 2);
      for (let i = 1; i < fall.length; i++) {
        expect(fall[i]).toBeLessThanOrEqual(fall[i - 1]!);
        expect(fall[i - 1]! - fall[i]!).toBeLessThanOrEqual(amp / 479 + 1e-6);
      }
      const held = run(w, () => amp, 480 * 3);
      for (let i = 0; i < held.length; i++) expect(Math.abs(held[i]!)).toBe(0);
    });

    it("the output returns when released", () => {
      const w = open();
      w.setHold(true);
      run(w, loud, SR);
      w.setHold(false);
      expect(w.open).toBe(true);
      const out = run(w, loud, 480 * 10);
      for (let i = 480 + 48; i < out.length; i++) expect(out[i]).toBeCloseTo(Math.fround(loud(i + SR - 1440)), 5);
    });

    it("released while the gate is closed stays silent", () => {
      const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
      w.setHold(true);
      run(w, () => 0.0001, 4800);
      w.setHold(false);
      const out = run(w, () => 0.0001, 4800);
      expect(Math.max(...out.map(Math.abs))).toBe(0);
      expect(w.open).toBe(false);
    });

    it("the noise floor has no gap across a hold", () => {
      // Only the quiet stretch inside the hold can pull the floor down.
      const signal = (i: number) => (i < SR || i >= 2 * SR ? 0.3 : 0.001);
      const plain = new GateWindow(new NoiseGate({ kind: "auto" }), SR);
      run(plain, signal, 3 * SR);
      const held = new GateWindow(new NoiseGate({ kind: "auto" }), SR);
      run(held, signal, SR);
      held.setHold(true);
      run(held, (i) => signal(i + SR), SR);
      held.setHold(false);
      run(held, (i) => signal(i + 2 * SR), SR);
      expect(plain.floorDb).toBeLessThan(-50);
      expect(held.floorDb).toBe(plain.floorDb);
      expect(held.thresholdDb).toBe(plain.thresholdDb);
    });

    it("a repeated hold does not stretch the fall", () => {
      const w = open();
      w.setHold(true);
      run(w, loud, 240);
      w.setHold(true);
      run(w, loud, 240);
      const held = run(w, loud, 480);
      for (let i = 0; i < held.length; i++) expect(Math.abs(held[i]!)).toBe(0);
    });
  });

  it("starts closed on silence", () => {
    const w = new GateWindow(new NoiseGate({ kind: "manual", thresholdDb: -40 }), SR);
    const out = run(w, () => 0, 4800);
    expect(Math.max(...out.map(Math.abs))).toBe(0);
    expect(w.levelDb).toBe(-100);
  });
});
