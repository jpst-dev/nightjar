// The call sounds (spec "Call sounds"): a wooden marimba note per step of the pattern and a
// small room; the type "Poleiro" adds a short bird chirp after the last note, "Madeira" does
// not. Generated with Web Audio when it plays; no asset. The numbers are the approved column of
// the listening spike (`spikes/call-sounds/index.html`), reimplemented here; they may be retuned
// by ear after M1.
import type { CallSoundKind } from "../settings/settings";
import type { CallSound } from "./call-sounds";

/** The spike's first marimba (587.33 Hz) lowered 5 semitones. */
export const ROOT_HZ = 440;

export type Note = { freq: number; at: number; velocity: number };

/** (semitones above the root, start in s, velocity): the spec's table. */
const PATTERNS: Record<CallSound, readonly (readonly [number, number, number])[]> = {
  selfJoin: [
    [0, 0, 0.8],
    [7, 0.09, 0.85],
    [12, 0.18, 1],
  ],
  selfLeave: [
    [12, 0, 1],
    [7, 0.09, 0.85],
    [0, 0.18, 0.8],
  ],
  otherJoin: [
    [4, 0, 0.8],
    [9, 0.11, 0.95],
  ],
  otherLeave: [
    [9, 0, 0.9],
    [4, 0.11, 0.75],
  ],
  mute: [
    [2, 0, 0.7],
    [-3, 0.06, 0.7],
  ],
  unmute: [
    [-3, 0, 0.7],
    [2, 0.06, 0.7],
  ],
  deafen: [
    [-5, 0, 0.85],
    [-12, 0.08, 0.85],
  ],
  undeafen: [
    [-12, 0, 0.85],
    [-5, 0.08, 0.85],
  ],
  shareStart: [
    [7, 0, 0.6],
    [14, 0.07, 0.7],
    [19, 0.14, 0.8],
  ],
  shareStop: [
    [19, 0, 0.6],
    [14, 0.07, 0.55],
    [7, 0.14, 0.5],
  ],
  // Someone starts or stops watching my share: softer and higher than join/leave.
  viewerJoin: [
    [7, 0, 0.45],
    [14, 0.08, 0.4],
  ],
  viewerLeave: [
    [14, 0, 0.4],
    [7, 0.08, 0.35],
  ],
};

export function notesFor(sound: CallSound): Note[] {
  return PATTERNS[sound].map(([st, at, velocity]) => ({ freq: ROOT_HZ * 2 ** (st / 12), at, velocity }));
}

/** The spike's volume curve: gain 0.55 × (volume / 100)². */
export function levelFor(volumePct: number): number {
  const v = volumePct / 100;
  return 0.55 * v * v;
}

// The marimba note: sine partials (ratio, relative peak, decay in s), through a low-pass.
const PARTIALS = [
  [1, 1, 0.42],
  [3.93, 0.22, 0.09],
  [9.2, 0.05, 0.03],
] as const;
const NOTE_PEAK = 0.3;
const NOTE_ATTACK_S = 0.002;
const NOTE_LOWPASS_HZ = 3200;
// The mallet click: white noise, band-passed at 3f.
const CLICK_S = 0.012;
const CLICK_PEAK = 0.06;
const CLICK_ATTACK_S = 0.001;
const CLICK_DECAY_S = 0.008;
// Oscillators stop this long after their envelope reaches silence.
const STOP_PAD_S = 0.05;
// The chirp: 50 ms after the last note, at 2.5 × it, gliding from 0.9× (rising pattern) or 1.1×.
const CHIRP_DELAY_S = 0.05;
const CHIRP_RATIO = 2.5;
const CHIRP_LEVEL = 0.12;
const CHIRP_HARMONIC = 0.03;
const VIBRATO_HZ = 6.5;
const VIBRATO_DEPTH = 0.012;
// The room: a 1.1 s decaying-noise impulse; the spike's reverb slider at 35 %.
const IMPULSE_S = 1.1;
const IMPULSE_CURVE = 3.2;
const REVERB = 0.35;
const WET = 0.5 * REVERB; // 0.175
const DRY = 1 - 0.25 * REVERB; // 0.9125

const SILENT = 0.0001;

/** Silence → `peak` in `attack`, then an exponential decay back to silence. */
function envelope(g: GainNode, t: number, peak: number, attack: number, decay: number): void {
  g.gain.setValueAtTime(SILENT, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(SILENT, t + attack + decay);
}

function sine(ctx: BaseAudioContext, freq: number, start: number, stop: number): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = "sine";
  o.frequency.value = freq;
  o.start(start);
  o.stop(stop);
  return o;
}

function noise(ctx: BaseAudioContext, sec: number): AudioBuffer {
  const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * sec), ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

const impulses = new WeakMap<BaseAudioContext, AudioBuffer>();

/** Exponentially decaying stereo noise: a small, soft room. One per context. */
function impulse(ctx: BaseAudioContext): AudioBuffer {
  let b = impulses.get(ctx);
  if (!b) {
    const n = Math.floor(ctx.sampleRate * IMPULSE_S);
    b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n) ** IMPULSE_CURVE;
    }
    impulses.set(ctx, b);
  }
  return b;
}

/** One marimba note into `out`; returns when its last source stops. */
function wood(ctx: BaseAudioContext, out: AudioNode, f: number, t: number, v: number): number {
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = NOTE_LOWPASS_HZ;
  lp.connect(out);
  let end = t;
  for (const [ratio, amp, decay] of PARTIALS) {
    const g = ctx.createGain();
    envelope(g, t, NOTE_PEAK * v * amp, NOTE_ATTACK_S, decay);
    const stop = t + decay + STOP_PAD_S;
    sine(ctx, f * ratio, t, stop).connect(g);
    g.connect(lp);
    end = Math.max(end, stop);
  }
  const click = ctx.createBufferSource();
  click.buffer = noise(ctx, CLICK_S);
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = f * 3;
  bp.Q.value = 2;
  const ng = ctx.createGain();
  envelope(ng, t, CLICK_PEAK * v, CLICK_ATTACK_S, CLICK_DECAY_S);
  click.connect(bp).connect(ng).connect(lp);
  click.start(t);
  return Math.max(end, t + CLICK_S);
}

type Glide = { f: number; t: number; v: number };

/**
 * A soft whistle that glides through `points` in one breath, with a faint second harmonic
 * and a slight vibrato. Returns when its sources stop.
 */
function whistle(
  ctx: BaseAudioContext,
  out: AudioNode,
  points: Glide[],
  t0: number,
  level: number,
  bright: number,
): number {
  const o = ctx.createOscillator();
  o.type = "sine";
  const h = ctx.createOscillator();
  h.type = "sine";
  const hg = ctx.createGain();
  hg.gain.value = bright;
  const lfo = ctx.createOscillator();
  lfo.frequency.value = VIBRATO_HZ;
  const lg = ctx.createGain();
  lg.gain.value = points[0].f * VIBRATO_DEPTH;
  lfo.connect(lg);
  lg.connect(o.frequency);
  const g = ctx.createGain();
  const first = points[0];
  const last = points[points.length - 1];
  const end = last.t + 0.2;
  o.frequency.setValueAtTime(first.f * 0.93, t0);
  h.frequency.setValueAtTime(first.f * 2 * 0.93, t0);
  g.gain.setValueAtTime(SILENT, t0);
  points.forEach((p, i) => {
    o.frequency.exponentialRampToValueAtTime(p.f, p.t + 0.045);
    h.frequency.exponentialRampToValueAtTime(p.f * 2, p.t + 0.045);
    g.gain.linearRampToValueAtTime(level * p.v, p.t + 0.02);
    const next = points[i + 1];
    if (next) g.gain.linearRampToValueAtTime(level * p.v * 0.45, next.t);
  });
  g.gain.exponentialRampToValueAtTime(SILENT, end);
  o.connect(g);
  h.connect(hg).connect(g);
  g.connect(out);
  const stop = end + STOP_PAD_S;
  for (const x of [o, h, lfo]) {
    x.start(t0);
    x.stop(stop);
  }
  return stop;
}

/** Schedules the notes, the chirp ("poleiro" only) and the room on `dest`; returns when it has died out. */
export function schedulePoleiro(
  ctx: BaseAudioContext,
  dest: AudioNode,
  sound: CallSound,
  t0: number,
  volumePct: number,
  kind: CallSoundKind,
): number {
  const master = ctx.createGain();
  master.gain.value = levelFor(volumePct);
  master.connect(dest);
  const dry = ctx.createGain();
  dry.gain.value = DRY;
  dry.connect(master);
  const room = ctx.createConvolver();
  room.buffer = impulse(ctx);
  const wet = ctx.createGain();
  wet.gain.value = WET;
  room.connect(wet).connect(master);
  // Every source goes both dry and into the room.
  const out = ctx.createGain();
  out.connect(dry);
  out.connect(room);

  const notes = notesFor(sound).map((n) => ({ f: n.freq, t: t0 + n.at, v: n.velocity }));
  let end = t0;
  for (const n of notes) end = Math.max(end, wood(ctx, out, n.f, n.t, n.v));
  if (kind === "poleiro") end = Math.max(end, chirpAfter(ctx, out, notes));
  return end + IMPULSE_S;
}

/** The chirp after the last note, gliding up into it when the pattern rises, down when it falls. */
function chirpAfter(ctx: BaseAudioContext, out: AudioNode, notes: Glide[]): number {
  const last = notes[notes.length - 1];
  const rises = notes.length > 1 && last.f > notes[0].f;
  const f = last.f * CHIRP_RATIO;
  const at = last.t + CHIRP_DELAY_S;
  const chirp: Glide[] = [
    { f: rises ? f * 0.9 : f * 1.1, t: at, v: 0.5 },
    { f, t: at + 0.05, v: 0.35 },
  ];
  return whistle(ctx, out, chirp, at, CHIRP_LEVEL, CHIRP_HARMONIC);
}
