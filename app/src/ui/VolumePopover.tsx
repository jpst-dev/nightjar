import { useEffect, useId, useRef, useState } from "react";
import { copy } from "../copy";

export type VolumePopoverProps = {
  name: string;
  initialPct: number;
  onChange(pct: number): void;
  onClose(): void;
};

/** Per-person voice volume (0-200 %). Closes on Escape or a click outside. */
export function VolumePopover({ name, initialPct, onChange, onClose }: VolumePopoverProps) {
  const [pct, setPct] = useState(initialPct);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const outId = useId();

  useEffect(() => {
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    const onDown = (e: PointerEvent) => {
      // The tile that opened it handles its own click (toggle), so ignore its wrapper.
      const wrap = ref.current?.parentElement;
      if (wrap && !wrap.contains(e.target as Node)) onClose();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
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
      <p className="hint">{copy.volume.hint}</p>
    </div>
  );
}
