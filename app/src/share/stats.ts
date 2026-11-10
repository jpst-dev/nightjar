type Stat = Record<string, unknown>;
export type StatsRole = "sharer" | "viewer";

function all(report: RTCStatsReport): Stat[] {
  const out: Stat[] = [];
  report.forEach((v: unknown) => out.push(v as Stat));
  return out;
}

function kindOf(s: Stat): unknown {
  return s.kind ?? s.mediaType;
}

function val(v: unknown): string {
  if (v === undefined || v === null) return "-";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** kbps between two samples of the same RTP stream; null when there is no usable pair. */
function bitrateKbps(cur: Stat | undefined, prev: Stat | undefined, field: string): string | null {
  if (!cur || !prev) return null;
  const bytes = Number(cur[field]) - Number(prev[field]);
  const ms = Number(cur.timestamp) - Number(prev.timestamp);
  if (!Number.isFinite(bytes) || !Number.isFinite(ms) || ms <= 0 || bytes < 0) return null;
  return String(Math.round(((bytes * 8) / ms) * 10) / 10);
}

/** First `inbound-rtp` / `outbound-rtp` of the given media kind. */
function rtp(report: RTCStatsReport, type: string, kind: string): Stat | undefined {
  return all(report).find((s) => s.type === type && kindOf(s) === kind);
}

/**
 * One `key=value` line per diagnostics field (names are the WebRTC ones), `-` when missing,
 * then the share log. `prev` (the previous sample) gives `bitrateKbps`, left out without one.
 */
export function formatShareStats(
  role: StatsRole,
  report: RTCStatsReport,
  prev: RTCStatsReport | null,
  log: string[],
): string {
  const sender = role === "sharer";
  const main = rtp(report, sender ? "outbound-rtp" : "inbound-rtp", "video");
  const before = prev && main ? all(prev).find((s) => s.id === main.id) : undefined;
  const items = all(report);
  const codec = main ? items.find((s) => s.type === "codec" && s.id === main.codecId) : undefined;
  const lines: [string, unknown][] = [
    ["role", role],
    ["fps", main?.framesPerSecond],
    ["freezeCount", main?.freezeCount],
    ["qualityLimitationReason", main?.qualityLimitationReason],
    ["encoderImplementation", main?.encoderImplementation],
    ["powerEfficientEncoder", main?.powerEfficientEncoder],
    ["codec", codec?.mimeType],
    ["sdpFmtpLine", codec?.sdpFmtpLine],
  ];
  const text: string[] = lines.map(([k, v]) => `${k}=${val(v)}`);
  // Only with two samples (the panel's first refresh has none): no `-` placeholder for a rate.
  const kbps = bitrateKbps(main, before, sender ? "bytesSent" : "bytesReceived");
  if (kbps !== null) text.push(`bitrateKbps=${kbps}`);
  const add = (prefix: string, src: Stat | undefined, keys: string[]) => {
    for (const k of keys) text.push(`${prefix}${k}=${val(src?.[k])}`);
  };
  if (sender) {
    add("", main, [
      "framesEncoded", "keyFramesEncoded", "framesSent", "packetsSent", "frameWidth", "frameHeight",
      "pliCount", "firCount", "nackCount", "qualityLimitationResolutionChanges", "qualityLimitationDurations",
    ]);
    const remote = main
      ? items.find((s) => s.type === "remote-inbound-rtp" && (s.id === main.remoteId || s.localId === main.id))
      : undefined;
    add("remote.", remote, ["packetsLost", "fractionLost", "roundTripTime"]);
    const source = items.find((s) => s.type === "media-source" && kindOf(s) === "video");
    add("media-source.", source, ["frames", "framesPerSecond"]);
  } else {
    add("", main, [
      "framesReceived", "framesDecoded", "keyFramesDecoded", "framesDropped", "packetsReceived", "packetsLost",
      "jitter", "totalFreezesDuration", "decoderImplementation", "frameWidth", "frameHeight", "pliCount", "firCount",
    ]);
    add("audio.", rtp(report, "inbound-rtp", "audio"), ["packetsLost", "concealedSamples"]);
  }
  text.push("log:", ...log);
  return text.join("\n");
}

/** First line of the copied text: app version, user agent, time, person. */
export function shareStatsHeader(h: { version: string; userAgent: string; now: Date; person: string }): string {
  return `Nightjar ${h.version} | ${h.userAgent} | ${h.now.toISOString()} | ${h.person}`;
}
