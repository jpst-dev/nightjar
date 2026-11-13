import { describe, expect, it } from "vitest";
import type { CallSound } from "./call-sounds";
import { levelFor, notesFor, ROOT_HZ, schedulePoleiro } from "./poleiro";

const ALL: CallSound[] = [
  "selfJoin",
  "selfLeave",
  "otherJoin",
  "otherLeave",
  "mute",
  "unmute",
  "deafen",
  "undeafen",
  "shareStart",
  "shareStop",
  "viewerJoin",
  "viewerLeave",
];

describe("viewer sounds", () => {
  it("viewer sounds have patterns in both kinds", () => {
    for (const s of ["viewerJoin", "viewerLeave"] as const) {
      expect(notesFor(s)).toHaveLength(2);
      for (const kind of ["madeira", "poleiro"] as const) {
        const end = schedulePoleiro(fakeContext().ctx, {} as AudioNode, s, 1, 50, kind);
        expect(Number.isFinite(end) && end > 1, `${s} ${kind}`).toBe(true);
      }
    }
  });

  it("no two sounds share a pattern", () => {
    const keys = ALL.map((s) => JSON.stringify(notesFor(s)));
    expect(new Set(keys).size).toBe(ALL.length);
  });
});

describe("notesFor", () => {
  it("is rooted at 440 Hz", () => {
    expect(ROOT_HZ).toBe(440);
  });

  it("selfJoin rises root, fifth, octave", () => {
    const notes = notesFor("selfJoin");
    expect(notes).toHaveLength(3);
    [440, 659.26, 880].forEach((f, i) => expect(Math.abs(notes[i].freq - f)).toBeLessThanOrEqual(0.01));
    expect(notes.map((n) => n.at)).toEqual([0, 0.09, 0.18]);
    expect(notes.map((n) => n.velocity)).toEqual([0.8, 0.85, 1]);
  });

  it("deafen falls a fourth and a fifth below the root", () => {
    const notes = notesFor("deafen");
    expect(notes).toHaveLength(2);
    [329.63, 220].forEach((f, i) => expect(Math.abs(notes[i].freq - f)).toBeLessThanOrEqual(0.01));
  });

  it("every call sound has 2 or 3 notes", () => {
    for (const s of ALL) {
      const n = notesFor(s).length;
      expect(n === 2 || n === 3, `${s} has ${n} notes`).toBe(true);
    }
  });
});

/** A context that builds inert nodes and counts the oscillators `schedulePoleiro` creates. */
function fakeContext() {
  let oscillators = 0;
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  });
  const node = () => ({
    gain: param(),
    frequency: param(),
    Q: param(),
    type: "",
    buffer: null as unknown,
    connect: (next: unknown) => next,
    start() {},
    stop() {},
  });
  const ctx = {
    sampleRate: 48000,
    currentTime: 0,
    createGain: node,
    createBiquadFilter: node,
    createConvolver: node,
    createBufferSource: node,
    createOscillator: () => {
      oscillators++;
      return node();
    },
    createBuffer: (channels: number, length: number) => {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { getChannelData: (c: number) => data[c] };
    },
  };
  return { ctx: ctx as unknown as BaseAudioContext, oscillators: () => oscillators };
}

describe("schedulePoleiro", () => {
  // Three sine partials per marimba note; the chirp adds its own oscillators.
  const PARTIALS_PER_NOTE = 3;

  it('"madeira" has no chirp', () => {
    const f = fakeContext();
    const end = schedulePoleiro(f.ctx, {} as AudioNode, "otherJoin", 1, 50, "madeira");
    expect(f.oscillators()).toBe(PARTIALS_PER_NOTE * 2);
    expect(Number.isFinite(end) && end > 1).toBe(true);
  });

  it('"poleiro" adds the chirp', () => {
    const f = fakeContext();
    const end = schedulePoleiro(f.ctx, {} as AudioNode, "otherJoin", 1, 50, "poleiro");
    expect(f.oscillators()).toBeGreaterThan(PARTIALS_PER_NOTE * 2);
    expect(Number.isFinite(end) && end > 1).toBe(true);
  });
});

describe("levelFor", () => {
  it("follows the spike's volume curve", () => {
    expect(levelFor(100)).toBeCloseTo(0.55, 10);
    expect(levelFor(50)).toBeCloseTo(0.1375, 10);
    expect(levelFor(0)).toBe(0);
  });
});
