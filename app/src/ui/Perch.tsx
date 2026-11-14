import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { copy } from "../copy";
import { Avatar } from "./Avatar";
import { Icon } from "./icons";
import { perchLayout, perchRows } from "./perch-model";
import { personTrigger, type OpenPerson } from "./person-menu-model";
import { statusMarks, type Tile } from "./shell-model";

export type PerchProps = {
  tiles: Tile[];
  /** The person whose menu this perch opened (their tile shows it open); null when none. */
  openPersonId: number | null;
  /** A click, a right-click or the context-menu keys on a tile (mine too) open that person's menu. */
  onOpenPerson: OpenPerson;
  /** Minimized or in the tray: no canto (WebView2 would keep drawing frames nobody sees). */
  windowHidden: boolean;
  /** The one-line strip under a watched share, where the status line is not displayed. */
  strip: boolean;
};

/** The people of the call on one or more branches; a tile opens that person's menu. */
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

  const layout = perchLayout(p.tiles.length, width);
  const vars = { "--perch-gap": `${layout.gap}px`, "--perch-pad": `${layout.pad}px` } as CSSProperties;

  return (
    <div ref={root} className="perch" style={vars}>
      {perchRows(p.tiles, layout).map((row, i) => (
        <ul key={i} className="perch-branch">
          {row.map((t) => (
            <li key={t.id} className="perch-slot">
              <Person
                tile={t}
                open={p.openPersonId === t.id}
                canto={!p.windowHidden}
                strip={p.strip}
                onOpenPerson={p.onOpenPerson}
              />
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
  onOpenPerson,
}: {
  tile: Tile;
  open: boolean;
  canto: boolean;
  strip: boolean;
  onOpenPerson: OpenPerson;
}) {
  const marks = statusMarks(tile);
  const badge = marks.icons.at(-1);
  const status = marks.text ?? (tile.isMe ? copy.shell.you : tile.speaking ? copy.shell.speaking : null);
  return (
    <button
      type="button"
      className={`perch-person${open ? " open" : ""}`}
      data-person={tile.id}
      aria-expanded={open}
      aria-haspopup="dialog"
      {...personTrigger(tile.id, onOpenPerson)}
    >
      <span className="perch-av">
        {tile.speaking && canto && (
          <>
            <i className="canto-ring" aria-hidden="true" />
            <i className="canto-ring" aria-hidden="true" />
          </>
        )}
        <Avatar id={tile.id} name={tile.name} size="xl" speaking={tile.speaking} photo={tile.photo} />
        {/* Aria-hidden icon (.st or the strip's sr-only text says it); a server mark is red and titled. */}
        {badge && (
          <span
            className={badge.server ? "perch-badge server" : "perch-badge"}
            title={badge.server ? (badge.name === "micOff" ? copy.moderation.serverMuted : copy.moderation.serverDeafened) : undefined}
          >
            <Icon name={badge.name} size={15} />
          </span>
        )}
        {/* Grey, on the avatar's other side: I muted this person's voice for myself. */}
        {tile.localMuted && (
          <span className="perch-badge local">
            <Icon name="bellOff" size={15} label={copy.personMenu.localMuted} />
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
    </button>
  );
}
