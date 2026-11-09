import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A minimal stand-in for livekit-client: rooms whose connect() stays pending until the
// test resolves it, and publications whose mute()/unmute() can be made to fail.
const fake = vi.hoisted(() => {
  type Deferred = { resolve(): void; reject(e: unknown): void };
  const rooms: FakeRoom[] = [];

  class FakePub {
    isMuted = false;
    track = {};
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

  class FakeRoom {
    state = "disconnected";
    options: { webAudioMix: boolean };
    remoteParticipants = new Map();
    disconnects = 0;
    pending: Deferred | null = null;
    pub = new FakePub();
    localParticipant = {
      identity: "1",
      isSpeaking: false,
      publishTrack: async () => this.pub,
      unpublishTrack: async () => {},
    };
    constructor(opts: { webAudioMix: boolean }) {
      this.options = opts;
      rooms.push(this);
    }
    on() {
      return this;
    }
    connect(): Promise<void> {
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

  return { rooms, FakeRoom };
});

vi.mock("livekit-client", () => ({
  ConnectionState: { Connected: "connected" },
  Room: fake.FakeRoom,
  RoomEvent: new Proxy({}, { get: (_t, k) => String(k) }),
  Track: { Source: { Microphone: "microphone", ScreenShare: "screen_share" }, Kind: { Audio: "audio" } },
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
    onMeter: () => () => {},
    onInputLost: () => () => {},
    stop: () => {},
    debugInfo: () => ({ captureSettings: null, contextState: "running" }),
  };
}

function setup(getDisplayMedia?: () => Promise<MediaStream>) {
  const api = { post: vi.fn(async () => ({ url: "wss://lk", token: "t" })) };
  const call = new Call({
    api: api as never,
    startMic: async () => fakeMic(),
    storage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    getDisplayMedia,
  });
  const views: CallView[] = [];
  call.onChange((v) => views.push(v));
  return { call, views };
}

beforeEach(() => {
  fake.rooms.length = 0;
});
afterEach(() => vi.restoreAllMocks());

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
    fake.rooms[0]!.pub.fail = true;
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
    fake.rooms[0]!.pub.fail = true;
    call.setMicMuted(true);
    await tick();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed).toHaveBeenCalledWith(false); // the mic is still open
    expect(call.current.participants.get(1)?.micMuted).toBe(false);
    // The reverted state is what the next publish uses.
    fake.rooms[0]!.pub.fail = false;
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
    const pub = fake.rooms[0]!.pub;
    let rejectMute!: (e: unknown) => void;
    pub.mute = () => new Promise<void>((_r, rej) => (rejectMute = rej));
    call.setMicMuted(true);
    call.setMicMuted(false); // succeeds
    await tick();
    rejectMute(new Error("late"));
    await tick();
    expect(failed).not.toHaveBeenCalled();
  });

  it("leave_stops_the_share_before_the_room_goes", async () => {
    const video = {
      kind: "video",
      label: "",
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
