// The page side of the system tray (`app/src-tauri/src/tray.rs`). Quitting (tray "Sair", or the
// X with close-to-tray off) comes here as `quit-requested`: the call is left first, so the
// others see Nightjar go now, then `quit_now` ends the app. Only inside Tauri.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** How long quitting waits for the call to be left before it quits anyway. */
export const QUIT_LEAVE_TIMEOUT_MS = 2000;

export type QuitDeps = { leave(): Promise<void>; quitNow(): Promise<void> };

/** Leaves the call, then quits; a leave that fails or hangs past 2000 ms does not stop the quit. */
export async function quitAfterLeave(deps: QuitDeps): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, QUIT_LEAVE_TIMEOUT_MS);
  });
  const left = Promise.resolve()
    .then(() => deps.leave())
    .catch((e: unknown) => console.warn("tray: leave before quit failed", e));
  await Promise.race([left, timeout]);
  clearTimeout(timer);
  await deps.quitNow();
}

/** What the tray needs from the screen that owns the call (the Shell, while logged in). */
export type TrayHandlers = { leave(): Promise<void>; toggleMute(): void };

let handlers: TrayHandlers | null = null;

/** Sets the call's handlers; the returned function clears them (if still these). */
export function setTrayHandlers(h: TrayHandlers): () => void {
  handlers = h;
  return () => {
    if (handlers === h) handlers = null;
  };
}

/** Leaves the call (2 s limit, as quitting does), then runs `fn`. The updater's install goes this way. */
export function runAfterLeave(fn: () => Promise<void>): Promise<void> {
  return quitAfterLeave({ leave: () => handlers?.leave() ?? Promise.resolve(), quitNow: fn });
}

/** The call state the tray shows (icon, tooltip, mute entry text). */
export function setTrayState(inCall: boolean, muted: boolean): void {
  if (!isTauri()) return;
  invoke("tray_set_state", { inCall, muted }).catch((e: unknown) => console.warn("tray: set state failed", e));
}

/** Whether the X hides the window to the tray (otherwise it quits). */
export function setCloseToTray(on: boolean): void {
  if (!isTauri()) return;
  invoke("set_close_to_tray", { on }).catch((e: unknown) => console.warn("tray: set close-to-tray failed", e));
}

let quitting: Promise<void> | null = null;

function quit(): Promise<void> {
  quitting ??= quitAfterLeave({
    leave: () => handlers?.leave() ?? Promise.resolve(),
    quitNow: () => invoke<void>("quit_now"),
  }).catch((e: unknown) => {
    console.warn("tray: quit failed", e);
    quitting = null;
  });
  return quitting;
}

/**
 * Listens for the tray's events for the whole life of the page (on every screen, so quitting
 * works on the login screen too). Returns the unsubscribe.
 */
export function installTray(): () => void {
  if (!isTauri()) return () => {};
  let stopped = false;
  const offs = [
    listen("quit-requested", () => void quit()),
    // The dock's own mute path (mute wins over push-to-talk); ignored without a call screen.
    listen("tray-mute", () => handlers?.toggleMute()),
  ].map((p) =>
    p.catch((e: unknown) => {
      console.warn("tray: listen failed", e);
      return () => {};
    }),
  );
  return () => {
    if (stopped) return;
    stopped = true;
    for (const off of offs) void off.then((f) => f());
  };
}
