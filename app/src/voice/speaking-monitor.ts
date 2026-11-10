// Speaking detectors for received voice tracks: one "speaking-detector" worklet node per track,
// all in one AudioContext that exists only while a detector does (plus a short idle grace).
import workletUrl from "./speaking-worklet.ts?worker&url";

export type SpeakingMonitor = {
  /**
   * Starts a detector on `track` itself (before LiveKit's volume and deafen gain). `onChange`
   * gets each state change. The returned function removes it (idempotent); no `onChange` after.
   */
  add(track: MediaStreamTrack, onChange: (speaking: boolean) => void): () => void;
};

/**
 * How long the context outlives its last detector: a resubscribe or a full reconnect removes
 * and re-adds a detector a moment later, without a new context and worklet load.
 */
export const IDLE_CLOSE_MS = 5000;

type Built = { node: AudioWorkletNode; onChange: (speaking: boolean) => void };
type Graph = { ctx: AudioContext; sink: AudioNode; built: Set<Built>; closing: boolean };

/**
 * A context that stops running (suspended or interrupted by the system, its clock gone)
 * freezes every detector: log it, turn the rings off (the worklets too, so the next speech
 * reports on again) and try one resume per stop.
 */
function watchState(g: Graph): void {
  let retried = false;
  const check = () => {
    if (g.closing) return;
    const state: string = g.ctx.state;
    if (state === "running") {
      retried = false;
      return;
    }
    console.warn(`speaking: context ${state}`);
    for (const b of g.built) {
      b.node.port.postMessage("reset");
      b.onChange(false);
    }
    if (!retried) {
      retried = true;
      g.ctx.resume().catch(() => {});
    }
  };
  g.ctx.onstatechange = check;
  if (g.ctx.state !== "running") check();
}

async function openGraph(): Promise<Graph> {
  // No output device (`sinkId` "none", Chromium 110+): the graph is rendered without a device
  // stream, so nothing depends on the default output. Not in the TS DOM lib yet.
  const options = { sampleRate: 48000, latencyHint: "interactive", sinkId: { type: "none" } };
  const ctx = new AudioContext(options as AudioContextOptions);
  try {
    ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule(workletUrl);
    // The nodes output silence into a muted sink: a node nothing pulls is never processed.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);
    const g: Graph = { ctx, sink, built: new Set(), closing: false };
    watchState(g);
    return g;
  } catch (err) {
    void ctx.close();
    throw err;
  }
}

export function createSpeakingMonitor(): SpeakingMonitor {
  let graph: Promise<Graph> | null = null;
  let live = 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;

  const open = (): Promise<Graph> => {
    if (!graph) {
      const p = openGraph();
      graph = p;
      // A failed load is not kept: the next detector retries.
      p.catch(() => {
        if (graph === p) graph = null;
      });
    }
    return graph;
  };

  /** The last detector closes the context (and its worklets), after the idle grace. */
  const closeIdle = () => {
    idleTimer = null;
    if (live > 0 || !graph) return;
    const closing = graph;
    graph = null;
    void closing.then(
      (g) => {
        g.closing = true;
        return g.ctx.close();
      },
      () => {},
    );
  };

  return {
    add(track, onChange) {
      live++;
      if (idleTimer !== null) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      const mine = open();
      let removed = false;
      let nodes: { g: Graph; source: MediaStreamAudioSourceNode; built: Built } | null = null;
      mine.then(
        (g) => {
          if (removed) return;
          const source = g.ctx.createMediaStreamSource(new MediaStream([track]));
          const node = new AudioWorkletNode(g.ctx, "speaking-detector", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          node.port.onmessage = (e: MessageEvent<boolean>) => onChange(e.data === true);
          source.connect(node);
          node.connect(g.sink);
          const built: Built = { node, onChange };
          g.built.add(built);
          nodes = { g, source, built };
        },
        (err: unknown) => console.warn("speaking: detector failed to start", err),
      );
      return () => {
        if (removed) return;
        removed = true;
        if (nodes) {
          const { node } = nodes.built;
          nodes.g.built.delete(nodes.built);
          node.port.onmessage = null;
          node.port.postMessage("stop");
          nodes.source.disconnect();
          node.disconnect();
          nodes = null;
        }
        if (--live === 0 && graph) idleTimer = setTimeout(closeIdle, IDLE_CLOSE_MS);
      };
    },
  };
}
