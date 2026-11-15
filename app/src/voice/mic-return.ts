// Going back to the chosen input when it comes back (D6). Pure: the Mic injects devices, swaps and timers.

/** The part of a MediaDeviceInfo the match needs. */
export type InputDevice = { kind: string; deviceId: string; label: string };

/** The person's choice: its id and, when known, its label (for a re-plug under a new id). */
export type Chosen = { deviceId: string; label: string | null };

/** The label of a capture the Mic ran on the choice, for a choice saved without one. */
export type Learned = { id: string; label: string };

/** Windows fires several `devicechange` per plug: one check this long after the last (same as the listen-only retry). */
export const RETURN_DELAY_MS = 1000;

/** Ids that are never a device of their own for the label match (Windows' default and communications entries). */
const PSEUDO_IDS = new Set(["default", "communications", ""]);

/**
 * A label without what a re-plug can change: surrounding spaces and Windows' instance prefix inside the
 * parenthesis ("Microfone (2- HyperX)" → "Microfone (HyperX)"). Chromium's "(vid:pid)" suffix stays.
 */
export function normalizeLabel(label: string): string {
  return label.trim().replace(/\(\d+- /, "(");
}

/**
 * The id the chosen input has now: its own id when listed (any input, `communications` too), else the one input with
 * the same normalized label among the ids that were not listed when the choice went missing (`known`; null = no
 * snapshot, so no label match). Two are ambiguous: none. Null when it is not connected.
 */
export function findChosen(
  devices: readonly InputDevice[],
  chosen: Chosen,
  known: ReadonlySet<string> | null,
): string | null {
  const inputs = devices.filter((d) => d.kind === "audioinput" && d.deviceId !== "");
  if (inputs.some((d) => d.deviceId === chosen.deviceId)) return chosen.deviceId;
  const label = chosen.label === null ? "" : normalizeLabel(chosen.label);
  if (label === "" || known === null) return null;
  const same = inputs.filter(
    (d) => !PSEUDO_IDS.has(d.deviceId) && !known.has(d.deviceId) && normalizeLabel(d.label) === label,
  );
  return same.length === 1 ? same[0].deviceId : null;
}

/** The id to go back to: only with a choice (not "Padrão do sistema"), not attached, and listed again. */
export function returnTarget(s: {
  chosen: Chosen | null;
  attachedId: string | null;
  devices: readonly InputDevice[];
  known: ReadonlySet<string> | null;
}): string | null {
  if (s.chosen === null || s.attachedId === s.chosen.deviceId) return null;
  const id = findChosen(s.devices, s.chosen, s.known);
  return id === null || id === s.attachedId ? null : id;
}

/** Settings with the choice's new id (a re-plug under a new id), or null when nothing is to save. */
export function returnedSettings<S extends { inputDeviceId: string | null }>(current: S, from: string, to: string): S | null {
  if (from === to || current.inputDeviceId !== from) return null;
  return { ...current, inputDeviceId: to };
}

/** The Mic's choice: null for "Padrão do sistema"; the saved label wins, else the one learned for this id. */
export function chosenOf(id: string | null, savedLabel: string | null, learned: Learned | null): Chosen | null {
  if (id === null) return null;
  return { deviceId: id, label: savedLabel || (learned?.id === id ? learned.label : null) };
}

/**
 * What a finished swap of the Mic says. "lost": it fell back and moved the capture off a device onto the default.
 * "returned": it landed on the same choice it had before, from off it (e.g. a noise swap after a re-plug). A new pick
 * is neither (the person chose it).
 */
export function swapOutcome(s: {
  result: "chosen" | "fallback" | "skipped";
  /** The attached device before the swap. */
  was: string | null;
  choiceBefore: string | null;
  choiceAfter: string | null;
  /** The attached device after it. */
  attached: string | null;
  hasCapture: boolean;
}): "lost" | "returned" | "none" {
  if (s.result === "fallback") return s.was !== null && s.hasCapture && s.attached === null ? "lost" : "none";
  if (s.result !== "chosen" || s.choiceAfter === null || s.choiceBefore !== s.choiceAfter) return "none";
  return s.was !== s.choiceAfter && s.attached === s.choiceAfter ? "returned" : "none";
}

/** The return's weak swap still applies: no `setInput` replaced the choice (`wanted` object), and it is not attached. */
export function returnApplies<W extends { inputDeviceId: string | null }>(from: W, wanted: W, attachedId: string | null): boolean {
  return wanted === from && attachedId !== from.inputDeviceId;
}

/** After a return under a new id: the choice (and a label learned for the old id) moves to it; null = nothing changes. */
export function adoptReturned<W extends { inputDeviceId: string | null }>(
  from: W,
  wanted: W,
  id: string,
  learned: Learned | null,
): { wanted: W; learned: Learned | null } | null {
  if (wanted !== from || id === from.inputDeviceId) return null;
  return {
    wanted: { ...from, inputDeviceId: id },
    learned: learned !== null && learned.id === from.inputDeviceId ? { id, label: learned.label } : learned,
  };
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
  /** How long before a return to `id` is allowed (its capture ended moments ago); 0 = now. */
  holdMs(id: string): number;
};

export type InputReturn = {
  /** A `devicechange`: one check `delayMs` after the last. */
  event(): void;
  /**
   * The capture runs off the choice: notes the inputs listed now, which the label match never adopts (a second mic of
   * the same model). `fresh`: it just moved off a device (a new snapshot); else an existing one for this choice stays.
   */
  missing(fresh: boolean): void;
  dispose(): void;
};

/**
 * Checks after each `event()` (debounced) whether the capture runs off the choice and the choice is listed again; then
 * goes back, or waits for `holdMs` (a device that just died) and checks again. A failure goes to `onError` and the next
 * event tries again.
 */
export function createInputReturn(deps: InputReturnDeps, delayMs = RETURN_DELAY_MS): InputReturn {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let snapshot: { for: string; ids: ReadonlySet<string> | null } | null = null;
  const offChoice = () => {
    const c = deps.chosen();
    return c !== null && deps.attachedId() !== c.deviceId;
  };
  const clear = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const arm = (ms: number) => {
    clear();
    timer = setTimeout(() => {
      timer = null;
      void check();
    }, ms);
  };
  const check = async () => {
    if (deps.stopped() || !offChoice()) return;
    try {
      const devices = await deps.enumerate();
      if (deps.stopped()) return;
      const chosen = deps.chosen();
      const known = chosen !== null && snapshot?.for === chosen.deviceId ? snapshot.ids : null;
      const id = returnTarget({ chosen, attachedId: deps.attachedId(), devices, known });
      if (id === null || chosen === null) return;
      const wait = Math.max(deps.holdMs(chosen.deviceId), deps.holdMs(id));
      if (wait > 0) {
        arm(wait);
        return;
      }
      const applied = await deps.returnTo(id);
      if (applied && !deps.stopped()) {
        snapshot = null;
        deps.onReturned({ from: chosen.deviceId, to: id });
      }
    } catch (err) {
      if (!deps.stopped()) deps.onError(err);
    }
  };
  return {
    event: () => arm(delayMs),
    missing(fresh) {
      const c = deps.chosen();
      if (c === null || (!fresh && snapshot?.for === c.deviceId)) return;
      // Until the list arrives the label match is off (ids null).
      const mine = { for: c.deviceId, ids: null as ReadonlySet<string> | null };
      snapshot = mine;
      deps.enumerate().then(
        (list) => {
          if (snapshot === mine) mine.ids = new Set(list.filter((d) => d.kind === "audioinput").map((d) => d.deviceId));
        },
        () => {},
      );
    },
    dispose: clear,
  };
}
