import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = false;
const invoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri, invoke: (...a: unknown[]) => invoke(...a) }));

import { updateNative } from "./native";

const flush = () => new Promise<void>((r) => setTimeout(r, 0));

describe("updateNative", () => {
  let warn: ReturnType<typeof vi.spyOn>;
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    tauri = false;
    invoke.mockReset();
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    info = vi.spyOn(console, "info").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    warn.mockRestore();
    info.mockRestore();
  });

  it("outside Tauri everything is disabled", async () => {
    const n = updateNative();
    await expect(n.status()).resolves.toEqual({ enabled: false, version: "" });
    await expect(n.check()).rejects.toBe("disabled");
    await expect(n.download()).rejects.toBe("disabled");
    await expect(n.install()).resolves.toBeUndefined();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("the fake offers its version in a dev build, and its install only logs", async () => {
    vi.stubEnv("VITE_NIGHTJAR_UPDATE_FAKE", "0.3.0");
    vi.stubEnv("DEV", true);
    const n = updateNative();
    await expect(n.status()).resolves.toMatchObject({ enabled: true });
    expect((await n.status()).version).not.toBe("");
    await expect(n.check()).resolves.toBe("0.3.0");
    await expect(n.download()).resolves.toBe("0.3.0");
    let settled = false;
    void n.install().then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
    expect(info).toHaveBeenCalledWith("update install (fake)");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("the fake is ignored in a release build", async () => {
    vi.stubEnv("VITE_NIGHTJAR_UPDATE_FAKE", "0.3.0");
    vi.stubEnv("DEV", false);
    await expect(updateNative().status()).resolves.toEqual({ enabled: false, version: "" });
  });

  it("in Tauri the four commands are invoked", async () => {
    tauri = true;
    const n = updateNative();
    invoke.mockResolvedValueOnce({ enabled: true, version: "0.2.0" });
    await expect(n.status()).resolves.toEqual({ enabled: true, version: "0.2.0" });
    invoke.mockResolvedValueOnce("0.3.0");
    await expect(n.check()).resolves.toBe("0.3.0");
    invoke.mockRejectedValueOnce("download_failed");
    await expect(n.download()).rejects.toBe("download_failed");
    expect(invoke.mock.calls.map((c) => c[0])).toEqual(["updater_status", "updater_check", "updater_download"]);
  });

  it("a rejected install resolves; a successful one never settles", async () => {
    tauri = true;
    const n = updateNative();
    invoke.mockRejectedValueOnce("no_update");
    await expect(n.install()).resolves.toBeUndefined();
    expect(invoke).toHaveBeenLastCalledWith("updater_install");
    expect(warn).toHaveBeenCalledWith("update: install failed", "no_update");

    invoke.mockResolvedValueOnce(undefined);
    let settled = false;
    void n.install().then(() => (settled = true));
    await flush();
    expect(settled).toBe(false);
  });
});
