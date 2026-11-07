// Option 0 diagnostics (Task 5): which video codecs this WebView2 engine can send,
// and whether MediaCapabilities reports a power-efficient (hardware) encoder for each.
export interface CodecDiag {
  mimeType: string;
  sdpFmtpLine: string | null;
  supported: boolean | null;
  smooth: boolean | null;
  powerEfficient: boolean | null;
  error?: string;
}

const SKIP = new Set(['video/rtx', 'video/red', 'video/ulpfec', 'video/flexfec-03']);

export async function diagnoseEncoders(fps: number): Promise<CodecDiag[]> {
  const codecs = RTCRtpSender.getCapabilities('video')?.codecs ?? [];
  const results: CodecDiag[] = [];
  for (const c of codecs) {
    if (SKIP.has(c.mimeType.toLowerCase())) continue;
    const fmtp = c.sdpFmtpLine ?? null;
    const diag: CodecDiag = { mimeType: c.mimeType, sdpFmtpLine: fmtp, supported: null, smooth: null, powerEfficient: null };
    try {
      const info = await navigator.mediaCapabilities.encodingInfo({
        type: 'webrtc',
        video: {
          contentType: fmtp ? `${c.mimeType};${fmtp}` : c.mimeType,
          width: 1920,
          height: 1080,
          bitrate: 8_000_000,
          framerate: fps,
        },
      });
      diag.supported = info.supported;
      diag.smooth = info.smooth;
      diag.powerEfficient = info.powerEfficient;
    } catch (err) {
      diag.error = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    }
    results.push(diag);
  }
  return results;
}

export function formatDiag(rows: CodecDiag[]): string {
  return rows
    .map((r) => {
      const flags = r.error ? `error ${r.error}` : `supported=${r.supported} smooth=${r.smooth} powerEfficient=${r.powerEfficient}`;
      return `${r.mimeType}${r.sdpFmtpLine ? ` [${r.sdpFmtpLine}]` : ''}\n  ${flags}`;
    })
    .join('\n');
}
