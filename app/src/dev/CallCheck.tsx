// Dev-only page for Checkpoint C1 (echo with webAudioMix, gate levels). Removed in Task 14.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { AuthResponse } from "@api/AuthResponse";
import { Api } from "../lib/api";
import { messageFor, type AppError } from "../lib/errors";
import { normalizeServerUrl } from "../lib/server-url";
import { loadSettings, type Settings } from "../settings/settings";
import { getVolume } from "../settings/volumes";
import { toggleDeafen, toggleMute, type Audio } from "../voice/call-state";
import { gateModeOf, startMic, type MeterValue, type Mic } from "../voice/mic";
import { Call, type CallView } from "../voice/room";

const storage = window.localStorage;

type Measure = { min: number; median: number; max: number; floorDb: number; thresholdDb: number };

function errText(e: unknown): string {
  if (typeof e === "object" && e !== null && "kind" in e) return messageFor(e as AppError);
  return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
}

const f1 = (n: number) => n.toFixed(1);

// C1 step 3 diagnostics: every getUserMedia call made by this page (and by mic.ts) is
// logged with its constraints, how long it took, and the track it returned.
const diag: string[] = [];
const diagListeners = new Set<() => void>();
const t0 = performance.now();
function logDiag(line: string): void {
  diag.push(`${((performance.now() - t0) / 1000).toFixed(2)}s ${line}`);
  for (const fn of diagListeners) fn();
}
function trackText(t: MediaStreamTrack | undefined): string {
  if (!t) return "(sem trilha)";
  const s = t.getSettings();
  return `id=${t.id.slice(0, 8)} EC=${String(s.echoCancellation)} NS=${String(s.noiseSuppression)} AGC=${String(s.autoGainControl)} dev=${(s.deviceId ?? "?").slice(0, 8)} state=${t.readyState}`;
}
let lastTrack: MediaStreamTrack | null = null; // last audio track getUserMedia returned
const realGum = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
navigator.mediaDevices.getUserMedia = async (c?: MediaStreamConstraints) => {
  const start = performance.now();
  logDiag(`gUM pedido ${JSON.stringify(c?.audio)}`);
  try {
    const st = await realGum(c);
    lastTrack = st.getAudioTracks()[0] ?? lastTrack;
    logDiag(`gUM ok em ${Math.round(performance.now() - start)} ms ${trackText(st.getAudioTracks()[0])}`);
    return st;
  } catch (e) {
    logDiag(`gUM erro em ${Math.round(performance.now() - start)} ms ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
    throw e;
  }
};

const box: CSSProperties = {
  border: "1px solid var(--line)",
  borderRadius: "var(--radius-sm)",
  padding: 12,
  marginBottom: 12,
  background: "var(--panel)",
};

export function CallCheck() {
  const [server, setServer] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [channel, setChannel] = useState("");
  const [me, setMe] = useState<number | null>(null);
  const [call, setCall] = useState<Call | null>(null);
  const [view, setView] = useState<CallView | null>(null);
  const [audio, setAudio] = useState<Audio>({ micMuted: false, deafened: false, mutedBeforeDeafen: false });
  const [webAudioMix, setWebAudioMix] = useState(true);
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<Settings>(() => loadSettings(storage));
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [meter, setMeter] = useState<MeterValue | null>(null);
  const [measure, setMeasure] = useState<Measure | null>(null);
  const [measuring, setMeasuring] = useState(false);
  const [debug, setDebug] = useState("");
  const [, setVolTick] = useState(0);
  const [, setDiagTick] = useState(0);
  useEffect(() => {
    const fn = () => setDiagTick((n) => n + 1);
    diagListeners.add(fn);
    return () => {
      diagListeners.delete(fn);
    };
  }, []);

  const latest = useRef<MeterValue | null>(null);
  const samples = useRef<number[] | null>(null);
  const mic: Mic | null = call?.mic ?? null;

  useEffect(() => (call ? call.onChange(setView) : undefined), [call]);

  // Meter: keep every sample for "medir 5 s"; repaint at ~10 Hz.
  useEffect(() => {
    if (!mic) return;
    const off = mic.onMeter((m) => {
      latest.current = m;
      samples.current?.push(m.levelDb);
    });
    const timer = window.setInterval(() => setMeter(latest.current), 100);
    return () => {
      off();
      window.clearInterval(timer);
    };
  }, [mic]);

  const refreshDebug = () => {
    const m = call?.mic;
    if (!m) {
      setDebug("(microfone não iniciado)");
      return;
    }
    const { captureSettings: c, contextState } = m.debugInfo();
    setDebug(
      c
        ? `EC=${String(c.echoCancellation)} NS=${String(c.noiseSuppression)} AGC=${String(c.autoGainControl)} deviceId=${c.deviceId ?? "?"} context=${contextState}`
        : `sem captura, context=${contextState}`,
    );
  };

  const refreshDevices = async () => {
    const all = await navigator.mediaDevices.enumerateDevices();
    setDevices(all.filter((d) => d.kind === "audioinput"));
  };

  useEffect(() => {
    refreshDebug();
    if (mic) void refreshDevices();
  }, [mic]);

  const run = async (fn: () => Promise<void>) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errText(e));
    }
  };

  const login = () =>
    run(async () => {
      const url = normalizeServerUrl(server);
      if (!url) throw new Error("servidor inválido");
      const api = new Api(url.http, null, () => setError("sessão terminou"));
      const res = await api.post<AuthResponse>("/api/auth/login", { username, password });
      api.setToken(res.token);
      await call?.leave();
      const c = new Call({ api, startMic: () => startMic(settingsRef.current), storage, webAudioMix });
      setMe(res.user.id);
      setCall(c);
      setView(c.current);
    });

  const join = () =>
    run(async () => {
      if (!call) throw new Error("entre primeiro");
      const id = Number(channel);
      if (!Number.isInteger(id)) throw new Error("canal inválido");
      call.webAudioMix = webAudioMix;
      await call.join(id);
      refreshDebug();
    });

  const leave = () => run(async () => call?.leave());

  const applyAudio = (next: Audio) => {
    setAudio(next);
    call?.setMicMuted(next.micMuted);
    call?.setDeafened(next.deafened);
  };

  const applyInput = (next: Settings) =>
    run(async () => {
      const m = call?.mic ?? null;
      const before = m?.debugInfo().captureSettings ?? null;
      const oldTrack = lastTrack;
      logDiag(
        `toggle: setInput(EC=${String(next.echoCancellation)} NS=${String(next.noiseSuppression)} AGC=${String(next.autoGainControl)} dev=${next.inputDeviceId ?? "padrão"}) mic=${m ? "sim" : "NULO"}; captura atual EC=${String(before?.echoCancellation)} NS=${String(before?.noiseSuppression)} AGC=${String(before?.autoGainControl)}; trilha antiga ${trackText(oldTrack ?? undefined)}`,
      );
      setSettings(next);
      settingsRef.current = next;
      if (!m) return;
      const pending = window.setTimeout(() => logDiag("setInput ainda pendente após 3 s"), 3000);
      try {
        await m.setInput(next);
      } catch (e) {
        logDiag(`setInput rejeitou: ${errText(e)}`);
        throw e;
      } finally {
        window.clearTimeout(pending);
      }
      const now = m.debugInfo();
      logDiag(
        `setInput terminou; trilha antiga ${trackText(oldTrack ?? undefined)}; trilha nova ${lastTrack === oldTrack ? "(nenhum gUM novo)" : trackText(lastTrack ?? undefined)}; debugInfo EC=${String(now.captureSettings?.echoCancellation)} NS=${String(now.captureSettings?.noiseSuppression)} AGC=${String(now.captureSettings?.autoGainControl)} context=${now.contextState}`,
      );
      refreshDebug();
    });

  const applyGate = (next: Settings) => {
    setSettings(next);
    settingsRef.current = next; // a rejoin starts the mic with these
    call?.mic?.setGateMode(gateModeOf(next));
  };

  const startMeasure = () => {
    samples.current = [];
    setMeasuring(true);
    setMeasure(null);
    window.setTimeout(() => {
      const xs = [...(samples.current ?? [])].sort((a, b) => a - b);
      samples.current = null;
      setMeasuring(false);
      const end = latest.current;
      if (xs.length === 0 || !end) {
        setError("sem amostras (microfone ligado?)");
        return;
      }
      setMeasure({
        min: xs[0],
        median: xs[Math.floor(xs.length / 2)],
        max: xs[xs.length - 1],
        floorDb: end.floorDb,
        thresholdDb: end.thresholdDb,
      });
    }, 5000);
  };

  const remotes = view ? [...view.participants].filter(([id]) => id !== me) : [];
  const local = me !== null ? view?.participants.get(me) : undefined;

  return (
    <main style={{ padding: 16, maxWidth: 720 }}>
      <h2>Call check (dev)</h2>
      {error && <p style={{ color: "var(--danger)" }}>{error}</p>}

      <section style={box}>
        <input placeholder="servidor" value={server} onChange={(e) => setServer(e.target.value)} />{" "}
        <input placeholder="usuário" value={username} onChange={(e) => setUsername(e.target.value)} />{" "}
        <input
          placeholder="senha"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />{" "}
        <button onClick={() => void login()}>entrar</button>
        {me !== null && <span> logado (id {me})</span>}
      </section>

      <section style={box}>
        <input placeholder="id do canal" value={channel} onChange={(e) => setChannel(e.target.value)} />{" "}
        <button onClick={() => void join()}>entrar no canal</button>{" "}
        <button onClick={() => void leave()}>sair</button>{" "}
        <label>
          <input type="checkbox" checked={webAudioMix} onChange={(e) => setWebAudioMix(e.target.checked)} />{" "}
          webAudioMix (vale no próximo entrar)
        </label>
        <p>
          status: {view?.status ?? "-"} · canal: {view?.channelId ?? "-"}
        </p>
        <button onClick={() => applyAudio(toggleMute(audio))}>
          microfone: {audio.micMuted ? "mudo" : "ligado"}
        </button>{" "}
        <button onClick={() => applyAudio(toggleDeafen(audio))}>
          áudio: {audio.deafened ? "ensurdecido" : "ligado"}
        </button>
        {local && (
          <p>
            eu: {local.speaking ? "falando" : "quieto"}
            {local.micMuted ? " · mudo" : ""}
          </p>
        )}
      </section>

      <section style={box}>
        <h3>Participantes</h3>
        {remotes.length === 0 && <p>ninguém</p>}
        {remotes.map(([id, p]) => (
          <div key={id}>
            <span style={{ color: p.speaking ? "var(--speak)" : undefined }}>
              id {id} {p.speaking ? "(falando)" : ""} {p.micMuted ? "(mudo)" : ""}
            </span>{" "}
            <input
              type="range"
              min={0}
              max={200}
              value={getVolume(storage, id)}
              onChange={(e) => {
                call?.setVolume(id, Number(e.target.value));
                setVolTick((t) => t + 1);
              }}
            />{" "}
            {getVolume(storage, id)} %
            {!webAudioMix && <small> (sem webAudioMix: acima de 100 % fica em 100 %)</small>}
          </div>
        ))}
      </section>

      <section style={box}>
        <h3>Microfone</h3>
        <label>
          entrada:{" "}
          <select
            value={settings.inputDeviceId ?? ""}
            onChange={(e) => void applyInput({ ...settings, inputDeviceId: e.target.value || null })}
          >
            <option value="">padrão</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || d.deviceId}
              </option>
            ))}
          </select>
        </label>{" "}
        <button onClick={() => void run(refreshDevices)}>atualizar lista</button>
        <div>
          {(["echoCancellation", "noiseSuppression", "autoGainControl"] as const).map((k) => (
            <label key={k} style={{ marginRight: 12 }}>
              <input
                type="checkbox"
                checked={settings[k]}
                onChange={(e) => void applyInput({ ...settings, [k]: e.target.checked })}
              />{" "}
              {k === "echoCancellation" ? "EC" : k === "noiseSuppression" ? "NS" : "AGC"}
            </label>
          ))}
        </div>
        <p style={{ fontFamily: "monospace" }}>{debug}</p>
        <p>
          diagnóstico ({diag.length} linhas){" "}
          <button onClick={() => void navigator.clipboard.writeText(diag.join(String.fromCharCode(10)))}>copiar diagnóstico</button>
        </p>
        <pre style={{ fontFamily: "monospace", fontSize: 11, maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap" }}>
          {diag.slice(-40).join(String.fromCharCode(10))}
        </pre>
      </section>

      <section style={box}>
        <h3>Gate</h3>
        <div>
          <label style={{ marginRight: 12 }}>
            <input
              type="radio"
              name="gate-mode"
              checked={settings.gateMode === "auto"}
              onChange={() => applyGate({ ...settings, gateMode: "auto" })}
            />{" "}
            Automático
          </label>
          <label>
            <input
              type="radio"
              name="gate-mode"
              checked={settings.gateMode === "manual"}
              onChange={() => applyGate({ ...settings, gateMode: "manual" })}
            />{" "}
            Manual
          </label>
        </div>
        {settings.gateMode === "manual" && (
          <div>
            limiar:{" "}
            <input
              type="range"
              min={-80}
              max={-10}
              step={1}
              value={settings.manualThresholdDb}
              onChange={(e) => applyGate({ ...settings, manualThresholdDb: Number(e.target.value) })}
            />{" "}
            {settings.manualThresholdDb} dB
          </div>
        )}
        <p style={{ fontFamily: "monospace" }}>
          modo {settings.gateMode === "auto" ? "automático" : `manual (${settings.manualThresholdDb} dB)`} ·{" "}
          {meter
            ? `levelDb ${f1(meter.levelDb)} · floorDb ${f1(meter.floorDb)} · thresholdDb ${f1(meter.thresholdDb)} · ${meter.open ? "aberto" : "fechado"}`
            : "(sem medidor)"}
        </p>
        <button disabled={measuring || !mic} onClick={startMeasure}>
          {measuring ? "medindo..." : "medir 5 s"}
        </button>
        {measure && (
          <p style={{ fontFamily: "monospace" }}>
            min {f1(measure.min)} · mediana {f1(measure.median)} · max {f1(measure.max)} · floorDb{" "}
            {f1(measure.floorDb)} · thresholdDb {f1(measure.thresholdDb)}
          </p>
        )}
      </section>
    </main>
  );
}
