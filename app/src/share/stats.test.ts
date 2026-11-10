import { describe, expect, it } from "vitest";
import { formatShareStats } from "./stats";

function report(entries: Record<string, unknown>[]): RTCStatsReport {
  return new Map(entries.map((e) => [e.id as string, e])) as unknown as RTCStatsReport;
}

function field(text: string, key: string): string | undefined {
  const line = text.split("\n").find((l) => l.startsWith(`${key}=`));
  return line?.slice(key.length + 1);
}

const sender = report([
  {
    id: "OT1", type: "outbound-rtp", kind: "video", codecId: "C1", remoteId: "RI1", timestamp: 2000,
    bytesSent: 125000, framesPerSecond: 30, framesEncoded: 300, keyFramesEncoded: 3, framesSent: 299,
    packetsSent: 900, frameWidth: 1920, frameHeight: 1080, pliCount: 1, firCount: 0, nackCount: 2,
    qualityLimitationReason: "none", qualityLimitationResolutionChanges: 0,
    qualityLimitationDurations: { none: 9.5, bandwidth: 0, cpu: 0, other: 0 },
    encoderImplementation: "libaom", powerEfficientEncoder: false,
  },
  { id: "RI1", type: "remote-inbound-rtp", kind: "video", localId: "OT1", packetsLost: 4, fractionLost: 0.01, roundTripTime: 0.012 },
  { id: "C1", type: "codec", mimeType: "video/AV1", sdpFmtpLine: "profile=0" },
  { id: "MS1", type: "media-source", kind: "video", frames: 310, framesPerSecond: 30 },
]);

const viewer = report([
  {
    id: "IV1", type: "inbound-rtp", kind: "video", codecId: "C2", timestamp: 3000, bytesReceived: 250000,
    framesPerSecond: 29, freezeCount: 1, totalFreezesDuration: 0.4, framesReceived: 290, framesDecoded: 289,
    keyFramesDecoded: 2, framesDropped: 1, packetsReceived: 880, packetsLost: 3, jitter: 0.002,
    frameWidth: 1920, frameHeight: 1080, pliCount: 0, firCount: 0, decoderImplementation: "libdav1d",
  },
  { id: "IA1", type: "inbound-rtp", kind: "audio", packetsLost: 7, concealedSamples: 960 },
  { id: "C2", type: "codec", mimeType: "video/AV1" },
]);

describe("formatShareStats", () => {
  it("sharer_lines_include_encoder_and_remote", () => {
    const t = formatShareStats("sharer", sender, null, []);
    expect(field(t, "role")).toBe("sharer");
    expect(field(t, "encoderImplementation")).toBe("libaom");
    expect(field(t, "codec")).toBe("video/AV1");
    expect(field(t, "sdpFmtpLine")).toBe("profile=0");
    expect(field(t, "remote.packetsLost")).toBe("4");
    expect(field(t, "remote.roundTripTime")).toBe("0.012");
    expect(field(t, "media-source.frames")).toBe("310");
    expect(field(t, "qualityLimitationDurations")).toContain('"none":9.5');
  });

  it("viewer_lines_include_decoder_and_audio_loss", () => {
    const t = formatShareStats("viewer", viewer, null, []);
    expect(field(t, "decoderImplementation")).toBe("libdav1d");
    expect(field(t, "freezeCount")).toBe("1");
    expect(field(t, "audio.packetsLost")).toBe("7");
    expect(field(t, "audio.concealedSamples")).toBe("960");
  });

  it("bitrate from two samples 1 s apart (1,000,000 bytes → 8000 kbps)", () => {
    const prev = report([{ id: "IV1", type: "inbound-rtp", kind: "video", timestamp: 2000, bytesReceived: 0 }]);
    const cur = report([{ id: "IV1", type: "inbound-rtp", kind: "video", timestamp: 3000, bytesReceived: 1_000_000 }]);
    expect(field(formatShareStats("viewer", cur, prev, []), "bitrateKbps")).toBe("8000");
    const sPrev = report([{ id: "OT1", type: "outbound-rtp", kind: "video", timestamp: 1000, bytesSent: 0 }]);
    expect(field(formatShareStats("sharer", sender, sPrev, []), "bitrateKbps")).toBe("1000");
  });

  it("single sample shows no bitrate field", () => {
    for (const t of [formatShareStats("sharer", sender, null, []), formatShareStats("viewer", viewer, null, [])]) {
      expect(t.split("\n").some((l) => l.startsWith("bitrateKbps"))).toBe(false);
    }
  });

  it("missing_fields_print_dash", () => {
    const t = formatShareStats("viewer", report([]), null, []);
    expect(field(t, "decoderImplementation")).toBe("-");
    expect(field(t, "audio.packetsLost")).toBe("-");
    expect(field(t, "codec")).toBe("-");
    expect(field(t, "fps")).toBe("-");
  });

  it("log_lines_appended", () => {
    const t = formatShareStats("sharer", sender, null, ["10:00:00.000 share request fps=30", "10:00:01.000 published"]);
    const lines = t.split("\n");
    expect(lines.slice(-2)).toEqual(["10:00:00.000 share request fps=30", "10:00:01.000 published"]);
    expect(lines).toContain("log:");
  });
});
