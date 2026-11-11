// Windowing + gain interpolation around NoiseGate. Pure: no worklet globals,
// so Vitest can run it. `process` never allocates.

import type { NoiseGate } from "./gate";
import { rmsDb } from "./gate";

const WINDOW_MS = 10;
const RISE_SAMPLES = 48; // gain rises over 1 ms at 48 kHz
const LOOKAHEAD_WINDOWS = 3; // output is delayed 30 ms relative to the analysis

export class GateWindow {
  private readonly size: number;
  private readonly buf: Float32Array;
  private readonly delay: Float32Array;
  private delayPos = 0;
  private fill = 0;
  private gain = 0;
  private target = 0;
  private delta = 0;
  private level = -100;
  private noInput = false;
  private held = false;

  constructor(
    private readonly gate: NoiseGate,
    sampleRate: number,
  ) {
    this.size = Math.round((sampleRate * WINDOW_MS) / 1000);
    this.buf = new Float32Array(this.size);
    this.delay = new Float32Array(this.size * LOOKAHEAD_WINDOWS);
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
  /** The gate is open; never while there is no input (see `idle`) or while held. */
  get open(): boolean {
    return !this.noInput && !this.held && this.gate.isOpen;
  }

  /**
   * Held: the output falls to silence now, over one window, whatever the gate decides. The gate
   * keeps stepping, so its floor has no gap and it decides again as soon as the hold ends.
   */
  setHold(on: boolean): void {
    if (on === this.held) return;
    this.held = on;
    if (on) {
      this.target = 0;
      this.delta = -this.gain / (this.size - 1); // -1: rounding cannot leave a crumb past the window
    }
  }

  /**
   * A quantum with no input (a capture swap gap, a device gone): silence out, and `open` is
   * false until input comes back. The gate is not stepped, so its floor keeps no gap.
   */
  idle(output: Float32Array): void {
    output.fill(0);
    this.noInput = true;
  }

  /**
   * The audio is delayed by 3 windows, so a decision reaches the audio that built it up.
   * Gain falls with a linear ramp over the window following the decision; a rise ramps
   * over RISE_SAMPLES, so the first 30 ms of a word (already past the gate's persistence)
   * are not attenuated.
   */
  process(input: Float32Array, output: Float32Array): void {
    this.noInput = false;
    const n = input.length;
    for (let i = 0; i < n; i++) {
      const x = input[i];
      output[i] = this.delay[this.delayPos] * this.gain;
      this.delay[this.delayPos] = x;
      if (++this.delayPos === this.delay.length) this.delayPos = 0;
      this.gain += this.delta;
      if (this.delta > 0 ? this.gain > this.target : this.gain < this.target) this.gain = this.target;
      this.buf[this.fill++] = x;
      if (this.fill === this.size) {
        this.fill = 0;
        this.level = rmsDb(this.buf);
        const decided = this.gate.step(this.level, WINDOW_MS);
        if (!this.held) {
          this.target = decided;
          const span = this.target > this.gain ? RISE_SAMPLES : this.size;
          this.delta = (this.target - this.gain) / span;
        }
      }
    }
  }
}
