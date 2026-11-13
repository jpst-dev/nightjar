import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = false;
const invoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri, invoke: (...a: unknown[]) => invoke(...a) }));

import { soundsDryRun } from "./sounds-dry-run";

describe("soundsDryRun", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    tauri = false;
    invoke.mockReset();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    warn.mockRestore();
  });

  it("is false outside Tauri without the env flag", async () => {
    await expect(soundsDryRun()).resolves.toBe(false);
  });

  it("the env flag counts in a dev build", async () => {
    vi.stubEnv("VITE_NIGHTJAR_SOUNDS_DRY_RUN", "1");
    vi.stubEnv("DEV", true);
    await expect(soundsDryRun()).resolves.toBe(true);
  });

  it("the env flag is ignored in a release build", async () => {
    vi.stubEnv("VITE_NIGHTJAR_SOUNDS_DRY_RUN", "1");
    vi.stubEnv("DEV", false);
    await expect(soundsDryRun()).resolves.toBe(false);
  });

  it("in Tauri the command's answer counts", async () => {
    tauri = true;
    invoke.mockResolvedValue(true);
    await expect(soundsDryRun()).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledWith("call_sounds_dry_run");
  });

  it("a failed ask is false and logged", async () => {
    tauri = true;
    invoke.mockRejectedValue(new Error("nope"));
    await expect(soundsDryRun()).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith("sounds: dry run check failed", expect.any(Error));
  });
});
