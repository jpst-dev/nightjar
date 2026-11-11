import { describe, expect, it, vi } from "vitest";
import { createMicTest, MIC_TEST_MS, routeToOutput, type MicTest, type MicTestDeps } from "./mic-test";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const clip = { size: 1 } as Blob;
const flush = async () => {
  for (let k = 0; k < 10; k++) await Promise.resolve();
};

function setup(over: Partial<MicTestDeps> = {}) {
  const log: string[] = [];
  const recording = deferred<Blob>();
  const playing = deferred<void>();
  const onError = vi.fn();
  const deps: MicTestDeps = {
    record(ms) {
      log.push(`record ${ms}`);
      return { done: recording.promise, cancel: () => log.push("cancel record") };
    },
    play(c) {
      log.push(c === clip ? "play clip" : "play other");
      return { done: playing.promise, cancel: () => log.push("cancel play") };
    },
    hold(on) {
      log.push(`hold ${on}`);
    },
    onError,
    ...over,
  };
  const test = createMicTest(deps);
  const phases: string[] = [];
  test.subscribe(() => phases.push(test.phase));
  return { test, log, recording, playing, onError, phases };
}

async function toPlaying(s: ReturnType<typeof setup>) {
  s.test.toggle();
  s.recording.resolve(clip);
  await flush();
  expect(s.test.phase).toBe("playing");
}

const holds = (log: string[]) => log.filter((l) => l.startsWith("hold"));
const expectReleased = (t: MicTest, log: string[]) => {
  expect(t.phase).toBe("idle");
  expect(holds(log).at(-1)).toBe("hold false");
};

describe("createMicTest", () => {
  it("records for five seconds", () => {
    expect(MIC_TEST_MS).toBe(5000);
  });

  it("toggle from idle records, and does not hold the mic", () => {
    const { test, log } = setup();
    expect(test.phase).toBe("idle");
    test.toggle();
    expect(test.phase).toBe("recording");
    expect(log).toEqual(["record 5000"]);
  });

  it("the finished recording holds the mic, then plays the clip", async () => {
    const s = setup();
    s.test.toggle();
    s.recording.resolve(clip);
    await flush();
    expect(s.test.phase).toBe("playing");
    expect(s.log).toEqual(["record 5000", "hold true", "play clip"]);
  });

  it("the finished playback releases the mic and goes idle", async () => {
    const s = setup();
    await toPlaying(s);
    s.playing.resolve();
    await flush();
    expect(s.test.phase).toBe("idle");
    expect(s.log).toEqual(["record 5000", "hold true", "play clip", "hold false"]);
  });

  it("a second click while recording cancels it, and never touches the hold", async () => {
    const s = setup();
    s.test.toggle();
    s.test.toggle();
    expect(s.test.phase).toBe("idle");
    expect(s.log).toEqual(["record 5000", "cancel record"]);
    // A recording that still ends after the cancel changes nothing.
    s.recording.resolve(clip);
    await flush();
    expect(s.test.phase).toBe("idle");
    expect(s.log).toEqual(["record 5000", "cancel record"]);
  });

  it("a second click while playing cancels it and releases the mic", async () => {
    const s = setup();
    await toPlaying(s);
    s.test.toggle();
    expect(s.test.phase).toBe("idle");
    expect(s.log).toEqual(["record 5000", "hold true", "play clip", "cancel play", "hold false"]);
    s.playing.resolve();
    await flush();
    expect(holds(s.log)).toEqual(["hold true", "hold false"]);
  });

  it("toggle after a cancel starts a new test", () => {
    const s = setup();
    s.test.toggle();
    s.test.toggle();
    s.test.toggle();
    expect(s.test.phase).toBe("recording");
    expect(s.log.filter((l) => l === "record 5000")).toHaveLength(2);
  });

  describe("stop", () => {
    it("while idle stays idle and changes nothing", () => {
      const s = setup();
      s.test.stop();
      expect(s.test.phase).toBe("idle");
      expect(s.phases).toEqual([]);
      expect(s.log).toEqual([]);
    });

    it("while recording cancels it, releases and goes idle", async () => {
      const s = setup();
      s.test.toggle();
      s.test.stop();
      expect(s.log).toEqual(["record 5000", "cancel record", "hold false"]);
      expectReleased(s.test, s.log);
      s.recording.resolve(clip);
      await flush();
      expect(s.test.phase).toBe("idle");
      expect(s.log).not.toContain("hold true");
    });

    it("while playing cancels it, releases and goes idle", async () => {
      const s = setup();
      await toPlaying(s);
      s.test.stop();
      expect(s.log).toEqual(["record 5000", "hold true", "play clip", "cancel play", "hold false"]);
      expectReleased(s.test, s.log);
    });

    it("twice releases once", async () => {
      const s = setup();
      await toPlaying(s);
      s.test.stop();
      s.test.stop();
      expect(holds(s.log)).toEqual(["hold true", "hold false"]);
    });

    it("releases even when the cancel throws", async () => {
      const s = setup({
        play: () => ({
          done: new Promise<void>(() => {}),
          cancel() {
            throw new Error("cancel failed");
          },
        }),
      });
      await toPlaying(s);
      expect(() => s.test.stop()).toThrow("cancel failed");
      expectReleased(s.test, s.log);
    });
  });

  describe("failures", () => {
    it("a rejected record goes idle, released, and reports the recording", async () => {
      const s = setup();
      const failure = new Error("no recorder");
      s.test.toggle();
      s.recording.reject(failure);
      await flush();
      expectReleased(s.test, s.log);
      expect(s.onError).toHaveBeenCalledExactlyOnceWith(failure, "record");
      expect(s.log).not.toContain("play clip");
    });

    it("a record that throws at once stays idle, released, and reports the recording", () => {
      const failure = new Error("unsupported");
      const s = setup({
        record() {
          throw failure;
        },
      });
      s.test.toggle();
      expectReleased(s.test, s.log);
      expect(s.onError).toHaveBeenCalledExactlyOnceWith(failure, "record");
    });

    it("a rejected play goes idle, released, and reports the playback", async () => {
      const s = setup();
      const failure = new Error("no output");
      await toPlaying(s);
      s.playing.reject(failure);
      await flush();
      expectReleased(s.test, s.log);
      expect(s.onError).toHaveBeenCalledExactlyOnceWith(failure, "play");
    });

    it("a play that throws at once goes idle, released, and reports the playback", async () => {
      const failure = new Error("bad clip");
      const s = setup({
        play() {
          throw failure;
        },
      });
      s.test.toggle();
      s.recording.resolve(clip);
      await flush();
      expect(holds(s.log)).toEqual(["hold true", "hold false"]);
      expectReleased(s.test, s.log);
      expect(s.onError).toHaveBeenCalledExactlyOnceWith(failure, "play");
    });

    it("a failure after a stop is not reported", async () => {
      const s = setup();
      s.test.toggle();
      s.test.stop();
      s.recording.reject(new Error("aborted"));
      await flush();
      expect(s.onError).not.toHaveBeenCalled();
    });

    it("works without onError", async () => {
      const s = setup({ onError: undefined });
      s.test.toggle();
      s.recording.reject(new Error("no recorder"));
      await flush();
      expectReleased(s.test, s.log);
    });
  });

  describe("listeners", () => {
    it("fire on every phase change, once each", async () => {
      const s = setup();
      await toPlaying(s);
      s.playing.resolve();
      await flush();
      expect(s.phases).toEqual(["recording", "playing", "idle"]);
    });

    it("do not fire for the same phase", () => {
      const s = setup();
      s.test.stop();
      expect(s.phases).toEqual([]);
      s.test.toggle();
      s.test.stop();
      s.test.stop();
      expect(s.phases).toEqual(["recording", "idle"]);
    });

    it("stop firing once unsubscribed", () => {
      const s = setup();
      const fn = vi.fn();
      const off = s.test.subscribe(fn);
      s.test.toggle();
      off();
      s.test.stop();
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });
});

describe("routeToOutput", () => {
  const media = (result: () => Promise<void>) => {
    const calls: string[] = [];
    return {
      calls,
      setSinkId(id: string) {
        calls.push(id);
        return result();
      },
    };
  };

  it("leaves the system default alone when no output is saved", async () => {
    const m = media(() => Promise.resolve());
    await routeToOutput(m, null);
    expect(m.calls).toEqual([]);
  });

  it("sends the playback to the saved output", async () => {
    const m = media(() => Promise.resolve());
    await routeToOutput(m, "spk-1");
    expect(m.calls).toEqual(["spk-1"]);
  });

  it("plays on the system default when the saved output is gone, as the call does", async () => {
    const m = media(() => Promise.reject(new DOMException("Requested device not found", "NotFoundError")));
    await expect(routeToOutput(m, "spk-gone")).resolves.toBeUndefined();
    expect(m.calls).toEqual(["spk-gone"]);
  });

  it("any other failure is the playback's", async () => {
    const denied = new DOMException("No permission to use requested device", "NotAllowedError");
    const m = media(() => Promise.reject(denied));
    await expect(routeToOutput(m, "spk-1")).rejects.toBe(denied);
  });
});
