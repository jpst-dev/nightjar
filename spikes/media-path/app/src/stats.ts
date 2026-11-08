// Reads WebRTC stats for the spike's measurement table.
export interface StatsSnapshot {
  role: 'sharer' | 'viewer';
  fps: number | null;
  freezeCount: number | null;
  qualityLimitationReason: string | null;
  encoderImplementation: string | null;
  powerEfficientEncoder: boolean | null;
  codec: string | null;
  bitrateKbps: number | null;
  /** Raw counters (debugging): sharer = encode/send, viewer = receive/decode. */
  counters: Record<string, unknown>;
}

const COUNTERS = {
  sharer: ['framesEncoded', 'keyFramesEncoded', 'framesSent', 'packetsSent', 'frameWidth', 'frameHeight', 'pliCount', 'firCount', 'nackCount', 'qualityLimitationResolutionChanges', 'qualityLimitationDurations'],
  viewer: ['framesReceived', 'framesDecoded', 'keyFramesDecoded', 'framesDropped', 'packetsReceived', 'packetsLost', 'jitter', 'totalFreezesDuration', 'decoderImplementation', 'frameWidth', 'frameHeight', 'pliCount', 'firCount'],
} as const;
/** Sharer only: receiver report for our outbound stream (loss/RTT as seen by the next hop, i.e. the SFU). */
const REMOTE_INBOUND = ['packetsLost', 'fractionLost', 'roundTripTime'] as const;

type AnyStats = Record<string, unknown> & { id: string; type: string };
const lastBytes = new Map<string, { bytes: number; ts: number }>();

function pick(report: RTCStatsReport, type: 'outbound-rtp' | 'inbound-rtp' | 'remote-inbound-rtp'): AnyStats | undefined {
  let found: AnyStats | undefined;
  report.forEach((s: AnyStats) => {
    if (s.type === type && s.kind === 'video') found = s;
  });
  return found;
}

export async function collectStats(
  role: 'sharer' | 'viewer',
  source: RTCRtpSender | RTCRtpReceiver,
): Promise<StatsSnapshot> {
  const report = await source.getStats();
  const rtp = pick(report, role === 'sharer' ? 'outbound-rtp' : 'inbound-rtp');
  const num = (k: string) => (typeof rtp?.[k] === 'number' ? (rtp[k] as number) : null);
  const str = (k: string) => (typeof rtp?.[k] === 'string' ? (rtp[k] as string) : null);

  let codec: string | null = null;
  const codecId = str('codecId');
  if (codecId) {
    const c = report.get(codecId) as { mimeType?: string; sdpFmtpLine?: string } | undefined;
    codec = c?.mimeType ? `${c.mimeType}${c.sdpFmtpLine ? ` [${c.sdpFmtpLine}]` : ''}` : null;
  }

  let bitrateKbps: number | null = null;
  const bytes = num(role === 'sharer' ? 'bytesSent' : 'bytesReceived');
  const ts = num('timestamp');
  if (rtp && bytes !== null && ts !== null) {
    const prev = lastBytes.get(rtp.id);
    if (prev && ts > prev.ts) bitrateKbps = Math.round(((bytes - prev.bytes) * 8) / (ts - prev.ts));
    lastBytes.set(rtp.id, { bytes, ts });
  }

  return {
    role,
    fps: num('framesPerSecond'),
    freezeCount: num('freezeCount'),
    qualityLimitationReason: str('qualityLimitationReason'),
    encoderImplementation: str('encoderImplementation'),
    powerEfficientEncoder: typeof rtp?.powerEfficientEncoder === 'boolean' ? (rtp.powerEfficientEncoder as boolean) : null,
    codec,
    bitrateKbps,
    counters: {
      ...Object.fromEntries(COUNTERS[role].map((k) => [k, rtp?.[k] ?? null])),
      ...(role === 'sharer' ? remoteInbound(report) : {}),
    },
  };
}

function remoteInbound(report: RTCStatsReport): Record<string, unknown> {
  const r = pick(report, 'remote-inbound-rtp');
  return Object.fromEntries(REMOTE_INBOUND.map((k) => [`remote.${k}`, r?.[k] ?? null]));
}
