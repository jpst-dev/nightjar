import { describe, expect, it } from "vitest";
import { soundsDryRun } from "./sounds-dry-run";

describe("soundsDryRun", () => {
  it("is false outside Tauri without the env flag", async () => {
    await expect(soundsDryRun()).resolves.toBe(false);
  });
});
