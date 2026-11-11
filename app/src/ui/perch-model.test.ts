import { describe, expect, it } from "vitest";
import { perchLayout, perchRows, popoverShift, slotCentre } from "./perch-model";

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

describe("slotCentre", () => {
  it("one person sits in the middle of the perch", () => {
    expect(slotCentre(654, 40, 1, 0)).toBe(327);
  });

  it("the branch is centred, so the slots go out from the middle", () => {
    // 4 × 124 + 3 × 18 = 550 wide, in 654: starts at 52.
    expect(slotCentre(654, 18, 4, 0)).toBe(114);
    expect(slotCentre(654, 18, 4, 3)).toBe(540);
  });
});

describe("popoverShift", () => {
  it("stays centred when the whole popover fits", () => {
    expect(popoverShift(327, 260, 654)).toBe(0);
  });

  it("fits exactly at either end: no shift", () => {
    expect(popoverShift(130, 260, 654)).toBe(0);
    expect(popoverShift(524, 260, 654)).toBe(0);
  });

  it("too far left: moves right until its left edge is at 0", () => {
    expect(popoverShift(114, 260, 654)).toBe(16);
  });

  it("too far right: moves left until its right edge is at the container's", () => {
    expect(popoverShift(540, 260, 654)).toBe(-16);
  });

  it("a container narrower than the popover: aligns the left edge", () => {
    expect(popoverShift(100, 260, 200)).toBe(30);
    expect(popoverShift(180, 260, 200)).toBe(-50);
  });
});
