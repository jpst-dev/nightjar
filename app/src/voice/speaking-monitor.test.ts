import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./speaking-worklet.ts?worker&url", () => ({ default: "/speaking-worklet.js" }));

// Web Audio stand-ins: just enough to see what is created, connected, disconnected and closed.
class FakeNode {
  connections: unknown[] = [];
  disconnected = 0;
  connect(to: unknown) {
    this.connections.push(to);
    return to;
  }
  disconnect() {
    this.disconnected++;
    this.connections = [];
  }
}
class FakeGain extends FakeNode {
  gain = { value: 1 };
}
class FakeSource extends FakeNode {
  constructor(public stream: { tracks: unknown[] }) {
    super();
  }
}
const contexts: FakeContext[] = [];
class FakeContext {
  closed = false;
  state: string = "running";
  onstatechange: (() => void) | null = null;
  resumes = 0;
  modules: string[] = [];
  destination = new FakeNode();
  sources: FakeSource[] = [];
  options: unknown;
  constructor(options: unknown) {
    this.options = options;
    contexts.push(this);
  }
  audioWorklet = {
    addModule: async (url: string) => {
      this.modules.push(url);
    },
  };
  async resume() {
    this.resumes++;
  }
  async close() {
    this.closed = true;
    this.state = "closed";
    this.onstatechange?.();
  }
  /** The browser changes the state (device lost, suspended by the system, ...). */
  becomes(state: string) {
    this.state = state;
    this.onstatechange?.();
  }
  createGain() {
    return new FakeGain();
  }
  createMediaStreamSource(stream: { tracks: unknown[] }) {
    const s = new FakeSource(stream);
    this.sources.push(s);
    return s;
  }
}
const nodes: FakeWorkletNode[] = [];
class FakeWorkletNode extends FakeNode {
  posted: unknown[] = [];
  port = {
    onmessage: null as ((e: { data: unknown }) => void) | null,
    postMessage: (m: unknown) => this.posted.push(m),
  };
  constructor(
    public ctx: FakeContext,
    public name: string,
  ) {
    super();
    nodes.push(this);
  }
}

import { createSpeakingMonitor, IDLE_CLOSE_MS } from "./speaking-monitor";

const tick = async () => {
  for (let k = 0; k < 20; k++) await Promise.resolve();
};
const track = (id: string) => ({ id }) as unknown as MediaStreamTrack;

beforeEach(() => {
  contexts.length = 0;
  nodes.length = 0;
  vi.stubGlobal("AudioContext", FakeContext);
  vi.stubGlobal("AudioWorkletNode", FakeWorkletNode);
  vi.stubGlobal(
    "MediaStream",
    class {
      constructor(public tracks: unknown[]) {}
    },
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("SpeakingMonitor", () => {
  it("one_audio_context_feeds_every_detector_from_the_received_track", async () => {
    const monitor = createSpeakingMonitor();
    const a = track("a");
    monitor.add(a, () => {});
    monitor.add(track("b"), () => {});
    await tick();
    expect(contexts).toHaveLength(1);
    // No output device: the graph is still rendered, without a device stream.
    expect(contexts[0]!.options).toMatchObject({ sampleRate: 48000, sinkId: { type: "none" } });
    expect(contexts[0]!.modules).toEqual(["/speaking-worklet.js"]);
    expect(nodes.map((n) => n.name)).toEqual(["speaking-detector", "speaking-detector"]);
    // The track itself, not anything after LiveKit's volume (or deafen) gain.
    expect(contexts[0]!.sources[0]!.stream.tracks).toEqual([a]);
    expect(contexts[0]!.sources[0]!.connections).toEqual([nodes[0]]);
  });

  it("reports_the_worklet_state_changes", async () => {
    const monitor = createSpeakingMonitor();
    const seen: boolean[] = [];
    monitor.add(track("a"), (s) => seen.push(s));
    await tick();
    nodes[0]!.port.onmessage!({ data: true });
    nodes[0]!.port.onmessage!({ data: false });
    expect(seen).toEqual([true, false]);
  });

  it("remove_disconnects_the_nodes_stops_the_processor_and_closes_the_idle_context", async () => {
    vi.useFakeTimers();
    const monitor = createSpeakingMonitor();
    const seen: boolean[] = [];
    const removeA = monitor.add(track("a"), (s) => seen.push(s));
    const removeB = monitor.add(track("b"), () => {});
    await tick();
    const [nodeA] = nodes;
    const [sourceA] = contexts[0]!.sources;
    removeA();
    expect(sourceA!.disconnected).toBe(1);
    expect(nodeA!.disconnected).toBe(1);
    expect(nodeA!.port.onmessage).toBeNull();
    expect(nodeA!.posted).toEqual(["stop"]);
    expect(contexts[0]!.closed).toBe(false); // b still runs
    removeA(); // idempotent
    expect(sourceA!.disconnected).toBe(1);
    removeB();
    await tick();
    expect(contexts[0]!.closed).toBe(false); // idle grace
    vi.advanceTimersByTime(IDLE_CLOSE_MS);
    await tick();
    expect(contexts[0]!.closed).toBe(true);
    expect(seen).toEqual([]);
    // The next detector gets a new context.
    monitor.add(track("c"), () => {});
    await tick();
    expect(contexts).toHaveLength(2);
    expect(nodes).toHaveLength(3);
  });

  it("a_detector_removed_before_the_worklet_loaded_builds_nothing", async () => {
    vi.useFakeTimers();
    const monitor = createSpeakingMonitor();
    monitor.add(track("a"), () => {})();
    await tick();
    vi.advanceTimersByTime(IDLE_CLOSE_MS);
    await tick();
    expect(nodes).toHaveLength(0);
    expect(contexts[0]!.sources).toHaveLength(0);
    expect(contexts[0]!.closed).toBe(true);
  });

  it("a_detector_added_within_the_idle_grace_reuses_the_context", async () => {
    vi.useFakeTimers();
    const monitor = createSpeakingMonitor();
    // A resubscribe or a full reconnect: the only detector goes, a new one comes a moment later.
    monitor.add(track("a"), () => {})();
    await tick();
    vi.advanceTimersByTime(IDLE_CLOSE_MS - 1);
    const removeB = monitor.add(track("b"), () => {});
    await tick();
    vi.advanceTimersByTime(IDLE_CLOSE_MS * 2);
    await tick();
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.closed).toBe(false);
    expect(nodes).toHaveLength(1);
    removeB();
    vi.advanceTimersByTime(IDLE_CLOSE_MS);
    await tick();
    expect(contexts[0]!.closed).toBe(true);
  });

  it("a_context_that_stops_running_is_logged_turns_the_rings_off_and_is_resumed_once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const monitor = createSpeakingMonitor();
    const seen: boolean[] = [];
    monitor.add(track("a"), (s) => seen.push(s));
    await tick();
    const ctx = contexts[0]!;
    const resumes = ctx.resumes;
    nodes[0]!.port.onmessage!({ data: true });
    ctx.becomes("suspended");
    expect(warn).toHaveBeenCalledWith("speaking: context suspended");
    expect(seen).toEqual([true, false]);
    // The worklet's own state goes off too, so the next speech reports on again.
    expect(nodes[0]!.posted).toEqual(["reset"]);
    expect(ctx.resumes).toBe(resumes + 1);
    ctx.becomes("interrupted"); // still not running: no second resume
    expect(ctx.resumes).toBe(resumes + 1);
    ctx.becomes("running");
    ctx.becomes("suspended"); // a new stop: one more try
    expect(ctx.resumes).toBe(resumes + 2);
  });

  it("closing_the_idle_context_is_not_reported_as_a_stop", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const monitor = createSpeakingMonitor();
    monitor.add(track("a"), () => {})();
    await tick();
    vi.advanceTimersByTime(IDLE_CLOSE_MS);
    await tick();
    expect(contexts[0]!.closed).toBe(true);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a_failed_load_is_retried_by_the_next_detector", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let fail = true;
    vi.stubGlobal(
      "AudioContext",
      class extends FakeContext {
        override audioWorklet = {
          addModule: async () => {
            if (fail) throw new Error("blocked");
          },
        };
      },
    );
    const monitor = createSpeakingMonitor();
    monitor.add(track("a"), () => {});
    await tick();
    expect(nodes).toHaveLength(0);
    expect(contexts[0]!.closed).toBe(true);
    fail = false;
    monitor.add(track("b"), () => {});
    await tick();
    expect(contexts).toHaveLength(2);
    expect(nodes).toHaveLength(1);
  });
});
