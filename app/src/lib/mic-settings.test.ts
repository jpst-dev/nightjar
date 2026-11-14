import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = true;
const invoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri, invoke: (...a: unknown[]) => invoke(...a) }));

import { openMicSettings } from "./mic-settings";

describe("openMicSettings", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    tauri = true;
    invoke.mockReset().mockResolvedValue(undefined);
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    warn.mockRestore();
    info.mockRestore();
  });

  it("invokes_the_fixed_command_without_arguments", async () => {
    await openMicSettings();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke.mock.calls[0]).toEqual(["open_mic_settings"]);
  });

  it("outside_tauri_only_logs", async () => {
    tauri = false;
    await openMicSettings();
    expect(invoke).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith("mic settings: not in Tauri, nothing opened");
  });

  it("a_failed_open_is_logged_not_thrown", async () => {
    const e = new Error("x");
    invoke.mockRejectedValue(e);
    await expect(openMicSettings()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith("mic settings: open failed", e);
  });
});
