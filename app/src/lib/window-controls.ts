import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

/**
 * Controls for the custom title bar (the window has no native frame). The strip's X calls
 * `close()`, which reaches `tray.rs`'s `CloseRequested` handler like a native close would, so
 * "close to tray" and leaving the call stay in Rust.
 */
export type WindowControls = {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  /** Calls `cb(maximized)` with the current state, then once per change; returns the unsubscribe. */
  watchMaximized(cb: (maximized: boolean) => void): () => void;
};

/** The main window's controls; null outside Tauri (`npm run dev` in a browser). */
export function nativeWindowControls(): WindowControls | null {
  if (!isTauri()) return null;
  const win = getCurrentWindow();
  // Fire and forget: a failed command is logged, never thrown into a click handler.
  const run = (cmd: "minimize" | "toggleMaximize" | "close") => () => {
    win[cmd]().catch((e: unknown) => console.warn(`window: ${cmd} failed`, e));
  };
  return {
    minimize: run("minimize"),
    toggleMaximize: run("toggleMaximize"),
    close: run("close"),
    watchMaximized(cb) {
      // null so the first answer is always reported.
      let last: boolean | null = null;
      let stopped = false;
      let checking: Promise<void> = Promise.resolve();
      const check = () => {
        // Serialized: answers come back in order, so the last one decides.
        checking = checking.then(async () => {
          try {
            const maximized = await win.isMaximized();
            if (stopped || maximized === last) return;
            last = maximized;
            cb(maximized);
          } catch (e) {
            console.warn("window: maximized check failed", e);
          }
        });
      };
      // Failures are handled at registration (no unhandled rejection before the unsubscribe).
      const unlisten = win.onResized(check).catch((e: unknown) => {
        console.warn("window: listen failed", e);
        return () => {};
      });
      check();
      return () => {
        stopped = true;
        void unlisten.then((f) => f());
      };
    },
  };
}
