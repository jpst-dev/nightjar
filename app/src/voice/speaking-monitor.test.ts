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
  async resume() {}
  async close() {
    this.closed = true;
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

import { createSpeakingMonitor } from "./speaking-monitor";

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
});

describe("SpeakingMonitor", () => {
  it("one_audio_context_feeds_every_detector_from_the_received_track", async () => {
    const monitor = createSpeakingMonitor();
    const a = track("a");
    monitor.add(a, () => {});
    monitor.add(track("b"), () => {});
    await tick();
    expect(contexts).toHaveLength(1);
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
    expect(contexts[0]!.closed).toBe(true);
    expect(seen).toEqual([]);
    // The next detector gets a new context.
    monitor.add(track("c"), () => {});
    await tick();
    expect(contexts).toHaveLength(2);
    expect(nodes).toHaveLength(3);
  });

  it("a_detector_removed_before_the_worklet_loaded_builds_nothing", async () => {
    const monitor = createSpeakingMonitor();
    monitor.add(track("a"), () => {})();
    await tick();
    expect(nodes).toHaveLength(0);
    expect(contexts[0]!.sources).toHaveLength(0);
    expect(contexts[0]!.closed).toBe(true);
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
