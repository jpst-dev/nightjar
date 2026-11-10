// Speaking detectors for received voice tracks: one "speaking-detector" worklet node per track,
// all in one AudioContext that exists only while a detector does.
import workletUrl from "./speaking-worklet.ts?worker&url";

export type SpeakingMonitor = {
  /**
   * Starts a detector on `track` itself (before LiveKit's volume and deafen gain). `onChange`
   * gets each state change. The returned function removes it (idempotent); no `onChange` after.
   */
  add(track: MediaStreamTrack, onChange: (speaking: boolean) => void): () => void;
};

type Graph = { ctx: AudioContext; sink: AudioNode };

async function openGraph(): Promise<Graph> {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  try {
    ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule(workletUrl);
    // The nodes output silence into a muted sink: a node nothing pulls is never processed.
    const sink = ctx.createGain();
    sink.gain.value = 0;
    sink.connect(ctx.destination);
    return { ctx, sink };
  } catch (err) {
    void ctx.close();
    throw err;
  }
}

export function createSpeakingMonitor(): SpeakingMonitor {
  let graph: Promise<Graph> | null = null;
  let live = 0;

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

  return {
    add(track, onChange) {
      live++;
      const mine = open();
      let removed = false;
      let nodes: { source: MediaStreamAudioSourceNode; node: AudioWorkletNode } | null = null;
      mine.then(
        ({ ctx, sink }) => {
          if (removed) return;
          const source = ctx.createMediaStreamSource(new MediaStream([track]));
          const node = new AudioWorkletNode(ctx, "speaking-detector", {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          node.port.onmessage = (e: MessageEvent<boolean>) => onChange(e.data === true);
          source.connect(node);
          node.connect(sink);
          nodes = { source, node };
        },
        (err: unknown) => console.warn("speaking: detector failed to start", err),
      );
      return () => {
        if (removed) return;
        removed = true;
        if (nodes) {
          nodes.node.port.onmessage = null;
          nodes.node.port.postMessage("stop");
          nodes.source.disconnect();
          nodes.node.disconnect();
          nodes = null;
        }
        // The last detector closes the context (and its audio device stream).
        if (--live === 0 && graph) {
          const closing = graph;
          graph = null;
          void closing.then(
            ({ ctx }) => ctx.close(),
            () => {},
          );
        }
      };
    },
  };
}
