import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShareCodec } from "@api/ShareCodec";
import { ShareLog } from "./log";
import { ShareSession, type ShareStart } from "./session";

/** A capture track: `end()` simulates the window closing (fires `ended` like the browser). */
class FakeTrack extends EventTarget {
  readyState: "live" | "ended" = "live";
  contentHint = "";
  stops = 0;
  settings: Record<string, unknown> = {};
  getSettings() {
    return this.settings;
  }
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
  /** What the fake sender reports; tests move the counters. */
  const probe = { source: 0, encoded: 0, active: true };
  /** The server's share-audio permission (server mute blocks it); tests flip it. */
  const perm = { audio: true };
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
        sender: {
          getStats: async () =>
            new Map<string, unknown>([
              ["m", { type: "media-source", kind: "video", frames: probe.source }],
              ["o", { type: "outbound-rtp", kind: "video", framesEncoded: probe.encoded }],
            ]),
          getParameters: () => ({ encodings: [{ active: probe.active }] }),
        } as unknown as RTCRtpSender,
      };
      published.push(pub);
      return pub;
    }),
    unpublish: vi.fn(async (pub: Pub) => {
      unpublished.push(pub);
    }),
    senderOf: (pub: Pub) => pub.sender,
    sid: (pub: Pub) => `TR_${pub.id}`,
    audioAllowed: () => perm.audio,
    log: new ShareLog(),
  };
  const session = new ShareSession<Pub>(deps);
  return { session, deps, pickers, published, unpublished, probe, perm };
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

  it("log_has_audio_and_published_lines", async () => {
    const { session, deps, pickers } = setup();
    const c = fakeStream(true);
    c.audio!.settings = { channelCount: 2, restrictOwnAudio: true };
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    await result;
    const text = deps.log.lines().join(" ");
    expect(text).toContain("audio getSettings channelCount=2 restrictOwnAudio=true");
    expect(text).toContain("published video sid=TR_1 codec=av1");
    expect(text).toContain("published audio sid=TR_2");
    await session.republish("h264");
    expect(deps.log.lines().join(" ")).toContain("published video sid=TR_3 codec=h264");
  });

  it("AV1 logs hint=motion even when the stored hint is detail", async () => {
    const { session, deps, pickers } = setup();
    const result = session.start(opts({ codec: "av1", contentHint: "detail" }));
    pickers[0]!.resolve(fakeStream(false).stream);
    await result;
    const request = deps.log.lines().find((l) => l.includes("share request"));
    expect(request).toContain("hint=motion");
    expect(request).not.toContain("hint=detail");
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

describe("ShareSession captured line", () => {
  afterEach(() => vi.useRealTimers());
  const captured = (lines: string[]) => lines.filter((l) => l.includes(" captured "));

  it("captured_line_waits_for_the_first_frame", async () => {
    vi.useFakeTimers();
    const { session, deps, pickers, probe } = setup();
    const c = fakeStream(false);
    // Until the first frame, getSettings() reports the constraint box, not the frames that are sent.
    c.video.settings = { width: 2560, height: 1080, frameRate: 30, displaySurface: "window" };
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toBe("live");
    expect(captured(deps.log.lines())).toEqual([]);
    c.video.settings = { width: 1918, height: 1080, frameRate: 30, displaySurface: "window" };
    await vi.advanceTimersByTimeAsync(2000); // a sample without frames logs nothing
    expect(captured(deps.log.lines())).toEqual([]);
    probe.source = 5;
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(4000);
    const lines = captured(deps.log.lines());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("captured 1918x1080@30 surface=window");
  });

  it("captured_line_logged_at_stop_before_any_frame", async () => {
    vi.useFakeTimers();
    const { session, deps, pickers } = setup();
    const c = fakeStream(false);
    c.video.settings = { width: 1920, height: 808, frameRate: 30, displaySurface: "window" };
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await vi.advanceTimersByTimeAsync(0);
    await result;
    await session.stop("user");
    const lines = deps.log.lines();
    expect(captured(lines)).toHaveLength(1);
    expect(captured(lines)[0]).toContain("captured 1920x808@30 surface=window");
    expect(lines.findIndex((l) => l.includes(" captured "))).toBeLessThan(
      lines.findIndex((l) => l.includes("stop reason=user")),
    );
  });
});

describe("ShareSession stall watchdog", () => {
  afterEach(() => vi.useRealTimers());

  it("stall_republishes_with_other_codec_then_stops", async () => {
    vi.useFakeTimers();
    const { session, deps, pickers, published, probe } = setup();
    const events: unknown[] = [];
    session.onStall((e) => events.push(e));
    const c = fakeStream(false);
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toBe("live");

    // Source keeps moving, encoder flat: the first stall switches AV1 -> H.264.
    const advance = async (ms: number) => {
      for (let t = 0; t < ms; t += 2000) {
        probe.source += 10;
        await vi.advanceTimersByTimeAsync(2000);
      }
    };
    await advance(22_000);
    expect(published.map((p) => p.codec)).toEqual(["av1", "h264"]);
    expect(session.state.codec).toBe("h264");
    expect(events).toEqual([{ kind: "switched", from: "av1", to: "h264" }]);
    expect(deps.log.lines().some((l) => l.includes("watchdog stall codec=av1 -> h264"))).toBe(true);

    // The second stall stops the share.
    await advance(22_000);
    expect(session.state.status).toBe("idle");
    expect(events[1]).toEqual({ kind: "stopped", reason: "stall" });
    expect(c.video.stops).toBe(1);
    expect(deps.log.lines().some((l) => l.includes("stop reason=stall"))).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("failed_codec_switch_stops_with_its_own_reason", async () => {
    vi.useFakeTimers();
    const { session, deps, pickers, probe } = setup();
    const events: unknown[] = [];
    session.onStall((e) => events.push(e));
    const c = fakeStream(false);
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await vi.advanceTimersByTimeAsync(0);
    expect(await result).toBe("live");
    deps.publish.mockRejectedValueOnce(new Error("publish timed out"));
    for (let t = 0; t < 22_000; t += 2000) {
      probe.source += 10;
      await vi.advanceTimersByTimeAsync(2000);
    }
    expect(session.state.status).toBe("idle");
    expect(c.video.stops).toBe(1);
    expect(events).toEqual([{ kind: "stopped", reason: "switch-failed" }]);
    expect(deps.log.lines().some((l) => l.includes("stop reason=republish-failed"))).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("no_timer_left_after_stop", async () => {
    vi.useFakeTimers();
    const { session, pickers } = setup();
    const c = fakeStream(false);
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await vi.advanceTimersByTimeAsync(0);
    await result;
    expect(vi.getTimerCount()).toBe(1);
    await session.stop("user");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("no_timer_left_when_window_closes", async () => {
    vi.useFakeTimers();
    const { session, pickers } = setup();
    const c = fakeStream(false);
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await vi.advanceTimersByTimeAsync(0);
    await result;
    c.video.end();
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("ShareSession.dropAudio", () => {
  it("dropAudio_keeps_video", async () => {
    const { session, pickers, published, unpublished } = setup();
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("live");
    const [videoPub, audioPub] = published;
    await session.dropAudio();
    expect(session.state).toEqual({ status: "live", codec: "av1", audio: false });
    expect(unpublished).toEqual([audioPub]);
    expect(c.audio!.stops).toBe(1);
    expect(c.video.stops).toBe(0);
    expect(session.videoSender()).toBe(videoPub!.sender);
    // A later stop unpublishes only the video.
    await session.stop("user");
    expect(unpublished).toEqual([audioPub, videoPub]);
    expect(session.state.status).toBe("idle");
  });

  it("dropAudio_tolerates_a_track_already_gone", async () => {
    const { session, deps, pickers } = setup();
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    await result;
    deps.unpublish.mockRejectedValueOnce(new Error("track not found"));
    await expect(session.dropAudio()).resolves.toBeUndefined();
    expect(session.state).toMatchObject({ status: "live", audio: false });
  });

  it("dropAudio_without_share_audio_does_nothing", async () => {
    const { session, deps, pickers } = setup();
    await session.dropAudio(); // idle
    const c = fakeStream(false);
    const result = session.start(opts({ includeAudio: false }));
    pickers[0]!.resolve(c.stream);
    await result;
    const changes = vi.fn();
    session.onChange(changes);
    await session.dropAudio();
    expect(deps.unpublish).not.toHaveBeenCalled();
    expect(changes).not.toHaveBeenCalled();
    expect(session.state).toMatchObject({ status: "live", audio: false });
  });
});

describe("ShareSession and the share-audio permission", () => {
  it("a_block_while_the_picker_is_open_gives_a_video_only_share", async () => {
    const { session, pickers, published, perm } = setup();
    const c = fakeStream(true);
    const result = session.start(opts());
    perm.audio = false; // server mute while the picker is open
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("live");
    expect(published.map((p) => p.track)).toEqual([c.video]);
    expect(session.state).toEqual({ status: "live", codec: "av1", audio: false });
    expect(c.audio!.stops).toBe(1);
  });

  it("a_block_between_the_video_and_the_audio_publish_skips_the_audio", async () => {
    const { session, deps, pickers, published, perm } = setup();
    const publish = deps.publish.getMockImplementation()!;
    deps.publish.mockImplementation(async (track, o) => {
      const pub = await publish(track, o);
      perm.audio = false; // lands right after the video publish
      return pub;
    });
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("live");
    expect(published.map((p) => p.track)).toEqual([c.video]);
    expect(session.state).toMatchObject({ status: "live", audio: false });
    expect(c.audio!.stops).toBe(1);
  });

  it("an_audio_publish_refused_by_a_block_keeps_the_video", async () => {
    const { session, deps, pickers, published, perm } = setup();
    const publish = deps.publish.getMockImplementation()!;
    deps.publish.mockImplementation(async (track, o) => {
      if ((track as unknown as FakeTrack).kind === "audio") {
        perm.audio = false;
        throw new Error("insufficient permissions");
      }
      return publish(track, o);
    });
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("live");
    expect(published.map((p) => p.track)).toEqual([c.video]);
    expect(session.state).toMatchObject({ status: "live", audio: false });
    expect(c.video.stops).toBe(0);
    expect(c.audio!.stops).toBe(1);
  });

  it("an_audio_publish_that_fails_while_allowed_still_fails_the_share", async () => {
    const { session, deps, pickers } = setup();
    const publish = deps.publish.getMockImplementation()!;
    deps.publish.mockImplementation(async (track, o) => {
      if ((track as unknown as FakeTrack).kind === "audio") throw new Error("network");
      return publish(track, o);
    });
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    await expect(result).rejects.toThrow("network");
    expect(session.state.status).toBe("idle");
  });

  it("an_audio_publish_done_just_before_a_block_is_dropped_once_live", async () => {
    const { session, deps, pickers, published, unpublished, perm } = setup();
    const publish = deps.publish.getMockImplementation()!;
    deps.publish.mockImplementation(async (track, o) => {
      const pub = await publish(track, o);
      if ((track as unknown as FakeTrack).kind === "audio") perm.audio = false;
      return pub;
    });
    const c = fakeStream(true);
    const result = session.start(opts());
    pickers[0]!.resolve(c.stream);
    expect(await result).toBe("live");
    await tick();
    expect(session.state).toMatchObject({ status: "live", audio: false });
    expect(unpublished).toEqual([published[1]]);
    expect(c.audio!.stops).toBe(1);
  });

  it("a_start_while_blocked_asks_the_picker_for_no_audio", async () => {
    const { session, deps, pickers, published, perm } = setup();
    perm.audio = false;
    const c = fakeStream(false);
    const result = session.start(opts({ includeAudio: true }));
    expect(deps.getDisplayMedia.mock.calls[0]![0].audio).toBe(false);
    pickers[0]!.resolve(c.stream);
    // Not "audio-missing": the picker gave what was asked; the dialog shows the block.
    expect(await result).toBe("live");
    expect(published.map((p) => p.track)).toEqual([c.video]);
    expect(session.state).toMatchObject({ status: "live", audio: false });
  });
});
