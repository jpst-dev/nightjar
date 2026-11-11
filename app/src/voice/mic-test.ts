// "Testar microfone": record a few seconds, then play them back. Pure state machine; the
// recorder, the player and the hold on the call's Mic are injected.

export const MIC_TEST_MS = 5000;

export type MicTestPhase = "idle" | "recording" | "playing";

export type MicTestDeps = {
  record(ms: number): { done: Promise<Blob>; cancel(): void };
  play(clip: Blob): { done: Promise<void>; cancel(): void };
  /** While the clip plays the others must not hear it through this microphone. */
  hold(on: boolean): void;
  onError?(e: unknown): void;
};

export type MicTest = {
  readonly phase: MicTestPhase;
  subscribe(fn: () => void): () => void;
  toggle(): void;
  stop(): void;
};

export function createMicTest(deps: MicTestDeps): MicTest {
  const listeners = new Set<() => void>();
  let phase: MicTestPhase = "idle";
  let cancelStep: (() => void) | null = null;
  // Bumped by every ending: a step that settles later finds it changed and does nothing.
  let run = 0;

  const go = (next: MicTestPhase): void => {
    if (next === phase) return;
    phase = next;
    for (const fn of [...listeners]) fn();
  };

  const end = (release: boolean): void => {
    run++;
    cancelStep = null;
    if (release) deps.hold(false);
    go("idle");
  };

  const fail = (e: unknown): void => {
    end(true);
    deps.onError?.(e);
  };

  /** Cancels the running step; whatever that does, the test still ends. */
  const abort = (release: boolean): void => {
    const cancel = cancelStep;
    try {
      cancel?.();
    } finally {
      end(release);
    }
  };

  const playBack = (clip: Blob, mine: number): void => {
    try {
      deps.hold(true);
      const step = deps.play(clip);
      cancelStep = step.cancel;
      go("playing");
      step.done.then(
        () => {
          if (mine === run) end(true);
        },
        (e: unknown) => {
          if (mine === run) fail(e);
        },
      );
    } catch (e) {
      fail(e);
    }
  };

  const start = (): void => {
    const mine = ++run;
    try {
      const step = deps.record(MIC_TEST_MS);
      cancelStep = step.cancel;
      go("recording");
      step.done.then(
        (clip) => {
          if (mine === run) playBack(clip, mine);
        },
        (e: unknown) => {
          if (mine === run) fail(e);
        },
      );
    } catch (e) {
      fail(e);
    }
  };

  return {
    get phase() {
      return phase;
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    toggle() {
      if (phase === "idle") start();
      else abort(phase === "playing"); // a recording has taken no hold
    },
    stop() {
      if (phase !== "idle") abort(true);
    },
  };
}
