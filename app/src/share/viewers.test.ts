import { describe, expect, it } from "vitest";
import { viewerSound } from "./viewers";

describe("viewerSound", () => {
  it("join when someone was added", () => {
    expect(viewerSound([1], [1, 2], false)).toBe("viewerJoin");
  });
  it("join wins when one left and one came", () => {
    expect(viewerSound([1], [2], false)).toBe("viewerJoin");
  });
  it("leave when someone left", () => {
    expect(viewerSound([1, 2], [1], false)).toBe("viewerLeave");
  });
  it("nothing when quiet", () => {
    expect(viewerSound([1], [1, 2], true)).toBeNull();
    expect(viewerSound([1, 2], [1], true)).toBeNull();
  });
  it("nothing when this app is not sharing", () => {
    expect(viewerSound([1], [1, 2], false, false)).toBeNull();
    expect(viewerSound([1, 2], [1], false, false)).toBeNull();
    expect(viewerSound([1], [1, 2], false, true)).toBe("viewerJoin");
  });
  it("nothing when unchanged", () => {
    expect(viewerSound([1, 2], [2, 1], false)).toBeNull();
    expect(viewerSound([], [], false)).toBeNull();
  });
});
