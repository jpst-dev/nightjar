// Automatic "Ausente": the app reports idle to the server after 10 minutes without keyboard or mouse input,
// never during a call. The idle time comes from Rust (`input_idle_secs`, `app/src-tauri/src/input_idle.rs`).
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { TimerLike } from "./ws";

export const IDLE_AFTER_SECS = 600;
const POLL_MS = 5000;

export function isIdle(idleSecs: number | null, inCall: boolean): boolean {
  return !inCall && idleSecs !== null && idleSecs >= IDLE_AFTER_SECS;
}

/** Seconds without input inside Tauri; null (never idle) outside it or when the call fails. */
export async function pollInputIdle(): Promise<number | null> {
  if (!isTauri()) return null;
  try {
    return await invoke<number>("input_idle_secs");
  } catch {
    return null;
  }
}

const defaultTimers: TimerLike = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Polls every 5 s and calls `onIdle` only when the result changes. */
export function createIdleReporter(o: {
  poll(): Promise<number | null>;
  onIdle(idle: boolean): void;
  timers?: TimerLike;
  intervalMs?: number;
}): { setInCall(inCall: boolean): void; stop(): void } {
  const timers = o.timers ?? defaultTimers;
  const intervalMs = o.intervalMs ?? POLL_MS;
  let inCall = false;
  let reported = false;
  let stopped = false;
  let timer: unknown = null;

  const report = (idle: boolean) => {
    if (idle === reported) return;
    reported = idle;
    o.onIdle(idle);
  };
  const schedule = () => {
    if (!stopped) timer = timers.setTimeout(run, intervalMs);
  };
  const run = () => {
    o.poll().then(
      (secs) => {
        if (stopped) return;
        report(isIdle(secs, inCall));
        schedule();
      },
      () => schedule(),
    );
  };
  schedule();

  return {
    setInCall(next) {
      inCall = next;
      if (inCall) report(false);
    },
    stop() {
      stopped = true;
      if (timer !== null) timers.clearTimeout(timer);
    },
  };
}
