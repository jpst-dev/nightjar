// Speaking detector for a received voice track, pure logic. Runs inside an AudioWorklet:
// no DOM, no imports, and `process` never allocates.

const THRESHOLD_DB = -45;
const BLOCK_MS = 10;
const HANGOVER_MS = 500;

export class SpeakingDetector {
  private readonly blockSize: number;
  /** Sum of squares at the threshold for one block: compared without a log per block. */
  private readonly thresholdSum: number;
  private sum = 0;
  private fill = 0;
  private on = false;
  private quietMs = 0;

  constructor(sampleRate: number) {
    this.blockSize = Math.round((sampleRate * BLOCK_MS) / 1000);
    this.thresholdSum = Math.pow(10, THRESHOLD_DB / 10) * this.blockSize;
  }

  get speaking(): boolean {
    return this.on;
  }

  /**
   * Feeds samples. On at the first 10 ms block at or above -45 dBFS RMS; off after 500 ms of
   * blocks below it. Returns the new state when it changed during these samples, else null.
   */
  process(samples: Float32Array): boolean | null {
    const before = this.on;
    const n = samples.length;
    for (let i = 0; i < n; i++) {
      const x = samples[i];
      this.sum += x * x;
      if (++this.fill === this.blockSize) {
        this.block(this.sum >= this.thresholdSum); // NaN counts as quiet
        this.sum = 0;
        this.fill = 0;
      }
    }
    return this.on === before ? null : this.on;
  }

  /** Off at once, with no report (the caller already shows it off). */
  reset(): void {
    this.on = false;
    this.quietMs = 0;
  }

  private block(loud: boolean): void {
    if (loud) {
      this.on = true;
      this.quietMs = 0;
    } else if (this.on) {
      this.quietMs += BLOCK_MS;
      if (this.quietMs >= HANGOVER_MS) {
        this.on = false;
        this.quietMs = 0;
      }
    }
  }
}
