import { useEffect, useRef, useState } from "react";
import type { ShareCodec } from "@api/ShareCodec";
import type { ShareSettings } from "@api/ShareSettings";
import { copy } from "../copy";
import { contentHintEnabled, fpsOptions, type ContentHint, type Fps, type SharePrefs } from "../share/options";
import { CodecPicker } from "./CodecPicker";
import { trapTab, useEscapeLayer } from "./layers";

export type ShareDialogProps = {
  share: ShareSettings;
  prefs: SharePrefs;
  codec: ShareCodec;
  onCodec(c: ShareCodec): void;
  onStart(o: SharePrefs): void;
  /** The server blocks my mic (server mute or deafen), and with it share audio: the checkbox is off and locked, a start sends no audio. */
  audioBlocked: boolean;
  /** Must be stable (it is the dialog's Escape layer). */
  onClose(): void;
};

/** The options a start sends: share audio is never asked for while the server blocks it. */
export function startPrefs(p: SharePrefs, audioBlocked: boolean): SharePrefs {
  return audioBlocked ? { ...p, includeAudio: false } : p;
}

/** Share options before the Windows picker opens. Same modal behavior as SettingsDialog. */
export function ShareDialog({ share, prefs, codec, onCodec, onStart, onClose, audioBlocked }: ShareDialogProps) {
  const [fps, setFps] = useState<Fps>(prefs.fps);
  const [contentHint, setContentHint] = useState<ContentHint>(prefs.contentHint);
  const [chosenAudio, setIncludeAudio] = useState(prefs.includeAudio);
  const includeAudio = chosenAudio && !audioBlocked;
  const dialogRef = useRef<HTMLDivElement>(null);
  const startRef = useRef<HTMLButtonElement>(null);
  useEscapeLayer(onClose);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    startRef.current?.focus();
    const onFocusIn = (e: FocusEvent) => {
      if (dialogRef.current && !dialogRef.current.contains(e.target as Node)) startRef.current?.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  const hintEnabled = contentHintEnabled(codec);
  const hints: { value: ContentHint; label: string }[] = [
    { value: "detail", label: copy.share.contentDetail },
    { value: "motion", label: copy.share.contentMotion },
  ];

  return (
    <div
      className="scrim"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="dialog share-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-dialog-title"
        onKeyDown={(e) => {
          if (dialogRef.current) trapTab(dialogRef.current, e);
        }}
      >
        <header>
          <h2 id="share-dialog-title">{copy.share.dialogTitle}</h2>
        </header>
        <section>
          <div className="toggle-row">
            <div className="legend" id="share-fps">
              {copy.share.fps}
            </div>
            <div className="seg" role="radiogroup" aria-labelledby="share-fps">
              {fpsOptions(share).map((o) => (
                <button
                  key={o.fps}
                  type="button"
                  role="radio"
                  aria-checked={fps === o.fps}
                  disabled={!o.enabled}
                  onClick={() => setFps(o.fps)}
                >
                  {copy.share.fpsValue(o.fps)}
                </button>
              ))}
            </div>
          </div>
          {fpsOptions(share)
            .filter((o) => o.reason)
            .map((o) => (
              <p key={o.fps} className="hint">
                {copy.share.fpsValue(o.fps)}: {o.reason}
              </p>
            ))}
          <div className="toggle-row">
            <div className="legend" id="share-content">
              {copy.share.content}
            </div>
            <div className="seg" role="radiogroup" aria-labelledby="share-content">
              {hints.map((h) => (
                <button
                  key={h.value}
                  type="button"
                  role="radio"
                  aria-checked={contentHint === h.value}
                  aria-describedby={hintEnabled ? undefined : "share-content-av1"}
                  disabled={!hintEnabled}
                  onClick={() => setContentHint(h.value)}
                >
                  {h.label}
                </button>
              ))}
            </div>
          </div>
          {!hintEnabled && (
            <p id="share-content-av1" className="hint">
              {copy.share.contentAv1}
            </p>
          )}
          <div className="toggle-row">
            <div className="legend">{copy.share.codec}</div>
            <CodecPicker share={share} codec={codec} onCodec={onCodec} />
          </div>
        </section>
        <section>
          <label className="check-row">
            <input
              type="checkbox"
              checked={includeAudio}
              disabled={audioBlocked}
              aria-describedby={audioBlocked ? "share-audio-blocked" : undefined}
              onChange={(e) => setIncludeAudio(e.target.checked)} />
            <span>{copy.share.includeAudio}</span>
          </label>
          {/* Like the AV1 hint: an unavailable option says why in a visible line (a disabled box takes no focus). */}
          {audioBlocked && (
            <p id="share-audio-blocked" className="hint">
              {copy.share.audioServerMuted}
            </p>
          )}
          {includeAudio && <p className="hint">{copy.share.audioHint}</p>}
          {!audioBlocked && <p className="hint warn-text">{copy.share.fullScreenWarning}</p>}
        </section>
        <footer className="dialog-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            {copy.share.cancel}
          </button>
          <button
            ref={startRef}
            type="button"
            className="btn btn-primary"
            onClick={() => onStart(startPrefs({ fps, contentHint, includeAudio }, audioBlocked))}
          >
            {copy.share.choose}
          </button>
        </footer>
      </div>
    </div>
  );
}
