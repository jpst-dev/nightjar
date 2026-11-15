// The Tauri side of push-to-talk (`app/src-tauri/src/ptt.rs`): commands and events for
// `voice/ptt.ts`. Only inside Tauri; outside it (`npm run dev` in a browser) there is no PTT.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { PttBinding } from "../settings/settings";
import type { HotkeyAction, HotkeysDeps } from "../voice/hotkeys";
import type { PttDeps } from "../voice/ptt";

/**
 * Every `ptt_set_binding` of the page, one after the other: async commands may run in
 * parallel, and the last binding asked for must be the one that stays.
 */
let bindingQueue: Promise<unknown> = Promise.resolve();

function setBinding(binding: PttBinding | null): Promise<void> {
  const next = bindingQueue.then(() => invoke<void>("ptt_set_binding", { binding }));
  bindingQueue = next.catch(() => {});
  return next;
}

/** `listen` with a synchronous unsubscribe (also before the listener is registered). */
function subscribe<T>(event: string, fn: (payload: T) => void): () => void {
  let stopped = false;
  let off: (() => void) | null = null;
  listen<T>(event, (e) => {
    if (!stopped) fn(e.payload);
  }).then(
    (unlisten) => {
      if (stopped) unlisten();
      else off = unlisten;
    },
    (e: unknown) => console.warn(`ptt: listen ${event} failed`, e),
  );
  return () => {
    stopped = true;
    off?.();
  };
}

/** Every `hotkeys_set` of the page, one after the other, like `ptt_set_binding`. */
let keysQueue: Promise<unknown> = Promise.resolve();

function setKeys(mute: PttBinding | null, deafen: PttBinding | null): Promise<void> {
  const next = keysQueue.then(() => invoke<void>("hotkeys_set", { mute, deafen }));
  keysQueue = next.catch(() => {});
  return next;
}

/** The mute and deafen hotkeys (`voice/hotkeys.ts`): same worker and hooks as push-to-talk. */
export function nativeHotkeyDeps(): Omit<HotkeysDeps, "settings" | "act"> {
  return {
    setKeys,
    keyName: (binding) => invoke<string>("ptt_key_name", { binding }),
    onAction: (fn) => subscribe<{ action: HotkeyAction }>("hotkey", (p) => fn(p.action)),
    onLost: (fn) => subscribe<null>("hotkeys_lost", () => fn()),
  };
}

export function nativePttDeps(): Omit<PttDeps, "settings" | "setTalk"> {
  return {
    setBinding,
    captureNext: () => invoke<PttBinding>("ptt_capture_next"),
    keyName: (binding) => invoke<string>("ptt_key_name", { binding }),
    onPressed: (fn) => subscribe<{ pressed: boolean }>("ptt", (p) => fn(p.pressed)),
    onLost: (fn) => subscribe<null>("ptt_hook_lost", () => fn()),
  };
}
