import { useEffect, useId, useRef, useState } from "react";
import { copy } from "../copy";
import { useEscapeLayer } from "./layers";

export type VolumePopoverProps = {
  name: string;
  initialPct: number;
  onChange(pct: number): void;
  /** Share-audio volume, only for someone sharing with audio. */
  share?: { initialPct: number; onChange(pct: number): void };
  onClose(): void;
};

/** Per-person voice volume (0-200 %). Closes on Escape or a click outside. `onClose` must be stable. */
export function VolumePopover({ name, initialPct, onChange, share, onClose }: VolumePopoverProps) {
  const [pct, setPct] = useState(initialPct);
  const [sharePct, setSharePct] = useState(share?.initialPct ?? 100);
  const shareId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const outId = useId();

  useEscapeLayer(onClose);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      // The tile that opened it handles its own click (toggle), so ignore its wrapper.
      const wrap = ref.current?.parentElement;
      if (wrap && !wrap.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [onClose]);

  return (
    <div ref={ref} className="pop" role="dialog" aria-label={copy.stage.volumeOf(name)}>
      <h3>{name}</h3>
      <div className="row">
        <label htmlFor={`${outId}-in`}>{copy.volume.voice}</label>
        <output id={outId} htmlFor={`${outId}-in`}>
          {copy.volume.pct(pct)}
        </output>
        <input
          ref={inputRef}
          id={`${outId}-in`}
          type="range"
          min={0}
          max={200}
          step={1}
          value={pct}
          aria-label={copy.volume.voiceOf(name)}
          aria-valuetext={copy.volume.pct(pct)}
          onChange={(e) => {
            const v = Number(e.target.value);
            setPct(v);
            onChange(v);
          }}
        />
        <div className="scale" aria-hidden="true">
          {copy.volume.scale.map((s) => (
            <span key={s}>{s}</span>
          ))}
        </div>
      </div>
      {share && (
        <div className="row">
          <label htmlFor={`${shareId}-in`}>{copy.share.sound}</label>
          <output htmlFor={`${shareId}-in`}>{copy.volume.pct(sharePct)}</output>
          <input
            id={`${shareId}-in`}
            type="range"
            min={0}
            max={200}
            step={1}
            value={sharePct}
            aria-label={copy.share.soundOf(name)}
            aria-valuetext={copy.volume.pct(sharePct)}
            onChange={(e) => {
              const v = Number(e.target.value);
              setSharePct(v);
              share.onChange(v);
            }}
          />
          <div className="scale" aria-hidden="true">
            {copy.volume.scale.map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
        </div>
      )}
      <p className="hint">{copy.volume.hint}</p>
    </div>
  );
}
