// "Testar microfone": record a few seconds, then play them back. Pure state machine; the
// recorder, the player and the hold on the call's Mic are injected. Also `routeToOutput`, the
// playback's choice of output device.

export const MIC_TEST_MS = 5000;

export type MicTestPhase = "idle" | "recording" | "playing";

/** The step that failed: the text tells the recording from the playback. */
export type MicTestStep = "record" | "play";

export type MicTestDeps = {
  record(ms: number): { done: Promise<Blob>; cancel(): void };
  play(clip: Blob): { done: Promise<void>; cancel(): void };
  /** While the clip plays the others must not hear it through this microphone. */
  hold(on: boolean): void;
  onError?(e: unknown, step: MicTestStep): void;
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

  const fail = (e: unknown, step: MicTestStep): void => {
    end(true);
    deps.onError?.(e, step);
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
          if (mine === run) fail(e, "play");
        },
      );
    } catch (e) {
      fail(e, "play");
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
          if (mine === run) fail(e, "record");
        },
      );
    } catch (e) {
      fail(e, "record");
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

/**
 * Sends the playback to the saved output (null = the system default). A saved device that is
 * gone (`NotFoundError`) leaves it on the default, as the call does: LiveKit's switch of the
 * output fails there and the call keeps playing on the default. Any other failure is the playback's.
 */
export async function routeToOutput(
  media: { setSinkId(deviceId: string): Promise<void> },
  deviceId: string | null,
): Promise<void> {
  if (deviceId === null) return;
  try {
    await media.setSinkId(deviceId);
  } catch (e) {
    if (!(e instanceof DOMException && e.name === "NotFoundError")) throw e;
  }
}
