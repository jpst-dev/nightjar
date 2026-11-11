import { useCallback, useRef, useState } from "react";
import type { RemoteVideoTrack } from "livekit-client";
import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { Avatar } from "./Avatar";
import { Banner } from "./Banner";
import { Home } from "./Home";
import type { HomeView } from "./home-model";
import { Icon } from "./icons";
import { ShareGrid } from "./ShareGrid";
import { statusMarks, type DockShareButton, type ShareCard, type Tile, type Tone } from "./shell-model";
import { DeafenButton, MicButton } from "./Sidebar";
import { VolumePopover } from "./VolumePopover";

export type StageProps = {
  inCall: boolean;
  /** Channel of the current call; null when not in one (or the channel is unknown). */
  channelName: string | null;
  status: { text: string; tone: Tone };
  tiles: Tile[];
  error: string | null;
  /** Why the call dropped without being asked to (until the next join). */
  dropText: string | null;
  /** Non-error note (e.g. the saved mic was gone and the default is in use). */
  notice: string | null;
  audio: Audio;
  /** Push-to-talk key name while push-to-talk is on (the mic pill says to hold it); else null. */
  pttKey: string | null;
  getVolume(userId: number): number;
  onVolume(userId: number, pct: number): void;
  onToggleMute(): void;
  onToggleDeafen(): void;
  onLeave(): void;
  shareButtons: DockShareButton[];
  /** False until the server's share settings arrive. */
  canShare: boolean;
  onShareAction(action: DockShareButton["action"]): void;
  /** Asked for audio but the picker gave none: the share runs video-only. */
  shareAudioMissing: boolean;
  onRestartShare(): void;
  /** Sharers (me included) and watched people who stopped sharing. */
  shareCards: ShareCard[];
  /** Subscribed share video per user id. */
  shareTracks: Map<number, RemoteVideoTrack>;
  windowHidden: boolean;
  /** My own capture track (self-preview thumbnail). */
  previewTrack: MediaStreamTrack | null;
  getShareVolume(userId: number): number;
  onShareVolume(userId: number, pct: number): void;
  onWatch(userId: number): void;
  onUnwatch(userId: number): void;
  onFocusShare(userId: number): void;
  /** The share in video picture-in-picture (null = none). */
  detachedId: number | null;
  onDetach(userId: number | null): void;
  /** Opens the diagnostics panel: a watched share (user id) or my own (null). */
  onStats(userId: number | null): void;
  /** What the stage shows out of a call. */
  home: HomeView;
  onJoin(channelId: number): void;
  onOpenAdmin(): void;
};

export function Stage(p: StageProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  // Share volume is stored outside React: a re-render keeps the player slider and the popover in step.
  const [, bumpVolume] = useState(0);
  const setShareVolume = (id: number, pct: number) => {
    p.onShareVolume(id, pct);
    bumpVolume((n) => n + 1);
  };
  const tileRefs = useRef(new Map<number, HTMLButtonElement>());
  const openIdRef = useRef<number | null>(null);
  openIdRef.current = openId;
  // Escape or a click outside: back to the tile that opened it, unless the click focused
  // something else (checked after the click's own focus change).
  const close = useCallback(() => {
    const tile = openIdRef.current === null ? undefined : tileRefs.current.get(openIdRef.current);
    setOpenId(null);
    setTimeout(() => {
      const a = document.activeElement;
      if (tile?.isConnected && (a === null || a === document.body)) tile.focus();
    }, 0);
  }, []);
  // A tile that left the call (or the call ending) takes its popover with it for good.
  const open = p.tiles.find((t) => t.id === openId && !t.isMe) ?? null;
  if (openId !== null && open === null) setOpenId(null);

  return (
    <main className="stage" aria-label={p.channelName ?? copy.shell.outOfCall}>
      {!p.inCall && <div className="stars" />}
      <header className="stage-head">
        {p.channelName !== null && <h2>{p.channelName}</h2>}
        <span role="status" className={`net ${p.status.tone}`}>
          <i aria-hidden="true" />
          {p.status.text}
        </span>
        <span className="grow" />
      </header>

      <div className="stage-body">
        {p.error && (
          <div className="stage-banner">
            <Banner text={p.error} />
          </div>
        )}
        {p.dropText && (
          <div className="stage-banner">
            <Banner text={p.dropText} />
          </div>
        )}
        {p.notice && (
          <div className="stage-banner">
            <Banner tone="info" text={p.notice} />
          </div>
        )}
        {p.shareAudioMissing && (
          <div className="stage-banner">
            <Banner
              tone="info"
              text={copy.share.audioMissing}
              action={
                <button type="button" className="btn" onClick={p.onRestartShare}>
                  {copy.share.restart}
                </button>
              }
            />
          </div>
        )}
        {!p.inCall ? (
          <Home view={p.home} onJoin={p.onJoin} onOpenAdmin={p.onOpenAdmin} />
        ) : (
          <>
            <ShareGrid
              cards={p.shareCards}
              tracks={p.shareTracks}
              windowHidden={p.windowHidden}
              previewTrack={p.previewTrack}
              getShareVolume={p.getShareVolume}
              onShareVolume={setShareVolume}
              onWatch={p.onWatch}
              onUnwatch={p.onUnwatch}
              onFocus={p.onFocusShare}
              detachedId={p.detachedId}
              onDetach={p.onDetach}
              onStats={p.onStats}
            />
            <ul className={`tiles${p.shareCards.some((c) => c.watched) ? " strip" : ""}`}>
              {p.tiles.map((t) => (
                <li key={t.id} className="ptile-wrap">
                  <TileCard
                    tile={t}
                    open={open?.id === t.id}
                    buttonRef={(el) => {
                      if (el) tileRefs.current.set(t.id, el);
                      else tileRefs.current.delete(t.id);
                    }}
                    onClick={() => setOpenId(open?.id === t.id ? null : t.id)}
                  />
                  {open?.id === t.id && (
                    <VolumePopover
                      name={t.name}
                      initialPct={p.getVolume(t.id)}
                      onChange={(pct) => p.onVolume(t.id, pct)}
                      share={
                        p.shareCards.some((c) => c.id === t.id && c.sharing && c.audio)
                          ? { initialPct: p.getShareVolume(t.id), onChange: (pct) => setShareVolume(t.id, pct) }
                          : undefined
                      }
                      onClose={close}
                    />
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      {p.inCall && (
        <div className="dock">
          <MicButton
            audio={p.audio}
            onClick={p.onToggleMute}
            className="btn"
            label={p.pttKey && !p.audio.micMuted ? copy.stage.dock.pttHint(p.pttKey) : copy.stage.dock.mic}
          />
          <DeafenButton
            audio={p.audio}
            onClick={p.onToggleDeafen}
            className="btn"
            label={copy.stage.dock.audio}
          />
          {p.shareButtons.map((b) => (
            <button
              key={b.action}
              type="button"
              className={`btn${b.live ? " live" : ""}`}
              disabled={b.disabled || (b.action === "start" && !p.canShare)}
              onClick={() => p.onShareAction(b.action)}
            >
              <Icon name="screen" />
              {b.label}
            </button>
          ))}
          {p.shareButtons.some((b) => b.live) && (
            <button type="button" className="btn" onClick={() => p.onStats(null)}>
              {copy.share.stats}
            </button>
          )}
          <button type="button" className="btn leave" onClick={p.onLeave}>
            <Icon name="leave" />
            {copy.stage.dock.leave}
          </button>
        </div>
      )}
    </main>
  );
}

function TileCard({
  tile,
  open,
  buttonRef,
  onClick,
}: {
  tile: Tile;
  open: boolean;
  buttonRef(el: HTMLButtonElement | null): void;
  onClick(): void;
}) {
  const marks = statusMarks(tile);
  const status = marks.text !== null ? (
    <>
      {marks.icons.map((name) => (
        <span key={name} className="icon-off">
          <Icon name={name} size={13} />
        </span>
      ))}
      {marks.text}
    </>
  ) : tile.isMe ? (
    copy.shell.you
  ) : tile.speaking ? (
    copy.shell.speaking
  ) : null;
  const body = (
    <>
      <Avatar id={tile.id} name={tile.name} size="lg" speaking={tile.speaking} />
      <span className="nm">{tile.name}</span>
      <span className="st">{status}</span>
      {tile.sharing && (
        <span className="st sharing">
          <Icon name="screen" size={13} />
          {copy.shell.sharing}
        </span>
      )}
    </>
  );
  // Your own tile has no volume (you don't hear yourself).
  if (tile.isMe) return <div className="ptile">{body}</div>;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`ptile${open ? " open" : ""}`}
      aria-expanded={open}
      aria-haspopup="dialog"
      title={copy.stage.volumeOf(tile.name)}
      onClick={onClick}
    >
      {body}
    </button>
  );
}
