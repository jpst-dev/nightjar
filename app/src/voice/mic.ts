import { captureNoiseSuppression, type Settings } from "../settings/settings";
import type { GateMode } from "./gate";
import { gateModeOf, rampGain } from "./apply-settings";
import {
  createEndedRecovery,
  createInputSwapper,
  OPEN_TIMEOUT_MS,
  openWithTimeout,
  watchEnded,
  type CaptureSettings,
} from "./input-swap";
import workletUrl from "./gate-worklet.ts?worker&url";

export type MeterValue = { levelDb: number; floorDb: number; thresholdDb: number; open: boolean };

export type Mic = {
  /** Same object for the life of the Mic (the LiveKit publication keeps it). */
  track: MediaStreamTrack;
  setInput(s: Settings): Promise<void>;
  setGain(pct: number): void;
  setGateMode(m: GateMode): void;
  onMeter(fn: (m: MeterValue) => void): () => void;
  /**
   * The capture device went away mid-call: `fallback` is the capture now in use (system
   * default), or null if reopening failed and there is no capture left.
   */
  onInputLost(fn: (fallback: CaptureSettings | null) => void): () => void;
  stop(): void;
  /** Dev diagnostics: the capture track's actual settings and the AudioContext state. */
  debugInfo(): { captureSettings: MediaTrackSettings | null; contextState: AudioContextState };
};

type Capture = { stream: MediaStream; source: MediaStreamAudioSourceNode; unwatch: () => void };

function capture(s: CaptureSettings): Promise<MediaStream> {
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

function captureOf(s: Settings): CaptureSettings {
  return {
    inputDeviceId: s.inputDeviceId,
    echoCancellation: s.echoCancellation,
    noiseSuppression: captureNoiseSuppression(s),
    autoGainControl: s.autoGainControl,
  };
}

function stopStream(stream: MediaStream): void {
  for (const t of stream.getTracks()) t.stop();
}

export async function startMic(s: Settings): Promise<Mic> {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  let stream: MediaStream | null = null;
  try {
    ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule(workletUrl);
    stream = await capture(captureOf(s));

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

    const source = ctx.createMediaStreamSource(stream);
    source.connect(gain);
    gain.connect(gate);
    gate.connect(dest);

    const listeners = new Set<(m: MeterValue) => void>();
    gate.port.onmessage = (e: MessageEvent<MeterValue>) => {
      for (const fn of listeners) fn(e.data);
    };

    let stopped = false;
    let capSettings = captureOf(s);
    let current: Capture | null = null;
    const lostListeners = new Set<(fallback: CaptureSettings | null) => void>();
    const watch = (st: MediaStream): (() => void) => {
      const track = st.getAudioTracks()[0];
      return track ? watchEnded(track, () => void recover(st)) : () => {};
    };
    const first: Capture = { stream, source, unwatch: watch(stream) };
    current = first;

    const open = async (cs: CaptureSettings): Promise<Capture> => {
      const st = await openWithTimeout(capture(cs), OPEN_TIMEOUT_MS, stopStream);
      try {
        return { stream: st, source: ctx.createMediaStreamSource(st), unwatch: watch(st) };
      } catch (err) {
        stopStream(st);
        throw err;
      }
    };
    const close = (c: Capture): void => {
      c.unwatch(); // stopped on purpose: not a lost device
      c.source.disconnect();
      stopStream(c.stream);
      if (current === c) current = null;
    };
    const attach = (c: Capture, cs: CaptureSettings): void => {
      c.source.connect(gain);
      current = c;
      capSettings = { ...cs };
    };
    const swap = createInputSwapper<Capture>({
      current: () => current,
      settings: () => capSettings,
      stopped: () => stopped,
      open,
      close,
      attach,
    });

    // `recover` is hoisted into `watch` above; it identifies the dead capture by its stream.
    const recover = createEndedRecovery<MediaStream>({
      stopped: () => stopped,
      isCurrent: (st) => current?.stream === st,
      settings: () => capSettings,
      swapper: swap,
      now: () => Date.now(),
      onFallback: (next) => {
        for (const fn of lostListeners) fn(next);
      },
      onError: () => {
        for (const fn of lostListeners) fn(null);
      },
    });

    return {
      track: dest.stream.getAudioTracks()[0],
      async setInput(next) {
        await swap(captureOf(next));
      },
      setGain(pct) {
        rampGain(gain.gain, ctx.currentTime, pct);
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
      onInputLost(fn) {
        lostListeners.add(fn);
        return () => {
          lostListeners.delete(fn);
        };
      },
      stop() {
        if (stopped) return;
        stopped = true;
        swap.stop();
        listeners.clear();
        lostListeners.clear();
        gate.port.onmessage = null;
        if (current) close(current);
        dest.stream.getTracks().forEach((t) => t.stop());
        gain.disconnect();
        gate.disconnect();
        void ctx.close();
      },
      debugInfo() {
        const t = current?.stream.getAudioTracks()[0];
        return { captureSettings: t ? t.getSettings() : null, contextState: ctx.state };
      },
    };
  } catch (err) {
    if (stream) stopStream(stream);
    void ctx.close();
    throw err;
  }
}
