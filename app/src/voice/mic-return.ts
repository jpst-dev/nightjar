// Going back to the chosen input when it comes back (D6). Pure: the Mic injects devices, swaps and timers.

/** The part of a MediaDeviceInfo the match needs. */
export type InputDevice = { kind: string; deviceId: string; label: string };

/** The person's choice: its id and, when known, its label (for a re-plug under a new id). */
export type Chosen = { deviceId: string; label: string | null };

/** Windows fires several `devicechange` per plug: one check this long after the last (same as the listen-only retry). */
export const RETURN_DELAY_MS = 1000;

/** Ids that are never a device of their own (Windows' default and communications entries). */
const PSEUDO_IDS = new Set(["default", "communications", ""]);

/**
 * A label without what a re-plug can change: surrounding spaces and Windows' instance prefix inside the
 * parenthesis ("Microfone (2- HyperX)" → "Microfone (HyperX)"). Chromium's "(vid:pid)" suffix stays.
 */
export function normalizeLabel(label: string): string {
  return label.trim().replace(/\(\d+- /, "(");
}

/**
 * The id the chosen input has now: its own id when listed, else the one input with the same normalized label (two
 * are ambiguous: none). Null when it is not connected.
 */
export function findChosen(devices: readonly InputDevice[], chosen: Chosen): string | null {
  const inputs = devices.filter((d) => d.kind === "audioinput" && !PSEUDO_IDS.has(d.deviceId));
  if (inputs.some((d) => d.deviceId === chosen.deviceId)) return chosen.deviceId;
  const label = chosen.label === null ? "" : normalizeLabel(chosen.label);
  if (label === "") return null;
  const same = inputs.filter((d) => normalizeLabel(d.label) === label);
  return same.length === 1 ? same[0].deviceId : null;
}

/** The id to go back to: only with a choice (not "Padrão do sistema"), not attached, and listed again. */
export function returnTarget(s: {
  chosen: Chosen | null;
  attachedId: string | null;
  devices: readonly InputDevice[];
}): string | null {
  if (s.chosen === null || s.attachedId === s.chosen.deviceId) return null;
  const id = findChosen(s.devices, s.chosen);
  return id === null || id === s.attachedId ? null : id;
}

/** Settings with the choice's new id (a re-plug under a new id), or null when nothing is to save. */
export function returnedSettings<S extends { inputDeviceId: string | null }>(current: S, from: string, to: string): S | null {
  if (from === to || current.inputDeviceId !== from) return null;
  return { ...current, inputDeviceId: to };
}

export type InputReturnDeps = {
  /** The choice now (null = "Padrão do sistema"). */
  chosen(): Chosen | null;
  /** The device of the attached capture (null = the system default). */
  attachedId(): string | null;
  enumerate(): Promise<readonly InputDevice[]>;
  /** Swaps back to `id` (yielding to the person's swaps); true when it was applied. */
  returnTo(id: string): Promise<boolean>;
  /** Back on the choice: `to` differs from `from` after a re-plug under a new id. */
  onReturned(r: { from: string; to: string }): void;
  onError(err: unknown): void;
  stopped(): boolean;
};

/**
 * `event()` on each `devicechange` (or after a fallback): one check `delayMs` after the last. A check does nothing,
 * without enumerating, unless the capture runs off the choice; then it goes back when the choice is listed again. A
 * failure goes to `onError` and the next event tries again.
 */
export function createInputReturn(deps: InputReturnDeps, delayMs = RETURN_DELAY_MS): { event(): void; dispose(): void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const offChoice = () => {
    const c = deps.chosen();
    return c !== null && deps.attachedId() !== c.deviceId;
  };
  const check = async () => {
    if (deps.stopped() || !offChoice()) return;
    try {
      const devices = await deps.enumerate();
      if (deps.stopped()) return;
      const chosen = deps.chosen();
      const id = returnTarget({ chosen, attachedId: deps.attachedId(), devices });
      if (id === null || chosen === null) return;
      const applied = await deps.returnTo(id);
      if (applied && !deps.stopped()) deps.onReturned({ from: chosen.deviceId, to: id });
    } catch (err) {
      if (!deps.stopped()) deps.onError(err);
    }
  };
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  return {
    event() {
      clear();
      timer = setTimeout(() => {
        timer = null;
        void check();
      }, delayMs);
    },
    dispose: clear,
  };
}
