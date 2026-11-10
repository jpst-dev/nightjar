import { beforeEach, describe, expect, it, vi } from "vitest";

const win = { minimized: false, visible: true };
const events = new Map<string, () => void>();

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMinimized: async () => win.minimized,
    isVisible: async () => win.visible,
    onResized: async () => () => {},
    onFocusChanged: async () => () => {},
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: () => void) => {
    events.set(name, handler);
    return () => events.delete(name);
  },
}));

import { watchWindowHidden } from "./window-visibility";

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe("watchWindowHidden", () => {
  beforeEach(() => {
    win.minimized = false;
    win.visible = true;
    events.clear();
  });

  it("re-checks on window-visibility (hide without a focus or resize event)", async () => {
    const cb = vi.fn();
    const stop = watchWindowHidden(cb);
    await flush();
    expect(cb).not.toHaveBeenCalled();

    win.visible = false;
    events.get("window-visibility")?.();
    await flush();
    expect(cb).toHaveBeenCalledWith(true);

    win.visible = true;
    events.get("window-visibility")?.();
    await flush();
    expect(cb).toHaveBeenLastCalledWith(false);
    expect(cb).toHaveBeenCalledTimes(2);

    stop();
    await flush();
    expect(events.has("window-visibility")).toBe(false);
  });
});
