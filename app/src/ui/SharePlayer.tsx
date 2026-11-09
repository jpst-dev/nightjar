import { useEffect, useId, useRef, useState } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";

export type SharePlayerProps = {
  name: string;
  /** Null while the video is not subscribed (e.g. just started, or the window is hidden). */
  track: RemoteVideoTrack | null;
  /** Rail size: a click focuses it; the sound slider is only on the focused share. */
  compact: boolean;
  /** The person publishes share audio. */
  audio: boolean;
  initialVolume: number;
  onVolume(pct: number): void;
  onFocus(): void;
  onUnwatch(): void;
};

/**
 * A watched share. The video is attached with `track.attach` (adaptive stream sees the element)
 * and letterboxed with `object-fit: contain`, so it follows frame-size changes by itself.
 * Fullscreen is the player element, so the controls stay in it.
 */
export function SharePlayer(p: SharePlayerProps) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [pct, setPct] = useState(p.initialVolume);
  const [full, setFull] = useState(false);
  const sliderId = useId();
  const { track } = p;

  useEffect(() => {
    const el = video.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen().catch(() => {});
  };

  return (
    <div ref={box} className={`player${p.compact ? " compact" : ""}${full ? " full" : ""}`}>
      <video ref={video} className="player-video" autoPlay playsInline muted />
      {p.compact && (
        <button type="button" className="player-hit" aria-label={copy.share.focusOf(p.name)} onClick={p.onFocus} />
      )}
      <span className="player-name">
        <span className="live-mark">{copy.share.live}</span>
        {p.name}
      </span>
      <div className="pcontrols" role="group" aria-label={copy.share.playerOf(p.name)}>
        {p.audio && !p.compact && (
          <label className="pill vol" htmlFor={sliderId}>
            <span>{copy.share.sound}</span>
            <input
              id={sliderId}
              type="range"
              min={0}
              max={200}
              step={1}
              value={pct}
              aria-valuetext={copy.volume.pct(pct)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setPct(v);
                p.onVolume(v);
              }}
            />
            <output htmlFor={sliderId}>{copy.volume.pct(pct)}</output>
          </label>
        )}
        <button type="button" className="pill" onClick={toggleFullscreen}>
          {full ? copy.share.exitFullscreen : copy.share.fullscreen}
        </button>
        <button type="button" className="pill" onClick={p.onUnwatch}>
          {copy.share.unwatch}
        </button>
      </div>
    </div>
  );
}
