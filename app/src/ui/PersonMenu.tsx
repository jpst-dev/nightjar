import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { User } from "@api/index";
import { copy } from "../copy";
import { shownName } from "../state/people";
import { Icon } from "./icons";
import { trapTab, useEscapeLayer } from "./layers";
import { needsRefocus, placePopover, type PersonAnchor, type PersonMenuModel } from "./person-menu-model";

const FIRST_CONTROL = "button:not([disabled]), input:not([disabled])";

/** The strip's height (`--titlebar-h`): the popover never goes above it. */
function stripHeight(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--titlebar-h")) || 0;
}

/**
 * The root handlers of a person popover (the menu, the profile card).
 * - Tab stays inside: the popover closes on Escape and on a click outside, so the focus never sits outside an open one
 *   (like the app's dialogs, though it is not modal).
 * - No native context menu: the context-menu key opens ours on keydown, and Chromium then sends its `contextmenu`
 *   (on keyup) to the focused element, which is in here by then; WebView2's own menu would cover ours.
 */
export const popRootHandlers = {
  onKeyDown: (e: { currentTarget: HTMLElement; key: string; shiftKey: boolean; preventDefault(): void }) =>
    trapTab(e.currentTarget, e),
  onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
};

/**
 * A person popover's layer (the menu, the profile card): fixed in the window, so no scroll container clips it, placed
 * by `placePopover` when it opens, when its size or anchor changes, and on a resize or scroll. Escape and a click
 * outside close it (the opener's own click is its toggle); the focus moves into it. `onClose` must be stable.
 */
export function usePersonPop(ref: RefObject<HTMLElement | null>, anchor: PersonAnchor, onClose: () => void): void {
  useEscapeLayer(onClose);
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  // A person who leaves the list takes the element with them (Shell then re-anchors or closes the popover).
  const place = useCallback(() => {
    const el = ref.current;
    const a = anchorRef.current;
    if (!el || !a.el.isConnected) return;
    const { x, y } = placePopover({
      anchor: a.el.getBoundingClientRect(),
      point: a.point,
      size: { w: el.offsetWidth, h: el.offsetHeight },
      viewport: { w: window.innerWidth, h: window.innerHeight },
      top: stripHeight(),
    });
    el.style.setProperty("--pp-x", `${x}px`);
    el.style.setProperty("--pp-y", `${y}px`);
  }, [ref]);
  // Not on every render: Shell redraws often (speaking rings); only the popover's own size or a new anchor moves it.
  useLayoutEffect(() => {
    const el = ref.current;
    place();
    if (!el) return;
    const observer = new ResizeObserver(() => place());
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, place]);
  useLayoutEffect(place, [place, anchor.el, anchor.point]);
  useEffect(() => {
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [place]);
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchorRef.current.el.contains(t)) return;
      onClose();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [ref, onClose]);
  const focusInside = useCallback(() => {
    const el = ref.current;
    (el?.querySelector<HTMLElement>(FIRST_CONTROL) ?? el)?.focus();
  }, [ref]);
  useEffect(focusInside, [focusInside]);
  // After every render: a focused control that disappeared (the person left the call, a share stopped) leaves the
  // focus on the body while the popover stays open; it goes back in.
  useEffect(() => {
    if (needsRefocus({ active: document.activeElement, body: document.body, root: ref.current })) focusInside();
  });
}

export type PersonMenuProps = {
  model: PersonMenuModel;
  person: User;
  anchor: PersonAnchor;
  /** The voice and share-audio volumes (0–200 %) as stored when the menu opens; the sliders then keep their own. */
  volume: number;
  shareVolume: number;
  localMuted: boolean;
  onVolume(pct: number): void;
  onShareVolume(pct: number): void;
  onLocalMute(on: boolean): void;
  onProfile(): void;
  onMention(): void;
  onMove(channelId: number): void;
  /** The new value; the box follows the server's `user_updated`, not this call. */
  onServerMute(on: boolean): void;
  onServerDeafen(on: boolean): void;
  onDisconnect(): void;
  onClose(): void;
};

/**
 * A person's menu (spec "The menu (app)"): a popover with its own controls, labelled by the person's name. Groups, each
 * only when the model has it: the name, "Perfil", "Mencionar"; the volumes and "Silenciar para mim"; the moderation.
 */
export function PersonMenu(p: PersonMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  usePersonPop(ref, p.anchor, p.onClose);
  const nameId = useId();
  const [moveOpen, setMoveOpen] = useState(false);
  // The sliders write through (storage and the call) without a Shell redraw per step, as the old popover did.
  const [voice, setVoice] = useState(p.volume);
  const [share, setShare] = useState(p.shareVolume);
  return (
    <PersonMenuView
      {...p}
      rootRef={ref}
      nameId={nameId}
      volume={voice}
      shareVolume={share}
      onVolume={(pct) => {
        setVoice(pct);
        p.onVolume(pct);
      }}
      onShareVolume={(pct) => {
        setShare(pct);
        p.onShareVolume(pct);
      }}
      moveOpen={moveOpen}
      onToggleMove={() => setMoveOpen((o) => !o)}
    />
  );
}

function slider(id: string, label: string, pct: number, onChange: (pct: number) => void) {
  return (
    <div className="row">
      <label htmlFor={id}>{label}</label>
      <output htmlFor={id}>{copy.volume.pct(pct)}</output>
      <input
        id={id}
        type="range"
        min={0}
        max={200}
        step={1}
        value={pct}
        aria-valuetext={copy.volume.pct(pct)}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
      <div className="scale" aria-hidden="true">
        {copy.volume.scale.map((s) => (
          <span key={s}>{s}</span>
        ))}
      </div>
    </div>
  );
}

/** The menu itself, without its layer's hooks (the tests read its handlers). */
export function PersonMenuView(
  p: PersonMenuProps & {
    nameId: string;
    moveOpen: boolean;
    onToggleMove(): void;
    rootRef?: RefObject<HTMLDivElement | null>;
  },
) {
  const t = copy.personMenu;
  const mod = p.model.moderation;
  const roomsId = `${p.nameId}-rooms`;
  return (
    <div
      ref={p.rootRef}
      className="person-pop"
      role="dialog"
      aria-labelledby={p.nameId}
      tabIndex={-1}
      {...popRootHandlers}
    >
      <div className="pm-group">
        <h3 id={p.nameId} className="pm-name">
          {shownName(p.person)}
        </h3>
        <button type="button" className="pm-item" onClick={p.onProfile}>
          <Icon name="user" size={16} />
          {t.profile}
        </button>
        {p.model.mention && (
          <button type="button" className="pm-item" onClick={p.onMention}>
            <Icon name="at" size={16} />
            {t.mention}
          </button>
        )}
      </div>
      {p.model.local && (
        <div className="pm-group">
          {slider(`${p.nameId}-voice`, t.voiceVolume, p.volume, p.onVolume)}
          {p.model.shareVolume && slider(`${p.nameId}-share`, t.shareVolume, p.shareVolume, p.onShareVolume)}
          <label className="check-row pm-check">
            <input type="checkbox" checked={p.localMuted} onChange={(e) => p.onLocalMute(e.currentTarget.checked)} />
            <span>{t.localMute}</span>
          </label>
          <p className="hint">{copy.volume.hint}</p>
        </div>
      )}
      {mod && (
        <div className="pm-group">
          {mod.move !== null && mod.move.length > 0 && (
            <>
              <button
                type="button"
                className="pm-item pm-move"
                aria-expanded={p.moveOpen}
                aria-controls={p.moveOpen ? roomsId : undefined}
                onClick={p.onToggleMove}
              >
                <Icon name="swap" size={16} />
                {t.moveTo}
                <span className="pm-chev">
                  <Icon name="chev" size={14} />
                </span>
              </button>
              {p.moveOpen && (
                <ul id={roomsId} className="pm-rooms">
                  {mod.move.map((room) => (
                    <li key={room.id}>
                      <button type="button" className="pm-item" onClick={() => p.onMove(room.id)}>
                        <Icon name="speaker" size={16} />
                        {room.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <label className="check-row pm-check danger">
            <input
              type="checkbox"
              checked={mod.serverMute.checked}
              disabled={mod.serverMute.disabled}
              onChange={(e) => p.onServerMute(e.currentTarget.checked)}
            />
            <span>{t.serverMute}</span>
          </label>
          <label className="check-row pm-check danger">
            <input
              type="checkbox"
              checked={mod.serverDeafen.checked}
              onChange={(e) => p.onServerDeafen(e.currentTarget.checked)}
            />
            <span>{t.serverDeafen}</span>
          </label>
          {mod.disconnect && (
            <button type="button" className="pm-item danger" onClick={p.onDisconnect}>
              <Icon name="leave" size={16} />
              {t.disconnect}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
