/** How long keys stay blocked after the capture answered (its own key event may come later). */
export const GUARD_AFTER_MS = 300;
/**
 * After the capture answered, how long the page trusts what it thinks is held. Past it the
 * guard ends on the next key-up of any key (or a blur), not at once: the chosen key may still be
 * held, and its auto-repeat would press the focused button.
 */
export const GUARD_MAX_MS = 2000;

/**
 * When the page may take the keyboard back after a `Definir tecla` capture: once the capture
 * answered (`settle`) and the keys pressed for it are up again, plus `GUARD_AFTER_MS`. A key-up
 * that goes to another window (Alt+Tab) never comes back, so a blur forgets the held keys, and
 * `GUARD_MAX_MS` after the answer the held keys are forgotten too: the next key-up then ends
 * it. `onDone` runs once.
 */
export type CaptureGuard = {
  key(type: "keydown" | "keyup", code: string): void;
  blur(): void;
  /** The capture answered. */
  settle(): void;
  /** Stops the timers; `onDone` will not run. */
  dispose(): void;
};

export function createCaptureGuard(onDone: () => void): CaptureGuard {
  const held = new Set<string>();
  let settled = false;
  let capped = false;
  let ended = false;
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let cap: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    ended = true;
    clearTimeout(quiet);
    clearTimeout(cap);
  };
  const end = () => {
    if (ended) return;
    stop();
    onDone();
  };
  const later = () => {
    if (!settled || ended) return;
    clearTimeout(quiet);
    quiet = setTimeout(() => {
      if (held.size === 0) end();
    }, GUARD_AFTER_MS);
  };

  return {
    key(type, code) {
      if (type === "keydown") {
        // Past the cap only a key-up ends it; auto-repeat keydowns change nothing.
        if (!capped) held.add(code);
      } else if (capped) {
        end();
      } else {
        held.delete(code);
        later();
      }
    },
    blur() {
      held.clear();
      later();
    },
    settle() {
      if (settled || ended) return;
      settled = true;
      later();
      cap = setTimeout(() => {
        capped = true;
        held.clear();
        // A "keys up" wait in flight would now see nothing held and end with the key down.
        clearTimeout(quiet);
      }, GUARD_MAX_MS);
    },
    dispose: stop,
  };
}
