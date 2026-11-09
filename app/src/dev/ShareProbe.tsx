// Dev-only probe (VITE_SHARE_PROBE=1): measures `media-source` stats of a screen-capture
// track on `sender.getStats()` in a local pc1 -> pc2 loopback. No server involved.
// Deleted in Task 3. Lines accumulate in window.__probe for the automation harness.
import { useRef, useState } from "react";

declare global {
  interface Window {
    __probe: string[];
    __probeInfo: Record<string, unknown>;
  }
}

type Codec = "AV1" | "H264";

const MISSING = "MISSING";
const v = (x: unknown) => (x === undefined || x === null ? MISSING : String(x));

export function ShareProbe() {
  const [codec, setCodec] = useState<Codec>("AV1");
  const [paused, setPaused] = useState(false);
  const [running, setRunning] = useState(false);
  const [status, setStatus] = useState("idle");
  const s = useRef<{
    pc1?: RTCPeerConnection;
    pc2?: RTCPeerConnection;
    stream?: MediaStream;
    timer?: number;
    sender?: RTCRtpSender;
  }>({});

  window.__probe ??= [];
  window.__probeInfo ??= {};

  async function capture() {
    stop();
    window.__probe = [];
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 } });
      const track = stream.getVideoTracks()[0];
      window.__probeInfo = { label: track.label, settings: track.getSettings(), codec };
      const pc1 = new RTCPeerConnection();
      const pc2 = new RTCPeerConnection();
      pc1.onicecandidate = (e) => e.candidate && pc2.addIceCandidate(e.candidate);
      pc2.onicecandidate = (e) => e.candidate && pc1.addIceCandidate(e.candidate);
      const tr = pc1.addTransceiver(track, { direction: "sendonly", streams: [stream] });
      const caps = RTCRtpSender.getCapabilities("video")?.codecs ?? [];
      const want = codec === "AV1" ? "video/AV1" : "video/H264";
      // H.264: only Constrained Baseline 42e01f / packetization-mode=1 maps to OpenH264 (software) on this
      // build; other profiles go to the AMD MF hardware encoder, which stalls. Same as LiveKit's product choice.
      const aux = ["video/rtx", "video/red", "video/ulpfec"];
      const pick = caps.filter((c) => {
        if (aux.includes(c.mimeType.toLowerCase())) return true;
        if (c.mimeType !== want) return false;
        if (codec !== "H264") return true;
        const f = c.sdpFmtpLine ?? "";
        return f.includes("profile-level-id=42e01f") && f.includes("packetization-mode=1");
      });
      if (pick.some((c) => c.mimeType === want)) tr.setCodecPreferences(pick);
      else window.__probe.push(`codec ${want} not offered`);
      await pc1.setLocalDescription();
      await pc2.setRemoteDescription(pc1.localDescription!);
      await pc2.setLocalDescription();
      await pc1.setRemoteDescription(pc2.localDescription!);
      s.current = { pc1, pc2, stream, sender: tr.sender };
      const neg = tr.sender.getParameters().codecs[0];
      window.__probe.push(`negotiated ${neg?.mimeType ?? MISSING} fmtp=${neg?.sdpFmtpLine ?? MISSING}`);
      setPaused(false);
      setRunning(true);
      setStatus(`capturing: ${track.label}`);
      const t0 = Date.now();
      s.current.timer = window.setInterval(async () => {
        const rep = await tr.sender.getStats();
        let ms: Record<string, unknown> = {};
        let ob: Record<string, unknown> = {};
        rep.forEach((r) => {
          if (r.type === "media-source" && r.kind === "video") ms = r;
          if (r.type === "outbound-rtp" && r.kind === "video") ob = r;
        });
        const hasMs = Object.keys(ms).length > 0;
        window.__probe.push(
          `t=${((Date.now() - t0) / 1000).toFixed(1)} ` +
            `media-source${hasMs ? "" : "(absent)"} frames=${v(ms.frames)} fps=${v(ms.framesPerSecond)} ` +
            `size=${v(ms.width)}x${v(ms.height)} | outbound-rtp framesEncoded=${v(ob.framesEncoded)} ` +
            `active=${v(ob.active)} encoder=${v(ob.encoderImplementation)} limit=${v(ob.qualityLimitationReason)}`,
        );
      }, 1000);
    } catch (e) {
      setStatus(`error: ${String(e)}`);
      window.__probe.push(`error: ${String(e)}`);
    }
  }

  function stop() {
    const c = s.current;
    if (c.timer) clearInterval(c.timer);
    c.stream?.getTracks().forEach((t) => t.stop());
    c.pc1?.close();
    c.pc2?.close();
    s.current = {};
    setRunning(false);
  }

  async function togglePause() {
    const sender = s.current.sender;
    if (!sender) return;
    const p = sender.getParameters();
    const next = !paused;
    p.encodings[0].active = !next;
    await sender.setParameters(p);
    setPaused(next);
    window.__probe.push(`-- pause ${next ? "on" : "off"}`);
  }

  return (
    <div style={{ padding: 16, fontFamily: "sans-serif", color: "#eee" }}>
      <h3>Share probe (dev only)</h3>
      <select id="codec" value={codec} onChange={(e) => setCodec(e.target.value as Codec)} disabled={running}>
        <option value="AV1">AV1</option>
        <option value="H264">H.264</option>
      </select>{" "}
      <button id="capture" onClick={capture}>
        capturar
      </button>{" "}
      <button id="pause" onClick={togglePause} disabled={!running}>
        pausar envio {paused ? "(on)" : "(off)"}
      </button>{" "}
      <button id="stop" onClick={stop} disabled={!running}>
        parar
      </button>
      <p>{status}</p>
    </div>
  );
}
