import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Calls `cb(hidden)` when the app window becomes minimized/hidden or comes back (each change
 * once). WebView2 keeps `document.visibilityState = "visible"` while minimized, so the
 * Tauri window state is asked on resize and focus events. Outside Tauri (`npm run dev` in a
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
  const unlisteners = [win.onResized(check), win.onFocusChanged(check)];
  check();
  return () => {
    stopped = true;
    for (const u of unlisteners) void u.then((f) => f(), () => {});
  };
}
