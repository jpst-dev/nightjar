import type { TrackPublishOptions } from "livekit-client";
import type { ShareCodec } from "@api/ShareCodec";
import { audioMissing, audioPublishOptions, displayMediaOptions, videoPublishOptions } from "./capture";
import type { ShareLog } from "./log";
import { contentHintEnabled, type ContentHint, type Fps } from "./options";
import { nextStallAction, SAMPLE_MS, StallDetector } from "./watchdog";

/** What the watchdog did; the UI turns it into a notice / error. */
export type StallEvent =
  | { kind: "switched"; from: ShareCodec; to: ShareCodec }
  /** "stall": stalled again after a switch; "switch-failed": the codec switch did not publish. */
  | { kind: "stopped"; reason: "stall" | "switch-failed" };

export type ShareState = { status: "idle" | "picking" | "live"; codec: ShareCodec | null; audio: boolean };
export type ShareResult = "live" | "cancelled" | "audio-missing";
export type ShareEncoding = { maxFramerate: number; maxBitrate: number };
export type ShareStart = {
  fps: Fps;
  contentHint: ContentHint;
  includeAudio: boolean;
  codec: ShareCodec;
  encoding: ShareEncoding;
  maxHeight: number;
};

export type ShareDeps<P> = {
  getDisplayMedia(o: DisplayMediaStreamOptions): Promise<MediaStream>;
  /** Publishes into the current room; throws when there is none. */
  publish(track: MediaStreamTrack, opts: TrackPublishOptions): Promise<P>;
  /** Unpublishes without stopping the capture track (the session stops it). */
  unpublish(pub: P): Promise<void>;
  /** The primary video sender of a publication (watchdog stats). */
  senderOf(pub: P): RTCRtpSender | null;
  /** The publication's track sid (share log). */
  sid(pub: P): string;
  /** The server lets me publish share audio now (a server mute blocks it). Default: always. */
  audioAllowed?(): boolean;
  log: ShareLog;
};

/** One running capture and what is published of it. */
type Capture<P> = {
  stream: MediaStream;
  video: MediaStreamTrack;
  audio: MediaStreamTrack | null;
  encoding: ShareEncoding;
  codec: ShareCodec;
  videoPub: P | null;
  audioPub: P | null;
  /** The picker gave no audio although it was asked for (share log). */
  audioMissing: boolean;
  /** The share log's `captured` line was written (once per capture, see logCaptured). */
  capturedLogged: boolean;
  onEnded(): void;
};

const IDLE: ShareState = { status: "idle", codec: null, audio: false };

function isCancel(e: unknown): boolean {
  return e instanceof DOMException && e.name === "NotAllowedError";
}

/**
 * The local screen share: at most one at a time. Every start/stop bumps `gen`, so an
 * operation that resumes after a newer one (picker or publish still pending) undoes
 * itself instead of publishing.
 */
export class ShareSession<P> {
  private gen = 0;
  private cur: Capture<P> | null = null;
  private stateValue: ShareState = IDLE;
  /** Unpublishes of a stop still running; a new start waits for them (never two shares at once). */
  private stopping: Promise<void> | null = null;
  private readonly listeners = new Set<(s: ShareState) => void>();
  private readonly stallListeners = new Set<(e: StallEvent) => void>();
  private readonly detector = new StallDetector();
  private watchdog: ReturnType<typeof setInterval> | null = null;
  private stalls = 0;
  private sampling = false;

  constructor(private readonly deps: ShareDeps<P>) {}

  get state(): ShareState {
    return this.stateValue;
  }

  onChange(fn: (s: ShareState) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  onStall(fn: (e: StallEvent) => void): () => void {
    this.stallListeners.add(fn);
    return () => {
      this.stallListeners.delete(fn);
    };
  }

  /** Opens the picker and publishes; a running share is stopped first (one per person). */
  async start(o: ShareStart): Promise<ShareResult> {
    if (this.stateValue.status !== "idle" || this.cur) void this.stop("restart");
    const gen = ++this.gen;
    this.set({ status: "picking", codec: null, audio: false });
    const { log } = this.deps;
    // The hint the encoder gets: livekit-client forces "motion" for AV1 (see contentHintEnabled).
    const hint: ContentHint = contentHintEnabled(o.codec) ? o.contentHint : "motion";
    log.add(`share request fps=${o.fps} hint=${hint} audio=${o.includeAudio} codec=${o.codec}`);
    // Blocked by the server: a video-only share (not "audio-missing": the dialog shows the block).
    const askAudio = o.includeAudio && this.audioAllowed();
    if (o.includeAudio && !askAudio) log.add("audio skipped: blocked by the server");
    // A previous share ("Trocar") is fully unpublished before the picker opens. Only awaited
    // when pending, so the picker normally opens in the same task as the click.
    if (this.stopping) {
      await this.stopping;
      if (gen !== this.gen) return "cancelled";
    }

    let stream: MediaStream;
    try {
      stream = await this.deps.getDisplayMedia(
        displayMediaOptions({ fps: o.fps, maxHeight: o.maxHeight, includeAudio: askAudio }),
      );
    } catch (e) {
      // Superseded (stop or a newer start): whatever happened to this picker is moot.
      if (gen !== this.gen) return "cancelled";
      this.set(IDLE);
      if (isCancel(e)) {
        log.add("picker cancelled");
        return "cancelled";
      }
      log.add(`picker failed: ${String(e)}`);
      throw e;
    }
    if (gen !== this.gen) {
      for (const t of stream.getTracks()) t.stop();
      log.add("picker result arrived after stop: tracks stopped");
      return "cancelled";
    }

    const video = stream.getVideoTracks()[0];
    if (!video) {
      for (const t of stream.getTracks()) t.stop();
      this.set(IDLE);
      throw new Error("display capture has no video track");
    }
    // A server mute while the picker was open: the audio it gave is not published.
    const wantAudio = askAudio && this.audioAllowed();
    if (askAudio && !wantAudio) log.add("audio skipped: blocked by the server");
    const missing = audioMissing(wantAudio, stream);
    const audio = wantAudio ? (stream.getAudioTracks()[0] ?? null) : null;
    // Never publish audio that was not asked for.
    for (const t of stream.getAudioTracks()) if (t !== audio) t.stop();
    video.contentHint = o.contentHint;

    const cap: Capture<P> = {
      stream,
      video,
      audio,
      encoding: o.encoding,
      codec: o.codec,
      videoPub: null,
      audioPub: null,
      audioMissing: missing,
      capturedLogged: false,
      // Window closed or Windows' "stop sharing" bar: once, and only for this capture.
      onEnded: () => {
        if (this.cur === cap) void this.stop("ended");
      },
    };
    this.cur = cap;
    video.addEventListener("ended", cap.onEnded);
    if (audio) {
      const as = audio.getSettings() as MediaTrackSettings & { restrictOwnAudio?: boolean };
      log.add(`audio getSettings channelCount=${as.channelCount ?? "?"} restrictOwnAudio=${as.restrictOwnAudio ?? "?"}`);
    }

    try {
      const vp = await this.deps.publish(video, videoPublishOptions({ codec: o.codec, encoding: o.encoding }));
      if (this.cur !== cap) {
        await this.deps.unpublish(vp).catch(() => {});
        return "cancelled";
      }
      cap.videoPub = vp;
      log.add(`published video sid=${this.deps.sid(vp)} codec=${o.codec}`);
      if (audio && !this.audioAllowed()) {
        audio.stop();
        log.add("audio skipped: blocked by the server");
      } else if (audio) {
        let ap: P | null = null;
        try {
          ap = await this.deps.publish(audio, audioPublishOptions());
        } catch (e) {
          // Refused because a server mute landed meanwhile: the share goes on with its video.
          if (this.cur !== cap || this.audioAllowed()) throw e;
          audio.stop();
          log.add(`audio publish refused: blocked by the server (${String(e)})`);
        }
        if (ap !== null && this.cur !== cap) {
          await this.deps.unpublish(ap).catch(() => {});
          return "cancelled";
        }
        if (ap !== null) {
          cap.audioPub = ap;
          log.add(`published audio sid=${this.deps.sid(ap)}`);
        }
      }
    } catch (e) {
      log.add(`publish failed: ${String(e)}`);
      // Superseded: the stop already cleaned up; the failure is not the user's error.
      if (this.cur !== cap) return "cancelled";
      await this.stop("publish-failed");
      throw e;
    }
    this.set({ status: "live", codec: o.codec, audio: cap.audioPub !== null });
    log.add(`live codec=${o.codec}`);
    this.startWatchdog(cap);
    // Published just before a server mute: LiveKit has dropped it, so the state must say so.
    if (cap.audioPub !== null && !this.audioAllowed()) void this.dropAudio();
    return missing ? "audio-missing" : "live";
  }

  /** Ends the share (or cancels a pending start): capture tracks stopped, both tracks unpublished. */
  stop(reason: string): Promise<void> {
    const cap = this.cur;
    if (!cap && this.stateValue.status === "idle") return this.stopping ?? Promise.resolve();
    this.gen++;
    this.cur = null;
    this.stopWatchdog();
    this.set(IDLE);
    if (!cap) {
      this.deps.log.add(`stop reason=${reason} (picker)`);
      return this.stopping ?? Promise.resolve();
    }
    cap.video.removeEventListener("ended", cap.onEnded);
    this.logCaptured(cap);
    // Tracks first: the capture indicator goes away even if an unpublish hangs.
    for (const t of cap.stream.getTracks()) t.stop();
    this.deps.log.add(`stop reason=${reason}`);
    const prev = this.stopping;
    const done: Promise<void> = this.unpublishAll(cap, prev).then(() => {
      if (this.stopping === done) this.stopping = null;
    });
    this.stopping = done;
    return done;
  }

  /**
   * Ends the live share's audio only (server mute): the audio capture track is stopped and
   * unpublished, the state says `audio: false`, the video goes on. LiveKit may have unpublished
   * it already, so a failed unpublish is ignored. The share never gets its audio back.
   */
  async dropAudio(): Promise<void> {
    const cap = this.cur;
    if (!cap || this.stateValue.status !== "live" || cap.audioPub === null) return;
    const pub = cap.audioPub;
    cap.audioPub = null;
    cap.audio?.stop();
    this.set({ ...this.stateValue, audio: false });
    this.deps.log.add("audio dropped");
    await this.deps.unpublish(pub).catch(() => {});
  }

  private audioAllowed(): boolean {
    return this.deps.audioAllowed?.() ?? true;
  }

  private async unpublishAll(cap: Capture<P>, prev: Promise<void> | null): Promise<void> {
    for (const pub of [cap.videoPub, cap.audioPub]) {
      if (pub !== null) await this.deps.unpublish(pub).catch(() => {});
    }
    await prev;
  }

  /**
   * Publishes the same capture again with another codec (the watchdog's fallback). A failed
   * publish stops the share and throws; superseded (a stop or new start meanwhile), it is silent.
   */
  async republish(codec: ShareCodec): Promise<void> {
    const cap = this.cur;
    if (!cap || !cap.videoPub || this.stateValue.status !== "live") return;
    const old = cap.videoPub;
    cap.videoPub = null;
    await this.deps.unpublish(old).catch(() => {});
    if (this.cur !== cap) return;
    try {
      const vp = await this.deps.publish(cap.video, videoPublishOptions({ codec, encoding: cap.encoding }));
      if (this.cur !== cap) {
        await this.deps.unpublish(vp).catch(() => {});
        return;
      }
      cap.videoPub = vp;
      this.deps.log.add(`published video sid=${this.deps.sid(vp)} codec=${codec}`);
    } catch (e) {
      this.deps.log.add(`republish failed: ${String(e)}`);
      if (this.cur !== cap) return;
      await this.stop("republish-failed");
      throw e;
    }
    this.deps.log.add(`republish codec=${cap.codec} -> ${codec}`);
    cap.codec = codec;
    this.set({ ...this.stateValue, codec });
    // New sender and encoder: counters restart and the start-up grace applies again.
    this.detector.reset();
  }

  /**
   * The `captured` line, once per capture: from the first sample with frames, or at stop. Until the
   * first frame, getSettings() reports the constraint box (e.g. 2560x1080) instead of the size of the
   * frames that are sent (1918x1080 for a 16:9 window).
   */
  private logCaptured(cap: Capture<P>): void {
    if (cap.capturedLogged) return;
    cap.capturedLogged = true;
    const vs = cap.video.getSettings();
    this.deps.log.add(
      `captured ${vs.width ?? "?"}x${vs.height ?? "?"}@${vs.frameRate ?? "?"} surface=${vs.displaySurface ?? "?"} ${cap.video.label || "video"}${cap.audio ? " + audio" : ""}${cap.audioMissing ? " (audio missing)" : ""}`,
    );
  }

  private startWatchdog(cap: Capture<P>): void {
    this.stopWatchdog();
    this.stalls = 0;
    this.detector.reset();
    this.watchdog = setInterval(() => void this.sample(cap), SAMPLE_MS);
  }

  private stopWatchdog(): void {
    if (this.watchdog !== null) clearInterval(this.watchdog);
    this.watchdog = null;
  }

  private async sample(cap: Capture<P>): Promise<void> {
    if (this.sampling || this.cur !== cap) return;
    this.sampling = true;
    try {
      const sender = this.videoSender();
      if (!sender) return;
      let sourceFrames = 0;
      let framesEncoded = 0;
      (await sender.getStats()).forEach((r: Record<string, unknown>) => {
        if (r.kind !== "video") return;
        if (r.type === "media-source") sourceFrames = Number(r.frames ?? 0);
        else if (r.type === "outbound-rtp") framesEncoded += Number(r.framesEncoded ?? 0);
      });
      const active = sender.getParameters().encodings.some((e) => e.active !== false);
      if (this.cur !== cap) return;
      if (sourceFrames > 0) this.logCaptured(cap);
      if (this.detector.push({ t: Date.now(), sourceFrames, framesEncoded, active }) === "stall") {
        await this.onStallDetected(cap);
      }
    } catch (e) {
      this.deps.log.add(`watchdog sample failed: ${String(e)}`);
    } finally {
      this.sampling = false;
    }
  }

  private async onStallDetected(cap: Capture<P>): Promise<void> {
    const { log } = this.deps;
    if (nextStallAction(this.stalls++) === "stop") {
      log.add("watchdog stall: second stall, stopping");
      void this.stop("stall");
      this.emitStall({ kind: "stopped", reason: "stall" });
      return;
    }
    const from = cap.codec;
    const to: ShareCodec = from === "av1" ? "h264" : "av1";
    try {
      await this.republish(to);
    } catch {
      // republish logged the failure and stopped the share.
      log.add(`watchdog stall: switch codec=${from} -> ${to} failed, stopped`);
      this.emitStall({ kind: "stopped", reason: "switch-failed" });
      return;
    }
    if (this.cur !== cap) return;
    this.detector.reset();
    log.add(`watchdog stall codec=${from} -> ${to}`);
    this.emitStall({ kind: "switched", from, to });
  }

  private emitStall(e: StallEvent): void {
    for (const fn of [...this.stallListeners]) fn(e);
  }

  videoSender(): RTCRtpSender | null {
    const pub = this.cur?.videoPub;
    return pub ? this.deps.senderOf(pub) : null;
  }

  /** The local capture track itself (self-preview: drawn only, never encoded again). */
  previewTrack(): MediaStreamTrack | null {
    return this.cur?.video ?? null;
  }

  private set(s: ShareState): void {
    this.stateValue = s;
    for (const fn of [...this.listeners]) fn(s);
  }
}
