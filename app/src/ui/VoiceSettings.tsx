import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { copy } from "../copy";
import { autostartNative } from "../lib/autostart";
import { watchWindowHidden } from "../lib/window-visibility";
import {
  assignKey,
  setCallSoundsVolume,
  setMicGain,
  setPttRelease,
  type CallSoundKind,
  type Settings,
  type SettingsStore,
} from "../settings/settings";
import { applyAllToMic, applyToMic, createMicTarget, withInputFallback } from "../voice/apply-settings";
import { startMic, type Mic } from "../voice/mic";
import { returnedSettings } from "../voice/mic-return";
import { micProblem, type MicProblem } from "../voice/mic-problem";
import { createMicTest, MIC_TEST_MS, routeToOutput, type MicTestPhase, type MicTestStep } from "../voice/mic-test";
import type { Hotkeys } from "../voice/hotkeys";
import type { Ptt } from "../voice/ptt";
import type { Call } from "../voice/room";
import { createAutostart, type AutostartView } from "./autostart-model";
import { Banner } from "./Banner";
import { meterProblem, micProblemMeterText } from "./shell-model";
import { MicSettingsButton } from "./MicSettingsButton";
import { createCaptureGuard, type CaptureGuard } from "./capture-guard";
import { limitCapture } from "./capture-limit";
import { useEscapeLayer } from "./layers";
import {
  deviceOptions,
  dropNoiseFallback,
  formatDb,
  METER_MAX_DB,
  METER_MIN_DB,
  meterPct,
  meterTone,
  NOISE,
  NOISE_MODES,
  onNoiseModeChange,
  pickedInput,
  type DeviceInfo,
} from "./settings-model";

type Preview = { state: "starting" } | { state: "on"; mic: Mic } | { state: "failed"; problem: MicProblem };

/**
 * "Voz e áudio". Every change is saved (settings store) and applied live: to the call's Mic
 * when in a call, otherwise to a preview Mic that only feeds the meter (never published;
 * stopped when this unmounts). A Mic that becomes the target gets the full settings once
 * (it may have started from older ones), then only what changes.
 */
export function VoiceSettings({
  call,
  settings,
  ptt,
  hotkeys = null,
  onPreviewSound,
}: {
  call: Call;
  settings: SettingsStore;
  /** Push-to-talk; null outside Tauri, where the section is hidden. */
  ptt: Ptt | null;
  /** The mute and deafen hotkeys ("Atalhos"); null (or left out) outside Tauri, where the section is hidden. */
  hotkeys?: Hotkeys | null;
  /** "Ouvir exemplo": the call's sound player plays "Alguém entrou" at the saved volume. */
  onPreviewSound(): void;
}) {
  // Saves from elsewhere (Shell: the chosen mic back under a new id) show up here too.
  const s = useSyncExternalStore(settings.subscribe, settings.get);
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
  const target = useRef(createMicTarget<Mic>()).current;
  const [micTestFailed, setMicTestFailed] = useState<MicTestStep | null>(null);
  const micTest = useMemo(
    () =>
      createMicTest({
        record: (ms) => {
          const m = target.current();
          if (!m) throw new Error("no microphone to record");
          return recordClip(m.monitor, ms);
        },
        play: (clip) => playClip(clip, settings.get().outputDeviceId),
        // Out of a call the Call has no Mic and this does nothing (the preview is never heard).
        hold: (on) => call.setMicHold(on),
        onError: (e, step) => {
          console.warn(`mic test: ${step} failed`, e);
          setMicTestFailed(step);
        },
      }),
    [call, settings, target],
  );
  const micTestPhase = useSyncExternalStore(micTest.subscribe, () => micTest.phase);

  // Closing the dialog, or the Mic under the test changing (joining, leaving or switching a call).
  useEffect(() => () => micTest.stop(), [micTest, mic, view.channelId]);
  // The chosen mic gone (the Mic runs on the default; the choice stays saved) or back on it: either way the
  // test's Mic changed under it.
  useEffect(
    () =>
      mic?.onInputLost((lost) => {
        micTest.stop();
        if (lost) setNotice(copy.voiceSettings.deviceGone);
      }),
    [micTest, mic],
  );
  useEffect(
    () =>
      mic?.onInputReturned(({ from, to }) => {
        micTest.stop();
        // Shell saves it for the call's Mic too; the second save finds nothing to do.
        const next = returnedSettings(settings.get(), from, to);
        if (next) settings.save(next);
        setNotice(copy.voiceSettings.deviceBack);
      }),
    [micTest, mic, settings],
  );

  const onFallback = useCallback(() => setNotice(copy.voiceSettings.deviceGone), []);

  /**
   * Applies `next` to `m`: only the diff from `prev`, or everything when `prev` is null. A chosen mic that is not
   * connected is the Mic's to handle (it runs on the default and says so through `onInputLost`); the error is the
   * latest save's only.
   */
  const push = useCallback(
    (m: Mic, prev: Settings | null, next: Settings) => {
      (prev ? applyToMic(m, prev, next, settings.get) : applyAllToMic(m, next, settings.get)).catch(() => {
        if (settings.get() === next) setError(copy.voiceSettings.inputFailed);
      });
    },
    [settings],
  );

  useEffect(() => {
    if (target.set(mic) && mic) push(mic, null, settings.get());
  }, [mic, target, push, settings]);

  // A new noise mode makes an old fallback notice stale; "Forte" reports it again.
  useEffect(() => onNoiseModeChange(settings, () => setNotice(dropNoiseFallback)), [settings]);

  // In a call: the call Mic's fallback shows here too, not only on the stage behind the dialog
  // (Shell keeps its own listener; the preview Mic's listener is in the effect below).
  useEffect(() => {
    if (idle || !mic) return;
    return mic.onNoiseFallback(() => setNotice(copy.voiceSettings.noiseFallback));
  }, [idle, mic]);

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
    setPreview({ state: "starting" });
    const startedWith = settings.get();
    // The chosen mic missing: the preview runs on the default and the choice stays saved (closed while starting:
    // nothing to save, the next start says it again).
    withInputFallback(startedWith, startMic, () => {
      if (alive) onFallback();
    })
      .then((m) => {
        if (!alive) return m.stop();
        running = m;
        // The preview's device went away with no default left (the fallback's notice is the effect above's).
        m.onInputLost((lost) => {
          if (alive && !lost) setPreview({ state: "failed", problem: "failed" });
        });
        // One listener per preview Mic: "Forte" that could not load RNNoise.
        m.onNoiseFallback(() => {
          if (alive) setNotice(copy.voiceSettings.noiseFallback);
        });
        // Becoming the target applies what changed while it was starting.
        setPreview({ state: "on", mic: m });
        refreshDevices(); // labels appear once capture is allowed
      })
      .catch((e: unknown) => {
        if (alive) setPreview({ state: "failed", problem: micProblem(e) });
      });
    return () => {
      alive = false;
      running?.stop();
      setPreview(null);
    };
  }, [idle, onFallback, refreshDevices, settings]);

  const commit = (next: Settings) => {
    const prev = settings.get();
    settings.save(next);
    setError(null);
    // No target yet (Mic starting): saved now, applied in full when it becomes the target.
    const m = target.current();
    if (m) push(m, prev, next);
  };

  const setOutput = (value: string) => {
    const outputDeviceId = value || null;
    settings.save({ ...settings.get(), outputDeviceId });
    call.setOutputDevice(outputDeviceId).catch(() => setError(copy.voiceSettings.outputFailed));
  };

  const manual = s.gateMode === "manual";
  // In a listen-only call (no Mic) the cause, not "waiting for the call" forever.
  const problem = meterProblem({
    inCall: !idle,
    hasMic: mic !== null,
    callProblem: view.micProblem,
    preview: preview?.state === "failed" ? preview.problem : null,
  });
  const meterNote = !idle
    ? mic
      ? null
      : problem
        ? micProblemMeterText(problem)
        : copy.voiceSettings.meterWaiting
    : problem
      ? micProblemMeterText(problem)
      : preview?.state === "on"
        ? null
        : copy.voiceSettings.meterStarting;

  return (
    <>
      <section>
        <h3>{copy.voiceSettings.groups.devices}</h3>
        {notice && <Banner tone="info" text={notice} />}
        {error && <Banner text={error} />}
        <div className="two">
          <label className="field">
            <span>{copy.voiceSettings.mic}</span>
            <select
              value={s.inputDeviceId ?? ""}
              onChange={(e) => {
                setNotice(null);
                commit(pickedInput(settings.get(), devices, e.target.value));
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

      {ptt && <PttSection ptt={ptt} settings={settings} />}
      {ptt && hotkeys && <HotkeysSection ptt={ptt} hotkeys={hotkeys} settings={settings} />}

      <section>
        <div className="toggle-row">
          <div>
            <h3 id={`${ids}-sens`}>{copy.voiceSettings.groups.sensitivity}</h3>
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
                  if (settings.get().gateMode !== m) commit({ ...settings.get(), gateMode: m });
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
        {problem === "blocked" && <MicSettingsButton />}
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
            onChange={(e) => commit({ ...settings.get(), manualThresholdDb: Number(e.target.value) })}
          />
        </div>
      </section>

      <section>
        <h3>{copy.voiceSettings.groups.processing}</h3>
        <div className="gain-row">
          <label htmlFor={`${ids}-gain`}>{copy.voiceSettings.micVolume}</label>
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
              const r = setMicGain(settings.get(), Number(e.target.value));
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
            commit({ ...settings.get(), autoGainControl: on });
          }}
        />
        <Toggle
          label={copy.voiceSettings.echo}
          hint={copy.voiceSettings.echoHint}
          on={s.echoCancellation}
          onChange={(on) => commit({ ...settings.get(), echoCancellation: on })}
        />
        <div className="toggle-row">
          <div>
            <div id={`${ids}-noise`}>{copy.voiceSettings.noise}</div>
            <div className="hint">{NOISE[s.noiseMode].hint}</div>
          </div>
          <div className="seg" role="radiogroup" aria-labelledby={`${ids}-noise`}>
            {NOISE_MODES.map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={s.noiseMode === m}
                onClick={() => {
                  if (settings.get().noiseMode === m) return;
                  commit({ ...settings.get(), noiseMode: m });
                }}
              >
                {NOISE[m].label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section>
        <h3>{copy.voiceSettings.micTest.title}</h3>
        <p className="hint">{copy.voiceSettings.micTest.hint}</p>
        {micTestFailed && <Banner text={MIC_TEST_FAILED[micTestFailed]} />}
        <button
          type="button"
          className="btn"
          disabled={!mic}
          onClick={() => {
            setMicTestFailed(null);
            micTest.toggle();
          }}
        >
          {MIC_TEST_LABEL[micTestPhase]}
        </button>
        {!mic && meterNote && <p className="hint">{meterNote}</p>}
        {micTestPhase === "playing" && !idle && (
          <p ref={scrollToHeld} className="hint">
            {copy.voiceSettings.micTest.held}
          </p>
        )}
      </section>

      <section>
        <h3>{copy.voiceSettings.groups.sounds}</h3>
        <Toggle
          label={copy.voiceSettings.callSounds}
          hint={copy.voiceSettings.callSoundsHint}
          on={s.callSounds}
          onChange={(on) => settings.save({ ...settings.get(), callSounds: on })}
        />
        <div className={`toggle-row${s.callSounds ? "" : " disabled"}`}>
          <div>
            <div id={`${ids}-kind`}>{copy.voiceSettings.callSoundsKind}</div>
            <div className="hint">{SOUND_KIND[s.callSoundsKind].hint}</div>
          </div>
          <div className="seg" role="radiogroup" aria-labelledby={`${ids}-kind`}>
            {SOUND_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={s.callSoundsKind === k}
                disabled={!s.callSounds}
                onClick={() => {
                  if (settings.get().callSoundsKind === k) return;
                  settings.save({ ...settings.get(), callSoundsKind: k });
                }}
              >
                {SOUND_KIND[k].label}
              </button>
            ))}
          </div>
        </div>
        <div className={`gain-row${s.callSounds ? "" : " disabled"}`}>
          <label htmlFor={`${ids}-snd`} className="small">
            {copy.voiceSettings.callSoundsVolume}
          </label>
          <output htmlFor={`${ids}-snd`}>{copy.voiceSettings.callSoundsVolumeValue(s.callSoundsVolume)}</output>
          <input
            id={`${ids}-snd`}
            type="range"
            min={0}
            max={100}
            step={1}
            value={s.callSoundsVolume}
            disabled={!s.callSounds}
            aria-valuetext={copy.voiceSettings.callSoundsVolumeValue(s.callSoundsVolume)}
            onChange={(e) => settings.save(setCallSoundsVolume(settings.get(), Number(e.target.value)))}
          />
        </div>
        <button type="button" className="btn" disabled={!s.callSounds} onClick={() => onPreviewSound()}>
          {copy.voiceSettings.callSoundsPreview}
        </button>
      </section>

      {isTauri() && (
        <section>
          <h3>{copy.voiceSettings.groups.window}</h3>
          <Toggle
            label={copy.voiceSettings.closeToTray}
            hint={null}
            on={s.closeToTray}
            onChange={(on) => settings.save({ ...settings.get(), closeToTray: on })}
          />
          <AutostartSetting />
        </section>
      )}
    </>
  );
}

/**
 * "Apertar para falar": the switch, the key (`Definir tecla` waits for the next key or button
 * pressed with Nightjar in front) and the release time. Turning it on without a key opens the
 * capture at once; a capture that ends without a key turns it back off.
 */
function PttSection({ ptt, settings }: { ptt: Ptt; settings: SettingsStore }) {
  const s = useSyncExternalStore(settings.subscribe, settings.get);
  const view = useSyncExternalStore(ptt.subscribe, ptt.view);
  const ids = useId();
  const [waiting, setWaiting] = useState(false);
  const [guard, setGuard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The capture whose answer counts; bumped when it is abandoned.
  const captureSeq = useRef(0);
  const waitingRef = useRef(false);

  const noKeyTurnsOff = useCallback(() => {
    const cur = settings.get();
    if (cur.pttBinding === null && cur.pttEnabled) settings.save({ ...cur, pttEnabled: false });
  }, [settings]);

  /** Abandons a waiting capture: its answer is ignored and the native side stops waiting. */
  const abandon = useCallback(() => {
    if (!waitingRef.current) return;
    captureSeq.current++;
    waitingRef.current = false;
    setWaiting(false);
    noKeyTurnsOff();
    ptt.resync();
  }, [ptt, noKeyTurnsOff]);

  const capture = () => {
    const mine = ++captureSeq.current;
    waitingRef.current = true;
    setWaiting(true);
    setGuard(true);
    setError(null);
    ptt
      .capture()
      .then(
        (binding) => {
          if (mine !== captureSeq.current) return;
          // A key a hotkey already uses is refused: nothing saved, and without a key it stays off.
          const assigned = assignKey(settings.get(), "ptt", binding);
          if ("inUse" in assigned) {
            setError(copy.voiceSettings.keyInUse(assigned.inUse));
            noKeyTurnsOff();
            return;
          }
          settings.save(assigned.settings);
        },
        (code: unknown) => {
          if (mine !== captureSeq.current) return;
          if (code !== "cancelled") {
            console.warn("ptt: capture failed", code);
            setError(copy.voiceSettings.pttCaptureFailed);
            // A failed capture may have taken the binding's hook with it.
            ptt.resync();
          }
          noKeyTurnsOff();
        },
      )
      .finally(() => {
        if (mine !== captureSeq.current) return;
        waitingRef.current = false;
        setWaiting(false);
      });
  };

  // Closing the dialog while waiting: the capture goes, and without a key it stays off.
  useEffect(() => abandon, [abandon]);
  // Hiding the window (X to the tray keeps this mounted) or 30 s without a key end it too.
  useEffect(() => {
    if (!waiting) return;
    return limitCapture(watchWindowHidden, abandon);
  }, [waiting, abandon]);

  const toggle = (on: boolean) => {
    if (!on) abandon();
    settings.save({ ...settings.get(), pttEnabled: on });
    if (on && settings.get().pttBinding === null) capture();
  };

  const keyText = waiting
    ? copy.voiceSettings.pttWaiting
    : s.pttBinding === null
      ? copy.voiceSettings.pttNoKey
      : (view.keyName ?? "…");

  return (
    <section>
      <h3 id={`${ids}-title`}>{copy.voiceSettings.groups.ptt}</h3>
      {view.failed && (
        <Banner
          tone="info"
          text={copy.voiceSettings.pttFailed}
          action={
            <button type="button" className="btn" onClick={() => ptt.resync()}>
              {copy.voiceSettings.pttRetry}
            </button>
          }
        />
      )}
      {error && <Banner text={error} />}
      <Toggle label={{ by: `${ids}-title` }} hint={copy.voiceSettings.pttHint} on={s.pttEnabled} onChange={toggle} />
      {s.pttEnabled && (
        <>
          <div className="toggle-row">
            <div>
              <div id={`${ids}-key`}>{copy.voiceSettings.pttKey}</div>
              {waiting && <div className="hint">{copy.voiceSettings.pttEscCancels}</div>}
            </div>
            <div className="ptt-key">
              <kbd className={waiting ? "waiting" : undefined} aria-labelledby={`${ids}-key`} aria-live="polite">
                {keyText}
              </kbd>
              <button type="button" className="btn" aria-busy={waiting} onClick={capture}>
                {copy.voiceSettings.pttSetKey}
              </button>
            </div>
          </div>
          <div className="gain-row">
            <label htmlFor={`${ids}-rel`} className="small">
              {copy.voiceSettings.pttRelease}
            </label>
            <output htmlFor={`${ids}-rel`}>{copy.voiceSettings.pttReleaseMs(s.pttReleaseMs)}</output>
            <input
              id={`${ids}-rel`}
              type="range"
              min={0}
              max={1000}
              step={10}
              value={s.pttReleaseMs}
              aria-valuetext={copy.voiceSettings.pttReleaseMs(s.pttReleaseMs)}
              onChange={(e) => settings.save(setPttRelease(settings.get(), Number(e.target.value)))}
            />
          </div>
        </>
      )}
      {guard && <CaptureKeyGuard waiting={waiting} onDone={() => setGuard(false)} />}
    </section>
  );
}

type HotkeySlot = "mute" | "deafen";

const HOTKEY_ROWS: readonly { slot: HotkeySlot; field: "hotkeyMute" | "hotkeyDeafen"; label: string }[] = [
  { slot: "mute", field: "hotkeyMute", label: copy.voiceSettings.hotkeyMute },
  { slot: "deafen", field: "hotkeyDeafen", label: copy.voiceSettings.hotkeyDeafen },
];

/**
 * "Atalhos": the mute and deafen hotkeys. A row's key is chosen with push-to-talk's capture (`Definir tecla`, only
 * with Nightjar in front, Esc cancels); a key push-to-talk or the other row uses is refused with a message and nothing
 * saved. One capture at a time: a newer one (here or in "Apertar para falar") cancels the older one natively.
 */
function HotkeysSection({ ptt, hotkeys, settings }: { ptt: Ptt; hotkeys: Hotkeys; settings: SettingsStore }) {
  const s = useSyncExternalStore(settings.subscribe, settings.get);
  const view = useSyncExternalStore(hotkeys.subscribe, hotkeys.view);
  const ids = useId();
  const [waiting, setWaiting] = useState<HotkeySlot | null>(null);
  const [guard, setGuard] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The capture whose answer counts; bumped when it is abandoned.
  const captureSeq = useRef(0);
  const waitingRef = useRef(false);

  /** Abandons a waiting capture: its answer is ignored, and sending the keys again ends the native wait. */
  const abandon = useCallback(() => {
    if (!waitingRef.current) return;
    captureSeq.current++;
    waitingRef.current = false;
    setWaiting(null);
    hotkeys.resync();
  }, [hotkeys]);

  const capture = (slot: HotkeySlot) => {
    const mine = ++captureSeq.current;
    waitingRef.current = true;
    setWaiting(slot);
    setGuard(true);
    setError(null);
    ptt
      .capture()
      .then(
        (binding) => {
          if (mine !== captureSeq.current) return;
          const assigned = assignKey(settings.get(), slot, binding);
          if ("inUse" in assigned) {
            setError(copy.voiceSettings.keyInUse(assigned.inUse));
            return;
          }
          settings.save(assigned.settings);
        },
        (code: unknown) => {
          if (mine !== captureSeq.current) return;
          if (code !== "cancelled") {
            console.warn("hotkeys: capture failed", code);
            setError(copy.voiceSettings.pttCaptureFailed);
            // A failed capture may have taken the hooks with it.
            ptt.resync();
            hotkeys.resync();
          }
        },
      )
      .finally(() => {
        if (mine !== captureSeq.current) return;
        waitingRef.current = false;
        setWaiting(null);
      });
  };

  // Closing the dialog while waiting ends the capture.
  useEffect(() => abandon, [abandon]);
  // Hiding the window (X to the tray keeps this mounted) or 30 s without a key end it too.
  useEffect(() => {
    if (waiting === null) return;
    return limitCapture(watchWindowHidden, abandon);
  }, [waiting, abandon]);

  const names: Record<HotkeySlot, string | null> = { mute: view.muteName, deafen: view.deafenName };

  return (
    <section>
      <h3>{copy.voiceSettings.groups.hotkeys}</h3>
      {view.failed && (
        <Banner
          tone="info"
          text={copy.voiceSettings.hotkeysFailed}
          action={
            <button type="button" className="btn" onClick={() => hotkeys.resync()}>
              {copy.voiceSettings.pttRetry}
            </button>
          }
        />
      )}
      {error && <Banner text={error} />}
      <p className="hint">{copy.voiceSettings.hotkeysHint}</p>
      {HOTKEY_ROWS.map(({ slot, field, label }) => {
        const labelId = `${ids}-${slot}`;
        const binding = s[field];
        const mine = waiting === slot;
        const keyText = mine
          ? copy.voiceSettings.pttWaiting
          : binding === null
            ? copy.voiceSettings.hotkeyNoKey
            : (names[slot] ?? "…");
        return (
          <div className="toggle-row" key={slot}>
            <div>
              <div id={labelId}>{label}</div>
              {mine && <div className="hint">{copy.voiceSettings.pttEscCancels}</div>}
            </div>
            <div className="ptt-key">
              <kbd className={mine ? "waiting" : undefined} aria-labelledby={labelId} aria-live="polite">
                {keyText}
              </kbd>
              <button
                type="button"
                className="btn"
                aria-busy={mine}
                aria-describedby={labelId}
                onClick={() => capture(slot)}
              >
                {copy.voiceSettings.pttSetKey}
              </button>
              {binding !== null && !mine && (
                <button
                  type="button"
                  className="btn"
                  aria-describedby={labelId}
                  onClick={() => settings.save({ ...settings.get(), [field]: null })}
                >
                  {copy.voiceSettings.hotkeyRemove}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {guard && <CaptureKeyGuard waiting={waiting !== null} onDone={() => setGuard(false)} />}
    </section>
  );
}

const NO_ESCAPE = () => {};

/**
 * While a capture waits, and until the keys pressed for it are up again, the page ignores the
 * keyboard: the chosen key must not also press the focused button (a new capture) or close
 * the dialog (Escape is the capture's own cancel). When it ends (keys up, a blur, or the next
 * key-up after a cap): `createCaptureGuard`.
 * Renders nothing.
 */
function CaptureKeyGuard({ waiting, onDone }: { waiting: boolean; onDone(): void }) {
  useEscapeLayer(NO_ESCAPE);
  const done = useRef(onDone);
  done.current = onDone;
  const guard = useRef<CaptureGuard | null>(null);
  useEffect(() => {
    const g = createCaptureGuard(() => done.current());
    guard.current = g;
    const block = (e: KeyboardEvent) => {
      g.key(e.type === "keydown" ? "keydown" : "keyup", e.code);
      e.preventDefault();
      e.stopPropagation();
    };
    const blur = () => g.blur();
    window.addEventListener("keydown", block, true);
    window.addEventListener("keyup", block, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", block, true);
      window.removeEventListener("keyup", block, true);
      window.removeEventListener("blur", blur);
      g.dispose();
      guard.current = null;
    };
  }, []);
  // Declared after the effect above, so on every mount it runs with the guard in place.
  useEffect(() => {
    if (!waiting) guard.current?.settle();
  }, [waiting]);
  return null;
}

const MIC_TEST_LABEL: Record<MicTestPhase, string> = {
  idle: copy.voiceSettings.micTest.start,
  recording: copy.voiceSettings.micTest.recording,
  playing: copy.voiceSettings.micTest.playing,
};

const MIC_TEST_FAILED: Record<MicTestStep, string> = {
  record: copy.voiceSettings.micTest.failed,
  play: copy.voiceSettings.micTest.playFailed,
};

/** The held notice comes in below the button, maybe under the dialog's fold: bring it into view. */
function scrollToHeld(el: HTMLElement | null) {
  el?.scrollIntoView({ block: "nearest" });
}

/** Records `ms` of the stream as Opus (the codec the call uses). Nothing is saved. */
function recordClip(stream: MediaStream, ms: number): { done: Promise<Blob>; cancel(): void } {
  const recorder = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
  const chunks: Blob[] = [];
  let timer = 0;
  const done = new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      clearTimeout(timer);
      resolve(new Blob(chunks, { type: recorder.mimeType }));
    };
    recorder.onerror = (e) => {
      clearTimeout(timer);
      reject(e);
    };
  });
  const finish = () => {
    if (recorder.state !== "inactive") recorder.stop();
  };
  recorder.start();
  timer = window.setTimeout(finish, ms);
  return {
    done,
    cancel() {
      clearTimeout(timer);
      finish();
    },
  };
}

const PLAYBACK_MARGIN_MS = 3000;

/** Plays the clip once on the chosen output; the object URL lives only as long as the playback. */
function playClip(clip: Blob, outputDeviceId: string | null): { done: Promise<void>; cancel(): void } {
  const url = URL.createObjectURL(clip);
  const audio = new Audio(url);
  let over = false;
  let limit = 0;
  const release = () => {
    if (over) return;
    over = true;
    clearTimeout(limit);
    audio.pause();
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(url);
  };
  const done = new Promise<void>((resolve, reject) => {
    const failed = (e: unknown) => {
      release();
      reject(e);
    };
    audio.onended = () => {
      release();
      resolve();
    };
    audio.onerror = () => {
      if (!over) failed(audio.error);
    };
    // The hold on the call's mic must not depend on the media stack answering.
    limit = window.setTimeout(() => failed(new Error("playback timed out")), MIC_TEST_MS + PLAYBACK_MARGIN_MS);
    routeToOutput(audio, outputDeviceId)
      .then(() => (over ? undefined : audio.play()))
      .catch(failed);
  });
  return { done, cancel: release };
}

const SOUND_KINDS = ["madeira", "poleiro"] as const satisfies readonly CallSoundKind[];
const SOUND_KIND: Record<CallSoundKind, { label: string; hint: string }> = {
  madeira: { label: copy.voiceSettings.callSoundsMadeira, hint: copy.voiceSettings.callSoundsMadeiraHint },
  poleiro: { label: copy.voiceSettings.callSoundsPoleiro, hint: copy.voiceSettings.callSoundsPoleiroHint },
};

/**
 * "Iniciar com o Windows": the registry is the truth (read each time this opens, never in settings.v1), so a value
 * removed or disabled in Windows shows as off here.
 */
function AutostartSetting() {
  const store = useMemo(() => createAutostart(autostartNative()), []);
  const view = useSyncExternalStore(store.subscribe, store.view);
  useEffect(() => {
    void store.load();
  }, [store]);
  return <AutostartRow view={view} onToggle={() => void store.toggle()} />;
}

const AUTOSTART_FAILED = {
  read: copy.voiceSettings.autostartReadFailed,
  change: copy.voiceSettings.autostartFailed,
} as const;

/**
 * The row for one state of the store: disabled until the registry answers and while a change is in flight; dimmed
 * too outside an installed Nightjar, where the hint (linked to the switch) says why.
 */
export function AutostartRow({ view, onToggle }: { view: AutostartView; onToggle(): void }) {
  const unavailable = view.kind === "unavailable";
  const ready = view.kind === "ready" ? view : null;
  return (
    <>
      <Toggle
        label={copy.voiceSettings.autostart}
        hint={unavailable ? copy.voiceSettings.autostartUnavailable : copy.voiceSettings.autostartHint}
        on={ready?.on ?? false}
        disabled={!ready || ready.busy}
        dimmed={unavailable}
        onChange={() => onToggle()}
      />
      {ready?.failed && <Banner text={AUTOSTART_FAILED[ready.failed]} />}
    </>
  );
}

/**
 * `label` is the visible text, or `by`: the id of a title elsewhere that names the switch. `disabled` turns the
 * switch off; `dimmed` also dims the row (an option that is not available here).
 */
function Toggle(p: {
  label: string | { by: string };
  hint: string | null;
  on: boolean;
  disabled?: boolean;
  dimmed?: boolean;
  onChange(on: boolean): void;
}) {
  const id = useId();
  return (
    <div className={`toggle-row${p.dimmed ? " disabled" : ""}`}>
      <div>
        {typeof p.label === "string" && <div id={`${id}-l`}>{p.label}</div>}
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
        aria-labelledby={typeof p.label === "string" ? `${id}-l` : p.label.by}
        aria-describedby={p.hint ? `${id}-h` : undefined}
        disabled={p.disabled}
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
    let last: { levelDb: number; thresholdDb: number; floorDb: number; open: boolean } | null = null;
    const paint = () => {
      raf = 0;
      if (!last) return;
      el.style.setProperty("--lvl", `${meterPct(last.levelDb)}%`);
      el.style.setProperty("--thr", `${meterPct(last.thresholdDb)}%`);
      el.style.setProperty("--floor", `${meterPct(last.floorDb)}%`);
      el.classList.toggle("speak", meterTone(last) === "speak");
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
      <div className="thr">
        <span>{copy.voiceSettings.threshold}</span>
      </div>
    </div>
  );
}
