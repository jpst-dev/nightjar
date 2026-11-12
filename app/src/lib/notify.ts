// The page side of mention toasts (`app/src-tauri/src/notify.rs`). When a toast shows and what it says is
// decided in `chat/notify.ts`; this only asks Rust to show it and hears which chat a click on one opens.
// Only inside Tauri: the plugin's own JS API and permissions are not used.
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

/** Shows a mention's toast; a failure is logged, never thrown. */
export function notifyMention(channelId: number, t: { title: string; body: string }): void {
  if (!isTauri()) return;
  invoke("notify_mention", { channelId, title: t.title, body: t.body }).catch((e: unknown) =>
    console.warn("notify: show failed", e),
  );
}

/** Calls `cb(channelId)` when a click on a toast brought the window up. Returns the unsubscribe. */
export function onNotificationOpen(cb: (channelId: number) => void): () => void {
  if (!isTauri()) return () => {};
  let stopped = false;
  const off = listen<unknown>("notification-open", (e) => {
    if (!stopped && Number.isSafeInteger(e.payload)) cb(e.payload as number);
  }).catch((e: unknown) => {
    console.warn("notify: listen failed", e);
    return () => {};
  });
  return () => {
    if (stopped) return;
    stopped = true;
    void off.then((f) => f());
  };
}
