import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = true;
const win = {
  maximized: false,
  failNextCheck: false,
  resizeHandler: null as (() => void) | null,
  minimize: vi.fn(),
  toggleMaximize: vi.fn(),
  close: vi.fn(),
};

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMaximized: async () => {
      if (win.failNextCheck) {
        win.failNextCheck = false;
        throw new Error("boom");
      }
      return win.maximized;
    },
    onResized: async (handler: () => void) => {
      win.resizeHandler = handler;
      return () => {
        win.resizeHandler = null;
      };
    },
    minimize: win.minimize,
    toggleMaximize: win.toggleMaximize,
    close: win.close,
  }),
}));

import { nativeWindowControls } from "./window-controls";

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};
const resized = () => win.resizeHandler?.();

describe("nativeWindowControls", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    tauri = true;
    win.maximized = false;
    win.failNextCheck = false;
    win.resizeHandler = null;
    for (const cmd of ["minimize", "toggleMaximize", "close"] as const) {
      win[cmd].mockReset().mockResolvedValue(undefined);
    }
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  it("outside_tauri_there_are_no_controls", () => {
    tauri = false;
    expect(nativeWindowControls()).toBeNull();
  });

  it("reports_the_initial_state_then_each_change_once", async () => {
    const cb = vi.fn();
    nativeWindowControls()!.watchMaximized(cb);
    await flush();
    expect(cb).toHaveBeenCalledWith(false);
    resized(); // no change
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
    win.maximized = true; // e.g. Win+Up or a double-click on a drag region
    resized();
    await flush();
    expect(cb).toHaveBeenLastCalledWith(true);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it("a_failed_check_is_logged_and_the_watch_goes_on", async () => {
    const cb = vi.fn();
    win.failNextCheck = true;
    nativeWindowControls()!.watchMaximized(cb);
    await flush();
    expect(warn).toHaveBeenCalledWith("window: maximized check failed", expect.any(Error));
    expect(cb).not.toHaveBeenCalled();
    win.maximized = true;
    resized();
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenLastCalledWith(true);
  });

  it("stop_unlistens_and_drops_late_answers", async () => {
    const cb = vi.fn();
    const stop = nativeWindowControls()!.watchMaximized(cb);
    stop();
    await flush();
    expect(cb).not.toHaveBeenCalled();
    expect(win.resizeHandler).toBeNull();
  });

  it.each(["minimize", "toggleMaximize", "close"] as const)(
    "%s_failure_is_logged_not_thrown",
    async (cmd) => {
      win[cmd].mockRejectedValue(new Error("nope"));
      expect(() => nativeWindowControls()![cmd]()).not.toThrow();
      await flush();
      expect(warn).toHaveBeenCalledWith(`window: ${cmd} failed`, expect.any(Error));
    },
  );

  it.each(["minimize", "toggleMaximize", "close"] as const)("%s_calls_the_window", (cmd) => {
    nativeWindowControls()![cmd]();
    expect(win[cmd]).toHaveBeenCalledTimes(1);
  });
});
