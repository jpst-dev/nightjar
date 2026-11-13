// Plays the call sounds (spec "Call sounds"): gates them on the settings, the repeat window and
// the dry run, and keeps an audio output only while sounds play, plus an idle grace (like the
// speaking detector). The output, the synthesis and the clock are injected for the tests.
import type { CallSoundKind, Settings } from "../settings/settings";
import type { CallSound } from "./call-sounds";
import { schedulePoleiro } from "./poleiro";

/** Where the sounds go: `input` feeds the output device chosen by `setOutput`. */
export type SoundOut = {
  ctx: BaseAudioContext;
  input: AudioNode;
  setOutput(deviceId: string | null): Promise<void>;
  close(): void;
};

/** The same sound asked for again within this window plays once (two people arriving together). */
export const REPEAT_MS = 250;

/** How long the output outlives the last sound's tail. */
export const IDLE_CLOSE_MS = 5000;

/** How far ahead of the context's clock a sound is scheduled, in s. */
const LEAD_S = 0.02;

export type CallSoundPlayer = { play(sound: CallSound): void; preview(): void; dispose(): void };

export function createCallSoundPlayer(deps: {
  settings: () => Settings;
  dryRun: Promise<boolean>;
  open?: () => SoundOut;
  schedule?: typeof schedulePoleiro;
  now?: () => number;
}): CallSoundPlayer {
  const open = deps.open ?? openSoundOut;
  const schedule = deps.schedule ?? schedulePoleiro;
  const now = deps.now ?? (() => performance.now());
  // A dry run that cannot be read stays silent: an agent check must never sound on the user's PC.
  const dryRun = deps.dryRun.then(
    (dry) => dry,
    (e: unknown) => {
      console.warn("call sound: dry run unknown, staying silent", e);
      return true;
    },
  );

  const lastPlayed = new Map<CallSound, number>();
  let out: SoundOut | null = null;
  // The device the open output was last routed to (undefined: not yet).
  let routed: string | null | undefined;
  // Settles when the open output's routing has: a sound waits for it, so it starts on the right device.
  let ready: Promise<void> = Promise.resolve();
  // Context time the last scheduled sound has died out.
  let endsAt = 0;
  // Sounds waiting for the dry run or the routing: the idle close waits for them.
  let pending = 0;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const cancelIdle = () => {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  };

  const close = () => {
    cancelIdle();
    const o = out;
    out = null;
    routed = undefined;
    o?.close();
  };

  const armIdle = () => {
    cancelIdle();
    if (!out || pending > 0) return;
    const tailMs = Math.max(0, (endsAt - out.ctx.currentTime) * 1000);
    idleTimer = setTimeout(close, tailMs + IDLE_CLOSE_MS);
  };

  const start = (sound: CallSound, volume: number, kind: CallSoundKind) => {
    cancelIdle();
    if (!out) {
      try {
        out = open();
      } catch (e) {
        console.warn("call sound: output failed to open", e);
        return;
      }
      routed = undefined;
      ready = Promise.resolve();
      endsAt = 0;
    }
    const o = out;
    const device = deps.settings().outputDeviceId;
    if (device !== routed) {
      routed = device;
      ready = ready.then(() => o.setOutput(device)).catch((e: unknown) => console.warn("call sound: output failed", e));
    }
    pending++;
    void ready.then(() => {
      pending--;
      if (out !== o) return; // closed (disposed) meanwhile
      try {
        endsAt = Math.max(endsAt, schedule(o.ctx, o.input, sound, o.ctx.currentTime + LEAD_S, volume, kind));
      } catch (e) {
        console.warn("call sound: failed to play", e);
      }
      armIdle();
    });
  };

  // Volume and kind are read when the sound is asked for, so a choice made just before counts.
  const emit = (sound: CallSound, volume: number, kind: CallSoundKind) => {
    pending++;
    void dryRun.then((dry) => {
      pending--;
      if (disposed) return;
      if (dry) {
        console.info(`call sound (dry run): ${sound}`);
        return;
      }
      start(sound, volume, kind);
    });
  };

  return {
    play(sound) {
      if (disposed) return;
      const s = deps.settings();
      if (!s.callSounds || s.callSoundsVolume <= 0) return;
      const t = now();
      const last = lastPlayed.get(sound);
      if (last !== undefined && t - last < REPEAT_MS) return;
      lastPlayed.set(sound, t);
      emit(sound, s.callSoundsVolume, s.callSoundsKind);
    },
    preview() {
      if (disposed) return;
      const s = deps.settings();
      if (s.callSoundsVolume <= 0) return;
      emit("otherJoin", s.callSoundsVolume, s.callSoundsKind);
    },
    dispose() {
      disposed = true;
      close();
    },
  };
}

/**
 * Routes the element to `deviceId`; null goes back to the system default (`""`), which an open element
 * needs (unlike `routeToOutput` in `mic-test`, made for a fresh element). A device that is gone falls back
 * to the default.
 */
async function setSink(el: HTMLAudioElement, deviceId: string | null): Promise<void> {
  try {
    await el.setSinkId(deviceId ?? "");
  } catch (e) {
    if (deviceId === null || !(e instanceof DOMException && e.name === "NotFoundError")) throw e;
    console.warn("call sound: output device not found, using the default");
    await el.setSinkId("");
  }
}

/** The real output: context → compressor → a stream played by an `<audio>` element on the chosen device. */
export function openSoundOut(): SoundOut {
  // `AudioContext.setSinkId` is missing in the desktop app's Chromium, so the device is picked on
  // the element (the path "Testar microfone" uses).
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.ratio.value = 3;
  comp.attack.value = 0.003;
  comp.release.value = 0.12;
  const sink = ctx.createMediaStreamDestination();
  comp.connect(sink);
  const el = new Audio(); // never in the DOM
  el.srcObject = sink.stream;
  ctx.resume().catch((e: unknown) => console.warn("call sound: resume failed", e));
  el.play().catch((e: unknown) => console.warn("call sound: playback failed", e));
  return {
    ctx,
    input: comp,
    setOutput: (deviceId) => setSink(el, deviceId).catch((e: unknown) => console.warn("call sound: output failed", e)),
    close() {
      el.pause();
      el.srcObject = null;
      ctx.close().catch((e: unknown) => console.warn("call sound: close failed", e));
    },
  };
}
