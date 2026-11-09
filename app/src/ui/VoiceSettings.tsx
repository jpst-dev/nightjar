import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { copy } from "../copy";
import { loadSettings, saveSettings, setMicGain, type Settings, type StorageLike } from "../settings/settings";
import { applyToMic, withInputFallback } from "../voice/apply-settings";
import { startMic, type Mic } from "../voice/mic";
import type { Call } from "../voice/room";
import { Banner } from "./Banner";
import {
  deviceOptions,
  formatDb,
  METER_MAX_DB,
  METER_MIN_DB,
  meterPct,
  type DeviceInfo,
} from "./settings-model";

type Preview = { state: "starting" } | { state: "on"; mic: Mic } | { state: "failed" };

/**
 * "Voz e áudio". Every change is saved (settings.v1) and applied live: to the call's Mic
 * when in a call, otherwise to a preview Mic that only feeds the meter (never published;
 * stopped when this unmounts).
 */
export function VoiceSettings({ call, storage }: { call: Call; storage: StorageLike }) {
  const [s, setS] = useState<Settings>(() => loadSettings(storage));
  const sRef = useRef(s);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [agcReason, setAgcReason] = useState(false);
  const [devices, setDevices] = useState<DeviceInfo[]>([]);
  const [preview, setPreview] = useState<Preview | null>(null);
  const ids = useId();

  const view = useSyncExternalStore(
    useCallback((fn: () => void) => call.onChange(fn), [call]),
    () => call.current,
  );
  const idle = view.status === "idle";
  const mic = idle ? (preview?.state === "on" ? preview.mic : null) : call.mic;
  const micRef = useRef(mic);
  micRef.current = mic;

  const store = useCallback(
    (next: Settings) => {
      sRef.current = next;
      setS(next);
      saveSettings(storage, next);
    },
    [storage],
  );
  const onFallback = useCallback(
    (fb: Settings) => {
      store(fb);
      setNotice(copy.voiceSettings.deviceGone);
    },
    [store],
  );

  const refreshDevices = useCallback(() => {
    navigator.mediaDevices
      ?.enumerateDevices()
      .then((list) => setDevices(list.map(({ kind, deviceId, label }) => ({ kind, deviceId, label }))))
      .catch(() => {});
  }, []);
  useEffect(() => {
    refreshDevices();
    navigator.mediaDevices?.addEventListener("devicechange", refreshDevices);
    return () => navigator.mediaDevices?.removeEventListener("devicechange", refreshDevices);
  }, [refreshDevices]);

  // Out of a call: a preview Mic for the meter while this is open.
  useEffect(() => {
    if (!idle) return;
    let alive = true;
    let running: Mic | null = null;
    let startedWith = sRef.current;
    setPreview({ state: "starting" });
    withInputFallback(startedWith, startMic, (fb) => {
      startedWith = fb;
      if (alive) onFallback(fb);
    })
      .then(async (m) => {
        if (!alive) return m.stop();
        running = m;
        setPreview({ state: "on", mic: m });
        refreshDevices(); // labels appear once capture is allowed
        // Changes made while it was starting.
        await applyToMic(m, startedWith, sRef.current).catch(() => {});
      })
      .catch(() => {
        if (alive) setPreview({ state: "failed" });
      });
    return () => {
      alive = false;
      running?.stop();
      setPreview(null);
    };
  }, [idle, onFallback, refreshDevices]);

  const commit = (next: Settings) => {
    const prev = sRef.current;
    store(next);
    setError(null);
    const m = micRef.current;
    if (!m) return;
    // `latest` is what this change left in storage; a newer change replaces it, and then
    // the fallback retry and the error are that newer change's business.
    let latest = next;
    let first = true;
    withInputFallback(
      next,
      (cur) => {
        if (!first && sRef.current !== cur) return Promise.resolve();
        first = false;
        return applyToMic(m, prev, cur);
      },
      (fb) => {
        if (sRef.current !== next) return;
        latest = fb;
        onFallback(fb);
      },
    ).catch(() => {
      if (sRef.current === latest) setError(copy.voiceSettings.inputFailed);
    });
  };

  const setOutput = (value: string) => {
    const outputDeviceId = value || null;
    store({ ...sRef.current, outputDeviceId });
    call.setOutputDevice(outputDeviceId).catch(() => setError(copy.voiceSettings.outputFailed));
  };

  const manual = s.gateMode === "manual";
  const meterNote = !idle
    ? mic
      ? null
      : copy.voiceSettings.meterWaiting
    : preview?.state === "failed"
      ? copy.voiceSettings.meterUnavailable
      : preview?.state === "on"
        ? null
        : copy.voiceSettings.meterStarting;

  return (
    <>
      <section>
        {notice && <Banner tone="info" text={notice} />}
        {error && <Banner text={error} />}
        <div className="two">
          <label className="field">
            <span>{copy.voiceSettings.mic}</span>
            <select
              value={s.inputDeviceId ?? ""}
              onChange={(e) => {
                setNotice(null);
                commit({ ...sRef.current, inputDeviceId: e.target.value || null });
              }}
            >
              {deviceOptions(devices, "audioinput", s.inputDeviceId).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>{copy.voiceSettings.output}</span>
            <select value={s.outputDeviceId ?? ""} onChange={(e) => setOutput(e.target.value)}>
              {deviceOptions(devices, "audiooutput", s.outputDeviceId).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section>
        <div className="toggle-row">
          <div>
            <div className="legend" id={`${ids}-sens`}>
              {copy.voiceSettings.sensitivity}
            </div>
            <div className="hint">{copy.voiceSettings.sensitivityHint}</div>
          </div>
          <div className="seg" role="radiogroup" aria-labelledby={`${ids}-sens`}>
            {(["auto", "manual"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={s.gateMode === m}
                onClick={() => {
                  if (sRef.current.gateMode !== m) commit({ ...sRef.current, gateMode: m });
                }}
              >
                {m === "auto" ? copy.voiceSettings.auto : copy.voiceSettings.manual}
              </button>
            ))}
          </div>
        </div>
        <Meter mic={mic} />
        <div className="meter-scale" aria-hidden="true">
          {copy.voiceSettings.meterScale.map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
        <p className="hint">{meterNote ?? copy.voiceSettings.meterHint}</p>
        <div className={`gain-row${manual ? "" : " disabled"}`}>
          <label htmlFor={`${ids}-thr`} className="small">
            {copy.voiceSettings.manualThreshold}
          </label>
          <output htmlFor={`${ids}-thr`}>{formatDb(s.manualThresholdDb)}</output>
          <input
            id={`${ids}-thr`}
            type="range"
            min={METER_MIN_DB}
            max={METER_MAX_DB}
            step={1}
            value={s.manualThresholdDb}
            disabled={!manual}
            aria-valuetext={formatDb(s.manualThresholdDb)}
            onChange={(e) => commit({ ...sRef.current, manualThresholdDb: Number(e.target.value) })}
          />
        </div>
      </section>

      <section>
        <div className="gain-row">
          <label htmlFor={`${ids}-gain`} className="legend">
            {copy.voiceSettings.micVolume}
          </label>
          <output htmlFor={`${ids}-gain`}>{copy.volume.pct(s.micGainPct)}</output>
          <input
            id={`${ids}-gain`}
            type="range"
            min={0}
            max={200}
            step={1}
            value={s.micGainPct}
            aria-valuetext={copy.volume.pct(s.micGainPct)}
            onChange={(e) => {
              const r = setMicGain(sRef.current, Number(e.target.value));
              if (r.agcTurnedOff) setAgcReason(true);
              commit(r.settings);
            }}
          />
          <div className="scale" aria-hidden="true">
            {copy.volume.scale.map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        </div>
        <Toggle
          label={copy.voiceSettings.agc}
          hint={agcReason && !s.autoGainControl ? copy.voiceSettings.agcOffReason : null}
          on={s.autoGainControl}
          onChange={(on) => {
            if (on) setAgcReason(false);
            commit({ ...sRef.current, autoGainControl: on });
          }}
        />
        <Toggle
          label={copy.voiceSettings.echo}
          hint={copy.voiceSettings.echoHint}
          on={s.echoCancellation}
          onChange={(on) => commit({ ...sRef.current, echoCancellation: on })}
        />
        <Toggle
          label={copy.voiceSettings.noise}
          hint={copy.voiceSettings.noiseHint}
          on={s.noiseSuppression}
          onChange={(on) => commit({ ...sRef.current, noiseSuppression: on })}
        />
      </section>
    </>
  );
}

function Toggle(p: { label: string; hint: string | null; on: boolean; onChange(on: boolean): void }) {
  const id = useId();
  return (
    <div className="toggle-row">
      <div>
        <div id={`${id}-l`}>{p.label}</div>
        {p.hint && (
          <div className="hint" id={`${id}-h`}>
            {p.hint}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        className="toggle"
        aria-checked={p.on}
        aria-labelledby={`${id}-l`}
        aria-describedby={p.hint ? `${id}-h` : undefined}
        onClick={() => p.onChange(!p.on)}
      />
    </div>
  );
}

/** Live level with the gate threshold and the measured floor. Painted per frame, no re-render. */
function Meter({ mic }: { mic: Mic | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!mic || !el) return;
    let raf = 0;
    let last: { levelDb: number; thresholdDb: number; floorDb: number } | null = null;
    const paint = () => {
      raf = 0;
      if (!last) return;
      el.style.setProperty("--lvl", `${meterPct(last.levelDb)}%`);
      el.style.setProperty("--thr", `${meterPct(last.thresholdDb)}%`);
      el.style.setProperty("--floor", `${meterPct(last.floorDb)}%`);
      el.classList.remove("idle");
    };
    const off = mic.onMeter((m) => {
      last = m;
      if (!raf) raf = requestAnimationFrame(paint);
    });
    return () => {
      off();
      cancelAnimationFrame(raf);
      el.classList.add("idle");
    };
  }, [mic]);
  return (
    <div ref={ref} className="meter idle" role="img" aria-label={copy.voiceSettings.meter}>
      <div className="floor" />
      <div className="lvl" />
      <div className="thr" />
    </div>
  );
}
