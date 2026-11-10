// Push-to-talk on the page: the native key state (Rust hooks, `ptt` event), the settings and
// the mute decide the talk state of the call Mic's gate (`Call.setTalk`). Pure apart from the
// injected native calls; the Tauri side is `lib/ptt-native.ts`. The binding (and so the native
// hooks) is sent only while in a call (`setInCall`); outside one the native side has none.
import type { PttBinding, Settings, SettingsStore } from "../settings/settings";

/**
 * The gate's talk state: `null` = push-to-talk off (the gate alone decides), `false` = closed,
 * `true` = key held or inside its release time. Muted always wins: never `true` while muted.
 */
export function talkState(p: {
  enabled: boolean;
  pressed: boolean;
  muted: boolean;
  releasePending: boolean;
}): boolean | null {
  if (!p.enabled) return null;
  if (p.muted) return false;
  return p.pressed || p.releasePending;
}

export type PttDeps = {
  settings: Pick<SettingsStore, "get" | "subscribe">;
  /** `ptt_set_binding`, in call order; rejects with the error code. */
  setBinding(binding: PttBinding | null): Promise<void>;
  /** `ptt_capture_next`; rejects with `"cancelled"` (Escape, a newer capture, a binding sent). */
  captureNext(): Promise<PttBinding>;
  /** `ptt_key_name`. */
  keyName(binding: PttBinding): Promise<string>;
  /** The `ptt` event. Returns the unsubscribe. */
  onPressed(fn: (pressed: boolean) => void): () => void;
  /** The native side gave up re-installing a hook Windows dropped: it has no binding any more. */
  onLost(fn: () => void): () => void;
  setTalk(open: boolean | null): void;
};

export type PttView = {
  /** Push-to-talk is on and has a key. */
  enabled: boolean;
  /** Name of the saved binding (on or off); null while unknown. */
  keyName: string | null;
  talk: boolean | null;
  /**
   * On and in a call, but the key could not be hooked (or the hook was lost): closed until
   * `resync` works.
   */
  failed: boolean;
};

export type Ptt = {
  view(): PttView;
  subscribe(fn: () => void): () => void;
  setMuted(muted: boolean): void;
  /** In a call (connecting included): only then is the binding sent; leaving sends none. */
  setInCall(inCall: boolean): void;
  /** Waits for the next key or side/middle button (see `PttDeps.captureNext`); binds nothing. */
  capture(): Promise<PttBinding>;
  /** Sends the current binding again: retries after a failure, and cancels a waiting capture. */
  resync(): void;
  /** Stops listening and removes the native binding. */
  dispose(): void;
};

export function sameBinding(a: PttBinding | null, b: PttBinding | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.kind === "key") return b.kind === "key" && a.vk === b.vk;
  return b.kind === "mouse" && a.button === b.button;
}

/** The binding push-to-talk uses: none while it is off. */
function configured(s: Settings): PttBinding | null {
  return s.pttEnabled ? s.pttBinding : null;
}

export function createPtt(deps: PttDeps): Ptt {
  const listeners = new Set<() => void>();
  let disposed = false;
  let pressed = false;
  let muted = false;
  let inCall = false;
  let releaseTimer: ReturnType<typeof setTimeout> | null = null;
  let failed = false;
  /** The binding last sent to the native side (null after it reported it lost). */
  let sent: PttBinding | null = null;
  let sendSeq = 0;
  let named: { binding: PttBinding | null; name: string | null } = { binding: null, name: null };
  let appliedTalk: boolean | null | undefined;
  let view: PttView = { enabled: false, keyName: null, talk: null, failed: false };

  const clearRelease = () => {
    if (releaseTimer !== null) clearTimeout(releaseTimer);
    releaseTimer = null;
  };

  /** The press in progress is over: the mic closes without the release time. */
  const endPress = () => {
    pressed = false;
    clearRelease();
  };

  const update = () => {
    if (disposed) return;
    const s = deps.settings.get();
    const enabled = configured(s) !== null;
    const talk = talkState({ enabled, pressed, muted, releasePending: releaseTimer !== null });
    if (talk !== appliedTalk) {
      appliedTalk = talk;
      deps.setTalk(talk);
    }
    const keyName = sameBinding(named.binding, s.pttBinding) ? named.name : null;
    const next: PttView = { enabled, keyName, talk, failed: enabled && inCall && failed };
    if (
      next.enabled !== view.enabled ||
      next.keyName !== view.keyName ||
      next.talk !== view.talk ||
      next.failed !== view.failed
    ) {
      view = next;
      for (const fn of [...listeners]) fn();
    }
  };

  const fail = () => {
    failed = true;
    endPress();
    update();
  };

  const send = (binding: PttBinding | null) => {
    sent = binding;
    const seq = ++sendSeq;
    deps.setBinding(binding).then(
      () => {
        if (disposed || seq !== sendSeq) return;
        failed = false;
        update();
      },
      (code: unknown) => {
        if (disposed || seq !== sendSeq) return;
        console.warn("ptt: set binding failed", code);
        if (binding !== null) fail();
      },
    );
  };

  const resolveName = (binding: PttBinding | null) => {
    if (sameBinding(named.binding, binding)) return;
    named = { binding, name: null };
    if (binding === null) return;
    deps.keyName(binding).then(
      (name) => {
        if (!sameBinding(named.binding, binding)) return;
        named = { binding, name };
        update();
      },
      (e: unknown) => console.warn("ptt: key name failed", e),
    );
  };

  /** The binding the native side must have: none while off or outside a call. */
  const wanted = (s: Settings) => (inCall ? configured(s) : null);

  const onSettings = () => {
    if (disposed) return;
    const s = deps.settings.get();
    const b = wanted(s);
    if (!sameBinding(b, sent)) {
      // Another key (or none): whatever was held belonged to the old one.
      endPress();
      send(b);
    }
    resolveName(s.pttBinding);
    update();
  };

  const offSettings = deps.settings.subscribe(onSettings);
  const offPressed = deps.onPressed((p) => {
    if (disposed) return;
    if (p) {
      // Not hooked (or no call, so no hook): a stale press must not open the mic.
      if (failed || !inCall) return;
      pressed = true;
      clearRelease();
    } else if (pressed) {
      pressed = false;
      const ms = Math.max(0, Math.round(deps.settings.get().pttReleaseMs));
      if (ms > 0 && !muted) {
        releaseTimer = setTimeout(() => {
          releaseTimer = null;
          update();
        }, ms);
      }
    }
    update();
  });
  const offLost = deps.onLost(() => {
    if (disposed) return;
    console.warn("ptt: hook lost");
    sent = null;
    fail();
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
    setMuted(m) {
      if (m === muted) return;
      muted = m;
      if (m) clearRelease();
      update();
    },
    setInCall(c) {
      if (disposed || c === inCall) return;
      inCall = c;
      // Out of a call no hook exists, so there is nothing left to report as failed.
      if (!c) failed = false;
      onSettings();
    },
    capture: () => deps.captureNext(),
    resync() {
      if (disposed) return;
      send(wanted(deps.settings.get()));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      offSettings();
      offPressed();
      offLost();
      clearRelease();
      listeners.clear();
      deps.setBinding(null).catch((e: unknown) => console.warn("ptt: set binding failed", e));
    },
  };
}
