import type { Settings } from "../settings/settings";
import type { GateMode } from "./gate";
import workletUrl from "./gate-worklet.ts?worker&url";

export type MeterValue = { levelDb: number; floorDb: number; thresholdDb: number; open: boolean };

export type Mic = {
  /** Same object for the life of the Mic (the LiveKit publication keeps it). */
  track: MediaStreamTrack;
  setInput(s: Settings): Promise<void>;
  setGain(pct: number): void;
  setGateMode(m: GateMode): void;
  onMeter(fn: (m: MeterValue) => void): () => void;
  stop(): void;
  /** Dev diagnostics: the capture track's actual settings and the AudioContext state. */
  debugInfo(): { captureSettings: MediaTrackSettings | null; contextState: AudioContextState };
};

export function gateModeOf(s: Settings): GateMode {
  return s.gateMode === "auto" ? { kind: "auto" } : { kind: "manual", thresholdDb: s.manualThresholdDb };
}

function capture(s: Settings): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      ...(s.inputDeviceId !== null ? { deviceId: { exact: s.inputDeviceId } } : {}),
      echoCancellation: s.echoCancellation,
      noiseSuppression: s.noiseSuppression,
      autoGainControl: s.autoGainControl,
      channelCount: 1,
    },
  });
}

function stopStream(stream: MediaStream): void {
  for (const t of stream.getTracks()) t.stop();
}

export async function startMic(s: Settings): Promise<Mic> {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  let stream: MediaStream | null = null;
  try {
    void ctx.resume();
    await ctx.audioWorklet.addModule(workletUrl);
    stream = await capture(s);

    const gain = ctx.createGain();
    gain.gain.value = s.micGainPct / 100;
    const gate = new AudioWorkletNode(ctx, "noise-gate", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
    });
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 1;
    gate.port.postMessage({ type: "mode", mode: gateModeOf(s) });

    let source = ctx.createMediaStreamSource(stream);
    source.connect(gain);
    gain.connect(gate);
    gate.connect(dest);

    const listeners = new Set<(m: MeterValue) => void>();
    gate.port.onmessage = (e: MessageEvent<MeterValue>) => {
      for (const fn of listeners) fn(e.data);
    };

    let stopped = false;
    let inputSeq = 0;

    return {
      track: dest.stream.getAudioTracks()[0],
      async setInput(next) {
        const seq = ++inputSeq;
        const fresh = await capture(next); // on failure the old source stays connected
        if (stopped || seq !== inputSeq) {
          stopStream(fresh); // superseded or stopped while pending: last call wins
          return;
        }
        const newSource = ctx.createMediaStreamSource(fresh);
        newSource.connect(gain);
        source.disconnect();
        if (stream) stopStream(stream);
        source = newSource;
        stream = fresh;
      },
      setGain(pct) {
        gain.gain.value = pct / 100;
      },
      setGateMode(m) {
        gate.port.postMessage({ type: "mode", mode: m });
      },
      onMeter(fn) {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
      stop() {
        if (stopped) return;
        stopped = true;
        inputSeq++;
        listeners.clear();
        gate.port.onmessage = null;
        if (stream) stopStream(stream);
        dest.stream.getTracks().forEach((t) => t.stop());
        source.disconnect();
        gain.disconnect();
        gate.disconnect();
        void ctx.close();
      },
      debugInfo() {
        const t = stream?.getAudioTracks()[0];
        return { captureSettings: t ? t.getSettings() : null, contextState: ctx.state };
      },
    };
  } catch (err) {
    if (stream) stopStream(stream);
    void ctx.close();
    throw err;
  }
}
