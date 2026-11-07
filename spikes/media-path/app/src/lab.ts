// Encoder lab (Task 5 debugging): local loopback pc1 -> pc2, no LiveKit, no picker.
// Forces one exact codec entry with setCodecPreferences and reports encoder/sender
// counters, so "encoder produces no frames" can be told apart from "frames not sent".
export interface LabCase {
  label: string;
  mimeType: string;
  fmtpIncludes?: string; // substring that must be in sdpFmtpLine (e.g. profile-level-id)
  width: number;
  height: number;
  fps: number;
}

export interface LabResult {
  label: string;
  size: string;
  negotiated: string | null;
  out: Record<string, unknown>;
  in: Record<string, unknown>;
  error?: string;
}

const OUT_KEYS = ['encoderImplementation', 'powerEfficientEncoder', 'framesEncoded', 'keyFramesEncoded', 'framesSent', 'packetsSent', 'bytesSent', 'framesPerSecond', 'frameWidth', 'frameHeight', 'qualityLimitationReason', 'pliCount', 'firCount', 'nackCount'];
const IN_KEYS = ['decoderImplementation', 'framesReceived', 'framesDecoded', 'keyFramesDecoded', 'framesDropped', 'packetsReceived', 'framesPerSecond', 'frameWidth', 'frameHeight', 'freezeCount', 'pliCount', 'firCount'];

export const DEFAULT_CASES: LabCase[] = (() => {
  const codecs: Omit<LabCase, 'width' | 'height' | 'fps' | 'label'>[] = [
    { mimeType: 'video/VP8' },
    { mimeType: 'video/H264', fmtpIncludes: 'packetization-mode=1;profile-level-id=42e01f' },
    { mimeType: 'video/H264', fmtpIncludes: 'packetization-mode=1;profile-level-id=42001f' },
    { mimeType: 'video/H264', fmtpIncludes: 'packetization-mode=1;profile-level-id=4d001f' },
    { mimeType: 'video/H264', fmtpIncludes: 'packetization-mode=1;profile-level-id=640032' },
    { mimeType: 'video/AV1' },
  ];
  const sizes = [
    { width: 1920, height: 1080, fps: 60 },
    { width: 1280, height: 720, fps: 30 },
  ];
  return sizes.flatMap((s) =>
    codecs.map((c) => ({ ...c, ...s, label: `${c.mimeType.slice(6)}${c.fmtpIncludes ? ' ' + c.fmtpIncludes.split('=').pop() : ''}` })),
  );
})();

function canvasTrack(width: number, height: number, fps: number): { track: MediaStreamTrack; stop: () => void } {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  let frame = 0;
  const timer = setInterval(() => {
    frame++;
    ctx.fillStyle = `hsl(${(frame * 3) % 360} 60% 40%)`;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = '#fff';
    for (let i = 0; i < 40; i++) ctx.fillRect((frame * 7 + i * 97) % width, (i * 53 + frame * 3) % height, 80, 80);
    ctx.font = '64px sans-serif';
    ctx.fillText(`frame ${frame}`, 40, 100);
  }, 1000 / fps);
  const track = canvas.captureStream(fps).getVideoTracks()[0];
  track.contentHint = 'motion';
  return { track, stop: () => { clearInterval(timer); track.stop(); } };
}

function pickStats(report: RTCStatsReport, type: string, keys: string[]): { picked: Record<string, unknown>; codecId?: string } {
  const picked: Record<string, unknown> = {};
  let codecId: string | undefined;
  report.forEach((s: Record<string, unknown>) => {
    if (s.type === type && s.kind === 'video') {
      for (const k of keys) if (k in s) picked[k] = s[k];
      codecId = s.codecId as string | undefined;
    }
  });
  return { picked, codecId };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Runs one step with a deadline, so a hang reports which step it was. */
async function step<T>(name: string, p: Promise<T>, ms = 5000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`step '${name}' timed out after ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([p, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Chrome hides encoder/decoderImplementation until a capture permission exists. */
export async function unlockImplementationStats(): Promise<void> {
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch {
    /* stats stay redacted */
  }
}

let onStep: ((name: string) => Promise<void>) | undefined;
/** Debug hook: called before each step of a case (autorun writes it to the report file). */
export function setStepHook(hook: ((name: string) => Promise<void>) | undefined): void {
  onStep = hook;
}
const mark = async (name: string) => {
  await onStep?.(name).catch(() => undefined);
};

export async function runLabCase(c: LabCase, source?: MediaStreamTrack, seconds = 6): Promise<LabResult> {
  const size = `${c.width}x${c.height}@${c.fps}`;
  const caps = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
  const codec = caps.find((x) => x.mimeType === c.mimeType && (!c.fmtpIncludes || (x.sdpFmtpLine ?? '').includes(c.fmtpIncludes)));
  if (!codec) return { label: c.label, size, negotiated: null, out: {}, in: {}, error: 'codec not in getCapabilities' };

  const pc1 = new RTCPeerConnection();
  const pc2 = new RTCPeerConnection();
  const own = source ? undefined : canvasTrack(c.width, c.height, c.fps);
  const track = source ?? own!.track;
  try {
    pc1.onicecandidate = (e) => e.candidate && pc2.addIceCandidate(e.candidate);
    pc2.onicecandidate = (e) => e.candidate && pc1.addIceCandidate(e.candidate);
    const tx = pc1.addTransceiver(track, { direction: 'sendonly' });
    tx.setCodecPreferences([codec]);
    const params = tx.sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: string };
    if (params.encodings?.[0]) {
      params.encodings[0].maxBitrate = c.fps >= 60 ? 8_000_000 : 5_000_000;
      params.encodings[0].maxFramerate = c.fps;
    }
    params.degradationPreference = 'maintain-resolution';
    await mark('setParameters');
    await step('setParameters', tx.sender.setParameters(params).catch(() => undefined));
    await mark('negotiate');
    await step('pc1.setLocalDescription', pc1.setLocalDescription());
    await step('pc2.setRemoteDescription', pc2.setRemoteDescription(pc1.localDescription!));
    await step('pc2.setLocalDescription', pc2.setLocalDescription());
    await step('pc1.setRemoteDescription', pc1.setRemoteDescription(pc2.localDescription!));
    await mark('streaming');
    await sleep(seconds * 1000);

    await mark('getStats');
    const outRep = await step('pc1.getStats', pc1.getStats());
    const inRep = await step('pc2.getStats', pc2.getStats());
    await mark('close');
    const o = pickStats(outRep, 'outbound-rtp', OUT_KEYS);
    const i = pickStats(inRep, 'inbound-rtp', IN_KEYS);
    const cs = o.codecId ? (outRep.get(o.codecId) as { mimeType?: string; sdpFmtpLine?: string } | undefined) : undefined;
    return { label: c.label, size, negotiated: cs ? `${cs.mimeType} [${cs.sdpFmtpLine ?? ''}]` : null, out: o.picked, in: i.picked };
  } catch (err) {
    return { label: c.label, size, negotiated: null, out: {}, in: {}, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  } finally {
    pc1.close();
    pc2.close();
    own?.stop();
    await mark('closed');
  }
}

/** WebCodecs view of hardware encode support, independent of WebRTC feature flags. */
export async function webCodecsHardware(): Promise<string> {
  if (typeof VideoEncoder === 'undefined') return 'WebCodecs VideoEncoder unavailable';
  const configs = [
    { name: 'AV1 main 1080p60', codec: 'av01.0.08M.08' },
    { name: 'H.264 CBP 4.2', codec: 'avc1.42e02a' },
    { name: 'H.264 High 5.0', codec: 'avc1.640032' },
    { name: 'HEVC main', codec: 'hev1.1.6.L120.90' },
    { name: 'VP9 p0', codec: 'vp09.00.40.08' },
  ];
  const lines: string[] = [];
  for (const c of configs) {
    try {
      const r = await VideoEncoder.isConfigSupported({ codec: c.codec, width: 1920, height: 1080, framerate: 60, bitrate: 8_000_000, hardwareAcceleration: 'prefer-hardware' });
      lines.push(`${c.name} (${c.codec}) prefer-hardware supported=${r.supported}`);
    } catch (err) {
      lines.push(`${c.name} (${c.codec}) error ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return lines.join('\n');
}

/** Real WebCodecs encode outside WebRTC: does the hardware MFT emit any chunk? */
export async function webCodecsEncode(): Promise<string> {
  if (typeof VideoEncoder === 'undefined') return 'WebCodecs VideoEncoder unavailable';
  const runs: { codec: string; hw: HardwareAcceleration; avc?: boolean }[] = [
    { codec: 'avc1.640028', hw: 'prefer-hardware', avc: true },
    { codec: 'avc1.42e028', hw: 'prefer-hardware', avc: true },
    { codec: 'avc1.42e028', hw: 'prefer-software', avc: true },
  ];
  const canvas = new OffscreenCanvas(1920, 1080);
  const ctx = canvas.getContext('2d')!;
  const lines: string[] = [];
  for (const r of runs) {
    let chunks = 0;
    let keys = 0;
    let error = '';
    const enc = new VideoEncoder({
      output: (chunk) => {
        chunks++;
        if (chunk.type === 'key') keys++;
      },
      error: (e) => {
        error = `${e.name}: ${e.message}`;
      },
    });
    try {
      enc.configure({ codec: r.codec, width: 1920, height: 1080, framerate: 60, bitrate: 8_000_000, hardwareAcceleration: r.hw, latencyMode: 'realtime', ...(r.avc ? { avc: { format: 'annexb' } } : {}) });
      for (let i = 0; i < 60; i++) {
        ctx.fillStyle = `hsl(${i * 6} 60% 40%)`;
        ctx.fillRect(0, 0, 1920, 1080);
        const frame = new VideoFrame(canvas, { timestamp: (i * 1_000_000) / 60 });
        enc.encode(frame, { keyFrame: i === 0 });
        frame.close();
        await sleep(16);
      }
      await step(`flush ${r.codec} ${r.hw}`, enc.flush(), 5000);
    } catch (err) {
      error ||= err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    } finally {
      if (enc.state !== 'closed') enc.close();
    }
    lines.push(`${r.codec} ${r.hw}: 60 frames in -> ${chunks} chunks out (${keys} key)${error ? ` error=${error}` : ''}`);
  }
  return lines.join('\n');
}

export function formatLab(results: LabResult[]): string {
  return results
    .map((r) => `${r.label} ${r.size} -> ${r.negotiated ?? '-'}${r.error ? ` ERROR ${r.error}` : ''}\n  out ${JSON.stringify(r.out)}\n  in  ${JSON.stringify(r.in)}`)
    .join('\n');
}
