import { useCallback, useState } from "react";
import { copy } from "../copy";
import type { Audio } from "../voice/call-state";
import { Avatar } from "./Avatar";
import { Banner } from "./Banner";
import { Icon } from "./icons";
import type { Tile, Tone } from "./shell-model";
import { DeafenButton, MicButton } from "./Sidebar";
import { VolumePopover } from "./VolumePopover";

export type StageProps = {
  inCall: boolean;
  /** Channel of the current call; null when not in one (or the channel is unknown). */
  channelName: string | null;
  status: { text: string; tone: Tone };
  tiles: Tile[];
  error: string | null;
  audio: Audio;
  getVolume(userId: number): number;
  onVolume(userId: number, pct: number): void;
  onToggleMute(): void;
  onToggleDeafen(): void;
  onLeave(): void;
};

export function Stage(p: StageProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const close = useCallback(() => setOpenId(null), []);
  // A tile that left the call takes its popover with it.
  const open = p.tiles.find((t) => t.id === openId && !t.isMe) ?? null;

  return (
    <main className="stage" aria-label={p.channelName ?? copy.stage.noCall}>
      <header className="stage-head">
        <h2>{p.channelName ?? copy.stage.noCall}</h2>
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
        {!p.inCall ? (
          <div className="empty">
            <span className="mark" aria-hidden="true">
              <Icon name="speaker" size={22} />
            </span>
            <p>{copy.stage.empty}</p>
          </div>
        ) : (
          <ul className="tiles">
            {p.tiles.map((t) => (
              <li key={t.id} className="ptile-wrap">
                <TileCard tile={t} open={open?.id === t.id} onClick={() => setOpenId(open?.id === t.id ? null : t.id)} />
                {open?.id === t.id && (
                  <VolumePopover
                    name={t.name}
                    initialPct={p.getVolume(t.id)}
                    onChange={(pct) => p.onVolume(t.id, pct)}
                    onClose={close}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {p.inCall && (
        <div className="dock">
          <MicButton audio={p.audio} onClick={p.onToggleMute} className="btn" label={copy.stage.dock.mic} />
          <DeafenButton
            audio={p.audio}
            onClick={p.onToggleDeafen}
            className="btn"
            label={copy.stage.dock.audio}
          />
          <button type="button" className="btn leave" onClick={p.onLeave}>
            <Icon name="leave" />
            {copy.stage.dock.leave}
          </button>
        </div>
      )}
    </main>
  );
}

function TileCard({ tile, open, onClick }: { tile: Tile; open: boolean; onClick(): void }) {
  const status = tile.micMuted ? (
    <>
      <span className="icon-off">
        <Icon name="micOff" size={13} />
      </span>
      {copy.shell.micOff}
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
    </>
  );
  // Your own tile has no volume (you don't hear yourself).
  if (tile.isMe) return <div className="ptile">{body}</div>;
  return (
    <button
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
