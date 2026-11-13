import { describe, expect, it } from "vitest";
import { foldName, photoUrl, shownName } from "./people";

describe("shownName", () => {
  it("prefers the display name", () => {
    expect(shownName({ username: "cri", display_name: "Carlos" })).toBe("Carlos");
  });
  it("falls back to the login when null, empty or missing", () => {
    expect(shownName({ username: "cri", display_name: null })).toBe("cri");
    expect(shownName({ username: "cri", display_name: "" })).toBe("cri");
    expect(shownName({ username: "cri" })).toBe("cri");
  });
});

describe("photoUrl", () => {
  it("builds the files URL and is null without a name", () => {
    expect(photoUrl("http://h:1", "abc.webp")).toBe("http://h:1/files/abc.webp");
    expect(photoUrl("http://h:1", null)).toBeNull();
    expect(photoUrl("http://h:1", undefined)).toBeNull();
    expect(photoUrl("http://h:1", "")).toBeNull();
  });
});

describe("foldName", () => {
  it("drops accents and case", () => {
    expect(foldName("João")).toBe("joao");
    expect(foldName("ÁLVARO")).toBe("alvaro");
  });
});
