// "Iniciar com o Windows" in Configurações: the registry's answer, a change in flight, and a failed change.
import type { AutostartNative } from "../lib/autostart";

export type AutostartView =
  | { kind: "loading" }
  | { kind: "unavailable" }
  /** `failed`: "read" when the registry could not be read (no change is claimed), "change" when a change failed. */
  | { kind: "ready"; on: boolean; busy: boolean; failed: AutostartFailure };

export type AutostartFailure = null | "read" | "change";

export type AutostartStore = {
  view(): AutostartView;
  subscribe(fn: () => void): () => void;
  /** Reads the registry (each time Configurações opens). */
  load(): Promise<void>;
  /** Flips the switch; ignored while loading, unavailable or busy. */
  toggle(): Promise<void>;
};

export function createAutostart(native: AutostartNative): AutostartStore {
  let view: AutostartView = { kind: "loading" };
  const subs = new Set<() => void>();
  const show = (next: AutostartView) => {
    view = next;
    for (const fn of subs) fn();
  };
  const ready = (on: boolean, failed: AutostartFailure): AutostartView => ({ kind: "ready", on, busy: false, failed });

  return {
    view: () => view,
    subscribe(fn) {
      subs.add(fn);
      return () => {
        subs.delete(fn);
      };
    },
    async load() {
      try {
        const s = await native.status();
        show(s.available ? ready(s.on, null) : { kind: "unavailable" });
      } catch (e) {
        // Only an installed build answers with an error: the switch stays usable.
        console.warn("autostart: status failed", e);
        show(ready(false, "read"));
      }
    },
    async toggle() {
      if (view.kind !== "ready" || view.busy) return;
      const was = view.on;
      show({ ...view, busy: true, failed: null });
      try {
        const s = await native.set(!was);
        show(ready(s.on, null));
      } catch (e) {
        console.warn("autostart: set failed", e);
        try {
          show(ready((await native.status()).on, "change"));
        } catch {
          show(ready(was, "change"));
        }
      }
    },
  };
}
