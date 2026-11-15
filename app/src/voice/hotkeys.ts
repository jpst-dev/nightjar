// The mute and deafen hotkeys on the page: the settings and the call decide which keys the native side
// (`app/src-tauri/src/ptt.rs`, `hotkeys.rs`) has, and its `hotkey` event runs the action. Pure apart from the
// injected native calls; the Tauri side is `lib/ptt-native.ts`. Like push-to-talk, the keys are sent only while in a
// call (`setInCall`); outside one the native side has none, and leaving sends none.
import type { PttBinding, Settings, SettingsStore } from "../settings/settings";
import { sameBinding } from "./ptt";

export type HotkeyAction = "mute" | "deafen";

export type HotkeysDeps = {
  settings: Pick<SettingsStore, "get" | "subscribe">;
  /** `hotkeys_set`, in call order; rejects with the error code. */
  setKeys(mute: PttBinding | null, deafen: PttBinding | null): Promise<void>;
  /** `ptt_key_name`. */
  keyName(binding: PttBinding): Promise<string>;
  /** The `hotkey` event. Returns the unsubscribe. */
  onAction(fn: (action: HotkeyAction) => void): () => void;
  /** The native side gave up re-installing a hook Windows dropped: it has no hotkeys any more. */
  onLost(fn: () => void): () => void;
  /** Runs the action through the buttons' own functions (`dispatchHotkey`). */
  act(action: HotkeyAction): void;
};

export type HotkeysView = {
  /** Names of the saved keys; null while unknown or without a key. */
  muteName: string | null;
  deafenName: string | null;
  /** In a call with a key, but the keys could not be hooked (or the hook was lost): dead until `resync` works. */
  failed: boolean;
};

export type Hotkeys = {
  view(): HotkeysView;
  subscribe(fn: () => void): () => void;
  /** In a call (connecting included): only then are the keys sent; leaving sends none. */
  setInCall(inCall: boolean): void;
  /** Sends the current keys again: retries after a failure, and cancels a waiting capture. */
  resync(): void;
  /** Stops listening and removes the native keys. */
  dispose(): void;
};

/** The mute key is the mic button (`micClick`), the deafen key the audio button (`toggleAudio("deafen")`). */
export function dispatchHotkey(action: HotkeyAction, buttons: { mute(): void; deafen(): void }): void {
  if (action === "mute") buttons.mute();
  else buttons.deafen();
}

type Keys = { mute: PttBinding | null; deafen: PttBinding | null };

const NO_KEYS: Keys = { mute: null, deafen: null };

function sameKeys(a: Keys, b: Keys): boolean {
  return sameBinding(a.mute, b.mute) && sameBinding(a.deafen, b.deafen);
}

function saved(s: Settings): Keys {
  return { mute: s.hotkeyMute, deafen: s.hotkeyDeafen };
}

export function createHotkeys(deps: HotkeysDeps): Hotkeys {
  const listeners = new Set<() => void>();
  let disposed = false;
  let inCall = false;
  let failed = false;
  /** The keys last sent to the native side. */
  let sent: Keys | null = null;
  let sendSeq = 0;
  const names = new Map<string, string>();
  let view: HotkeysView = { muteName: null, deafenName: null, failed: false };

  const nameOf = (b: PttBinding | null) => (b === null ? null : (names.get(JSON.stringify(b)) ?? null));

  const update = () => {
    if (disposed) return;
    const keys = saved(deps.settings.get());
    const hasKey = keys.mute !== null || keys.deafen !== null;
    const next: HotkeysView = {
      muteName: nameOf(keys.mute),
      deafenName: nameOf(keys.deafen),
      failed: failed && inCall && hasKey,
    };
    if (next.muteName !== view.muteName || next.deafenName !== view.deafenName || next.failed !== view.failed) {
      view = next;
      for (const fn of [...listeners]) fn();
    }
  };

  const send = (keys: Keys) => {
    sent = keys;
    const seq = ++sendSeq;
    deps.setKeys(keys.mute, keys.deafen).then(
      () => {
        if (disposed || seq !== sendSeq) return;
        failed = false;
        update();
      },
      (code: unknown) => {
        if (disposed || seq !== sendSeq) return;
        console.warn("hotkeys: set failed", code);
        if (keys.mute !== null || keys.deafen !== null) {
          failed = true;
          update();
        }
      },
    );
  };

  const resolveNames = (keys: Keys) => {
    for (const b of [keys.mute, keys.deafen]) {
      if (b === null) continue;
      const id = JSON.stringify(b);
      if (names.has(id)) continue;
      deps.keyName(b).then(
        (name) => {
          names.set(id, name);
          update();
        },
        (e: unknown) => console.warn("hotkeys: key name failed", e),
      );
    }
  };

  /** The keys the native side must have: none outside a call. */
  const wanted = (s: Settings): Keys => (inCall ? saved(s) : NO_KEYS);

  const onSettings = () => {
    if (disposed) return;
    const s = deps.settings.get();
    const keys = wanted(s);
    if (sent === null || !sameKeys(keys, sent)) send(keys);
    resolveNames(saved(s));
    update();
  };

  const offSettings = deps.settings.subscribe(onSettings);
  const offAction = deps.onAction((action) => {
    // A stale event from before a leave (or the dispose) does nothing.
    if (disposed || !inCall) return;
    deps.act(action);
  });
  const offLost = deps.onLost(() => {
    if (disposed) return;
    console.warn("hotkeys: hook lost");
    sent = NO_KEYS;
    failed = true;
    update();
  });
  onSettings();

  return {
    view: () => view,
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    setInCall(c) {
      if (disposed || c === inCall) return;
      inCall = c;
      // Out of a call no hook exists, so there is nothing left to report as failed.
      if (!c) failed = false;
      onSettings();
    },
    resync() {
      if (disposed) return;
      send(wanted(deps.settings.get()));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offSettings();
      offAction();
      offLost();
      listeners.clear();
      deps.setKeys(null, null).catch((e: unknown) => console.warn("hotkeys: set failed", e));
    },
  };
}
