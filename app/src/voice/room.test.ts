import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A minimal stand-in for livekit-client: rooms whose connect() stays pending until the
// test resolves it, and mic tracks whose mute()/unmute() can be made to fail. As in LiveKit,
// a publication mutes through its track, and a full reconnect clears that track.
const fake = vi.hoisted(() => {
  type Deferred = { resolve(): void; reject(e: unknown): void };
  const rooms: FakeRoom[] = [];

  class FakeLocalTrack {
    isMuted = false;
    fail = false;
    async mute() {
      if (this.fail) throw new Error("mute failed");
      this.isMuted = true;
    }
    async unmute() {
      if (this.fail) throw new Error("unmute failed");
      this.isMuted = false;
    }
  }

  class FakePub {
    trackSid = "TR_mic";
    constructor(public track: FakeLocalTrack | undefined = new FakeLocalTrack()) {}
    get isMuted() {
      return this.track?.isMuted ?? false;
    }
    async mute() {
      return this.track?.mute();
    }
    async unmute() {
      return this.track?.unmute();
    }
  }

  class FakeRoom {
    state = "disconnected";
    options: { webAudioMix: boolean };
    remoteParticipants = new Map();
    disconnects = 0;
    pending: Deferred | null = null;
    connectOpts: unknown = null;
    handlers = new Map<string, ((...a: unknown[]) => void)[]>();
    emit(ev: string, ...args: unknown[]) {
      for (const fn of this.handlers.get(ev) ?? []) fn(...args);
    }
    pub = new FakePub();
    /** Share publications, in publish order; each wraps its own LocalTrack. */
    sharePubs: { trackSid: string; track: { mst: unknown; sender: object } | undefined }[] = [];
    unpublished: unknown[] = [];
    /** Every mic publish: the MediaStreamTrack and its `enabled` at that moment. */
    micPublishes: { mst: { enabled: boolean }; enabled: boolean }[] = [];
    /** The mic publication LiveKit lists for me (cleared when the server drops it). */
    localMic: InstanceType<typeof FakePub> | undefined = undefined;
    localParticipant = {
      identity: "1",
      isSpeaking: false,
      /** LiveKit's ParticipantPermission (undefined = no restriction); tests set it. */
      permissions: undefined as { canPublishSources: number[]; canSubscribe: boolean } | undefined,
      publishTrack: async (mst: unknown, opts?: { source?: string }) => {
        if (opts?.source === "microphone") {
          const m = mst as { enabled: boolean };
          this.micPublishes.push({ mst: m, enabled: m.enabled });
          this.localMic = this.pub;
          return this.pub;
        }
        const pub = { trackSid: `TR_${this.sharePubs.length}`, track: { mst, sender: {} } };
        this.sharePubs.push(pub);
        return pub;
      },
      unpublishTrack: async (track: unknown, _stop?: boolean) => {
        this.unpublished.push(track);
      },
      getTrackPublication: (source: string) => (source === "microphone" ? this.localMic : undefined),
    };
    constructor(opts: { webAudioMix: boolean }) {
      this.options = opts;
      rooms.push(this);
    }
    on(ev: string, fn: (...a: unknown[]) => void) {
      this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]);
      return this;
    }
    connect(_url: string, _token: string, opts?: unknown): Promise<void> {
      this.connectOpts = opts;
      return new Promise<void>((resolve, reject) => {
        this.pending = {
          resolve: () => {
            this.state = "connected";
            resolve();
          },
          reject,
        };
      });
    }
    async disconnect() {
      this.disconnects++;
      this.state = "disconnected";
      // LiveKit rejects a connect() that is cancelled by disconnect().
      this.pending?.reject(new Error("cancelled"));
      this.pending = null;
    }
    async switchActiveDevice() {
      return true;
    }
    async startAudio() {}
  }

  return { rooms, FakeRoom, FakePub };
});

vi.mock("livekit-client", () => ({
  AudioPresets: { musicHighQualityStereo: {} },
  ConnectionState: { Connected: "connected" },
  DisconnectReason: new Proxy({}, { get: (_t, k) => String(k) }),
  Room: fake.FakeRoom,
  RoomEvent: new Proxy({}, { get: (_t, k) => String(k) }),
  Track: {
    Source: { Microphone: "microphone", ScreenShare: "screen_share", ScreenShareAudio: "screen_share_audio" },
    Kind: { Audio: "audio" },
    // The proto ids LiveKit uses in `canPublishSources` (probe: 2/3/4).
    sourceToProto: (s: string) => ({ microphone: 2, screen_share: 3, screen_share_audio: 4 })[s] ?? 0,
  },
}));

import { Call, micAllowed, receiveAllowed, type CallView } from "./room";
import type { Mic } from "./mic";
import type { SpeakingMonitor } from "./speaking-monitor";
import { withMySpeaking } from "../ui/shell-model";

const tick = async () => {
  for (let k = 0; k < 20; k++) await Promise.resolve();
};

function fakeMic(): Mic {
  return {
    track: { enabled: true } as MediaStreamTrack,
    setInput: async () => {},
    setGain: () => {},
    setGateMode: () => {},
    setTalk: () => {},
    setHold: () => {},
    monitor: {} as MediaStream,
    setNoiseMode: async () => {},
    onNoiseFallback: () => () => {},
    onMeter: () => () => {},
    gateOpen: false,
    onGate: () => () => {},
    onInputLost: () => () => {},
    onInputReturned: () => () => {},
    stop: () => {},
    debugInfo: () => ({
      captureSettings: null,
      contextState: "running",
      noise: { mode: "standard", rnnoise: false, fellBack: false },
    }),
  };
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

function setup(
  getDisplayMedia?: () => Promise<MediaStream>,
  storage = memoryStorage(),
  startMic: () => Promise<Mic> = async () => fakeMic(),
) {
  const api = { post: vi.fn(async () => ({ url: "wss://lk", token: "t" })) };
  const call = new Call({
    api: api as never,
    startMic,
    storage,
    getDisplayMedia,
  });
  const views: CallView[] = [];
  call.onChange((v) => views.push(v));
  return { call, views, api };
}

beforeEach(() => {
  fake.rooms.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function captureStream() {
  const video = {
    kind: "video",
    label: "",
    getSettings: () => ({}),
    contentHint: "",
    stopped: false,
    stop() {
      this.stopped = true;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const stream = { getVideoTracks: () => [video], getAudioTracks: () => [], getTracks: () => [video] };
  return { video, stream: stream as unknown as MediaStream };
}

const shareStart = {
  fps: 30,
  contentHint: "detail",
  includeAudio: false,
  codec: "av1",
  encoding: { maxFramerate: 30, maxBitrate: 3_000_000 },
  maxHeight: 1080,
} as const;

function fakePub() {
  return {
    isDesired: false,
    setSubscribed(b: boolean) {
      this.isDesired = b;
    },
  };
}

/** A remote participant (user id 2) whose publications the test edits. */
function fakeRemote(pubs: Record<string, ReturnType<typeof fakePub>>) {
  return {
    identity: "2",
    isSpeaking: false,
    trackPublications: new Map(),
    getTrackPublication: (s: string) => pubs[s],
    setVolume: vi.fn(),
  };
}

async function joined(call: Call, before?: (room: InstanceType<typeof fake.FakeRoom>) => void) {
  const join = call.join(1);
  await tick();
  const room = fake.rooms.at(-1)!;
  before?.(room);
  room.pending!.resolve();
  await join;
  return room;
}

describe("Call", () => {
  it("leave_disconnects_a_room_that_is_still_connecting", async () => {
    const { call } = setup();
    const join = call.join(1).catch(() => {});
    await tick();
    expect(fake.rooms).toHaveLength(1);
    await call.leave();
    expect(fake.rooms[0]!.disconnects).toBeGreaterThan(0);
    await join;
  });

  it("switching_channels_disconnects_the_pending_room_at_once", async () => {
    const { call } = setup();
    const first = call.join(1).catch(() => {});
    await tick();
    const second = call.join(2).catch(() => {});
    await tick();
    expect(fake.rooms[0]!.disconnects).toBeGreaterThan(0);
    expect(fake.rooms).toHaveLength(2);
    fake.rooms[1]!.pending!.resolve();
    await Promise.all([first, second]);
    expect(call.current.status).toBe("connected");
    expect(call.current.channelId).toBe(2);
  });

  it("join_shows_connecting_before_tearing_the_old_room_down", async () => {
    const { call, views } = setup();
    const first = call.join(1);
    await tick();
    fake.rooms[0]!.pending!.resolve();
    await first;
    expect(call.current).toMatchObject({ status: "connected", channelId: 1 });

    let releaseUnpublish!: () => void;
    fake.rooms[0]!.localParticipant.unpublishTrack = () => new Promise<void>((r) => (releaseUnpublish = r));
    views.length = 0;
    const second = call.join(2).catch(() => {});
    await Promise.resolve();
    expect(views.at(-1)).toMatchObject({ status: "connecting", channelId: 2 });
    releaseUnpublish();
    await tick();
    fake.rooms[1]!.pending!.resolve();
    await second;
    expect(call.current).toMatchObject({ status: "connected", channelId: 2 });
  });

  it("a_failed_mute_is_logged_not_thrown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    // An unhandled rejection would also fail the run (vitest reports it).
    const { call } = setup();
    const join = call.join(1);
    await tick();
    fake.rooms[0]!.pending!.resolve();
    await join;
    fake.rooms[0]!.pub.track!.fail = true;
    call.setMicMuted(true);
    call.setMicMuted(false);
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("a_failed_mute_reverts_to_the_real_state_and_reports_it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup();
    const failed = vi.fn();
    call.onMicMuteFailed(failed);
    const join = call.join(1);
    await tick();
    fake.rooms[0]!.pending!.resolve();
    await join;
    fake.rooms[0]!.pub.track!.fail = true;
    call.setMicMuted(true);
    await tick();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith(false); // the mic is still open
    expect(call.current.participants.get(1)?.micMuted).toBe(false);
    // The reverted state is what the next publish uses.
    fake.rooms[0]!.pub.track!.fail = false;
    const rejoin = call.join(2);
    await tick();
    fake.rooms[1]!.pending!.resolve();
    await rejoin;
    expect(fake.rooms[1]!.pub.isMuted).toBe(false);
  });

  it("only_the_latest_mute_request_reverts", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup();
    const failed = vi.fn();
    call.onMicMuteFailed(failed);
    const join = call.join(1);
    await tick();
    fake.rooms[0]!.pending!.resolve();
    await join;
    const track = fake.rooms[0]!.pub.track!;
    let rejectMute!: (e: unknown) => void;
    track.mute = () => new Promise<void>((_r, rej) => (rejectMute = rej));
    call.setMicMuted(true);
    call.setMicMuted(false); // succeeds
    await tick();
    rejectMute(new Error("late"));
    await tick();
    expect(failed).not.toHaveBeenCalled();
  });

  it("mute_acts_on_the_mic_track_republished_by_a_full_reconnect", async () => {
    const { call } = setup();
    const room = await joined(call);
    // republishAllTracks: the old publication loses its track, the same LocalTrack gets a
    // new publication.
    const track = room.pub.track!;
    room.pub.track = undefined;
    room.pub = new fake.FakePub(track);
    call.setMicMuted(true);
    await tick();
    expect(track.isMuted).toBe(true);
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
    call.setMicMuted(false);
    await tick();
    expect(track.isMuted).toBe(false);
  });

  it("talk_state_reaches_the_mic_before_it_is_published", async () => {
    const log: string[] = [];
    const api = { post: vi.fn(async () => ({ url: "wss://lk", token: "t" })) };
    const mic = { ...fakeMic(), setTalk: (open: boolean | null) => log.push(`talk ${open}`) };
    const call = new Call({ api: api as never, startMic: async () => mic, storage: memoryStorage() });
    call.setTalk(false);
    const room = await joined(call, (r) => {
      const publish = r.localParticipant.publishTrack;
      r.localParticipant.publishTrack = async (mst, opts) => {
        if (opts?.source === "microphone") log.push("publish");
        return publish(mst, opts);
      };
    });
    expect(log).toEqual(["talk false", "publish"]);
    call.setTalk(true);
    call.setTalk(null);
    expect(log).toEqual(["talk false", "publish", "talk true", "talk null"]);
    expect(room.pub.track).toBeDefined();
  });

  it("leave_unpublishes_the_mic_track", async () => {
    const { call } = setup();
    const room = await joined(call);
    const track = room.pub.track!;
    room.pub.track = undefined; // a full reconnect republished it
    await call.leave();
    expect(room.unpublished).toEqual([track]);
  });

  it("shares_are_subscribed_only_while_watched_and_visible", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    // A remote participant already in the room (no TrackPublished for it), with mic + share.
    const pub = () => ({
      isDesired: false,
      setSubscribed(b: boolean) {
        this.isDesired = b;
      },
    });
    const pubs: Record<string, ReturnType<typeof pub>> = {
      microphone: pub(),
      screen_share: pub(),
      screen_share_audio: pub(),
    };
    const remote = {
      identity: "2",
      isSpeaking: false,
      trackPublications: new Map(),
      getTrackPublication: (s: string) => pubs[s],
      setVolume: vi.fn(),
    };
    const { call } = setup();
    const join = call.join(1);
    await tick();
    const room = fake.rooms[0]!;
    room.remoteParticipants.set("PA_2", remote);
    room.pending!.resolve();
    await join;
    expect(room.connectOpts).toEqual({ autoSubscribe: false });
    expect(pubs.microphone!.isDesired).toBe(true);
    expect(pubs.screen_share!.isDesired).toBe(false);
    expect(pubs.screen_share_audio!.isDesired).toBe(false);

    call.watch(2);
    expect(call.current.watch.watched).toEqual([2]);
    expect(pubs.screen_share!.isDesired).toBe(true);
    expect(pubs.screen_share_audio!.isDesired).toBe(true);

    call.setWindowHidden(true);
    expect(call.current.windowHidden).toBe(true);
    expect(pubs.screen_share!.isDesired).toBe(false);
    expect(pubs.screen_share_audio!.isDesired).toBe(true);
    expect(pubs.microphone!.isDesired).toBe(true);
    call.setWindowHidden(false);
    expect(pubs.screen_share!.isDesired).toBe(true);
    expect(call.shareLog.lines().map((l) => l.slice(13))).toEqual([
      "subscribe 2 video=true audio=true",
      "subscribe 2 video=false audio=true",
      "subscribe 2 video=true audio=true",
    ]);

    // Share audio has its own volume; deafen silences it too.
    call.setShareVolume(2, 50);
    expect(remote.setVolume).toHaveBeenLastCalledWith(0.5, "screen_share_audio");
    call.setDeafened(true);
    expect(remote.setVolume).toHaveBeenCalledWith(0, "screen_share_audio");
    expect(remote.setVolume).toHaveBeenLastCalledWith(0, "screen_share_audio");

    await call.leave();
    expect(call.current.watch.watched).toEqual([]);
  });

  it("late_publisher_mic_is_subscribed", async () => {
    const { call } = setup();
    const room = await joined(call);
    const pubs = { microphone: fakePub() };
    room.remoteParticipants.set("PA_2", fakeRemote(pubs));
    room.emit("ParticipantConnected", room.remoteParticipants.get("PA_2"));
    room.emit("TrackPublished", pubs.microphone, room.remoteParticipants.get("PA_2"));
    expect(pubs.microphone.isDesired).toBe(true);
  });

  it("late_share_of_watched_person_is_subscribed", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const pubs: Record<string, ReturnType<typeof fakePub>> = {
      microphone: fakePub(),
      screen_share: fakePub(),
    };
    const { call } = setup();
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", fakeRemote(pubs)));
    call.watch(2);
    expect(pubs.screen_share!.isDesired).toBe(true);
    // "Trocar": stop, then the dialog and the picker take a while, then share again.
    vi.useFakeTimers();
    delete pubs.screen_share;
    room.emit("TrackUnpublished");
    vi.advanceTimersByTime(30_000);
    expect(call.current.watch).toEqual({ watched: [2], focused: 2, detached: null });
    pubs.screen_share = fakePub();
    room.emit("TrackPublished");
    expect(pubs.screen_share.isDesired).toBe(true);
  });

  /**
   * LiveKit's full reconnect (`handleRestarting`): every participant is disconnected
   * synchronously while the state is still Connected (or SignalReconnecting), and only
   * then the state becomes Reconnecting and `Reconnecting` is emitted.
   */
  function restart(room: InstanceType<typeof fake.FakeRoom>, remote: unknown) {
    room.remoteParticipants.clear();
    room.emit("ParticipantDisconnected", remote);
    room.state = "reconnecting";
    room.emit("Reconnecting");
  }

  it("watch_survives_a_full_reconnect", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const pubs = { microphone: fakePub(), screen_share: fakePub() };
    const remote = fakeRemote(pubs);
    const { call } = setup();
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    call.watch(2);
    restart(room, remote);
    await tick();
    expect(call.current.watch.watched).toEqual([2]);
    expect(call.current.status).toBe("reconnecting");
    room.remoteParticipants.set("PA_2", remote);
    room.state = "connected";
    room.emit("Reconnected");
    expect(call.current.watch.watched).toEqual([2]);
    // Someone who really left the call is dropped.
    room.remoteParticipants.clear();
    room.emit("ParticipantDisconnected", remote);
    await tick();
    expect(call.current.watch.watched).toEqual([]);
  });

  it("watch_survives_a_resume_escalated_to_a_full_reconnect", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const remote = fakeRemote({ microphone: fakePub(), screen_share: fakePub() });
    const { call } = setup();
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    call.watch(2);
    room.state = "signalReconnecting";
    room.emit("SignalReconnecting");
    expect(call.current.status).toBe("reconnecting");
    restart(room, remote);
    await tick();
    expect(call.current.watch.watched).toEqual([2]);
    room.remoteParticipants.set("PA_2", remote);
    room.state = "connected";
    room.emit("Reconnected");
    expect(call.current).toMatchObject({ status: "connected", watch: { watched: [2] } });
  });

  it("reconnected_drops_who_did_not_come_back", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const remote = fakeRemote({ microphone: fakePub(), screen_share: fakePub() });
    const { call } = setup();
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    call.watch(2);
    restart(room, remote);
    await tick();
    expect(call.current.watch.watched).toEqual([2]);
    room.state = "connected";
    room.emit("Reconnected");
    expect(call.current.watch.watched).toEqual([]);
  });

  it("undeafen_restores_the_share_volume", async () => {
    const remote = fakeRemote({ microphone: fakePub() });
    const { call } = setup();
    await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    call.setShareVolume(2, 40);
    call.setVolume(2, 150);
    call.setDeafened(true);
    remote.setVolume.mockClear();
    call.setDeafened(false);
    expect(remote.setVolume).toHaveBeenCalledWith(0.4, "screen_share_audio");
    expect(remote.setVolume).toHaveBeenCalledWith(1.5, "microphone");
    expect(remote.setVolume).not.toHaveBeenCalledWith(1.5, "screen_share_audio");
  });

  it("a_locally_muted_person_gets_mic_volume_0_and_the_share_volume_stays", async () => {
    const remote = fakeRemote({ microphone: fakePub() });
    const { call } = setup();
    await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    call.setShareVolume(2, 40);
    call.setVolume(2, 150);
    remote.setVolume.mockClear();
    call.setLocalMute(2, true);
    expect(remote.setVolume).toHaveBeenCalledWith(0, "microphone");
    expect(remote.setVolume).toHaveBeenCalledWith(0.4, "screen_share_audio");
    remote.setVolume.mockClear();
    call.setLocalMute(2, false);
    expect(remote.setVolume).toHaveBeenCalledWith(1.5, "microphone");
  });

  it("an_unrequested_disconnect_records_the_reason_until_the_next_join", async () => {
    const { call } = setup();
    const join = call.join(1);
    await tick();
    fake.rooms[0]!.pending!.resolve();
    await join;
    expect(call.current.lastDrop).toBeNull();
    fake.rooms[0]!.emit("Disconnected", "SERVER_SHUTDOWN");
    expect(call.current).toMatchObject({ status: "idle", lastDrop: "server-restart" });
    const again = call.join(1);
    await tick();
    expect(call.current.lastDrop).toBeNull();
    fake.rooms[1]!.pending!.resolve();
    await again;
  });

  it("a_requested_leave_records_no_drop_reason", async () => {
    const { call } = setup();
    const join = call.join(1);
    await tick();
    fake.rooms[0]!.pending!.resolve();
    await join;
    await call.leave();
    fake.rooms[0]!.emit("Disconnected", "CLIENT_INITIATED");
    expect(call.current.lastDrop).toBeNull();
  });

  it("stop_share_unpublishes_the_track_republished_by_a_full_reconnect", async () => {
    const { video, stream } = captureStream();
    const { call } = setup(async () => stream);
    const room = await joined(call);
    expect(await call.startShare(shareStart)).toBe("live");
    const pub = room.sharePubs[0]!;
    const localTrack = pub.track!;
    // republishAllTracks: the old publication loses its track, the same LocalTrack gets a
    // new publication and a new sender.
    pub.track = undefined;
    localTrack.sender = { renewed: true };
    expect(call.shareSession.videoSender()).toBe(localTrack.sender);
    await call.stopShare();
    expect(video.stopped).toBe(true);
    expect(room.unpublished).toEqual([localTrack]);
  });

  it("leave_stops_the_share_before_the_room_goes", async () => {
    const video = {
      kind: "video",
      label: "",
      getSettings: () => ({}),
      contentHint: "",
      stopped: false,
      stop() {
        this.stopped = true;
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const stream = { getVideoTracks: () => [video], getAudioTracks: () => [], getTracks: () => [video] };
    const { call } = setup(async () => stream as unknown as MediaStream);
    const join = call.join(1);
    await tick();
    const room = fake.rooms[0]!;
    room.pending!.resolve();
    await join;
    const order: string[] = [];
    room.localParticipant.unpublishTrack = async () => {
      order.push("unpublish");
    };
    const disconnect = room.disconnect.bind(room);
    room.disconnect = async () => {
      order.push("disconnect");
      await disconnect();
    };
    const result = await call.startShare({
      fps: 30,
      contentHint: "detail",
      includeAudio: false,
      codec: "av1",
      encoding: { maxFramerate: 30, maxBitrate: 3_000_000 },
      maxHeight: 1080,
    });
    expect(result).toBe("live");
    expect(call.current.share.status).toBe("live");
    expect(call.current.participants.get(1)?.sharing).toBe(true);
    await call.leave();
    expect(video.stopped).toBe(true);
    // The share (video), then the mic, then the room.
    expect(order).toEqual(["unpublish", "unpublish", "disconnect"]);
    expect(call.current.share.status).toBe("idle");
  });
});

describe("speaking ring", () => {
  /** A Mic whose gate the test opens and closes. */
  function gateMic() {
    const listeners = new Set<(open: boolean) => void>();
    const mic = {
      ...fakeMic(),
      gateOpen: false,
      onGate(fn: (open: boolean) => void) {
        listeners.add(fn);
        return () => void listeners.delete(fn);
      },
    };
    return {
      mic,
      setGate(open: boolean) {
        mic.gateOpen = open;
        for (const fn of [...listeners]) fn(open);
      },
    };
  }

  /** Records every detector the Call asks for; `set` plays the worklet's change message. */
  function fakeMonitor() {
    type Entry = { track: MediaStreamTrack; onChange: (s: boolean) => void; removes: number };
    const entries: Entry[] = [];
    const log: string[] = [];
    const monitor: SpeakingMonitor = {
      add(track, onChange) {
        const e: Entry = { track, onChange, removes: 0 };
        entries.push(e);
        log.push(`add ${entries.length - 1}`);
        return () => {
          e.removes++;
          log.push(`remove ${entries.indexOf(e)}`);
        };
      },
    };
    return { entries, log, monitor, live: () => entries.filter((e) => e.removes === 0) };
  }

  function remoteAudio(source = "microphone") {
    return {
      kind: "audio",
      source,
      mediaStreamTrack: { id: `mst-${source}` } as MediaStreamTrack,
      attach: () => ({ remove() {} }),
      detach: () => [],
    };
  }

  function mutablePub() {
    return { ...fakePub(), isMuted: false };
  }

  async function inCall() {
    vi.stubGlobal("document", {
      createElement: () => ({ hidden: false, appendChild() {} }),
      body: { appendChild() {} },
    });
    const { mic, setGate } = gateMic();
    const { entries, log, monitor, live } = fakeMonitor();
    const api = { post: vi.fn(async () => ({ url: "wss://lk", token: "t" })) };
    const call = new Call({
      api: api as never,
      startMic: async () => mic,
      storage: memoryStorage(),
      speaking: monitor,
    });
    const views: CallView[] = [];
    call.onChange((v) => views.push(v));
    const pubs = { microphone: mutablePub(), screen_share_audio: mutablePub() };
    const remote = fakeRemote(pubs);
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    const track = remoteAudio();
    room.emit("TrackSubscribed", track, pubs.microphone, remote);
    return { call, views, setGate, entries, log, live, room, remote, pubs, track };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const speaking = (call: Call, id: number) => call.current.participants.get(id)?.speaking;

  it("own_ring_follows_the_gate", async () => {
    const { call, views, setGate } = await inCall();
    expect(speaking(call, 1)).toBe(false);
    const before = views.length;
    setGate(true);
    expect(views.length).toBe(before + 1);
    expect(speaking(call, 1)).toBe(true);
    setGate(false);
    expect(speaking(call, 1)).toBe(false);
  });

  it("own_ring_is_off_while_muted_even_with_the_gate_open", async () => {
    const { call, setGate } = await inCall();
    call.setMicMuted(true);
    await tick();
    setGate(true);
    expect(speaking(call, 1)).toBe(false);
    call.setMicMuted(false);
    await tick();
    expect(speaking(call, 1)).toBe(true);
  });

  it("own_ring_with_push_to_talk_follows_the_talk_state", async () => {
    const { call, setGate } = await inCall();
    setGate(true);
    expect(withMySpeaking(call.current, 1, false).participants.get(1)?.speaking).toBe(false);
    setGate(false);
    expect(withMySpeaking(call.current, 1, true).participants.get(1)?.speaking).toBe(true);
  });

  describe("setMicHold", () => {
    function holdCall() {
      const holds: boolean[] = [];
      const mic = { ...fakeMic(), setHold: (on: boolean) => void holds.push(on) };
      const api = { post: vi.fn(async () => ({ url: "wss://lk", token: "t" })) };
      const call = new Call({ api: api as never, startMic: async () => mic, storage: memoryStorage() });
      return { call, holds, mic };
    }

    it("reaches_the_mic_and_the_view", async () => {
      const { call, holds } = holdCall();
      await joined(call);
      await tick();
      expect(call.current.micHeld).toBe(false);
      call.setMicHold(true);
      expect(holds).toEqual([true]);
      expect(call.current.micHeld).toBe(true);
      call.setMicHold(false);
      expect(holds).toEqual([true, false]);
      expect(call.current.micHeld).toBe(false);
    });

    it("is_not_a_mute_and_keeps_the_published_track", async () => {
      const { call, mic } = holdCall();
      const room = await joined(call);
      await tick();
      call.setMicHold(true);
      expect(room.pub.track!.isMuted).toBe(false);
      expect(mic.track.enabled).toBe(true);
      expect(call.mic?.track).toBe(mic.track);
      expect(call.current.participants.get(1)?.micMuted).toBe(false);
    });

    it("without_a_mic_is_nothing", () => {
      const { call, holds } = holdCall();
      call.setMicHold(true);
      expect(holds).toEqual([]);
      expect(call.current.micHeld).toBe(false);
    });

    it("the_same_state_twice_emits_nothing_new", async () => {
      const { call, holds } = holdCall();
      await joined(call);
      await tick();
      call.setMicHold(true);
      const views: CallView[] = [];
      call.onChange((v) => views.push(v));
      call.setMicHold(true);
      expect(views).toEqual([]);
      expect(holds).toEqual([true]);
    });

    it("leaving_clears_it", async () => {
      const { call } = holdCall();
      await joined(call);
      await tick();
      call.setMicHold(true);
      await call.leave();
      expect(call.current.micHeld).toBe(false);
    });

    it("a_dropped_call_clears_it", async () => {
      const { call } = holdCall();
      const room = await joined(call);
      await tick();
      call.setMicHold(true);
      room.state = "disconnected";
      room.emit("Disconnected", "SERVER_SHUTDOWN");
      expect(call.current.status).toBe("idle");
      expect(call.current.micHeld).toBe(false);
    });

    it("a_failed_switch_that_releases_the_mic_clears_it", async () => {
      const { call } = holdCall();
      await joined(call);
      await tick();
      call.setMicHold(true);
      const next = call.join(2).catch(() => "failed");
      await tick();
      fake.rooms.at(-1)!.pending!.reject(new Error("no route"));
      expect(await next).toBe("failed");
      expect(call.mic).toBeNull();
      expect(call.current.micHeld).toBe(false);
    });

    it("a_late_release_after_leaving_reaches_nothing_and_the_next_mic_starts_unheld", async () => {
      const { call, holds } = holdCall();
      await joined(call);
      await tick();
      call.setMicHold(true);
      await call.leave();
      call.setMicHold(false); // the test stops only after the React effect runs
      expect(holds).toEqual([true]);
      await joined(call);
      await tick();
      expect(call.current.micHeld).toBe(false);
    });
  });

  it("the_detector_drives_the_remote_ring_not_the_server_isSpeaking", async () => {
    const { call, views, entries, room, remote, track } = await inCall();
    expect(entries).toHaveLength(1);
    expect(entries[0]!.track).toBe(track.mediaStreamTrack);
    // The server's speaker update changes nothing (and emits nothing).
    remote.isSpeaking = true;
    const before = views.length;
    room.emit("ActiveSpeakersChanged", [remote]);
    expect(views.length).toBe(before);
    expect(speaking(call, 2)).toBe(false);
    entries[0]!.onChange(true);
    expect(views.length).toBe(before + 1);
    expect(speaking(call, 2)).toBe(true);
    entries[0]!.onChange(true); // no change: no view
    expect(views.length).toBe(before + 1);
    remote.isSpeaking = false;
    room.emit("ActiveSpeakersChanged", []);
    expect(speaking(call, 2)).toBe(true);
    entries[0]!.onChange(false);
    expect(speaking(call, 2)).toBe(false);
  });

  it("a_remote_mic_mute_turns_the_ring_off", async () => {
    const { call, entries, room, pubs } = await inCall();
    entries[0]!.onChange(true);
    pubs.microphone.isMuted = true;
    room.emit("TrackMuted");
    expect(speaking(call, 2)).toBe(false);
  });

  it("unsubscribe_removes_the_detector_and_turns_the_ring_off", async () => {
    const { call, entries, live, room, remote, pubs, track } = await inCall();
    entries[0]!.onChange(true);
    room.emit("TrackUnsubscribed", track, pubs.microphone, remote);
    expect(live()).toEqual([]);
    expect(entries[0]!.removes).toBe(1);
    expect(speaking(call, 2)).toBe(false);
    entries[0]!.onChange(true); // a late message from the removed detector
    expect(speaking(call, 2)).toBe(false);
  });

  it("a_resubscribed_mic_replaces_its_detector", async () => {
    const { call, entries, log, live, room, remote, pubs } = await inCall();
    entries[0]!.onChange(true);
    const again = remoteAudio();
    room.emit("TrackSubscribed", again, pubs.microphone, remote);
    expect(entries[0]!.removes).toBe(1);
    expect(live()).toHaveLength(1);
    expect(live()[0]!.track).toBe(again.mediaStreamTrack);
    // The new one first: the shared context never sees zero detectors.
    expect(log).toEqual(["add 0", "add 1", "remove 0"]);
    expect(speaking(call, 2)).toBe(false);
    entries[0]!.onChange(true);
    expect(speaking(call, 2)).toBe(false);
    entries[1]!.onChange(true);
    expect(speaking(call, 2)).toBe(true);
  });

  it("a_participant_leaving_removes_the_detector", async () => {
    const { call, entries, live, room, remote } = await inCall();
    entries[0]!.onChange(true);
    room.remoteParticipants.clear();
    room.emit("ParticipantDisconnected", remote);
    expect(live()).toEqual([]);
    expect(speaking(call, 2)).toBeUndefined();
    // Back in the call, before a new subscription: no ring from the old detector.
    room.remoteParticipants.set("PA_2", remote);
    room.emit("ParticipantConnected", remote);
    expect(speaking(call, 2)).toBe(false);
  });

  it("leave_removes_every_detector", async () => {
    const { call, entries, live } = await inCall();
    entries[0]!.onChange(true);
    await call.leave();
    expect(live()).toEqual([]);
    expect(entries[0]!.removes).toBe(1);
  });

  it("a_switch_removes_every_detector_of_the_old_room", async () => {
    const { call, entries, live } = await inCall();
    entries[0]!.onChange(true);
    const next = call.join(2);
    expect(live()).toEqual([]); // synchronously, with the old room
    await tick();
    fake.rooms.at(-1)!.pending!.resolve();
    await next;
    entries[0]!.onChange(true);
    expect(call.current.participants.get(2)).toBeUndefined();
  });

  it("a_dropped_call_removes_every_detector", async () => {
    const { call, entries, live, room } = await inCall();
    entries[0]!.onChange(true);
    room.emit("Disconnected", "SERVER_SHUTDOWN");
    expect(live()).toEqual([]);
    expect(call.current.status).toBe("idle");
  });

  it("deafened_the_others_rings_still_work", async () => {
    const { call, entries, live } = await inCall();
    call.setDeafened(true);
    expect(live()).toHaveLength(1);
    entries[0]!.onChange(true);
    expect(speaking(call, 2)).toBe(true);
  });

  it("at_volume_0_that_persons_ring_still_lights", async () => {
    const { call, entries, live, remote } = await inCall();
    call.setVolume(2, 0);
    expect(remote.setVolume).toHaveBeenCalledWith(0, "microphone");
    expect(live()).toHaveLength(1);
    entries[0]!.onChange(true);
    expect(speaking(call, 2)).toBe(true);
  });

  it("share_audio_never_gets_a_detector", async () => {
    const { call, entries, room, remote, pubs } = await inCall();
    room.emit("TrackSubscribed", remoteAudio("screen_share_audio"), pubs.screen_share_audio, remote);
    expect(entries).toHaveLength(1); // the mic's only
    expect(speaking(call, 2)).toBe(false);
  });

  it("attaches audio only from a mic or share-audio publication", async () => {
    const { room, remote } = await inCall();
    const attached: string[] = [];
    for (const source of ["microphone", "screen_share_audio", "screen_share"]) {
      const track = { ...remoteAudio(source), attach: () => (attached.push(source), { remove() {} }) };
      room.emit("TrackSubscribed", track, { ...mutablePub(), source }, remote);
    }
    expect(attached).toEqual(["microphone", "screen_share_audio"]);
  });
});

describe("server permissions (LiveKit)", () => {
  const MIC = 2;
  const SCREEN = 3;
  const SHARE_AUDIO = 4;
  type FakeRoom = InstanceType<typeof fake.FakeRoom>;

  /** As LiveKit: the participant's permissions change, then the event passes the previous ones. */
  function setPermissions(room: FakeRoom, canPublishSources: number[], canSubscribe = true) {
    const prev = room.localParticipant.permissions;
    room.localParticipant.permissions = { canPublishSources, canSubscribe };
    room.emit("ParticipantPermissionsChanged", prev, room.localParticipant);
  }

  /** A capture with a video and a share-audio track. */
  function captureWithAudio() {
    const track = (kind: string) => ({
      kind,
      label: "",
      getSettings: () => ({}),
      contentHint: "",
      stopped: false,
      stop() {
        this.stopped = true;
      },
      addEventListener() {},
      removeEventListener() {},
    });
    const video = track("video");
    const audio = track("audio");
    const stream = { getVideoTracks: () => [video], getAudioTracks: () => [audio], getTracks: () => [video, audio] };
    return { video, audio, stream: stream as unknown as MediaStream };
  }

  it("idle_view_allows_everything", () => {
    const { call } = setup();
    expect(call.current.server).toEqual({ micAllowed: true, receiveAllowed: true });
  });

  it("join_without_mic_permission_connects_listen_only", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    expect(call.current.status).toBe("connected");
    expect(room.micPublishes).toHaveLength(0);
    expect(call.current.server).toEqual({ micAllowed: false, receiveAllowed: true });
    // The Mic still runs ("Testar microfone", a later publish).
    expect(call.mic).not.toBeNull();
    await call.leave();
    expect(call.current.server).toEqual({ micAllowed: true, receiveAllowed: true });
  });

  it("an_empty_source_list_allows_the_mic", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [], canSubscribe: true };
    });
    expect(room.micPublishes).toHaveLength(1);
    expect(call.current.server.micAllowed).toBe(true);
  });

  it("a_listen_only_join_publishes_the_mic_when_the_permission_arrives", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(room.micPublishes).toHaveLength(1);
    expect(room.micPublishes[0]!.mst).toBe(call.mic!.track);
    expect(call.current.server.micAllowed).toBe(true);
  });

  it("losing_mic_permission_keeps_the_mic_and_forgets_the_publication", async () => {
    const { call } = setup();
    const room = await joined(call);
    const lost = room.pub.track!;
    setPermissions(room, [SCREEN]);
    await tick();
    expect(call.current.server.micAllowed).toBe(false);
    expect(call.mic).not.toBeNull();
    // LiveKit unpublished it: a mute now reaches the Mic's track, not the dropped publication.
    call.setMicMuted(true);
    await tick();
    expect(lost.isMuted).toBe(false);
    expect(call.mic!.track.enabled).toBe(false);
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
    // Nothing is unpublished locally (LiveKit already did it).
    expect(room.unpublished).toEqual([]);
  });

  it("regaining_mic_permission_republishes_the_mic_once_and_keeps_mute", async () => {
    const { call } = setup();
    const room = await joined(call);
    call.setMicMuted(true);
    await tick();
    setPermissions(room, [SCREEN]);
    await tick();
    room.pub = new fake.FakePub();
    // Repeated events (and the in-flight publish) give one publish.
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(room.micPublishes).toHaveLength(2);
    // Never leaks audio: disabled before the publish, muted after it.
    expect(room.micPublishes[1]!.enabled).toBe(false);
    expect(room.pub.isMuted).toBe(true);
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
    // The new publication is the one a later unmute reaches.
    call.setMicMuted(false);
    await tick();
    expect(room.pub.isMuted).toBe(false);
  });

  it("regaining_mic_permission_unmuted_publishes_an_open_mic", async () => {
    const { call } = setup();
    const room = await joined(call);
    setPermissions(room, [SCREEN]);
    await tick();
    room.pub = new fake.FakePub();
    setPermissions(room, []);
    await tick();
    expect(room.micPublishes).toHaveLength(2);
    expect(room.micPublishes[1]!.enabled).toBe(true);
    expect(room.pub.isMuted).toBe(false);
  });

  it("a_failed_republish_is_logged_not_thrown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    room.localParticipant.publishTrack = async () => {
      throw new Error("insufficient permissions");
    };
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(warn).toHaveBeenCalled();
    expect(call.current.status).toBe("connected");
  });

  it("a_republish_that_finishes_after_leave_keeps_nothing", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    let finish!: () => void;
    room.localParticipant.publishTrack = (mst: unknown) =>
      new Promise((resolve) => {
        room.micPublishes.push({ mst: mst as { enabled: boolean }, enabled: true });
        finish = () => resolve(room.pub);
      });
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(room.micPublishes).toHaveLength(1);
    await call.leave();
    finish();
    await tick();
    expect(call.current).toMatchObject({ status: "idle", server: { micAllowed: true, receiveAllowed: true } });
    // The mute reaches no publication of the old room.
    call.setMicMuted(true);
    await tick();
    expect(room.pub.isMuted).toBe(false);
  });

  /** Makes the next mic publishes wait for the test; returns their settle functions. */
  function holdMicPublishes(room: FakeRoom) {
    const held: { resolve(): void; reject(e: unknown): void }[] = [];
    room.localParticipant.publishTrack = (mst: unknown) =>
      new Promise((resolve, reject) => {
        const m = mst as { enabled: boolean };
        room.micPublishes.push({ mst: m, enabled: m.enabled });
        held.push({
          resolve: () => {
            room.localMic = room.pub;
            resolve(room.pub);
          },
          reject,
        });
      });
    return held;
  }

  it("a_flip_during_a_refused_republish_publishes_again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    const held = holdMicPublishes(room);
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    setPermissions(room, [SCREEN]);
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    expect(held).toHaveLength(1);
    held[0]!.reject(new Error("insufficient permissions"));
    await tick();
    expect(held).toHaveLength(2);
    held[1]!.resolve();
    await tick();
    call.setMicMuted(true);
    await tick();
    expect(room.pub.isMuted).toBe(true);
  });

  it("a_flip_during_a_republish_whose_track_the_server_dropped_publishes_again", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    const held = holdMicPublishes(room);
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    setPermissions(room, [SCREEN]);
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    const first = room.pub;
    held[0]!.resolve();
    room.localMic = undefined; // LiveKit unpublished it on the block
    await tick();
    expect(held).toHaveLength(2);
    room.pub = new fake.FakePub();
    held[1]!.resolve();
    await tick();
    call.setMicMuted(true);
    await tick();
    expect(room.pub.isMuted).toBe(true);
    expect(first.isMuted).toBe(false);
  });

  it("a_republish_without_a_flip_is_not_retried", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    const held = holdMicPublishes(room);
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    held[0]!.reject(new Error("network"));
    await tick();
    expect(held).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
  });

  it("a_block_landing_during_the_join_publish_joins_listen_only", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.publishTrack = async () => {
        r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
        throw new Error("insufficient permissions");
      };
    });
    expect(call.current).toMatchObject({ status: "connected", server: { micAllowed: false } });
    expect(room.disconnects).toBe(0);
    expect(call.mic).not.toBeNull();
  });

  it("a_join_publish_that_fails_while_allowed_still_fails_the_join", async () => {
    const { call } = setup();
    const join = call.join(1);
    await tick();
    const room = fake.rooms[0]!;
    room.localParticipant.publishTrack = async () => {
      throw new Error("network");
    };
    room.pending!.resolve();
    await expect(join).rejects.toThrow("network");
    expect(call.current.status).toBe("idle");
  });

  it("a_failed_mute_after_a_republish_keeps_the_person_muted_and_silent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { call } = setup();
    const failed = vi.fn();
    call.onMicMuteFailed(failed);
    const room = await joined(call);
    call.setMicMuted(true);
    await tick();
    setPermissions(room, [SCREEN]);
    await tick();
    room.pub = new fake.FakePub();
    room.pub.track!.fail = true;
    const republished = room.pub.track!;
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    // Others get nothing (unpublished again), and the view says muted, as the person chose.
    expect(room.unpublished).toEqual([republished]);
    expect(call.mic!.track.enabled).toBe(false);
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
    expect(failed).not.toHaveBeenCalled();
    // Unmuting publishes the mic again, open.
    room.pub = new fake.FakePub();
    call.setMicMuted(false);
    await tick();
    expect(room.micPublishes).toHaveLength(3);
    expect(room.micPublishes[2]!.enabled).toBe(true);
    expect(call.current.participants.get(1)?.micMuted).toBe(false);
  });

  it("a_permission_change_during_the_join_publish_is_applied_when_the_join_ends", async () => {
    const { call } = setup();
    const join = call.join(1);
    await tick();
    const room = fake.rooms[0]!;
    const held = holdMicPublishes(room);
    room.pending!.resolve();
    await tick();
    expect(call.current.status).toBe("connecting");
    setPermissions(room, [SCREEN], false);
    held[0]!.resolve();
    await join;
    expect(call.current).toMatchObject({ status: "connected", server: { micAllowed: false, receiveAllowed: false } });
    // The mic publication is forgotten: a mute reaches the Mic, not it.
    call.setMicMuted(true);
    await tick();
    expect(room.pub.isMuted).toBe(false);
  });

  it("a_permission_change_while_reconnecting_is_applied_on_reconnected", async () => {
    const { call } = setup();
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    room.state = "reconnecting";
    room.emit("Reconnecting");
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(room.micPublishes).toHaveLength(0);
    room.state = "connected";
    room.emit("Reconnected");
    await tick();
    expect(room.micPublishes).toHaveLength(1);
    expect(call.current.server.micAllowed).toBe(true);
  });

  it("a_share_with_audio_started_while_blocked_is_live_with_video_only", async () => {
    const { audio, stream } = captureWithAudio();
    const { call } = setup(async () => stream);
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    expect(await call.startShare({ ...shareStart, includeAudio: true })).toBe("live");
    expect(call.current.share).toMatchObject({ status: "live", audio: false });
    expect(room.sharePubs).toHaveLength(1);
    expect(audio.stopped).toBe(true);
  });

  it("losing_mic_permission_mid_call_drops_share_audio", async () => {
    const { video, audio, stream } = captureWithAudio();
    const { call } = setup(async () => stream);
    const room = await joined(call);
    expect(await call.startShare({ ...shareStart, includeAudio: true })).toBe("live");
    expect(call.current.share.audio).toBe(true);
    const drop = vi.spyOn(call.shareSession, "dropAudio");
    // LiveKit already unpublished it server side: a local unpublish may fail.
    room.localParticipant.unpublishTrack = async () => {
      throw new Error("track not found");
    };
    setPermissions(room, [SCREEN]);
    await tick();
    expect(drop).toHaveBeenCalledTimes(1);
    expect(call.current.share).toMatchObject({ status: "live", audio: false });
    expect(audio.stopped).toBe(true);
    expect(video.stopped).toBe(false);
    // The permission returning does not bring a running share's audio back.
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(call.current.share).toMatchObject({ status: "live", audio: false });
    expect(room.sharePubs).toHaveLength(2);
  });

  it("losing_receive_permission_resets_watch_and_blocks_watch", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const pubs = { microphone: fakePub(), screen_share: fakePub(), screen_share_audio: fakePub() };
    const { call } = setup();
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", fakeRemote(pubs)));
    call.watch(2);
    expect(pubs.screen_share.isDesired).toBe(true);
    setPermissions(room, [SCREEN], false);
    expect(call.current.server).toEqual({ micAllowed: false, receiveAllowed: false });
    expect(call.current.watch.watched).toEqual([]);
    // Explicitly unsubscribed: LiveKit resubscribes whatever stays desired on an undeafen.
    expect(pubs.screen_share.isDesired).toBe(false);
    expect(pubs.screen_share_audio.isDesired).toBe(false);
    expect(pubs.microphone.isDesired).toBe(true);
    call.watch(2);
    expect(call.current.watch.watched).toEqual([]);
    expect(pubs.screen_share.isDesired).toBe(false);
    // After an undeafen nothing is re-watched on its own; "Assistir" works again.
    setPermissions(room, [MIC, SCREEN, SHARE_AUDIO], true);
    expect(call.current.watch.watched).toEqual([]);
    expect(pubs.screen_share.isDesired).toBe(false);
    call.watch(2);
    expect(call.current.watch.watched).toEqual([2]);
  });

  it("a_dropped_call_resets_the_server_view", async () => {
    const { call } = setup();
    const room = await joined(call);
    setPermissions(room, [SCREEN], false);
    expect(call.current.server).toEqual({ micAllowed: false, receiveAllowed: false });
    room.emit("Disconnected", "SERVER_SHUTDOWN");
    expect(call.current.server).toEqual({ micAllowed: true, receiveAllowed: true });
  });

  it("another_participants_permission_change_is_ignored", async () => {
    const { call } = setup();
    const room = await joined(call);
    room.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: false };
    room.emit("ParticipantPermissionsChanged", undefined, { identity: "2" });
    expect(call.current.server).toEqual({ micAllowed: true, receiveAllowed: true });
  });
});

describe("listen-only", () => {
  const MIC = 2;
  const SCREEN = 3;
  const SHARE_AUDIO = 4;
  const missing = () => new DOMException("x", "NotFoundError");

  /** A Mic whose `stop` is counted and whose input-lost listener the test calls. */
  function trackedMic() {
    let lost: ((fb: unknown) => void) | null = null;
    const mic = {
      ...fakeMic(),
      stop: vi.fn(),
      onInputLost(fn: (fb: unknown) => void) {
        lost = fn;
        return () => {};
      },
    };
    return { mic: mic as unknown as Mic & { stop: ReturnType<typeof vi.fn> }, lose: (fb: unknown) => lost?.(fb) };
  }

  function deferredMic() {
    let resolve!: (m: Mic) => void;
    const promise = new Promise<Mic>((r) => (resolve = r));
    return { promise, resolve };
  }

  it("a_mic_that_cannot_start_joins_listen_only", async () => {
    const { call } = setup(undefined, undefined, async () => {
      throw missing();
    });
    const room = await joined(call);
    expect(call.current.status).toBe("connected");
    expect(room.micPublishes).toHaveLength(0);
    expect(call.mic).toBeNull();
    expect(call.current.micProblem).toBe("missing");
    expect(call.current.participants.get(1)?.micMuted).toBe(true);

    const blocked = setup(undefined, undefined, async () => {
      throw new DOMException("x", "NotAllowedError");
    });
    await joined(blocked.call);
    expect(blocked.call.current.micProblem).toBe("blocked");
  });

  it("the_mic_starts_before_the_connect_resolves", async () => {
    const startMic = vi.fn(async () => fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    const join = call.join(1);
    await tick();
    expect(startMic).toHaveBeenCalledTimes(1);
    fake.rooms.at(-1)!.pending!.resolve();
    await join;
    expect(startMic).toHaveBeenCalledTimes(1);
    expect(fake.rooms.at(-1)!.micPublishes).toHaveLength(1);
  });

  it("a_failed_token_still_fails_the_join_and_releases_the_mic", async () => {
    const { mic } = trackedMic();
    const { call, api } = setup(undefined, undefined, async () => mic);
    api.post.mockRejectedValueOnce(new Error("token"));
    await expect(call.join(1)).rejects.toThrow("token");
    await tick();
    expect(call.current.status).toBe("idle");
    expect(mic.stop).toHaveBeenCalled();
    expect(call.mic).toBeNull();
  });

  it("retry_publishes_the_mic_with_the_given_mute", async () => {
    const open = fakeMic();
    const { call } = setup(undefined, undefined, vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockResolvedValue(open));
    const room = await joined(call);
    expect(await call.retryMic(false)).toBe(true);
    await tick();
    expect(room.micPublishes).toEqual([{ mst: open.track, enabled: true }]);
    expect(call.current.micProblem).toBeNull();
    expect(call.current.participants.get(1)?.micMuted).toBe(false);

    const muted = setup(undefined, undefined, vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockResolvedValue(fakeMic()));
    const mutedRoom = await joined(muted.call);
    expect(await muted.call.retryMic(true)).toBe(true);
    await tick();
    expect(mutedRoom.micPublishes).toHaveLength(1);
    expect(mutedRoom.micPublishes[0]!.enabled).toBe(false);
    expect(mutedRoom.pub.isMuted).toBe(true);
    expect(muted.call.current.participants.get(1)?.micMuted).toBe(true);
  });

  it("a_failed_retry_keeps_the_new_cause", async () => {
    const startMic = vi
      .fn<() => Promise<Mic>>()
      .mockRejectedValueOnce(missing())
      .mockRejectedValueOnce(new DOMException("x", "NotAllowedError"));
    const { call } = setup(undefined, undefined, startMic);
    const room = await joined(call);
    expect(await call.retryMic(false)).toBe(false);
    expect(call.current.micProblem).toBe("blocked");
    expect(room.micPublishes).toHaveLength(0);
    expect(call.mic).toBeNull();
  });

  it("concurrent_retries_share_one_start", async () => {
    const late = deferredMic();
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockReturnValueOnce(late.promise);
    const { call } = setup(undefined, undefined, startMic);
    const room = await joined(call);
    const a = call.retryMic(false);
    const b = call.retryMic(false);
    expect(b).toBe(a);
    late.resolve(fakeMic());
    expect(await a).toBe(true);
    await tick();
    expect(startMic).toHaveBeenCalledTimes(2);
    expect(room.micPublishes).toHaveLength(1);
  });

  it("retry_outside_a_connected_call_does_nothing", async () => {
    const startMic = vi.fn(async () => fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    expect(await call.retryMic(false)).toBe(false);
    expect(startMic).not.toHaveBeenCalled();
    // A call whose Mic runs has nothing to retry either.
    await joined(call);
    expect(await call.retryMic(false)).toBe(false);
    expect(startMic).toHaveBeenCalledTimes(1);
  });

  it("a_retry_that_finishes_after_leave_keeps_nothing", async () => {
    const late = deferredMic();
    const { mic } = trackedMic();
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockReturnValueOnce(late.promise);
    const { call } = setup(undefined, undefined, startMic);
    const room = await joined(call);
    const retry = call.retryMic(false);
    await tick();
    const left = call.leave();
    await tick();
    late.resolve(mic);
    await left;
    expect(await retry).toBe(false);
    await tick();
    expect(room.micPublishes).toHaveLength(0);
    expect(mic.stop).toHaveBeenCalled();
    expect(call.mic).toBeNull();
  });

  it("a_retry_overtaken_by_a_switch_publishes_only_through_the_new_join", async () => {
    const late = deferredMic();
    const { mic } = trackedMic();
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockReturnValueOnce(late.promise);
    const { call } = setup(undefined, undefined, startMic);
    const first = await joined(call);
    const retry = call.retryMic(false);
    await tick();
    const join = call.join(2);
    await tick();
    late.resolve(mic);
    expect(await retry).toBe(false);
    const second = fake.rooms.at(-1)!;
    second.pending!.resolve();
    await join;
    await tick();
    expect(first.micPublishes).toHaveLength(0);
    // The new join adopts the Mic the retry started (one start, never stopped).
    expect(second.micPublishes).toEqual([{ mst: mic.track, enabled: true }]);
    expect(mic.stop).not.toHaveBeenCalled();
    expect(startMic).toHaveBeenCalledTimes(2);
    expect(call.current.micProblem).toBeNull();
  });

  /** Joined listen-only with the Call muted (Shell pushes the effective mute), then a click retry asks for open. */
  async function mutedListenOnly(second: Promise<Mic>, third?: () => Promise<Mic>) {
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockReturnValueOnce(second);
    if (third) startMic.mockImplementation(third);
    const s = setup(undefined, undefined, startMic);
    const room = await joined(s.call);
    s.call.setMicMuted(true);
    return { ...s, room, startMic };
  }

  it("a_stale_retry_puts_the_call_mute_back_before_a_switch_publishes", async () => {
    const late = deferredMic();
    const { mic } = trackedMic();
    const { call } = await mutedListenOnly(late.promise);
    const retry = call.retryMic(false);
    await tick();
    const join = call.join(2);
    await tick();
    late.resolve(mic);
    expect(await retry).toBe(false);
    const second = fake.rooms.at(-1)!;
    second.pending!.resolve();
    await join;
    await tick();
    // Never an open mic the person did not ask for: the switch publishes with the mute from before the retry.
    expect(second.micPublishes).toEqual([{ mst: mic.track, enabled: false }]);
    expect(second.pub.isMuted).toBe(true);
  });

  it("a_stale_retry_puts_the_call_mute_back_after_leave", async () => {
    const late = deferredMic();
    const { call } = await mutedListenOnly(late.promise, async () => fakeMic());
    const retry = call.retryMic(false);
    await tick();
    const left = call.leave();
    await tick();
    late.resolve(fakeMic());
    await left;
    expect(await retry).toBe(false);
    const room = await joined(call);
    expect(room.micPublishes).toHaveLength(1);
    expect(room.micPublishes[0]!.enabled).toBe(false);
  });

  it("a_retry_resolves_only_after_its_publish", async () => {
    const { call, room } = await mutedListenOnly(Promise.resolve(fakeMic()));
    const publish = room.localParticipant.publishTrack;
    let release!: () => void;
    room.localParticipant.publishTrack = async (mst: unknown, opts?: { source?: string }) => {
      await new Promise<void>((res) => (release = res));
      return publish(mst, opts);
    };
    let done = false;
    const retry = call.retryMic(false).then((ok) => ((done = true), ok));
    await tick();
    expect(done).toBe(false);
    release();
    expect(await retry).toBe(true);
    expect(room.micPublishes).toHaveLength(1);
    expect(call.current.micProblem).toBeNull();
  });

  it("a_retry_whose_publish_fails_goes_back_listen_only", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mic } = trackedMic();
    const { call, room } = await mutedListenOnly(Promise.resolve(mic));
    room.localParticipant.publishTrack = async () => {
      throw new Error("network");
    };
    expect(await call.retryMic(false)).toBe(false);
    expect(call.current.micProblem).toBe("failed");
    expect(mic.stop).toHaveBeenCalled();
    expect(call.mic).toBeNull();
  });

  it("a_retry_in_a_room_that_is_not_connected_goes_back_listen_only", async () => {
    const { mic } = trackedMic();
    const { call, room } = await mutedListenOnly(Promise.resolve(mic));
    room.state = "reconnecting"; // LiveKit's state moves before the event does
    expect(await call.retryMic(false)).toBe(false);
    expect(room.micPublishes).toHaveLength(0);
    expect(call.current.micProblem).toBe("failed");
    expect(mic.stop).toHaveBeenCalled();
  });

  it("a_retry_while_server_muted_starts_the_mic_but_publishes_nothing", async () => {
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockResolvedValue(fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    expect(await call.retryMic(false)).toBe(true);
    await tick();
    expect(room.micPublishes).toHaveLength(0);
    expect(call.mic).not.toBeNull();
    expect(call.current.micProblem).toBeNull();
    // Lifting the mute publishes the waiting Mic, as after a server-muted join.
    const prev = room.localParticipant.permissions;
    room.localParticipant.permissions = { canPublishSources: [MIC, SCREEN, SHARE_AUDIO], canSubscribe: true };
    room.emit("ParticipantPermissionsChanged", prev, room.localParticipant);
    await tick();
    expect(room.micPublishes).toHaveLength(1);
  });

  it("a_mic_lost_during_a_republish_is_taken_down", async () => {
    const { mic, lose } = trackedMic();
    const { call } = setup(undefined, undefined, async () => mic);
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    const publish = room.localParticipant.publishTrack;
    let release!: () => void;
    room.localParticipant.publishTrack = async (mst: unknown, opts?: { source?: string }) => {
      await new Promise<void>((res) => (release = res));
      return publish(mst, opts);
    };
    const prev = room.localParticipant.permissions;
    room.localParticipant.permissions = { canPublishSources: [MIC, SCREEN, SHARE_AUDIO], canSubscribe: true };
    room.emit("ParticipantPermissionsChanged", prev, room.localParticipant);
    await tick();
    lose(null);
    release();
    await tick();
    expect(room.unpublished).toContain(room.pub.track);
    expect(call.current.micProblem).toBe("failed");
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
  });

  it("an_orphaned_retry_never_puts_back_a_mute_a_later_retry_set", async () => {
    const late = deferredMic();
    const startMic = vi
      .fn<() => Promise<Mic>>()
      .mockRejectedValueOnce(missing())
      .mockReturnValueOnce(late.promise)
      .mockRejectedValueOnce(missing())
      .mockResolvedValue(fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    await joined(call);
    call.setMicMuted(true); // Shell pushes the effective mute while listen-only
    const r1 = call.retryMic(false);
    await tick();
    const left = call.leave(); // R1 is orphaned with its start still pending
    await tick();
    const room = await joined(call);
    call.setMicMuted(true);
    expect(await call.retryMic(false)).toBe(true); // R2: my mic is open
    late.resolve(fakeMic());
    await left;
    expect(await r1).toBe(false);
    // A server mute and its lift republish the mic with the Call's mute: still open.
    const setPerms = (sources: number[]) => {
      const prev = room.localParticipant.permissions;
      room.localParticipant.permissions = { canPublishSources: sources, canSubscribe: true };
      room.emit("ParticipantPermissionsChanged", prev, room.localParticipant);
    };
    setPerms([SCREEN]);
    await tick();
    setPerms([MIC, SCREEN, SHARE_AUDIO]);
    await tick();
    expect(room.micPublishes).toHaveLength(2);
    expect(room.micPublishes[1]!.enabled).toBe(true);
    expect(room.pub.isMuted).toBe(false);
  });

  it("a_retry_left_running_by_a_leave_does_not_block_the_next_call", async () => {
    const late = deferredMic();
    const startMic = vi
      .fn<() => Promise<Mic>>()
      .mockRejectedValueOnce(missing())
      .mockReturnValueOnce(late.promise)
      .mockRejectedValueOnce(missing())
      .mockResolvedValue(fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    await joined(call);
    const stale = call.retryMic(false);
    await tick();
    const left = call.leave();
    await tick();
    const room = await joined(call);
    expect(call.current.micProblem).toBe("missing");
    const fresh = call.retryMic(false);
    expect(fresh).not.toBe(stale);
    expect(await fresh).toBe(true);
    late.resolve(fakeMic());
    await left;
    expect(await stale).toBe(false);
    expect(room.micPublishes).toHaveLength(1);
  });

  it("lifting_a_server_mute_without_a_mic_publishes_nothing", async () => {
    const { call } = setup(undefined, undefined, async () => {
      throw missing();
    });
    const room = await joined(call, (r) => {
      r.localParticipant.permissions = { canPublishSources: [SCREEN], canSubscribe: true };
    });
    const prev = room.localParticipant.permissions;
    room.localParticipant.permissions = { canPublishSources: [MIC, SCREEN, SHARE_AUDIO], canSubscribe: true };
    expect(() => room.emit("ParticipantPermissionsChanged", prev, room.localParticipant)).not.toThrow();
    await tick();
    expect(room.micPublishes).toHaveLength(0);
    expect(call.current.micProblem).toBe("missing");
    expect(call.current.server.micAllowed).toBe(true);
  });

  it("a_mic_lost_mid_call_goes_listen_only", async () => {
    const { mic, lose } = trackedMic();
    const { call } = setup(undefined, undefined, async () => mic);
    const room = await joined(call);
    const published = room.pub.track;
    lose({ deviceId: "other" });
    await tick();
    expect(room.unpublished).toHaveLength(0);
    expect(mic.stop).not.toHaveBeenCalled();
    expect(call.current.micProblem).toBeNull();

    lose(null);
    await tick();
    expect(room.unpublished).toContain(published);
    expect(mic.stop).toHaveBeenCalled();
    expect(call.mic).toBeNull();
    expect(call.current.micProblem).toBe("failed");
    expect(call.current.status).toBe("connected");
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
  });

  it("a_mic_lost_during_its_publish_is_taken_down", async () => {
    const { mic, lose } = trackedMic();
    const { call } = setup(undefined, undefined, async () => mic);
    let release!: () => void;
    const room = await (async () => {
      const join = call.join(1);
      await tick();
      const r = fake.rooms.at(-1)!;
      const publish = r.localParticipant.publishTrack;
      r.localParticipant.publishTrack = async (mst: unknown, opts?: { source?: string }) => {
        await new Promise<void>((res) => (release = res));
        return publish(mst, opts);
      };
      r.pending!.resolve();
      await tick();
      lose(null);
      release();
      await join;
      return r;
    })();
    await tick();
    expect(call.current.status).toBe("connected");
    expect(room.unpublished).toContain(room.pub.track);
    expect(call.current.micProblem).toBe("failed");
    expect(call.current.participants.get(1)?.micMuted).toBe(true);
  });

  it("leave_and_a_new_join_reset_the_problem", async () => {
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockResolvedValue(fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    await joined(call);
    expect(call.current.micProblem).toBe("missing");
    await call.leave();
    expect(call.current.micProblem).toBeNull();
    const room = await joined(call);
    expect(call.current.micProblem).toBeNull();
    expect(room.micPublishes).toHaveLength(1);
  });

  it("a_dropped_call_resets_the_problem", async () => {
    const startMic = vi.fn<() => Promise<Mic>>().mockRejectedValueOnce(missing()).mockResolvedValue(fakeMic());
    const { call } = setup(undefined, undefined, startMic);
    const room = await joined(call);
    room.emit("Disconnected", "SERVER_SHUTDOWN");
    expect(call.current.micProblem).toBeNull();
    // A retry after the drop has no call to act on.
    expect(await call.retryMic(false)).toBe(false);
    expect(startMic).toHaveBeenCalledTimes(1);
  });

  it("a_remote_without_a_mic_publication_is_shown_muted", async () => {
    const { call } = setup();
    const pubs: Record<string, ReturnType<typeof fakePub> & { isMuted?: boolean }> = {};
    const remote = fakeRemote(pubs);
    const room = await joined(call, (r) => r.remoteParticipants.set("PA_2", remote));
    expect(call.current.participants.get(2)?.micMuted).toBe(true);
    pubs.microphone = { ...fakePub(), isMuted: false };
    room.emit("TrackPublished", pubs.microphone, remote);
    expect(call.current.participants.get(2)?.micMuted).toBe(false);
  });
});

describe("micAllowed / receiveAllowed", () => {
  it("an_empty_or_missing_list_allows_every_source", () => {
    expect(micAllowed(undefined)).toBe(true);
    expect(micAllowed([])).toBe(true);
    expect(micAllowed([2, 3])).toBe(true);
    expect(micAllowed([3, 4])).toBe(false);
    expect(receiveAllowed(undefined)).toBe(true);
    expect(receiveAllowed(true)).toBe(true);
    expect(receiveAllowed(false)).toBe(false);
  });
});
