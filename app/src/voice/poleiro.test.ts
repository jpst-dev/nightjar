import { describe, expect, it } from "vitest";
import type { CallSound } from "./call-sounds";
import { levelFor, notesFor, ROOT_HZ } from "./poleiro";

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
];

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

describe("levelFor", () => {
  it("follows the spike's volume curve", () => {
    expect(levelFor(100)).toBeCloseTo(0.55, 10);
    expect(levelFor(50)).toBeCloseTo(0.1375, 10);
    expect(levelFor(0)).toBe(0);
  });
});
