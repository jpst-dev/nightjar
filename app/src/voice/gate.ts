// Noise gate, pure logic. Runs inside an AudioWorklet: no DOM, no imports,
// and `step` never allocates (the block ring is preallocated).

export type GateMode = { kind: "auto" } | { kind: "manual"; thresholdDb: number };

const MIN_LEVEL_DB = -100;
const HYSTERESIS_DB = 4;
const HOLD_MS = 250;
const RELEASE_MS = 80;
const OPEN_WINDOWS = 3; // consecutive windows at/above the open threshold needed to open (30 ms)
const BLOCK_MS = 50;
const FLOOR_BLOCKS = 160; // 8 s of 50 ms blocks
const INITIAL_FLOOR_DB = -60;
const AUTO_OFFSET_DB = 12;
const AUTO_RANGE: [number, number] = [-55, -20];
const MANUAL_RANGE: [number, number] = [-80, -10];

const CLOSED = 0;
const OPEN = 1;
const HOLD = 2;
const RELEASE = 3;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** RMS level in dBFS; -100 for silence or an empty buffer. */
export function rmsDb(samples: Float32Array): number {
  const n = samples.length;
  if (n === 0) return MIN_LEVEL_DB;
  let sum = 0;
  for (let i = 0; i < n; i++) sum += samples[i] * samples[i];
  if (sum === 0) return MIN_LEVEL_DB;
  return Math.max(MIN_LEVEL_DB, 10 * Math.log10(sum / n));
}

export class NoiseGate {
  private mode: GateMode;
  private state = CLOSED;
  private stateMs = 0; // time spent in HOLD or RELEASE
  private aboveCount = 0; // consecutive windows >= open threshold while CLOSED or RELEASE
  private readonly blocks = new Float64Array(FLOOR_BLOCKS);
  private blockCount = 0;
  private blockHead = 0;
  private blockPower = 0; // sum of power * ms
  private blockElapsed = 0;
  private floor = INITIAL_FLOOR_DB;
  private talk: boolean | null = null;

  constructor(mode: GateMode) {
    this.mode = mode;
  }

  setMode(mode: GateMode): void {
    this.mode = mode;
    this.aboveCount = 0;
  }

  /**
   * Push-to-talk. `null`: off, the gate alone decides. `false`: closed, silence whatever the
   * level (an open gate ramps down over the release time, no hold). `true`: pressed, the gate
   * decides as with `null`, but a press after `false` opens at once (no 30 ms persistence).
   */
  setTalk(open: boolean | null): void {
    const was = this.talk;
    if (open === was) return;
    this.talk = open;
    this.aboveCount = 0;
    if (open === false && (this.state === OPEN || this.state === HOLD)) {
      this.state = RELEASE;
      this.stateMs = HOLD_MS;
    } else if (open === true && was === false) {
      this.state = OPEN;
      this.stateMs = 0;
    }
  }

  get floorDb(): number {
    return this.floor;
  }

  get thresholdDb(): number {
    if (this.mode.kind === "manual") {
      return clamp(this.mode.thresholdDb, MANUAL_RANGE[0], MANUAL_RANGE[1]);
    }
    return clamp(this.floor + AUTO_OFFSET_DB, AUTO_RANGE[0], AUTO_RANGE[1]);
  }

  get isOpen(): boolean {
    return this.state === OPEN || this.state === HOLD;
  }

  /** Feeds one window's RMS level (dBFS) and length; returns the gain (0..1) at its end. */
  step(levelDb: number, ms: number): number {
    // Written so that NaN (fails every comparison) also counts as silence.
    const level = levelDb >= MIN_LEVEL_DB ? levelDb : MIN_LEVEL_DB;
    this.trackFloor(level, ms);

    if (this.talk === false) {
      // Closed by push-to-talk: only a release already under way goes on.
      if (this.state === CLOSED) return 0;
      return this.released(ms);
    }

    const threshold = this.thresholdDb;
    const closeThreshold = threshold - HYSTERESIS_DB;

    if (this.state === CLOSED || this.state === RELEASE) {
      // Opening (also from RELEASE, which counts as closing) needs persistence.
      if (level >= threshold) {
        this.aboveCount++;
        if (this.aboveCount >= OPEN_WINDOWS) {
          this.aboveCount = 0;
          this.state = OPEN;
          this.stateMs = 0;
          return 1;
        }
      } else {
        this.aboveCount = 0;
      }
      if (this.state === CLOSED) return 0;
    } else if (level >= closeThreshold) {
      // OPEN or HOLD: back above the close threshold stays open, no persistence.
      this.state = OPEN;
      this.stateMs = 0;
      return 1;
    }

    return this.released(ms);
  }

  /** HOLD, then RELEASE (a linear ramp), then CLOSED; `stateMs` counts from the last open. */
  private released(ms: number): number {
    this.stateMs += ms;
    if (this.stateMs <= HOLD_MS) {
      this.state = HOLD;
      return 1;
    }
    const released = this.stateMs - HOLD_MS;
    if (released >= RELEASE_MS) {
      this.state = CLOSED;
      this.stateMs = 0;
      return 0;
    }
    this.state = RELEASE;
    return 1 - released / RELEASE_MS;
  }

  private trackFloor(level: number, ms: number): void {
    this.blockPower += Math.pow(10, level / 10) * ms;
    this.blockElapsed += ms;
    if (this.blockElapsed < BLOCK_MS) return;

    const blockDb = 10 * Math.log10(this.blockPower / this.blockElapsed);
    this.blockPower = 0;
    this.blockElapsed = 0;

    this.blocks[this.blockHead] = Math.max(MIN_LEVEL_DB, blockDb);
    this.blockHead = (this.blockHead + 1) % FLOOR_BLOCKS;
    if (this.blockCount < FLOOR_BLOCKS) this.blockCount++;

    let min = Infinity;
    for (let i = 0; i < this.blockCount; i++) {
      if (this.blocks[i] < min) min = this.blocks[i];
    }
    this.floor = min;
  }
}
