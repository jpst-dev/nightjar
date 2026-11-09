import { useEffect, useRef } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import { Icon } from "./icons";
import { SharePlayer } from "./SharePlayer";
import type { ShareCard } from "./shell-model";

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
  onUnwatch(userId: number): void;
  onFocus(userId: number): void;
};

/** Watched shares in a grid: the focused one large, the rest (and unwatched cards) in a side rail. */
export function ShareGrid(p: ShareGridProps) {
  if (p.cards.length === 0) return null;
  const watched = p.cards.filter((c) => c.watched);
  const main = watched.find((c) => c.focused) ?? watched[0] ?? null;
  const rail = p.cards.filter((c) => c !== main);

  const render = (c: ShareCard, compact: boolean) => {
    if (c.isMe) return <SelfCard key={c.id} track={p.previewTrack} hidden={p.windowHidden} />;
    if (!c.watched) return <ShareTeaser key={c.id} card={c} onWatch={() => p.onWatch(c.id)} />;
    if (!c.sharing) return <StoppedCard key={c.id} card={c} onUnwatch={() => p.onUnwatch(c.id)} />;
    return (
      <SharePlayer
        key={c.id}
        name={c.name}
        track={p.tracks.get(c.id) ?? null}
        compact={compact}
        audio={c.audio}
        initialVolume={p.getShareVolume(c.id)}
        onVolume={(pct) => p.onShareVolume(c.id, pct)}
        onFocus={() => p.onFocus(c.id)}
        onUnwatch={() => p.onUnwatch(c.id)}
      />
    );
  };

  if (main === null) {
    return <div className="share-grid cards-only">{p.cards.map((c) => render(c, false))}</div>;
  }
  return (
    <div className={`share-grid${rail.length === 0 ? " solo" : ""}`}>
      <div className="share-main">{render(main, false)}</div>
      {rail.length > 0 && <div className="share-rail">{rail.map((c) => render(c, true))}</div>}
    </div>
  );
}

function ShareTeaser({ card, onWatch }: { card: ShareCard; onWatch(): void }) {
  return (
    <div className="share-card">
      <span className="live-mark">
        <Icon name="screen" size={13} />
        {copy.share.live}
      </span>
      <span className="nm">{card.name}</span>
      <button type="button" className="btn watch" onClick={onWatch}>
        {copy.share.watch}
      </button>
    </div>
  );
}

function StoppedCard({ card, onUnwatch }: { card: ShareCard; onUnwatch(): void }) {
  return (
    <div className="share-card stopped">
      <span className="stopped-icon">
        <Icon name="screen" size={20} />
      </span>
      <span className="nm">{copy.share.stopped(card.name)}</span>
      <button type="button" className="pill" onClick={onUnwatch}>
        {copy.share.unwatch}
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
    <div className="share-card self">
      <span className="live-mark">
        <Icon name="screen" size={13} />
        {copy.share.live}
      </span>
      <span className="nm">{copy.share.youSharing}</span>
      {track && <video ref={ref} className="self-preview" autoPlay playsInline muted aria-hidden="true" />}
    </div>
  );
}
