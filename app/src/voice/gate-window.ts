// Windowing + gain interpolation around NoiseGate. Pure: no worklet globals,
// so Vitest can run it. `process` never allocates.

import type { NoiseGate } from "./gate";
import { rmsDb } from "./gate";

const WINDOW_MS = 10;

export class GateWindow {
  private readonly size: number;
  private readonly buf: Float32Array;
  private fill = 0;
  private gain = 0;
  private target = 0;
  private delta = 0;
  private level = -100;

  constructor(
    private readonly gate: NoiseGate,
    sampleRate: number,
  ) {
    this.size = Math.round((sampleRate * WINDOW_MS) / 1000);
    this.buf = new Float32Array(this.size);
  }

  get levelDb(): number {
    return this.level;
  }
  get floorDb(): number {
    return this.gate.floorDb;
  }
  get thresholdDb(): number {
    return this.gate.thresholdDb;
  }
  get open(): boolean {
    return this.gate.isOpen;
  }

  /** Gain applies with a linear ramp over the window following each decision (no lookahead). */
  process(input: Float32Array, output: Float32Array): void {
    const n = input.length;
    for (let i = 0; i < n; i++) {
      const x = input[i];
      output[i] = x * this.gain;
      this.gain += this.delta;
      if (this.delta > 0 ? this.gain > this.target : this.gain < this.target) this.gain = this.target;
      this.buf[this.fill++] = x;
      if (this.fill === this.size) {
        this.fill = 0;
        this.level = rmsDb(this.buf);
        this.target = this.gate.step(this.level, WINDOW_MS);
        this.delta = (this.target - this.gain) / this.size;
      }
    }
  }
}
