import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Calls `cb(hidden)` when the app window becomes minimized/hidden or comes back (each change
 * once). WebView2 keeps `document.visibilityState = "visible"` while minimized, so the
 * Tauri window state is asked on resize and focus events, and on `window-visibility`, which
 * Rust emits after it hides or shows the window (a close sent to an inactive window, e.g. from
 * the taskbar thumbnail, hides it with no focus or resize event). Outside Tauri (`npm run dev` in a
 * browser) it never calls back. Returns the unsubscribe.
 */
export function watchWindowHidden(cb: (hidden: boolean) => void): () => void {
  if (!isTauri()) return () => {};
  const win = getCurrentWindow();
  let last = false;
  let stopped = false;
  let checking: Promise<void> = Promise.resolve();
  const check = () => {
    // Serialized: answers come back in order, so the last one decides.
    checking = checking.then(async () => {
      try {
        const [minimized, visible] = await Promise.all([win.isMinimized(), win.isVisible()]);
        const hidden = minimized || !visible;
        if (stopped || hidden === last) return;
        last = hidden;
        cb(hidden);
      } catch (e) {
        console.warn("window: visibility check failed", e);
      }
    });
  };
  // Failures are handled at registration (no unhandled rejection before the unsubscribe).
  const unlisteners = [
    win.onResized(check),
    win.onFocusChanged(check),
    listen("window-visibility", check),
  ].map((p) =>
    p.catch((e: unknown) => {
      console.warn("window: listen failed", e);
      return () => {};
    }),
  );
  check();
  return () => {
    stopped = true;
    for (const u of unlisteners) void u.then((f) => f());
  };
}

/**
 * Calls `cb(focused)` when the app window gains or loses the focus: Tauri's focus events, plus one answer at start
 * (dropped if an event came first, since it is newer). Outside Tauri it follows the page's `focus` / `blur`, with no
 * answer at start. Returns the unsubscribe.
 */
export function watchWindowFocus(cb: (focused: boolean) => void): () => void {
  if (!isTauri()) {
    const onFocus = () => cb(true);
    const onBlur = () => cb(false);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
    };
  }
  const win = getCurrentWindow();
  let stopped = false;
  let heard = false;
  const unlisten = win
    .onFocusChanged(({ payload }) => {
      if (stopped) return;
      heard = true;
      cb(payload);
    })
    .catch((e: unknown) => {
      console.warn("window: listen failed", e);
      return () => {};
    });
  win.isFocused().then(
    (focused) => {
      if (!stopped && !heard) cb(focused);
    },
    (e: unknown) => console.warn("window: focus check failed", e),
  );
  return () => {
    stopped = true;
    void unlisten.then((f) => f());
  };
}
