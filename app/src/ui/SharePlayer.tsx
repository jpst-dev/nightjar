import { Fragment, useEffect, useRef, useState } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon, type IconName } from "./icons";
import { pipLeaveIsMine, pipSizeVars, playerControls } from "./shell-model";

export type SharePlayerProps = {
  userId: number;
  name: string;
  photo: string | null;
  /** Null while the video is not subscribed (e.g. just started, or the window is hidden). */
  track: RemoteVideoTrack | null;
  /** Rail size: a click focuses it; its bar only stops watching. */
  compact: boolean;
  /** The person publishes share audio. */
  audio: boolean;
  initialVolume: number;
  onVolume(pct: number): void;
  onFocus(): void;
  onUnwatch(): void;
  /** This share is in picture-in-picture: the card shows "Destacado" over the video. */
  detached: boolean;
  /** This player's video entered picture-in-picture ("Destacar"). Absent: no button. */
  onDetach?(): void;
  /** This player's picture-in-picture closed (the user, "Trazer de volta", or unmounted). */
  onPipLeave(): void;
  /** Open the diagnostics panel for this share. */
  onStats(): void;
};

function exitPip() {
  if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
}

/**
 * A watched share. The video is attached with `track.attach` (adaptive stream sees the element)
 * and letterboxed with `object-fit: contain`, so it follows frame-size changes by itself.
 * Fullscreen is the player element, so the controls stay in it. "Destacar" sends this same
 * `<video>` to video picture-in-picture, so the element must stay mounted while detached.
 */
export function SharePlayer(p: SharePlayerProps) {
  const box = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const [pct, setPct] = useState(p.initialVolume);
  const [full, setFull] = useState(false);
  // The popover can change the same stored volume: follow the prop.
  useEffect(() => setPct(p.initialVolume), [p.initialVolume]);
  const compact = p.compact && !full;
  const { track } = p;
  const pipLeave = useRef(p.onPipLeave);
  pipLeave.current = p.onPipLeave;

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
  // In PiP the video takes the PiP window's size (CSS --pip-w/--pip-h, clipped by the player and
  // under the "Destacado" overlay): adaptive stream observes the element's size with a
  // ResizeObserver and picks the received layer from it. The leave is reported unless another
  // video already replaced this one. Unmounted while in PiP: close it.
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let win: PictureInPictureWindow | null = null;
    const size = () => {
      const vars = win && pipSizeVars(win);
      if (!vars) return;
      for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
    };
    const unsize = () => {
      win?.removeEventListener("resize", size);
      win = null;
      el.style.removeProperty("--pip-w");
      el.style.removeProperty("--pip-h");
    };
    const onEnter = (e: PictureInPictureEvent) => {
      unsize();
      win = e.pictureInPictureWindow;
      win.addEventListener("resize", size);
      size();
    };
    const onLeave = () => {
      unsize();
      if (pipLeaveIsMine(document.pictureInPictureElement, el)) pipLeave.current();
    };
    el.addEventListener("enterpictureinpicture", onEnter);
    el.addEventListener("leavepictureinpicture", onLeave);
    return () => {
      el.removeEventListener("enterpictureinpicture", onEnter);
      el.removeEventListener("leavepictureinpicture", onLeave);
      unsize();
      if (document.pictureInPictureElement === el) {
        exitPip();
        pipLeave.current();
      }
    };
  }, []);
  useEffect(() => {
    const onChange = () => setFull(document.fullscreenElement === box.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void box.current?.requestFullscreen().catch(() => {});
  };
  // Called from the click: picture-in-picture needs the user activation. The element blocks
  // the browser's own PiP entry points (`disablePictureInPicture` while not detached, so only
  // "Destacar" opens one); it is lifted right before the request, which it would reject otherwise.
  const detach = () => {
    const el = video.current;
    const onDetach = p.onDetach;
    if (!el || !onDetach) return;
    el.disablePictureInPicture = false;
    el.requestPictureInPicture().then(
      () => onDetach(),
      (e: unknown) => {
        if (document.pictureInPictureElement !== el) el.disablePictureInPicture = true;
        console.warn("picture-in-picture failed", e);
      },
    );
  };

  return (
    <div
      ref={box}
      className={`player${p.detached ? " detached" : ""}${full ? " full" : ""}`}
    >
      <div ref={frame} className="player-frame">
        <video
          ref={video}
          className="player-video"
          autoPlay
          playsInline
          muted
          disablePictureInPicture={!p.detached}
        />
        {p.detached ? (
          <div className="player-detached">
            <span className="nm">{p.name}</span>
            <span className="detached-note">{copy.share.detached}</span>
            <button type="button" className="pill" onClick={exitPip}>
              {copy.share.bringBack}
            </button>
          </div>
        ) : (
          <>
            {compact && (
              <button
                type="button"
                className="player-hit"
                aria-label={copy.share.focusOf(p.name)}
                onClick={p.onFocus}
              />
            )}
            <span className="player-name">
              <Avatar id={p.userId} name={p.name} size="sm" photo={p.photo} />
              <span className="nm">{p.name}</span>
              <span className="live-mark">
                <Icon name="screen" size={13} />
                {copy.share.live}
              </span>
            </span>
            <div className="pcontrols" role="group" aria-label={copy.share.playerOf(p.name)}>
              {playerControls({ compact, audio: p.audio, canDetach: p.onDetach !== undefined, full }).map((control) => {
                switch (control) {
                  case "volume":
                    return (
                      <span key={control} className="pvol">
                        <Icon name="volume" />
                        <input
                          type="range"
                          min={0}
                          max={200}
                          step={1}
                          value={pct}
                          aria-label={copy.share.sound}
                          aria-valuetext={copy.volume.pct(pct)}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            setPct(v);
                            p.onVolume(v);
                          }}
                        />
                      </span>
                    );
                  case "detach":
                    return <BarButton key={control} label={copy.share.detach} icon="pip" onClick={detach} />;
                  case "stats":
                    return <BarButton key={control} label={copy.share.stats} icon="chart" onClick={p.onStats} />;
                  case "fullscreen":
                    return (
                      <BarButton
                        key={control}
                        label={full ? copy.share.exitFullscreen : copy.share.fullscreen}
                        icon={full ? "collapse" : "expand"}
                        onClick={toggleFullscreen}
                      />
                    );
                  case "unwatch":
                    return (
                      <Fragment key={control}>
                        {!compact && <span className="dock-sep" aria-hidden="true" />}
                        <BarButton label={copy.share.unwatch} icon="close" onClick={p.onUnwatch} />
                      </Fragment>
                    );
                }
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function BarButton(p: { label: string; icon: IconName; onClick(): void }) {
  return (
    <button type="button" className="pbtn" aria-label={p.label} onClick={p.onClick}>
      <Icon name={p.icon} />
    </button>
  );
}
