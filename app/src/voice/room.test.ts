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
    localParticipant = {
      identity: "1",
      isSpeaking: false,
      publishTrack: async (mst: unknown, opts?: { source?: string }) => {
        if (opts?.source === "microphone") return this.pub;
        const pub = { trackSid: `TR_${this.sharePubs.length}`, track: { mst, sender: {} } };
        this.sharePubs.push(pub);
        return pub;
      },
      unpublishTrack: async (track: unknown, _stop?: boolean) => {
        this.unpublished.push(track);
      },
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
  ConnectionState: { Connected: "connected" },
  DisconnectReason: new Proxy({}, { get: (_t, k) => String(k) }),
  Room: fake.FakeRoom,
  RoomEvent: new Proxy({}, { get: (_t, k) => String(k) }),
  Track: {
    Source: { Microphone: "microphone", ScreenShare: "screen_share", ScreenShareAudio: "screen_share_audio" },
    Kind: { Audio: "audio" },
  },
}));

import { Call, type CallView } from "./room";
import type { Mic } from "./mic";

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
    setNoiseMode: async () => {},
    onNoiseFallback: () => () => {},
    onMeter: () => () => {},
    onInputLost: () => () => {},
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

function setup(getDisplayMedia?: () => Promise<MediaStream>, storage = memoryStorage()) {
  const api = { post: vi.fn(async () => ({ url: "wss://lk", token: "t" })) };
  const call = new Call({
    api: api as never,
    startMic: async () => fakeMic(),
    storage,
    getDisplayMedia,
  });
  const views: CallView[] = [];
  call.onChange((v) => views.push(v));
  return { call, views };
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
