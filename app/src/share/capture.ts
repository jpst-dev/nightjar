import { AudioPresets, Track, type TrackPublishOptions } from "livekit-client";
import type { ShareCodec } from "@api/ShareCodec";
import type { Fps } from "./options";

/**
 * Width bound of the capture. Without one WebView2 fits the capture in a 16:9 box derived from the
 * height bound, so a 2560x1080 source would come out 1920x808.
 */
export const MAX_CAPTURE_WIDTH = 2560;

/** getDisplayMedia options: capped by the server's height/fps; audio raw (no voice processing). */
export function displayMediaOptions(o: {
  fps: Fps;
  maxHeight: number;
  includeAudio: boolean;
}): DisplayMediaStreamOptions {
  const video: MediaTrackConstraints = { frameRate: { ideal: o.fps, max: o.fps }, width: { max: MAX_CAPTURE_WIDTH }, height: { max: o.maxHeight } };
  if (!o.includeAudio) return { video, audio: false };
  return {
    video,
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 2,
      restrictOwnAudio: true,
    },
    systemAudio: "include",
    windowAudio: "window",
  };
}

/** Software encoding, no simulcast; `backupCodec` is left at livekit-client's default. */
export function videoPublishOptions(o: {
  codec: ShareCodec;
  encoding: { maxFramerate: number; maxBitrate: number };
}): TrackPublishOptions {
  return {
    source: Track.Source.ScreenShare,
    videoCodec: o.codec,
    simulcast: false,
    screenShareEncoding: o.encoding,
  };
}

export function audioPublishOptions(): TrackPublishOptions {
  return {
    source: Track.Source.ScreenShareAudio,
    audioPreset: AudioPresets.musicHighQualityStereo,
    forceStereo: true,
    dtx: false,
    red: false,
  };
}

/** The user asked for audio but the picker gave none (the toggle was left off). */
export function audioMissing(includeAudio: boolean, stream: MediaStream): boolean {
  return includeAudio && stream.getAudioTracks().length === 0;
}
