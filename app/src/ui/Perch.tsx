import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { PERCH, perchLayout, perchRows, popoverShift, slotCentre } from "./perch-model";
import { statusMarks, type ShareCard, type Tile } from "./shell-model";
import { VolumePopover } from "./VolumePopover";

export type PerchProps = {
  tiles: Tile[];
  getVolume(userId: number): number;
  onVolume(userId: number, pct: number): void;
  /** Whoever shares with audio gets a second slider in the popover. */
  shareCards: ShareCard[];
  getShareVolume(userId: number): number;
  onShareVolume(userId: number, pct: number): void;
  /** Minimized or in the tray: no canto (WebView2 would keep drawing frames nobody sees). */
  windowHidden: boolean;
  /** The one-line strip under a watched share, where the status line is not displayed. */
  strip: boolean;
};

/** The people of the call on one or more branches; a click on someone else opens their volume. */
export function Perch(p: PerchProps) {
  const [width, setWidth] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = root.current!;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const [openId, setOpenId] = useState<number | null>(null);
  const personRefs = useRef(new Map<number, HTMLButtonElement>());
  const openIdRef = useRef<number | null>(null);
  openIdRef.current = openId;
  // Escape or a click outside: back to the person who opened it, unless the click focused
  // something else (checked after the click's own focus change).
  const close = useCallback(() => {
    const person = openIdRef.current === null ? undefined : personRefs.current.get(openIdRef.current);
    setOpenId(null);
    setTimeout(() => {
      const a = document.activeElement;
      if (person?.isConnected && (a === null || a === document.body)) person.focus();
    }, 0);
  }, []);
  // Someone who left the call (or the call ending) takes their popover with them for good.
  const open = p.tiles.find((t) => t.id === openId && !t.isMe) ?? null;
  if (openId !== null && open === null) setOpenId(null);

  const layout = perchLayout(p.tiles.length, width);
  const vars = { "--perch-gap": `${layout.gap}px`, "--perch-pad": `${layout.pad}px` } as CSSProperties;
  const popVars = (count: number, index: number) => {
    const centre = slotCentre(width, layout.gap, count, index);
    return { "--pop-shift": `${popoverShift(centre, PERCH.popover, width)}px` } as CSSProperties;
  };

  return (
    <div ref={root} className="perch" style={vars}>
      {perchRows(p.tiles, layout).map((row, i) => (
        <ul key={i} className="perch-branch">
          {row.map((t, j) => (
            <li key={t.id} className="perch-slot" style={open?.id === t.id ? popVars(row.length, j) : undefined}>
              <Person
                tile={t}
                open={open?.id === t.id}
                canto={!p.windowHidden}
                strip={p.strip}
                buttonRef={(el) => {
                  if (el) personRefs.current.set(t.id, el);
                  else personRefs.current.delete(t.id);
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
                      ? { initialPct: p.getShareVolume(t.id), onChange: (pct) => p.onShareVolume(t.id, pct) }
                      : undefined
                  }
                  onClose={close}
                />
              )}
            </li>
          ))}
        </ul>
      ))}
    </div>
  );
}

function Person({
  tile,
  open,
  canto,
  strip,
  buttonRef,
  onClick,
}: {
  tile: Tile;
  open: boolean;
  canto: boolean;
  strip: boolean;
  buttonRef(el: HTMLButtonElement | null): void;
  onClick(): void;
}) {
  const marks = statusMarks(tile);
  const badge = marks.icons.at(-1)?.name;
  const status = marks.text ?? (tile.isMe ? copy.shell.you : tile.speaking ? copy.shell.speaking : null);
  const body = (
    <>
      <span className="perch-av">
        {tile.speaking && canto && (
          <>
            <i className="canto-ring" aria-hidden="true" />
            <i className="canto-ring" aria-hidden="true" />
          </>
        )}
        <Avatar id={tile.id} name={tile.name} size="xl" speaking={tile.speaking} photo={tile.photo} />
        {badge && (
          <span className="perch-badge">
            <Icon name={badge} size={15} />
          </span>
        )}
      </span>
      <span className="nm">{tile.name}</span>
      <span className="st">{status}</span>
      {/* The strip keeps only the badge, which is aria-hidden. */}
      {strip && marks.text && <span className="sr-only">{marks.text}</span>}
      {tile.sharing && (
        <span className="live-mark">
          <Icon name="screen" size={13} />
          {copy.share.live}
        </span>
      )}
    </>
  );
  // You don't hear yourself: your own place has no volume.
  if (tile.isMe) return <div className="perch-person">{body}</div>;
  return (
    <button
      ref={buttonRef}
      type="button"
      className={`perch-person${open ? " open" : ""}`}
      aria-expanded={open}
      aria-haspopup="dialog"
      title={copy.stage.volumeOf(tile.name)}
      onClick={onClick}
    >
      {body}
    </button>
  );
}
