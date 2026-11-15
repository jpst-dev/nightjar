import type { NoiseMode, Settings } from "../settings/settings";
import type { GateMode } from "./gate";
import { gateModeOf, isMissingDevice, rampGain } from "./apply-settings";
import { createDenoiser } from "./denoise";
import {
  createEndedRecovery,
  createInputSwapper,
  OPEN_TIMEOUT_MS,
  openWithTimeout,
  watchEnded,
  type CaptureSettings,
} from "./input-swap";
import { adoptReturned, chosenOf, createInputReturn, returnApplies, swapOutcome, type Learned } from "./mic-return";
import { createFallbackSignal, createNoiseControl } from "./noise-chain";
import workletUrl from "./gate-worklet.ts?worker&url";

export type MeterValue = { levelDb: number; floorDb: number; thresholdDb: number; open: boolean };

export type Mic = {
  /** Same object for the life of the Mic (the LiveKit publication keeps it). */
  track: MediaStreamTrack;
  /** The treated audio as the gate lets it through, ignoring push-to-talk and the hold. Never published. */
  readonly monitor: MediaStream;
  setInput(s: Settings): Promise<void>;
  setGain(pct: number): void;
  setGateMode(m: GateMode): void;
  /**
   * Push-to-talk state for the gate: null = off (the gate decides), false = closed (silence in
   * the worklet; the track is never muted for it), true = pressed (the gate decides).
   */
  setTalk(open: boolean | null): void;
  /** Held: silence on the published track (in the worklet, never a mute), and `gateOpen` is false. */
  setHold(on: boolean): void;
  /**
   * Switches the noise suppression: RNNoise goes in or out between the gain and the gate,
   * and the capture's own suppression follows (through the capture swapper). The published
   * track stays the same. Never rejects because RNNoise failed to load: see onNoiseFallback.
   */
  setNoiseMode(m: NoiseMode): Promise<void>;
  /**
   * "strong" could not load RNNoise and runs as "standard". Called each time that happens;
   * a fallback from before anyone listened (while the Mic was starting) is delivered once,
   * in a microtask after a subscribe, to the listeners subscribed then.
   */
  onNoiseFallback(fn: () => void): () => void;
  onMeter(fn: (m: MeterValue) => void): () => void;
  /** The gate is open now (also while muted: the gate keeps running). */
  readonly gateOpen: boolean;
  /** Called on each gate open/close, as it happens (the meter only carries it every 50 ms). */
  onGate(fn: (open: boolean) => void): () => void;
  /**
   * The capture device went away mid-call, or a swap (`setInput`, the noise mode) found the chosen
   * input not connected and moved off it: `fallback` is the capture now in use (system default), or
   * null if reopening failed and there is no capture left. The choice itself is kept (D6).
   */
  onInputLost(fn: (fallback: CaptureSettings | null) => void): () => void;
  /**
   * Back on the chosen input after it came back (a `devicechange`, 1 s debounced, through the
   * serialized swap; the published track is the same). `to` differs from `from` when it came back
   * under a new id (matched by its label): the owner saves `to` as the choice.
   */
  onInputReturned(fn: (r: { from: string; to: string }) => void): () => void;
  stop(): void;
  /** Dev diagnostics: the capture track's actual settings, the AudioContext state, the noise chain. */
  debugInfo(): {
    captureSettings: MediaTrackSettings | null;
    contextState: AudioContextState;
    noise: { mode: NoiseMode; rnnoise: boolean; fellBack: boolean };
  };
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

/** The capture settings that do not depend on the noise mode. */
type CaptureBase = Omit<CaptureSettings, "noiseSuppression">;

function baseOf(s: Settings): CaptureBase {
  return {
    inputDeviceId: s.inputDeviceId,
    echoCancellation: s.echoCancellation,
    autoGainControl: s.autoGainControl,
  };
}

function stopStream(stream: MediaStream): void {
  for (const t of stream.getTracks()) t.stop();
}

export async function startMic(s: Settings): Promise<Mic> {
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  let stream: MediaStream | null = null;
  let stopped = false;
  try {
    ctx.resume().catch(() => {});
    await ctx.audioWorklet.addModule(workletUrl);

    // Noise suppression. `wanted` is the last capture asked for, minus its suppression,
    // which always comes from the noise plan (so "strong" without RNNoise captures with it).
    // Its device is the person's choice, kept while the capture runs on the default (D6).
    let wanted = baseOf(s);
    let chosenLabel = s.inputDeviceLabel;
    // The chosen capture's own track label, for a choice saved without one.
    let learned: Learned | null = null;
    let denoiser: AudioNode | null = null;
    let denoised = false; // gain -> denoiser -> gate (true) or gain -> gate
    const fallback = createFallbackSignal();
    const noise = createNoiseControl(
      {
        async load() {
          const node = await createDenoiser(ctx);
          if (stopped) return;
          node.connect(gate);
          denoiser = node;
        },
        route(on) {
          if (on === denoised || !denoiser) return;
          // New path first: the gate never gets a quantum with no input.
          gain.connect(on ? denoiser : gate);
          gain.disconnect(on ? gate : denoiser);
          denoised = on;
        },
        captureNs: () => swapChosen(wanted.inputDeviceId),
        onFallback: () => fallback.fire(),
        discard() {
          denoiser?.disconnect();
          denoiser = null;
        },
        stopped: () => stopped,
      },
      s.noiseMode,
    );
    const request = (): CaptureSettings => ({ ...wanted, noiseSuppression: noise.plan().captureNs });

    stream = await capture(request());

    const gain = ctx.createGain();
    gain.gain.value = s.micGainPct / 100;
    const gate = new AudioWorkletNode(ctx, "noise-gate", {
      numberOfInputs: 1,
      numberOfOutputs: 2,
      outputChannelCount: [1, 1],
    });
    const dest = ctx.createMediaStreamDestination();
    dest.channelCount = 1;
    const monitorDest = ctx.createMediaStreamDestination();
    monitorDest.channelCount = 1;
    gate.port.postMessage({ type: "mode", mode: gateModeOf(s) });

    const source = ctx.createMediaStreamSource(stream);
    source.connect(gain);
    gain.connect(gate);
    gate.connect(dest, 0);
    gate.connect(monitorDest, 1);

    const listeners = new Set<(m: MeterValue) => void>();
    const gateListeners = new Set<(open: boolean) => void>();
    let gateOpen = false;
    gate.port.onmessage = (e: MessageEvent<MeterValue | { type: "gate"; open: boolean }>) => {
      const m = e.data;
      if ("type" in m) {
        gateOpen = m.open;
        for (const fn of gateListeners) fn(m.open);
        return;
      }
      for (const fn of listeners) fn(m);
    };

    let capSettings = request();
    let current: Capture | null = null;
    const lostListeners = new Set<(fallback: CaptureSettings | null) => void>();
    const watch = (st: MediaStream): (() => void) => {
      const track = st.getAudioTracks()[0];
      return track ? watchEnded(track, () => void recover(st)) : () => {};
    };
    const first: Capture = { stream, source, unwatch: watch(stream) };
    current = first;
    const firstLabel = stream.getAudioTracks()[0]?.label ?? "";
    if (capSettings.inputDeviceId !== null && firstLabel !== "") learned = { id: capSettings.inputDeviceId, label: firstLabel };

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
      const label = c.stream.getAudioTracks()[0]?.label ?? "";
      if (cs.inputDeviceId !== null && cs.inputDeviceId === wanted.inputDeviceId && label !== "") {
        learned = { id: cs.inputDeviceId, label };
      }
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
      // The choice stays in `wanted`: the return below goes back to it when it is listed again
      // (not before `recover.holdMs` lets it: a device that keeps dying cannot loop).
      onFallback: (next) => {
        back.missing(true);
        for (const fn of lostListeners) fn(next);
      },
      onError: () => {
        for (const fn of lostListeners) fn(null);
      },
    });

    // Every swap asks for the choice; a choice that is not connected runs on the default instead (one
    // turn of the queue, so a pick made meanwhile wins). `choiceBefore`: the choice before this swap's setInput.
    const swapChosen = async (choiceBefore: string | null): Promise<void> => {
      const was = capSettings.inputDeviceId;
      const result = await swap.toChosen(request(), isMissingDevice);
      if (stopped) return;
      if (result === "fallback") back.missing(was !== null);
      const outcome = swapOutcome({
        result,
        was,
        choiceBefore,
        choiceAfter: wanted.inputDeviceId,
        attached: capSettings.inputDeviceId,
        hasCapture: current !== null,
      });
      if (outcome === "lost") {
        for (const fn of lostListeners) fn({ ...capSettings });
      } else if (outcome === "returned" && wanted.inputDeviceId !== null) {
        const id = wanted.inputDeviceId;
        for (const fn of returnedListeners) fn({ from: id, to: id });
      }
    };
    const returnedListeners = new Set<(r: { from: string; to: string }) => void>();
    const back = createInputReturn({
      chosen: () => chosenOf(wanted.inputDeviceId, chosenLabel, learned),
      attachedId: () => capSettings.inputDeviceId,
      enumerate: () => navigator.mediaDevices.enumerateDevices(),
      // A weak swap: a pick of the person's queued meanwhile, or a new choice, drops it.
      returnTo: async (id) => {
        const from = wanted;
        const applied = await swap.weak({ ...request(), inputDeviceId: id }, () =>
          returnApplies(from, wanted, capSettings.inputDeviceId),
        );
        const adopted = applied ? adoptReturned(from, wanted, id, learned) : null;
        if (adopted) {
          // Back under a new id: the same device, so the choice (and its learned label) moves to it.
          wanted = adopted.wanted;
          learned = adopted.learned;
        }
        return applied;
      },
      onReturned: (r) => {
        for (const fn of returnedListeners) fn(r);
      },
      onError: (err) => console.warn("mic: going back to the chosen input failed", err),
      stopped: () => stopped,
      holdMs: (id) => recover.holdMs(id),
    });
    const onDeviceChange = () => back.event();
    navigator.mediaDevices.addEventListener?.("devicechange", onDeviceChange);

    const mic: Mic = {
      track: dest.stream.getAudioTracks()[0],
      monitor: monitorDest.stream,
      async setInput(next) {
        const before = wanted;
        const beforeLabel = chosenLabel;
        const mine = baseOf(next);
        wanted = mine;
        chosenLabel = next.inputDeviceLabel;
        try {
          await swapChosen(before.inputDeviceId);
        } catch (err) {
          if (wanted === mine) {
            // the swapper went back to the old capture
            wanted = before;
            chosenLabel = beforeLabel;
          }
          throw err;
        }
      },
      setGain(pct) {
        rampGain(gain.gain, ctx.currentTime, pct);
      },
      setGateMode(m) {
        gate.port.postMessage({ type: "mode", mode: m });
      },
      setTalk(open) {
        gate.port.postMessage({ type: "talk", open });
      },
      setHold(on) {
        gate.port.postMessage({ type: "hold", on });
      },
      setNoiseMode: (m) => noise.set(m),
      onNoiseFallback: (fn) => fallback.subscribe(fn),
      onMeter(fn) {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      },
      get gateOpen() {
        return gateOpen;
      },
      onGate(fn) {
        gateListeners.add(fn);
        return () => {
          gateListeners.delete(fn);
        };
      },
      onInputLost(fn) {
        lostListeners.add(fn);
        return () => {
          lostListeners.delete(fn);
        };
      },
      onInputReturned(fn) {
        returnedListeners.add(fn);
        return () => {
          returnedListeners.delete(fn);
        };
      },
      stop() {
        if (stopped) return;
        stopped = true;
        swap.stop();
        navigator.mediaDevices.removeEventListener?.("devicechange", onDeviceChange);
        back.dispose();
        listeners.clear();
        gateListeners.clear();
        lostListeners.clear();
        returnedListeners.clear();
        fallback.clear();
        gate.port.onmessage = null;
        if (current) close(current);
        dest.stream.getTracks().forEach((t) => t.stop());
        monitorDest.stream.getTracks().forEach((t) => t.stop());
        gain.disconnect();
        denoiser?.disconnect();
        gate.disconnect();
        void ctx.close();
      },
      debugInfo() {
        const t = current?.stream.getAudioTracks()[0];
        const plan = noise.plan();
        return {
          captureSettings: t ? t.getSettings() : null,
          contextState: ctx.state,
          noise: { mode: noise.mode(), rnnoise: denoised, fellBack: plan.fellBack },
        };
      },
    };
    // "strong" from the start: RNNoise is in before the track is published. A failed load
    // is a fallback, not a failed start; only a failed capture swap rejects.
    try {
      await noise.start();
    } catch (err) {
      mic.stop();
      throw err;
    }
    return mic;
  } catch (err) {
    if (stream) stopStream(stream);
    if (!stopped) void ctx.close();
    throw err;
  }
}
