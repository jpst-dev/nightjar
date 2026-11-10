import { describe, expect, it } from "vitest";
import { AudioPresets, Track } from "livekit-client";
import { audioMissing, audioPublishOptions, displayMediaOptions, videoPublishOptions } from "./capture";

const base = { fps: 30 as const, maxHeight: 1080 };

describe("displayMediaOptions", () => {
  it("no_audio_requests_no_audio_and_no_window_audio", () => {
    const o = displayMediaOptions({ ...base, includeAudio: false });
    expect(o.audio).toBe(false);
    expect(o).not.toHaveProperty("systemAudio");
    expect(o).not.toHaveProperty("windowAudio");
  });

  it("audio_requests_raw_stereo_and_window_audio", () => {
    const o = displayMediaOptions({ ...base, includeAudio: true });
    expect(o.audio).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
      restrictOwnAudio: true,
    });
    expect(o.systemAudio).toBe("include");
    expect(o.windowAudio).toBe("window");
  });

  it("video_capped_at_max_height_and_fps", () => {
    const o = displayMediaOptions({ fps: 60, maxHeight: 720, includeAudio: false });
    expect(o.video).toEqual({ frameRate: { ideal: 60, max: 60 }, width: { max: 2560 }, height: { max: 720 } });
  });

  it("video_width_bound_lets_wide_sources_past_16_9", () => {
    // Without a width bound WebView2 fits the capture in a 16:9 box from height.max (2560x1080 -> 1920x808).
    const o = displayMediaOptions({ ...base, includeAudio: false });
    expect((o.video as MediaTrackConstraints).width).toEqual({ max: 2560 });
  });
});

describe("publish options", () => {
  it("video_publish_uses_codec_and_encoding_without_simulcast", () => {
    const encoding = { maxFramerate: 60, maxBitrate: 12_000_000 };
    const o = videoPublishOptions({ codec: "av1", encoding });
    expect(o.source).toBe(Track.Source.ScreenShare);
    expect(o.videoCodec).toBe("av1");
    expect(o.simulcast).toBe(false);
    expect(o.screenShareEncoding).toEqual(encoding);
    expect(o).not.toHaveProperty("backupCodec");
  });

  it("audio_publish_is_raw_stereo", () => {
    const o = audioPublishOptions();
    expect(o.source).toBe(Track.Source.ScreenShareAudio);
    expect(o.audioPreset).toBe(AudioPresets.musicHighQualityStereo);
    expect(o.forceStereo).toBe(true);
    expect(o.dtx).toBe(false);
    expect(o.red).toBe(false);
  });
});

describe("audioMissing", () => {
  const stream = (n: number) => ({ getAudioTracks: () => new Array(n).fill({}) }) as unknown as MediaStream;
  it("audio_missing_only_when_requested", () => {
    expect(audioMissing(true, stream(0))).toBe(true);
    expect(audioMissing(true, stream(1))).toBe(false);
    expect(audioMissing(false, stream(0))).toBe(false);
  });
});
