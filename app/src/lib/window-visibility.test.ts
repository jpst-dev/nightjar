import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let tauri = true;
const win = {
  minimized: false,
  visible: true,
  focused: true,
  focusHandler: null as ((e: { payload: boolean }) => void) | null,
  /** When set, `isFocused` waits until the test answers through `answerFocus`. */
  holdFocus: false,
  answerFocus: null as ((focused: boolean) => void) | null,
};
const events = new Map<string, () => void>();

vi.mock("@tauri-apps/api/core", () => ({ isTauri: () => tauri }));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    isMinimized: async () => win.minimized,
    isVisible: async () => win.visible,
    isFocused: () =>
      win.holdFocus
        ? new Promise<boolean>((resolve) => {
            win.answerFocus = resolve;
          })
        : Promise.resolve(win.focused),
    onResized: async () => () => {},
    onFocusChanged: async (handler: (e: { payload: boolean }) => void) => {
      win.focusHandler = handler;
      return () => {
        if (win.focusHandler === handler) win.focusHandler = null;
      };
    },
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: () => void) => {
    events.set(name, handler);
    return () => events.delete(name);
  },
}));

import { watchWindowFocus, watchWindowHidden } from "./window-visibility";

const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

describe("watchWindowHidden", () => {
  beforeEach(() => {
    tauri = true;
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

describe("watchWindowFocus", () => {
  beforeEach(() => {
    tauri = true;
    win.focused = true;
    win.focusHandler = null;
    win.holdFocus = false;
    win.answerFocus = null;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("watch_window_focus_outside_tauri_uses_focus_and_blur", () => {
    tauri = false;
    const listeners = new Map<string, () => void>();
    vi.stubGlobal("window", {
      addEventListener: (name: string, fn: () => void) => listeners.set(name, fn),
      removeEventListener: (name: string, fn: () => void) => {
        if (listeners.get(name) === fn) listeners.delete(name);
      },
    });
    const cb = vi.fn();
    const stop = watchWindowFocus(cb);
    listeners.get("blur")?.();
    expect(cb).toHaveBeenLastCalledWith(false);
    listeners.get("focus")?.();
    expect(cb).toHaveBeenLastCalledWith(true);
    expect(cb).toHaveBeenCalledTimes(2);
    stop();
    expect(listeners.size).toBe(0);
  });

  it("watch_window_focus_in_tauri_asks_once_then_follows_the_events", async () => {
    win.focused = false;
    const cb = vi.fn();
    const stop = watchWindowFocus(cb);
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenLastCalledWith(false);
    win.focusHandler?.({ payload: true });
    expect(cb).toHaveBeenLastCalledWith(true);
    stop();
    await flush();
    expect(win.focusHandler).toBeNull();
  });

  it("an_event_before_the_first_answer_wins", async () => {
    win.holdFocus = true;
    const cb = vi.fn();
    watchWindowFocus(cb);
    await flush();
    win.focusHandler?.({ payload: true });
    win.answerFocus?.(false);
    await flush();
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenLastCalledWith(true);
  });
});
