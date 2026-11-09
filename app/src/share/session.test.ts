import { describe, expect, it, vi } from "vitest";
import type { ShareCodec } from "@api/ShareCodec";
import { ShareLog } from "./log";
import { ShareSession, type ShareStart } from "./session";

/** A capture track: `end()` simulates the window closing (fires `ended` like the browser). */
class FakeTrack extends EventTarget {
  readyState: "live" | "ended" = "live";
  contentHint = "";
  stops = 0;
  constructor(readonly kind: "video" | "audio") {
    super();
  }
  stop() {
    this.stops++;
    this.readyState = "ended";
  }
  end() {
    this.readyState = "ended";
    this.dispatchEvent(new Event("ended"));
  }
}

function fakeStream(audio: boolean) {
  const video = new FakeTrack("video");
  const a = audio ? new FakeTrack("audio") : null;
  const stream = {
    getVideoTracks: () => [video],
    getAudioTracks: () => (a ? [a] : []),
    getTracks: () => (a ? [video, a] : [video]),
  };
  return { video, audio: a, stream: stream as unknown as MediaStream };
}

type Pub = { id: number; track: FakeTrack; codec: ShareCodec | undefined; sender: RTCRtpSender };

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup() {
  let nextId = 1;
  const pickers: ReturnType<typeof deferred<MediaStream>>[] = [];
  const published: Pub[] = [];
  const unpublished: Pub[] = [];
  const deps = {
    getDisplayMedia: vi.fn((_o: DisplayMediaStreamOptions) => {
      const d = deferred<MediaStream>();
      pickers.push(d);
      return d.promise;
    }),
    publish: vi.fn(async (track: MediaStreamTrack, opts: { videoCodec?: ShareCodec }) => {
      const pub: Pub = {
        id: nextId++,
        track: track as unknown as FakeTrack,
        codec: opts.videoCodec,
        sender: { id: nextId } as unknown as RTCRtpSender,
      };
      published.push(pub);
      return pub;
    }),
    unpublish: vi.fn(async (pub: Pub) => {
      unpublished.push(pub);
    }),
    senderOf: (pub: Pub) => pub.sender,
    log: new ShareLog(),
  };
  const session = new ShareSession<Pub>(deps);
  return { session, deps, pickers, published, unpublished };
}

const opts = (o: Partial<ShareStart> = {}): ShareStart => ({
  fps: 60,
  contentHint: "detail",
  includeAudio: true,
  codec: "av1",
  encoding: { maxFramerate: 60, maxBitrate: 6_000_000 },
  maxHeight: 1080,
  ...o,
});

const tick = async () => {
  for (let k = 0; k < 20; k++) await Promise.resolve();
};

describe("ShareSession", () => {
  it("start_publishes_video_and_audio", async () => {
    const { session, pickers, published } = setup();
    const c = fakeStream(true);
    const result = session.start(opts({ contentHint: "motion" }));
    expect(session.state.status).toBe("picking");
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("live");
    expect(published.map((p) => p.track)).toEqual([c.video, c.audio]);
    expect(published[0]!.codec).toBe("av1");
    expect(c.video.contentHint).toBe("motion");
    expect(session.state).toEqual({ status: "live", codec: "av1", audio: true });
    expect(session.previewTrack()).toBe(c.video);
    expect(session.videoSender()).toBe(published[0]!.sender);
  });

  it("cancelled_picker_publishes_nothing", async () => {
    const { session, deps, pickers } = setup();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = session.start(opts());
    pickers[0]!.reject(new DOMException("denied", "NotAllowedError"));
    expect(await result).toBe("cancelled");
    expect(deps.publish).not.toHaveBeenCalled();
    expect(session.state.status).toBe("idle");
    expect(errors).not.toHaveBeenCalled();
    expect(deps.log.lines().some((l) => /error/i.test(l))).toBe(false);
    errors.mockRestore();
  });

  it("stale_picker_result_is_stopped", async () => {
    const { session, deps, pickers } = setup();
    const c = fakeStream(true);
    const result = session.start(opts());
    await session.stop("leave");
    expect(session.state.status).toBe("idle");
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("cancelled");
    expect(c.video.stops).toBe(1);
    expect(c.audio!.stops).toBe(1);
    expect(deps.publish).not.toHaveBeenCalled();
    expect(session.state.status).toBe("idle");
  });

  it("track_ended_stops_share_once", async () => {
    const { session, pickers, published, unpublished } = setup();
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    await result;
    c.video.end();
    c.video.dispatchEvent(new Event("ended"));
    await tick();
    expect(unpublished).toEqual([published[0], published[1]]);
    expect(session.state.status).toBe("idle");
    expect(session.previewTrack()).toBeNull();
    expect(c.audio!.stops).toBe(1);
  });

  it("new_start_stops_current_first", async () => {
    const { session, pickers, published, unpublished } = setup();
    const first = fakeStream(false);
    const r1 = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(first.stream);
    await r1;
    const r2 = session.start(opts({ includeAudio: false, codec: "h264" }));
    await tick();
    // The current share is gone before the new picker opens.
    expect(first.video.stops).toBe(1);
    expect(unpublished).toEqual([published[0]]);
    expect(pickers).toHaveLength(2);
    const second = fakeStream(false);
    pickers[1]!.resolve(second.stream);
    expect(await r2).toBe("live");
    expect(published[1]!.track).toBe(second.video);
    expect(session.state).toEqual({ status: "live", codec: "h264", audio: false });
  });

  it("republish_keeps_capture_and_swaps_codec", async () => {
    const { session, pickers, published, unpublished } = setup();
    const c = fakeStream(true);
    const r = session.start(opts());
    pickers[0]!.resolve(c.stream);
    await r;
    await session.republish("h264");
    expect(c.video.stops).toBe(0);
    expect(c.video.readyState).toBe("live");
    expect(unpublished).toEqual([published[0]]); // the video only; audio stays
    expect(published[2]!.track).toBe(c.video);
    expect(published[2]!.codec).toBe("h264");
    expect(session.state).toEqual({ status: "live", codec: "h264", audio: true });
    expect(session.videoSender()).toBe(published[2]!.sender);
    // The capture still ends the share, now unpublishing the republished video.
    c.video.end();
    await tick();
    expect(unpublished).toEqual([published[0], published[2], published[1]]);
  });

  it("audio_missing_keeps_video", async () => {
    const { session, pickers, published } = setup();
    const c = fakeStream(false);
    const r = session.start(opts({ includeAudio: true }));
    pickers[0]!.resolve(c.stream);
    expect(await r).toBe("audio-missing");
    expect(published.map((p) => p.track)).toEqual([c.video]);
    expect(session.state).toEqual({ status: "live", codec: "av1", audio: false });
  });

  it("superseded_publish_failure_is_silent", async () => {
    const { session, deps, pickers } = setup();
    const c = fakeStream(false);
    const pending = deferred<Pub>();
    deps.publish.mockImplementationOnce(() => pending.promise);
    const r = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await tick();
    expect(deps.publish).toHaveBeenCalledTimes(1);
    await session.stop("leave");
    pending.reject(new Error("room disconnected"));
    expect(await r).toBe("cancelled");
    expect(c.video.stops).toBe(1);
    expect(session.state.status).toBe("idle");
  });

  it("superseded_picker_failure_is_silent", async () => {
    const { session, pickers } = setup();
    const r = session.start(opts());
    await session.stop("leave");
    pickers[0]!.reject(new DOMException("aborted", "AbortError"));
    expect(await r).toBe("cancelled");
  });

  it("start_waits_for_previous_unpublish", async () => {
    const { session, deps, pickers } = setup();
    const c = fakeStream(false);
    const r1 = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await r1;
    const unpublish = deferred<void>();
    deps.unpublish.mockImplementationOnce(() => unpublish.promise);
    // "Trocar": stop (not awaited), then a new start from the dialog.
    void session.stop("user");
    const r2 = session.start(opts({ includeAudio: false }));
    await tick();
    expect(deps.getDisplayMedia).toHaveBeenCalledTimes(1); // the new picker waits
    unpublish.resolve();
    await tick();
    expect(deps.getDisplayMedia).toHaveBeenCalledTimes(2);
    pickers[1]!.resolve(fakeStream(false).stream);
    expect(await r2).toBe("live");
  });
});
