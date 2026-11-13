import { describe, expect, it } from "vitest";
import { createSaveGuard } from "./save-guard";

describe("createSaveGuard", () => {
  it("refuses a second begin until end", () => {
    const g = createSaveGuard();
    expect(g.begin()).toBe(true);
    expect(g.begin()).toBe(false);
    g.end();
    expect(g.begin()).toBe(true);
  });
});
