import { useEffect, useRef } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { SharePlayer } from "./SharePlayer";
import { PIP_GRACE_MS, pipPhase, shareLayout, type ShareCard } from "./shell-model";

export type ShareGridProps = {
  cards: ShareCard[];
  tracks: Map<number, RemoteVideoTrack>;
  /** The app window is minimized/hidden: the self-preview stops drawing. */
  windowHidden: boolean;
  /** My own capture track (self-preview), if sharing. */
  previewTrack: MediaStreamTrack | null;
  getShareVolume(userId: number): number;
  onShareVolume(userId: number, pct: number): void;
  onWatch(userId: number): void;
  /** Receiving is blocked by the server: "Assistir" is disabled. */
  receiveBlocked: boolean;
  onUnwatch(userId: number): void;
  onFocus(userId: number): void;
  /** The share shown in video picture-in-picture (null = none). */
  detachedId: number | null;
  onDetach(userId: number | null): void;
  onStats(userId: number): void;
};

/** Watched shares in a grid: the focused one large, the rest (and unwatched cards) in a side rail. */
export function ShareGrid(p: ShareGridProps) {
  const canDetach = typeof document !== "undefined" && document.pictureInPictureEnabled === true;
  const detached = p.cards.find((c) => c.id === p.detachedId && c.watched && !c.isMe);
  const phase = pipPhase(p.detachedId, detached);
  const onDetach = useRef(p.onDetach);
  onDetach.current = p.onDetach;
  // The share gone (a republish, a reconnect): the PiP waits PIP_GRACE_MS, then closes unless the
  // share came back. Unwatched / left the call / my leave: the player unmounts and closes it.
  useEffect(() => {
    if (phase !== "grace") return;
    const t = setTimeout(() => {
      if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
      onDetach.current(null);
    }, PIP_GRACE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  if (p.cards.length === 0) return null;
  const layout = shareLayout(p.cards);

  const render = (c: ShareCard, compact: boolean) => {
    if (c.isMe) return <SelfCard track={p.previewTrack} hidden={p.windowHidden} />;
    if (!c.watched) return <ShareTeaser card={c} blocked={p.receiveBlocked} onWatch={() => p.onWatch(c.id)} />;
    // The detached share stays this same player (its <video> is in the PiP), also while the
    // share is briefly gone in the grace period.
    const isDetached = c.id === p.detachedId;
    if (!c.sharing && !isDetached) {
      return <StoppedCard name={c.name} action={copy.share.unwatch} onAction={() => p.onUnwatch(c.id)} />;
    }
    return (
      <SharePlayer
        userId={c.id}
        name={c.name}
        photo={c.photo}
        track={p.tracks.get(c.id) ?? null}
        compact={compact}
        audio={c.audio}
        initialVolume={p.getShareVolume(c.id)}
        onVolume={(pct) => p.onShareVolume(c.id, pct)}
        onFocus={() => p.onFocus(c.id)}
        onUnwatch={() => p.onUnwatch(c.id)}
        detached={isDetached}
        onDetach={canDetach ? () => p.onDetach(c.id) : undefined}
        onPipLeave={() => p.onDetach(null)}
        onStats={() => p.onStats(c.id)}
      />
    );
  };

  // One flat list in a stable order: focus only changes classes, so no player moves or remounts.
  return (
    <div className={`share-grid ${layout.mode}`}>
      <div className="share-flow">
        {layout.slots.map((s) => (
          <div key={s.card.id} className={`share-slot${s.main ? " main" : ""}${s.later ? " later" : ""}`}>
            {render(s.card, !s.main)}
          </div>
        ))}
      </div>
    </div>
  );
}

function ShareTeaser({ card, blocked, onWatch }: { card: ShareCard; blocked: boolean; onWatch(): void }) {
  return (
    <div className="share-card teaser">
      <div className="teaser-row">
        <Avatar id={card.id} name={card.name} size="sm" photo={card.photo} />
        <span className="nm">{card.name}</span>
        <span className="live-mark">
          <Icon name="screen" size={13} />
          {copy.share.live}
        </span>
      </div>
      <button
        type="button"
        className="btn"
        disabled={blocked}
        title={blocked ? copy.moderation.serverDeafened : undefined}
        onClick={onWatch}
      >
        {copy.share.watch}
      </button>
    </div>
  );
}

/** A watched share that is not live. */
function StoppedCard(p: { name: string; action: string; onAction(): void }) {
  return (
    <div className="share-card stopped">
      <span className="stopped-icon">
        <Icon name="screen" size={20} />
      </span>
      <span className="nm">{copy.share.stopped(p.name)}</span>
      <button type="button" className="pill" onClick={p.onAction}>
        {p.action}
      </button>
    </div>
  );
}

/** My own share: a small thumbnail of the local capture (drawn only, never encoded again). */
function SelfCard({ track, hidden }: { track: MediaStreamTrack | null; hidden: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !track || hidden) return;
    el.srcObject = new MediaStream([track]);
    return () => {
      el.srcObject = null;
    };
  }, [track, hidden]);
  return (
    <div className="share-thumb">
      {track && <video ref={ref} className="self-preview" autoPlay playsInline muted disablePictureInPicture aria-hidden="true" />}
      <span className="share-thumb-cap">
        {copy.share.yourScreen}
        <span className="live-mark">
          <Icon name="screen" size={13} />
          {copy.share.live}
        </span>
      </span>
    </div>
  );
}
