import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type DisconnectReason,
  type LocalTrack,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteVideoTrack,
} from "livekit-client";
import type { VoiceToken } from "@api/VoiceToken";
import type { Api } from "../lib/api";
import type { StorageLike } from "../settings/settings";
import {
  getShareVolume,
  getVolume,
  isLocallyMuted,
  setLocallyMuted as saveLocallyMuted,
  setShareVolume as saveShareVolume,
  setVolume as saveVolume,
} from "../settings/volumes";
import { ShareLog } from "../share/log";
import { ShareSession, type ShareResult, type ShareStart, type ShareState } from "../share/session";
import {
  desiredSubscriptions,
  detach as detachWatch,
  focus as focusWatch,
  NO_WATCH,
  prune,
  unwatch as unwatchShare,
  watch as watchShare,
  type Watch,
} from "../share/watching";
import { dropReason, effectiveVolume, JoinSequencer, publishDecision, shouldReleaseMic, type DropReason } from "./call-state";
import type { Mic } from "./mic";
import { micProblem, type MicProblem } from "./mic-problem";
import { createSpeakingMonitor, type SpeakingMonitor } from "./speaking-monitor";

export type CallStatus = "idle" | "connecting" | "connected" | "reconnecting";

/** What LiveKit lets me do in the call (my participant's permissions); both true when idle. */
export type ServerPermissions = { micAllowed: boolean; receiveAllowed: boolean };

const ALLOWED: ServerPermissions = { micAllowed: true, receiveAllowed: true };

/** The publication sources whose audio is played. */
function audioSource(source: Track.Source): boolean {
  return source === Track.Source.Microphone || source === Track.Source.ScreenShareAudio;
}

/** An empty or missing `canPublishSources` allows every source (LiveKit's rule). */
function sourceAllowed(sources: number[] | undefined, source: Track.Source): boolean {
  return !sources || sources.length === 0 || sources.includes(Track.sourceToProto(source));
}

export function micAllowed(sources: number[] | undefined): boolean {
  return sourceAllowed(sources, Track.Source.Microphone);
}

export function receiveAllowed(canSubscribe: boolean | undefined): boolean {
  return canSubscribe ?? true;
}

export type CallParticipant = {
  speaking: boolean;
  micMuted: boolean;
  sharing: boolean;
  /** Publishes share audio (a ScreenShareAudio publication exists). */
  shareAudio: boolean;
};

/** `participants` holds the remote participants plus the local user, all keyed by user id. */
export type CallView = {
  channelId: number | null;
  status: CallStatus;
  participants: Map<number, CallParticipant>;
  /** My own screen share. */
  share: ShareState;
  /** Whose shares I watch (reset by leave/switch). */
  watch: Watch;
  /** Subscribed share video per user id (absent while minimized, unless detached). */
  shareTracks: Map<number, RemoteVideoTrack>;
  /** The app window is minimized or hidden. */
  windowHidden: boolean;
  /** Why the call dropped without being asked to; reset by the next join. */
  lastDrop: DropReason | null;
  /** The others hear silence from me while "Testar microfone" plays; false whenever the Mic stops. */
  micHeld: boolean;
  /** My LiveKit permissions (server mute / server deafen); media follows them, not the `User` flags. */
  server: ServerPermissions;
  /**
   * Why I am in the call without a Mic (listen-only); null while idle, while the Mic starts and
   * while it runs. Runtime state only: never saved.
   */
  micProblem: MicProblem | null;
};

/**
 * A published share track and the room it went into (it is unpublished from that room).
 * The LocalTrack, not its publication: a full LiveKit reconnect republishes the same
 * LocalTrack under a new publication and clears the old one's track.
 */
type SharePub = { room: Room; track: LocalTrack; sid: string };

/** A remote mic's speaking detector, in the room whose track feeds it. */
type Detector = { room: Room; track: RemoteTrack; speaking: boolean; remove: () => void };

export type CallDeps = {
  api: Api;
  startMic: () => Promise<Mic>;
  storage: StorageLike;
  /** Applies on the next join. Default true. */
  webAudioMix?: boolean;
  /** Default: `navigator.mediaDevices.getDisplayMedia`. */
  getDisplayMedia?: (o: DisplayMediaStreamOptions) => Promise<MediaStream>;
  /** The others' speaking rings. Default: `createSpeakingMonitor()`. */
  speaking?: SpeakingMonitor;
};

/** LiveKit identity is the user id as a decimal string; anything else is ignored. */
function userIdOf(identity: string): number | null {
  const n = Number(identity);
  return identity !== "" && Number.isInteger(n) ? n : null;
}

export class Call {
  private readonly seq = new JoinSequencer();
  private readonly listeners = new Set<(v: CallView) => void>();
  private readonly muteFailedListeners = new Set<(muted: boolean) => void>();
  private muteRequest = 0;
  private room: Room | null = null;
  /** The room a join is still connecting/publishing (not yet `room`). */
  private pendingRoom: Room | null = null;
  /**
   * The published mic LocalTrack (not its publication: a full LiveKit reconnect republishes
   * the same track under a new publication and clears the old one's track).
   */
  private micTrack: LocalTrack | null = null;
  private micPromise: Promise<Mic> | null = null;
  private micValue: Mic | null = null;
  private channelId: number | null = null;
  private status: CallStatus = "idle";
  private micMuted = false;
  /** The current room's permissions, as last read from its local participant. */
  private serverMic = true;
  private serverReceive = true;
  /** A mic publish after the permission came back, while it runs (one at a time). */
  private micRepublish: Promise<void> | null = null;
  /** Counts permission syncs: a republish that saw one meanwhile checks its result again. */
  private permEvents = 0;
  /** Push-to-talk state for the Mic's gate (see `Mic.setTalk`); null = push-to-talk off. */
  private talk: boolean | null = null;
  private micHeld = false;
  private deafened = false;
  private outputDeviceId: string | null = null;
  private audioHost: HTMLElement | null = null;
  private watchState: Watch = NO_WATCH;
  private windowHidden = false;
  private lastDrop: DropReason | null = null;
  /** Listen-only: why the Mic is missing in the current call (see `CallView.micProblem`). */
  private micProblemValue: MicProblem | null = null;
  /** A mic retry while it runs (one at a time). */
  private micRetry: Promise<boolean> | null = null;
  /** Counts writes of `micMuted`: a retry puts its mute back only if its own write is still the last one. */
  private muteWrites = 0;
  /** Last logged share subscription per user id ("video=... audio=..."). */
  private readonly subLogged = new Map<number, string>();
  private readonly speakingMonitor: SpeakingMonitor;
  /** Speaking detector per remote user id (their Microphone track only). */
  private readonly detectors = new Map<number, Detector>();
  webAudioMix: boolean;
  /** Diagnostics of this session's shares. */
  readonly shareLog = new ShareLog();
  /** My screen share; it only publishes into the current, connected room. */
  readonly shareSession: ShareSession<SharePub>;
  private view: CallView;

  constructor(private readonly deps: CallDeps) {
    this.webAudioMix = deps.webAudioMix ?? true;
    this.speakingMonitor = deps.speaking ?? createSpeakingMonitor();
    this.shareSession = new ShareSession<SharePub>({
      getDisplayMedia: deps.getDisplayMedia ?? ((o) => navigator.mediaDevices.getDisplayMedia(o)),
      publish: async (track, opts) => {
        const room = this.room;
        if (!room || this.status === "connecting") throw new Error("not in a call");
        const pub = await room.localParticipant.publishTrack(track, opts);
        if (!pub.track) throw new Error("published share has no track");
        return { room, track: pub.track, sid: pub.trackSid };
      },
      // Never stops the capture: the session does (and a republish reuses it).
      unpublish: async ({ room, track }) => {
        await room.localParticipant.unpublishTrack(track, false);
      },
      senderOf: ({ track }) => track.sender ?? null,
      sid: ({ sid }) => sid,
      // Read live from LiveKit: a start that overlaps a server mute must see it at once.
      audioAllowed: () => {
        const perm = this.room?.localParticipant.permissions;
        return sourceAllowed(perm?.canPublishSources, Track.Source.ScreenShareAudio);
      },
      log: this.shareLog,
    });
    this.view = this.buildView();
    this.shareSession.onChange(() => this.emit());
  }

  /** The running Mic (started on the first join; stopped by `leave` or a call drop), or null. */
  get mic(): Mic | null {
    return this.micValue;
  }

  get current(): CallView {
    return this.view;
  }

  onChange(fn: (v: CallView) => void): () => void {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  async join(channelId: number): Promise<void> {
    const ticket = this.seq.begin(channelId);
    this.channelId = channelId;
    this.status = "connecting";
    this.lastDrop = null;
    this.micProblemValue = null;
    this.resetWatch();
    const teardown = this.teardownRoom(); // detaches the old room synchronously
    this.emit();
    await teardown;
    if (!this.seq.isCurrent(ticket)) return;

    // The Mic starts with the token and the connect (a running one is reused). This promise never
    // rejects: a failed start lands the join listen-only. A failed or superseded join releases the
    // Mic as before (the catch below, `leave`, or the newer join that reuses it).
    const micStart = this.ensureMic().then(
      (mic) => ({ mic, problem: null }),
      (e: unknown) => ({ mic: null, problem: micProblem(e) }),
    );
    let room: Room | null = null;
    try {
      // Fresh token on every (re)join.
      const vt = await this.deps.api.post<VoiceToken>(`/api/channels/${channelId}/voice-token`);
      if (!this.seq.isCurrent(ticket)) return;

      room = new Room({
        webAudioMix: this.webAudioMix,
        adaptiveStream: true,
        dynacast: true,
        // The same mic track is published in every room: LiveKit must never stop it.
        stopLocalTrackOnUnpublish: false,
      });
      this.wire(room);
      this.pendingRoom = room;
      // Shares are opt-in ("Assistir"); mics are subscribed explicitly (applySubscriptions).
      await room.connect(vt.url, vt.token, { autoSubscribe: false });
      if (!this.seq.isCurrent(ticket)) {
        await room.disconnect(false);
        return;
      }
      // Participants already in the room raise no TrackPublished.
      this.applySubscriptions(room);

      const started = await micStart;
      const go = publishDecision({
        roomConnected: room.state === ConnectionState.Connected,
        ticketCurrent: this.seq.isCurrent(ticket),
      });
      if (go === "abort") {
        await room.disconnect(false);
        return;
      }
      // Never publish into a dropped room: LiveKit would stop our shared Mic track.
      // The catch below disconnects, releases the Mic (ticket still current) and rethrows.
      if (go === "abort-release") throw new Error("room disconnected before publish");

      // A Mic that stopped since its start (input lost) is not published either.
      const mic = started.mic !== null && this.micValue === started.mic ? started.mic : null;
      if (!mic) {
        this.micProblemValue = started.problem ?? "failed";
        console.info(`call: joined listen-only (${this.micProblemValue})`);
      }
      this.room = room;
      if (this.pendingRoom === room) this.pendingRoom = null;
      // Deafen may have changed while this room was not yet current.
      for (const p of room.remoteParticipants.values()) this.applyVolume(room, p);
      if (this.outputDeviceId !== null) {
        await room.switchActiveDevice("audiooutput", this.outputDeviceId).catch(() => false);
      }
      // A mute from a previous room disabled the track; never leak audio before mute applies.
      if (mic) mic.track.enabled = !this.micMuted;
      // Server-muted: listen only (LiveKit refuses the publish and the join would fail). The Mic
      // keeps running for "Testar microfone" and for the publish when the permission returns.
      this.readPermissions(room);
      if (mic && this.serverMic) {
        const joining = room;
        const pub = await joining.localParticipant
          .publishTrack(mic.track, { source: Track.Source.Microphone, dtx: true })
          .catch((e: unknown) => {
            // A server mute that landed after the read: LiveKit refuses the publish; join listen-only.
            if (!this.seq.isCurrent(ticket)) throw e;
            this.readPermissions(joining);
            if (this.serverMic) throw e;
            return null;
          });
        if (!this.seq.isCurrent(ticket)) return; // superseded: the newer op tore the room down
        if (pub && this.micValue !== mic) {
          // The Mic stopped during the publish (input lost, `dropMic`): take it down, listen-only.
          if (pub.track) void joining.localParticipant.unpublishTrack(pub.track, false).catch(() => {});
          this.micProblemValue = "failed";
        } else if (pub) {
          this.micTrack = pub.track ?? null;
          if (this.micMuted) await this.micTrack?.mute();
          if (!this.seq.isCurrent(ticket)) return;
        }
      }
      this.status = "connected";
      void room.startAudio().catch(() => {});
      // A permission change while connecting was left to here.
      this.syncPermissions(room);
      this.emit();
    } catch (e) {
      if (room) {
        this.removeDetectors(room);
        if (this.pendingRoom === room) this.pendingRoom = null;
        if (this.room === room) {
          this.room = null;
          this.micTrack = null;
        }
        await room.disconnect(false).catch(() => {});
      }
      // A superseded join (newer join, leave or remote disconnect) fails silently.
      if (!this.seq.isCurrent(ticket)) return;
      // A join that fails while current (e.g. the room dropped before it became current)
      // must not leave the Mic capturing.
      if (shouldReleaseMic({ kind: "join-failed", ticketCurrent: true })) this.releaseMic();
      this.micProblemValue = null;
      this.channelId = null;
      this.status = "idle";
      this.resetPermissions();
      this.emit();
      throw e;
    }
  }

  /** Unpublishes, disconnects and stops the Mic. Cancels a pending join. */
  async leave(): Promise<void> {
    this.seq.cancel();
    this.channelId = null;
    this.status = "idle";
    this.micProblemValue = null;
    this.resetWatch();
    const micPromise = this.micPromise;
    this.micPromise = null;
    this.micValue = null;
    this.micHeld = false;
    await this.teardownRoom();
    this.emit();
    if (micPromise) {
      await micPromise.then(
        (m) => m.stop(),
        () => {},
      );
    }
  }

  /** Starts a screen share in the current call (a running one is stopped first). */
  startShare(o: ShareStart): Promise<ShareResult> {
    if (!this.room || this.status === "connecting") return Promise.reject(new Error("not in a call"));
    return this.shareSession.start(o);
  }

  stopShare(): Promise<void> {
    return this.shareSession.stop("user");
  }

  /**
   * Listen-only: starts the Mic again and publishes it with `muted`; resolves once the publish is
   * done (true) or the retry gave up (false). While server-muted nothing is published: the Mic waits,
   * as on a server-muted join (true). Only in a connected call that has a `micProblem`; otherwise
   * false and nothing changes. Every false puts the Call's mute back (unless anything wrote it since).
   * A failed start records the new cause; a failed publish releases the Mic ("failed"). A Mic that
   * arrives after a leave, switch or drop is never published by the retry (leave and a drop stop it;
   * a switch's join adopts it as its own start, with the mute from before). One retry at a time.
   */
  retryMic(muted: boolean): Promise<boolean> {
    if (this.micRetry) return this.micRetry;
    const room = this.room;
    if (!room || this.status !== "connected" || this.micProblemValue === null) return Promise.resolve(false);
    const before = this.micMuted;
    this.micMuted = muted;
    const mine = ++this.muteWrites;
    // Never a mute a later write set (setMicMuted, a newer retry in the next call while this one was orphaned).
    const giveUp = (): false => {
      if (this.muteWrites === mine) this.micMuted = before;
      return false;
    };
    const run = (async (): Promise<boolean> => {
      let mic: Mic;
      try {
        mic = await this.ensureMic();
      } catch (e) {
        if (this.room !== room) return giveUp();
        this.micProblemValue = micProblem(e);
        giveUp();
        console.info(`call: mic retry failed (${this.micProblemValue})`);
        this.emit();
        return false;
      }
      const stale = () => this.room !== room || this.micValue !== mic;
      if (stale()) return giveUp();
      if (this.serverMic) {
        // After a publish still in flight (an older Mic's), then this Mic's own.
        if (this.micRepublish) await this.micRepublish;
        if (stale()) return giveUp();
        if (!this.micPublished(room)) await this.republishMic(room);
        if (stale()) return giveUp();
        // Refused, room not connected, or its mute failed and it was taken down; a block meanwhile is not a failure.
        if (this.serverMic && !this.micPublished(room)) {
          this.micTrack = null;
          this.releaseMic();
          this.micProblemValue = "failed";
          giveUp();
          console.info("call: mic retry could not publish the mic");
          this.emit();
          return false;
        }
      }
      this.micProblemValue = null;
      console.info("call: mic retry started the mic");
      this.emit();
      return true;
    })().finally(() => {
      if (this.micRetry === run) this.micRetry = null;
    });
    this.micRetry = run;
    return run;
  }

  /** Called with the real mute state when a mute/unmute of the published mic failed. */
  onMicMuteFailed(fn: (muted: boolean) => void): () => void {
    this.muteFailedListeners.add(fn);
    return () => {
      this.muteFailedListeners.delete(fn);
    };
  }

  setMicMuted(b: boolean): void {
    this.micMuted = b;
    this.muteWrites++;
    const track = this.micTrack;
    if (track) {
      const request = ++this.muteRequest;
      void (b ? track.mute() : track.unmute())
        .catch((e: unknown) => {
          console.warn(`call: ${b ? "mute" : "unmute"} failed`, e);
          // A newer request (or another room) decides the state; this one is moot.
          if (request !== this.muteRequest || this.micTrack !== track) return;
          // Never show a state others don't get (e.g. an open mic they cannot hear).
          this.micMuted = track.isMuted;
          this.muteWrites++;
          for (const fn of [...this.muteFailedListeners]) fn(this.micMuted);
        })
        .finally(() => this.emit());
    } else if (this.micValue) {
      // Not published: keep the track state consistent for the next publish.
      this.micValue.track.enabled = !b;
      // Allowed but unpublished (a mute that failed after a republish took it down): unmuting publishes it.
      if (!b && this.room && this.serverMic) this.republishMic(this.room);
    }
    this.emit();
  }

  /** Push-to-talk: applied to the running Mic and, before it is published, to the next one. */
  setTalk(open: boolean | null): void {
    this.talk = open;
    this.micValue?.setTalk(open);
  }

  /** Silence on the published mic while on (no mute: nobody sees a muted icon). Needs a running Mic. */
  setMicHold(on: boolean): void {
    const mic = this.micValue;
    const next = on && mic !== null;
    if (next === this.micHeld) return;
    this.micHeld = next;
    mic?.setHold(next);
    this.emit();
  }

  setDeafened(b: boolean): void {
    this.deafened = b;
    if (this.room) {
      for (const p of this.room.remoteParticipants.values()) this.applyVolume(this.room, p);
    }
    this.emit();
  }

  /** Persists the per-user volume (0-200 %) and applies it unless deafened. */
  setVolume(userId: number, pct: number): void {
    saveVolume(this.deps.storage, userId, pct);
    const p = this.findRemote(userId);
    if (p && this.room) this.applyVolume(this.room, p);
  }

  /** Mutes or unmutes one person's voice just for me (persisted); their share audio is untouched. */
  setLocalMute(userId: number, on: boolean): void {
    saveLocallyMuted(this.deps.storage, userId, on);
    const p = this.findRemote(userId);
    if (p && this.room) this.applyVolume(this.room, p);
  }

  /** Persists the per-user share-audio volume (0-200 %, separate from voice); deafen silences it too. */
  setShareVolume(userId: number, pct: number): void {
    saveShareVolume(this.deps.storage, userId, pct);
    const p = this.findRemote(userId);
    if (p && this.room) this.applyVolume(this.room, p);
  }

  /** Starts watching `userId`'s share ("Assistir") and focuses it. Nothing while server-deafened. */
  watch(userId: number): void {
    if (!this.serverReceive) return;
    this.setWatch(watchShare(this.watchState, userId));
  }

  unwatch(userId: number): void {
    this.setWatch(unwatchShare(this.watchState, userId));
  }

  focus(userId: number): void {
    this.setWatch(focusWatch(this.watchState, userId));
  }

  /** The share in video picture-in-picture (null = none); it stays subscribed while hidden. */
  detach(userId: number | null): void {
    this.setWatch(detachWatch(this.watchState, userId));
  }

  /** Minimized/hidden window: watched share video is unsubscribed (audio and voice stay). */
  setWindowHidden(hidden: boolean): void {
    if (hidden === this.windowHidden) return;
    this.windowHidden = hidden;
    if (this.room) this.applySubscriptions(this.room);
    this.emit();
  }

  /** Output device for remote audio (null = system default). Never touches the input. */
  async setOutputDevice(deviceId: string | null): Promise<void> {
    this.outputDeviceId = deviceId;
    if (this.room) await this.room.switchActiveDevice("audiooutput", deviceId ?? "default");
  }

  /** Forgets the Mic and stops it (also a still-pending start); the next join starts a new one. */
  private releaseMic(): void {
    const promise = this.micPromise;
    this.micPromise = null;
    this.micValue = null;
    this.micHeld = false;
    void promise?.then(
      (m) => m.stop(),
      () => {},
    );
  }

  /** The Mic stopped working mid-call: unpublish it, stop it, and stay in the call listen-only. */
  private dropMic(): void {
    const room = this.room;
    const track = this.micTrack;
    this.micTrack = null;
    if (room && track) void room.localParticipant.unpublishTrack(track, false).catch(() => {});
    this.releaseMic();
    if (this.status !== "idle") this.micProblemValue = "failed";
    console.info("call: mic lost, listen-only");
    this.emit();
  }

  private ensureMic(): Promise<Mic> {
    if (!this.micPromise) {
      // The talk state goes in before anyone gets the Mic, so before it is published.
      let applied: boolean | null = null;
      const p = this.deps.startMic().then((m) => {
        applied = this.talk;
        m.setTalk(applied);
        return m;
      });
      this.micPromise = p;
      p.then(
        (m) => {
          if (this.micPromise !== p) return;
          this.micValue = m;
          // A change between the two callbacks found no `micValue` to reach.
          if (this.talk !== applied) m.setTalk(this.talk);
          // My speaking ring follows the gate; a muted mic shows none, so nothing to redraw.
          m.onGate(() => {
            if (this.micValue === m && !this.micMuted) this.emit();
          });
          // The device went away with no fallback: listen-only, never a silent open mic.
          m.onInputLost((fallback) => {
            if (fallback === null && this.micValue === m) this.dropMic();
          });
          this.emit(); // `mic` changed: the settings dialog applies its settings to it
        },
        () => {
          if (this.micPromise === p) this.micPromise = null;
        },
      );
    }
    return this.micPromise;
  }

  /** Disconnects the current room and a still-connecting one; detaches both synchronously. */
  private async teardownRoom(): Promise<void> {
    const room = this.room;
    const micTrack = this.micTrack;
    const pending = this.pendingRoom;
    this.room = null;
    this.micTrack = null;
    this.pendingRoom = null;
    // A republish into the old room still running checks `this.room` and keeps nothing (a retry too).
    this.micRepublish = null;
    this.micRetry = null;
    this.resetPermissions();
    this.removeDetectors();
    // The share goes before the room does (also cancels a picker still open).
    const shareGone = this.shareSession.stop("room-teardown");
    // Its join then sees a stale ticket (or the rejected connect) and stops on its own.
    const pendingGone = pending && pending !== room ? pending.disconnect(false).catch(() => {}) : null;
    if (!room) {
      await Promise.all([shareGone, pendingGone]);
      return;
    }
    await shareGone;
    try {
      if (micTrack) await room.localParticipant.unpublishTrack(micTrack, false);
    } catch {
      // disconnect below unpublishes anyway
    }
    await room.disconnect(false).catch(() => {});
    await pendingGone;
  }

  /** Reads my permissions from `room`'s local participant (no media action). */
  private readPermissions(room: Room): void {
    const perm = room.localParticipant.permissions;
    this.serverMic = micAllowed(perm?.canPublishSources);
    this.serverReceive = receiveAllowed(perm?.canSubscribe);
  }

  private resetPermissions(): void {
    this.serverMic = true;
    this.serverReceive = true;
  }

  /**
   * Media follows my LiveKit permissions (probe, LiveKit 1.13.11). Mic blocked: LiveKit has
   * unpublished the mic and the share audio itself, so the Call forgets the mic publication
   * (the Mic keeps running) and the share drops its audio. Mic allowed again: LiveKit restores
   * nothing, so the mic is published again (a running share's audio is not). Receive blocked:
   * every share is unwatched and explicitly unsubscribed (LiveKit resubscribes whatever is still
   * desired on an undeafen; the person clicks "Assistir" again). Only for the current room once
   * the join is done (the join reads the permissions itself and calls this when it ends).
   */
  private syncPermissions(room: Room): void {
    if (this.room !== room || this.status === "connecting") return;
    this.permEvents++;
    const sources = room.localParticipant.permissions?.canPublishSources;
    this.readPermissions(room);
    if (!this.serverMic) this.micTrack = null;
    else if (!this.micTrack) this.republishMic(room);
    if (!sourceAllowed(sources, Track.Source.ScreenShareAudio) && this.shareSession.state.audio) {
      void this.shareSession.dropAudio();
    }
    if (!this.serverReceive) this.setWatch(NO_WATCH);
    this.emit();
  }

  /**
   * Publishes the running Mic again (permission back), once, with the person's own mute choice.
   * Returns the flight (the one already running, or a resolved promise when there is nothing to do).
   */
  private republishMic(room: Room): Promise<void> {
    const mic = this.micValue;
    if (this.micRepublish) return this.micRepublish;
    if (!mic || this.room !== room || this.status === "connecting") return Promise.resolve();
    if (room.state !== ConnectionState.Connected) return Promise.resolve();
    const seen = this.permEvents;
    const run: Promise<void> = (async () => {
      // As in join: never leak audio before the mute applies.
      mic.track.enabled = !this.micMuted;
      try {
        const pub = await room.localParticipant.publishTrack(mic.track, {
          source: Track.Source.Microphone,
          dtx: true,
        });
        // The Mic stopped meanwhile (input lost) in this same room: nothing else takes its publication down.
        if (this.room === room && this.micValue !== mic && pub.track) {
          await room.localParticipant.unpublishTrack(pub.track, false).catch(() => {});
          return;
        }
        // Left, switched or blocked again meanwhile: teardown / LiveKit handle that publication.
        if (this.room !== room || this.micValue !== mic || !this.serverMic) return;
        const track = pub.track ?? null;
        this.micTrack = track;
        if (this.micMuted && track) {
          await track.mute().catch(async (e: unknown) => {
            console.warn("call: mute failed", e);
            if (this.micTrack !== track) return;
            // Never show a state others don't get: the person chose mute, so the mic goes away again
            // (silent, shown muted); the next unmute publishes it.
            this.micTrack = null;
            await room.localParticipant.unpublishTrack(track, false).catch(() => {});
          });
        }
      } catch (e) {
        console.warn("call: mic republish failed", e);
      }
    })().finally(() => {
      if (this.micRepublish === run) this.micRepublish = null;
      if (this.room !== room) return;
      // A block and an unblock during the flight: the publish may have been refused, or LiveKit may
      // have dropped what it accepted. Checked once per flight that saw a permission event.
      if (seen !== this.permEvents && this.serverMic && !this.micPublished(room)) {
        this.micTrack = null;
        this.republishMic(room);
      }
      this.emit();
    });
    this.micRepublish = run;
    return run;
  }

  /** `micTrack` is still LiveKit's mic publication in `room`. */
  private micPublished(room: Room): boolean {
    const track = this.micTrack;
    return track !== null && room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track === track;
  }

  /** Starts the speaking detector of a remote mic track (replacing an older one of that user). */
  private addDetector(room: Room, participant: RemoteParticipant, track: RemoteTrack): void {
    const id = userIdOf(participant.identity);
    if (id === null || (this.room !== room && this.pendingRoom !== room)) return;
    const old = this.detectors.get(id);
    const d: Detector = { room, track, speaking: false, remove: () => {} };
    this.detectors.set(id, d);
    // The received track itself: per-person volume and deafen never hide a ring.
    d.remove = this.speakingMonitor.add(track.mediaStreamTrack, (speaking) => {
      if (this.detectors.get(id) !== d || d.speaking === speaking) return;
      d.speaking = speaking;
      if (this.room === room) this.emit();
    });
    // The old one after the new one: the shared context never sees zero detectors.
    old?.remove();
  }

  /** Removes `id`'s detector (only if it reads `track`, when given). */
  private removeDetector(id: number, track?: RemoteTrack): void {
    const d = this.detectors.get(id);
    if (!d || (track && d.track !== track)) return;
    this.detectors.delete(id);
    d.remove();
  }

  /** Removes the detectors of `room` (default: all). */
  private removeDetectors(room?: Room): void {
    for (const [id, d] of [...this.detectors]) {
      if (!room || d.room === room) {
        this.detectors.delete(id);
        d.remove();
      }
    }
  }

  private findRemote(userId: number): RemoteParticipant | undefined {
    if (!this.room) return undefined;
    for (const p of this.room.remoteParticipants.values()) {
      if (userIdOf(p.identity) === userId) return p;
    }
    return undefined;
  }

  /**
   * Stats for the diagnostics panel: my share's sender (userId = null), or the receivers of a
   * watched share (video and share audio) merged into one report. Null when nothing to read.
   */
  async shareStats(userId: number | null): Promise<RTCStatsReport | null> {
    const parts: Promise<RTCStatsReport>[] = [];
    if (userId === null) {
      const sender = this.shareSession.videoSender();
      if (sender) parts.push(sender.getStats());
    } else {
      const p = this.findRemote(userId);
      for (const src of [Track.Source.ScreenShare, Track.Source.ScreenShareAudio]) {
        const r = (p?.getTrackPublication(src)?.track as RemoteTrack | undefined)?.receiver;
        if (r) parts.push(r.getStats());
      }
    }
    if (parts.length === 0) return null;
    const merged = new Map<string, unknown>();
    for (const rep of await Promise.all(parts)) rep.forEach((v, k) => merged.set(k, v));
    return merged as unknown as RTCStatsReport;
  }

  private applyVolume(room: Room, p: RemoteParticipant): void {
    const id = userIdOf(p.identity);
    if (id === null) return;
    const webAudioMix = Boolean(room.options.webAudioMix);
    const storage = this.deps.storage;
    const voice = isLocallyMuted(storage, id) ? 0 : getVolume(storage, id);
    p.setVolume(effectiveVolume(voice, this.deafened, webAudioMix), Track.Source.Microphone);
    p.setVolume(
      effectiveVolume(getShareVolume(storage, id), this.deafened, webAudioMix),
      Track.Source.ScreenShareAudio,
    );
  }

  private setWatch(next: Watch): void {
    if (next === this.watchState) return;
    this.watchState = next;
    if (this.room) this.applySubscriptions(this.room);
    this.emit();
  }

  /** Leave/switch/drop: nobody is watched any more. */
  private resetWatch(): void {
    this.watchState = NO_WATCH;
    this.subLogged.clear();
  }

  /**
   * Unwatches whoever left the call. Only while the room is connected: a full LiveKit
   * reconnect disconnects everyone synchronously before it even reports Reconnecting
   * (callers on ParticipantDisconnected defer to a microtask, by which time the state
   * says so); `Reconnected` re-checks against who is back.
   */
  private pruneLeft(room: Room): void {
    if (this.room !== room || room.state !== ConnectionState.Connected) return;
    const inCall = new Set<number>();
    for (const p of room.remoteParticipants.values()) {
      const id = userIdOf(p.identity);
      if (id !== null) inCall.add(id);
    }
    this.setWatch(prune(this.watchState, inCall));
  }

  /**
   * Mics: always subscribed. Shares (`ScreenShare` / `ScreenShareAudio`): only what
   * `desiredSubscriptions` asks for. Idempotent; called on every change that matters.
   */
  private applySubscriptions(room: Room): void {
    const desired = desiredSubscriptions(this.watchState, this.windowHidden);
    const seen = new Set<number>();
    for (const p of room.remoteParticipants.values()) {
      const id = userIdOf(p.identity);
      if (id === null) continue;
      const mic = p.getTrackPublication(Track.Source.Microphone);
      if (mic && !mic.isDesired) mic.setSubscribed(true);
      const want = desired.get(id) ?? { video: false, audio: false };
      const video = p.getTrackPublication(Track.Source.ScreenShare);
      const audio = p.getTrackPublication(Track.Source.ScreenShareAudio);
      if (video && video.isDesired !== want.video) video.setSubscribed(want.video);
      if (audio && audio.isDesired !== want.audio) audio.setSubscribed(want.audio);
      seen.add(id);
      this.logSubscription(id, Boolean(video) && want.video, Boolean(audio) && want.audio);
    }
    for (const id of [...this.subLogged.keys()]) {
      if (!seen.has(id)) this.logSubscription(id, false, false);
    }
  }

  /** One line per change: `share: subscribe <id> video=... audio=...` (console and share log). */
  private logSubscription(id: number, video: boolean, audio: boolean): void {
    const state = `video=${video} audio=${audio}`;
    const prev = this.subLogged.get(id) ?? "video=false audio=false";
    if (!video && !audio) this.subLogged.delete(id);
    else this.subLogged.set(id, state);
    if (state === prev) return;
    console.info(`share: subscribe ${id} ${state}`);
    this.shareLog.add(`subscribe ${id} ${state}`);
  }

  private host(): HTMLElement {
    if (!this.audioHost) {
      this.audioHost = document.createElement("div");
      this.audioHost.hidden = true;
      document.body.appendChild(this.audioHost);
    }
    return this.audioHost;
  }

  private wire(room: Room): void {
    const mine = () => this.room === room;
    const refresh = () => {
      if (mine()) this.emit();
    };
    // Also while joining (pendingRoom): mics must be subscribed before the room is current.
    const resubscribe = () => {
      if (mine() || this.pendingRoom === room) this.applySubscriptions(room);
    };
    room
      .on(RoomEvent.TrackSubscribed, (track: RemoteTrack, pub, participant) => {
        // Volume first: attach() applies LiveKit's stored element volume.
        this.applyVolume(room, participant);
        // Only mic and share audio are played: audio published under another source
        // (a modified app) would bypass volume, deafen and local mute.
        if (track.kind === Track.Kind.Audio && audioSource(pub.source)) {
          this.host().appendChild(track.attach());
        }
        // Share audio never lights a ring.
        if (track.kind === Track.Kind.Audio && track.source === Track.Source.Microphone) {
          this.addDetector(room, participant, track);
        }
        refresh();
      })
      .on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
        for (const el of track.detach()) el.remove();
        const id = userIdOf(participant.identity);
        if (id !== null) this.removeDetector(id, track);
        refresh();
      })
      .on(RoomEvent.ParticipantConnected, (p) => {
        this.applyVolume(room, p);
        resubscribe();
        refresh();
      })
      .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
        const id = userIdOf(p.identity);
        if (id !== null && this.detectors.get(id)?.room === room) this.removeDetector(id);
        resubscribe();
        queueMicrotask(() => this.pruneLeft(room));
        refresh();
      })
      .on(RoomEvent.TrackPublished, () => {
        resubscribe();
        refresh();
      })
      // A stopped share stays watched: sharing again subscribes it without a click.
      .on(RoomEvent.TrackUnpublished, () => {
        resubscribe();
        refresh();
      })
      .on(RoomEvent.TrackMuted, refresh)
      .on(RoomEvent.TrackUnmuted, refresh)
      // Server mute / deafen: LiveKit passes the previous permissions; the new ones are on the participant.
      .on(RoomEvent.ParticipantPermissionsChanged, (_prev: unknown, participant: unknown) => {
        if (participant === room.localParticipant) this.syncPermissions(room);
      })
      // A resume (SignalReconnecting) may escalate to a full reconnect (Reconnecting).
      .on(RoomEvent.SignalReconnecting, () => {
        if (!mine()) return;
        this.status = "reconnecting";
        this.emit();
      })
      .on(RoomEvent.Reconnecting, () => {
        if (!mine()) return;
        this.status = "reconnecting";
        this.emit();
      })
      .on(RoomEvent.Reconnected, () => {
        if (!mine()) return;
        this.status = "connected";
        this.pruneLeft(room);
        this.applySubscriptions(room);
        // A republish waits for a connected room; a change during the reconnect is applied here.
        this.syncPermissions(room);
        this.emit();
      })
      .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
        this.removeDetectors(room);
        for (const p of room.remoteParticipants.values()) {
          for (const pub of p.trackPublications.values()) {
            for (const el of pub.track?.detach() ?? []) el.remove();
          }
        }
        if (!mine()) return;
        // leave/switch null `this.room` before disconnecting, so reaching here means a drop.
        if (shouldReleaseMic({ kind: "disconnected", roomIsCurrent: mine(), initiatedByUs: false })) {
          this.releaseMic();
        }
        this.lastDrop = dropReason(reason);
        this.micProblemValue = null;
        this.room = null;
        this.micTrack = null;
        this.micRepublish = null;
        this.micRetry = null;
        this.seq.cancel();
        this.channelId = null;
        this.status = "idle";
        this.resetWatch();
        this.resetPermissions();
        // Capture tracks stopped; the unpublish into the dead room is a no-op.
        void this.shareSession.stop("disconnected");
        this.emit();
      });
  }

  private buildView(): CallView {
    const participants = new Map<number, CallParticipant>();
    const shareTracks = new Map<number, RemoteVideoTrack>();
    const room = this.room;
    if (room && this.status !== "connecting") {
      for (const p of room.remoteParticipants.values()) {
        const id = userIdOf(p.identity);
        if (id === null) continue;
        const pub = p.getTrackPublication(Track.Source.Microphone);
        const sharePub = p.getTrackPublication(Track.Source.ScreenShare);
        // No mic publication (listen-only, mid-join, server-muted) is shown muted.
        const micMuted = pub ? pub.isMuted : true;
        const detector = this.detectors.get(id);
        participants.set(id, {
          // From the received audio (speaking-monitor), not the server's speaker updates.
          speaking: !micMuted && detector?.room === room && detector.speaking,
          micMuted,
          sharing: sharePub !== undefined,
          shareAudio: p.getTrackPublication(Track.Source.ScreenShareAudio) !== undefined,
        });
        if (sharePub?.isSubscribed && sharePub.videoTrack) shareTracks.set(id, sharePub.videoTrack as RemoteVideoTrack);
      }
      const local = room.localParticipant;
      const localId = userIdOf(local.identity);
      if (localId !== null) {
        const micMuted = this.micValue === null ? true : (this.micTrack?.isMuted ?? this.micMuted);
        participants.set(localId, {
          // My mic's gate (with push-to-talk, `withMySpeaking` draws the talk state instead).
          speaking: !micMuted && (this.micValue?.gateOpen ?? false),
          micMuted,
          sharing: this.shareSession.state.status === "live",
          shareAudio: false,
        });
      }
    }
    return {
      channelId: this.channelId,
      status: this.status,
      participants,
      share: this.shareSession.state,
      watch: this.watchState,
      shareTracks,
      windowHidden: this.windowHidden,
      lastDrop: this.lastDrop,
      micHeld: this.micHeld,
      server:
        this.status === "idle" ? ALLOWED : { micAllowed: this.serverMic, receiveAllowed: this.serverReceive },
      micProblem: this.status === "idle" ? null : this.micProblemValue,
    };
  }

  private emit(): void {
    this.view = this.buildView();
    for (const fn of [...this.listeners]) fn(this.view);
  }
}
