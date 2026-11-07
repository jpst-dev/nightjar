// Screen share for the spike: own getDisplayMedia call (so we control constraints
// like restrictOwnAudio) published through livekit-client.
import { Room, Track, LocalTrackPublication } from 'livekit-client';

export type Fps = 30 | 60;
export type ShareCodec = 'h264' | 'av1' | 'h265';
export interface ShareOptions {
  fps: Fps;
  contentHint: 'detail' | 'motion';
  systemAudio: boolean;
  codec: ShareCodec;
}

const bitrateFor = (fps: Fps) => (fps === 60 ? 8_000_000 : 5_000_000);

let videoPub: LocalTrackPublication | undefined;
let audioPub: LocalTrackPublication | undefined;
let currentFps: Fps = 30;

export function sharingFps(): Fps | null {
  return videoPub ? currentFps : null;
}

export function shareVideoPublication(): LocalTrackPublication | undefined {
  return videoPub;
}

export async function startShare(
  room: Room,
  opts: ShareOptions,
  log: (msg: string) => void,
): Promise<void> {
  const constraints = {
    video: { width: 1920, height: 1080, frameRate: opts.fps },
    // restrictOwnAudio: Chrome 140+ (Windows/Mac); not yet in TS DOM typings.
    audio: opts.systemAudio ? ({ restrictOwnAudio: true } as MediaTrackConstraints) : false,
    systemAudio: 'include',
  } as DisplayMediaStreamOptions;

  const stream = await navigator.mediaDevices.getDisplayMedia(constraints);
  const [video] = stream.getVideoTracks();
  const [audio] = stream.getAudioTracks();
  video.contentHint = opts.contentHint;
  const s = video.getSettings();
  log(`captured ${s.width}x${s.height}@${s.frameRate} surface=${(s as { displaySurface?: string }).displaySurface ?? '?'} audio=${audio ? 'yes' : 'no'}`);
  if (audio) {
    const as = audio.getSettings() as MediaTrackSettings & { restrictOwnAudio?: boolean };
    log(`audio settings: restrictOwnAudio=${as.restrictOwnAudio ?? 'unsupported'}`);
  }

  currentFps = opts.fps;
  videoPub = await room.localParticipant.publishTrack(video, {
    source: Track.Source.ScreenShare,
    videoCodec: opts.codec,
    // No backup codec: measure only the chosen codec (a fallback would re-encode in VP8).
    backupCodec: false,
    simulcast: false,
    screenShareEncoding: { maxFramerate: opts.fps, maxBitrate: bitrateFor(opts.fps) },
  });
  log(`published screen share sid=${videoPub.trackSid} codec=${opts.codec}`);
  if (audio) {
    audioPub = await room.localParticipant.publishTrack(audio, { source: Track.Source.ScreenShareAudio });
    log(`published screen audio sid=${audioPub.trackSid}`);
  }
  // System "stop sharing" control or closed window ends the track.
  video.addEventListener('ended', () => {
    log('capture ended by system');
    void stopShare(room, log);
  });
}

export async function stopShare(room: Room, log: (msg: string) => void): Promise<void> {
  for (const pub of [videoPub, audioPub]) {
    if (pub?.track) {
      await room.localParticipant.unpublishTrack(pub.track, true);
    }
  }
  if (videoPub) log('share stopped');
  videoPub = undefined;
  audioPub = undefined;
}

export async function switchFps(fps: Fps, log: (msg: string) => void): Promise<{ ok: boolean; error?: string }> {
  const track = videoPub?.track;
  const sender = track?.sender;
  if (!track || !sender) return { ok: false, error: 'not sharing' };
  const sidBefore = videoPub!.trackSid;
  try {
    await track.mediaStreamTrack.applyConstraints({ frameRate: fps });
    const params = sender.getParameters();
    for (const enc of params.encodings) {
      enc.maxFramerate = fps;
      enc.maxBitrate = bitrateFor(fps);
    }
    await sender.setParameters(params);
    currentFps = fps;
    log(`switched to ${fps} fps; sid before=${sidBefore} after=${videoPub!.trackSid}; capture now ${track.mediaStreamTrack.getSettings().frameRate}`);
    return { ok: true };
  } catch (err) {
    const error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    log(`switch failed: ${error}`);
    return { ok: false, error };
  }
}
