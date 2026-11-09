import { useEffect, useId, useRef, useState } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import { Icon } from "./icons";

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
  /** Main window only: send the share to Document PiP. Absent when the API is missing. */
  onDetach?(): void;
  /** Main window only: open the diagnostics panel for this share. */
  onStats?(): void;
  /** Rendered inside the PiP window: only the name, sound and "Voltar para o app". */
  onBack?(): void;
};

/**
 * A watched share. The video is attached with `track.attach` (adaptive stream sees the element)
 * and letterboxed with `object-fit: contain`, so it follows frame-size changes by itself.
 * Fullscreen is the player element, so the controls stay in it.
 */
export function SharePlayer(p: SharePlayerProps) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(p.initialVolume);
  const [full, setFull] = useState(false);
  const sliderId = useId();
  // The popover can change the same stored volume: follow the prop.
  useEffect(() => setPct(p.initialVolume), [p.initialVolume]);
  const compact = p.compact && !full;
  const { track } = p;

  useEffect(() => {
    const el = video.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  // The frame follows the video's aspect ratio (also when a window share is resized), so the
  // name and controls sit on the picture and the letterbox bands stay outside the frame.
  useEffect(() => {
    const el = video.current;
    const fr = frame.current;
    if (!el || !fr) return;
    const sync = () => {
      if (el.videoWidth > 0 && el.videoHeight > 0)
        fr.style.setProperty("--ar", `${el.videoWidth} / ${el.videoHeight}`);
      else fr.style.removeProperty("--ar");
    };
    el.addEventListener("loadedmetadata", sync);
    el.addEventListener("resize", sync);
    sync();
    return () => {
      el.removeEventListener("loadedmetadata", sync);
      el.removeEventListener("resize", sync);
      fr.style.removeProperty("--ar");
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
    <div
      ref={box}
      className={`player${p.onBack ? " pip" : ""}${compact ? " compact" : ""}${full ? " full" : ""}`}
    >
      <div ref={frame} className="player-frame">
        <video
          ref={video}
          className="player-video"
          autoPlay
          playsInline
          muted
        />
        {compact && (
          <button
            type="button"
            className="player-hit"
            aria-label={copy.share.focusOf(p.name)}
            onClick={p.onFocus}
          />
        )}
        <span className="player-name">
          <span className="live-mark">
            <Icon name="screen" size={13} />
            {copy.share.live}
          </span>
          {p.name}
        </span>
        <div
          className="pcontrols"
          role="group"
          aria-label={copy.share.playerOf(p.name)}
        >
          {p.audio && !compact && (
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
          {p.onBack ? (
            <button type="button" className="pill" onClick={p.onBack}>
              {copy.share.backToApp}
            </button>
          ) : (
            <>
              {p.onDetach && (
                <button type="button" className="pill" onClick={p.onDetach}>
                  {copy.share.detach}
                </button>
              )}
              {p.onStats && (
                <button type="button" className="pill" onClick={p.onStats}>
                  {copy.share.stats}
                </button>
              )}
              <button type="button" className="pill" onClick={toggleFullscreen}>
                {full ? copy.share.exitFullscreen : copy.share.fullscreen}
              </button>
              <button type="button" className="pill" onClick={p.onUnwatch}>
                {copy.share.unwatch}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
