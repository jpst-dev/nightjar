import { describe, expect, it } from "vitest";
import { perchLayout, perchRows } from "./perch-model";

describe("perchLayout", () => {
  it("one branch at the normal spacing while it fits", () => {
    expect(perchLayout(4, 904)).toEqual({ gap: 40, pad: 40, rows: [4] });
    expect(perchLayout(5, 994)).toEqual({ gap: 40, pad: 40, rows: [5] });
  });

  it("one branch at the tight spacing when only that fits", () => {
    expect(perchLayout(6, 994)).toEqual({ gap: 18, pad: 12, rows: [6] });
    expect(perchLayout(4, 674)).toEqual({ gap: 18, pad: 12, rows: [4] });
  });

  it("splits evenly at the minimum window, normal spacing when the fullest branch fits it", () => {
    expect(perchLayout(5, 674)).toEqual({ gap: 40, pad: 40, rows: [3, 2] });
    expect(perchLayout(6, 674)).toEqual({ gap: 40, pad: 40, rows: [3, 3] });
    expect(perchLayout(9, 674)).toEqual({ gap: 40, pad: 40, rows: [3, 3, 3] });
  });

  it("splits evenly at the minimum window, tight spacing when the fullest branch needs it", () => {
    expect(perchLayout(7, 674)).toEqual({ gap: 18, pad: 12, rows: [4, 3] });
    expect(perchLayout(8, 674)).toEqual({ gap: 18, pad: 12, rows: [4, 4] });
    expect(perchLayout(13, 674)).toEqual({ gap: 18, pad: 12, rows: [4, 3, 3, 3] });
  });

  it("a split in a wide window goes back to the normal spacing", () => {
    expect(perchLayout(7, 994)).toEqual({ gap: 40, pad: 40, rows: [4, 3] });
  });

  it("nobody means no branches", () => {
    expect(perchLayout(0, 674).rows).toEqual([]);
  });

  it("never less than one person per branch", () => {
    expect(perchLayout(3, 100).rows).toEqual([1, 1, 1]);
  });

  it("everyone is placed exactly once", () => {
    for (let count = 0; count <= 30; count++) {
      const people = Array.from({ length: count }, (_, i) => i);
      for (let width = 300; width <= 2000; width += 50) {
        const layout = perchLayout(count, width);
        const where = `${count} people at ${width}`;
        expect(layout.rows.reduce((a, b) => a + b, 0), where).toBe(count);
        if (count > 0) expect(Math.max(...layout.rows) - Math.min(...layout.rows), where).toBeLessThanOrEqual(1);
        expect([...layout.rows].sort((a, b) => b - a), where).toEqual(layout.rows);
        expect(perchRows(people, layout).flat(), where).toEqual(people);
      }
    }
  });
});

describe("perchRows", () => {
  it("cuts the people into their branches, in order", () => {
    expect(perchRows(["a", "b", "c", "d", "e"], { gap: 40, pad: 40, rows: [3, 2] })).toEqual([
      ["a", "b", "c"],
      ["d", "e"],
    ]);
  });
});
