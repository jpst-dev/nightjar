export type StallSample = { t: number; sourceFrames: number; framesEncoded: number; active: boolean };

export const SAMPLE_MS = 2000;
const WINDOW = 5; // samples: 8 s
const MIN_SOURCE_RISE = 15;
/** A still full-screen capture bursts frames for the first seconds after it starts. */
const DEFAULT_GRACE_MS = 10_000;

/**
 * Encoder stall: the capture source keeps producing frames while the encoder produces none.
 *
 * Known limitation: with the AMD hardware encoder (not the product path) a stalled encoder
 * also froze `media-source.frames`, so that stall looks like a still source and is not
 * detected. See docs/plans/2026-11-09-plan-3b-results.md (Task 1 probe).
 */
export class StallDetector {
  private hist: StallSample[] = [];
  private graceUntil: number | null = null;
  private fired = false;

  /** `graceMs`: samples earlier than this after the first sample following a reset are ignored. */
  constructor(private readonly graceMs: number = DEFAULT_GRACE_MS) {}

  push(s: StallSample): "ok" | "stall" {
    if (this.fired) return "ok";
    this.graceUntil ??= s.t + this.graceMs;
    if (s.t < this.graceUntil) return "ok";
    if (!s.active) {
      this.hist = [];
      return "ok";
    }
    const last = this.hist[this.hist.length - 1];
    if (last && (s.sourceFrames < last.sourceFrames || s.framesEncoded < last.framesEncoded)) this.hist = [];
    this.hist.push(s);
    if (this.hist.length > WINDOW) this.hist.shift();
    if (this.hist.length < WINDOW) return "ok";
    const first = this.hist[0]!;
    if (s.sourceFrames - first.sourceFrames >= MIN_SOURCE_RISE && s.framesEncoded === first.framesEncoded) {
      this.fired = true;
      return "stall";
    }
    return "ok";
  }

  reset(): void {
    this.hist = [];
    this.graceUntil = null;
    this.fired = false;
  }
}

export function nextStallAction(stallsThisShare: number): "switch-codec" | "stop" {
  return stallsThisShare === 0 ? "switch-codec" : "stop";
}
