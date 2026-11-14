// The person menu (spec "The menu (app)"): what it shows, how it opens and where it sits. Pure.
import type { User } from "@api/index";
import { canModerate } from "../voice/moderation";

export type PersonMenuInput = {
  me: User;
  person: User;
  inVoice: boolean;
  sharingWithAudio: boolean;
  chatOnScreen: boolean;
  /** The voice rooms other than the person's own. */
  otherVoiceRooms: { id: number; name: string }[];
  /** This open menu has shown the moderation group: the server boxes stay (a mis-unchecked box can be re-checked). */
  moderationShown?: boolean;
};

export type PersonMenuModel = {
  mention: boolean;
  local: boolean;
  shareVolume: boolean;
  moderation: null | {
    move: { id: number; name: string }[] | null;
    serverMute: { checked: boolean; disabled: boolean };
    serverDeafen: { checked: boolean };
    disconnect: boolean;
  };
};

/**
 * The menu's groups. Moderation shows for a person in a voice room or one who carries a server flag (so a muted person
 * who left can still be unmuted), and for as long as the open menu has shown it; "Mover para" and "Desconectar" only
 * in a voice room, and never on my own menu.
 */
export function personMenu(i: PersonMenuInput): PersonMenuModel {
  const self = i.person.id === i.me.id;
  const flagged = i.person.server_muted || i.person.server_deafened;
  const inVoice = i.inVoice && !self;
  return {
    mention: i.chatOnScreen,
    local: !self,
    shareVolume: !self && i.sharingWithAudio,
    moderation:
      canModerate(i.me) && (i.inVoice || flagged || i.moderationShown === true)
        ? {
            move: inVoice ? i.otherVoiceRooms : null,
            serverMute: { checked: flagged, disabled: i.person.server_deafened },
            serverDeafen: { checked: i.person.server_deafened },
            disconnect: inVoice,
          }
        : null,
  };
}

/**
 * After a render of an open popover: the focus fell to the body (the focused control was removed, for example the
 * moderation group or a slider vanished), so it goes back into the popover and Tab stays inside.
 */
export function needsRefocus(a: { active: Element | null; body: Element | null; root: Element | null }): boolean {
  return a.root !== null && (a.active === null || a.active === a.body);
}

/** Where the menu was asked for: the person's element, and the pointer for a right-click. */
export type PersonAnchor = { el: HTMLElement; point: { x: number; y: number } | null };
export type OpenPerson = (id: number, anchor: PersonAnchor) => void;

/** The keyboard's context-menu requests: the context-menu key and Shift+F10. */
export function opensPersonMenu(e: { key: string; shiftKey: boolean }): boolean {
  return e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey);
}

/**
 * The handlers of a person's button (channel list, perch, people column): a click, a right-click (the browser's menu
 * stays away) and the context-menu keys open the person's menu.
 */
export function personTrigger(id: number, onOpen: OpenPerson) {
  return {
    onClick: (e: { currentTarget: HTMLElement }) => onOpen(id, { el: e.currentTarget, point: null }),
    onContextMenu: (e: {
      currentTarget: HTMLElement;
      clientX: number;
      clientY: number;
      button: number;
      preventDefault(): void;
    }) => {
      e.preventDefault();
      // Only a right-click (button 2) opens at the pointer. Chromium gives a keyboard contextmenu button 0 and the
      // focused element's position, so it opens on the element, like the keys below.
      onOpen(id, { el: e.currentTarget, point: e.button === 2 ? { x: e.clientX, y: e.clientY } : null });
    },
    onKeyDown: (e: { key: string; shiftKey: boolean; currentTarget: HTMLElement; preventDefault(): void }) => {
      if (!opensPersonMenu(e)) return;
      e.preventDefault();
      onOpen(id, { el: e.currentTarget, point: null });
    },
  };
}

/** The lists a person menu opens from: the channel list, the perch, the people column. */
export type PersonList = "side" | "perch" | "people";

/**
 * Where a person's button is in the list that opened their menu: the list may re-create it (the perch re-rows on a
 * join, the people column moves a person between Online and Offline), and the menu follows the new one.
 */
export function openerSelector(from: PersonList, id: number): string {
  const list = from === "side" ? ".side" : from === "perch" ? ".perch" : ".people-col";
  return `${list} [data-person="${id}"]`;
}

export type Rect = { left: number; top: number; right: number; bottom: number };

/**
 * The popover's top-left corner in the window: under its anchor and centred on it, else above it; at the pointer for
 * a right-click (flipped up near the bottom). Always `margin` inside the window's sides and bottom and never above
 * `top` (the title strip) plus the margin.
 */
export function placePopover(a: {
  anchor: Rect;
  point: { x: number; y: number } | null;
  size: { w: number; h: number };
  viewport: { w: number; h: number };
  top: number;
  margin?: number;
  gap?: number;
}): { x: number; y: number } {
  const m = a.margin ?? 8;
  const gap = a.gap ?? 6;
  const { w, h } = a.size;
  const minY = a.top + m;
  const maxY = a.viewport.h - m - h;
  const fits = (y: number) => y >= minY && y <= maxY;
  let x: number;
  let y: number;
  if (a.point) {
    x = a.point.x;
    y = fits(a.point.y) ? a.point.y : a.point.y - h;
  } else {
    x = (a.anchor.left + a.anchor.right) / 2 - w / 2;
    const below = a.anchor.bottom + gap;
    const above = a.anchor.top - gap - h;
    y = fits(below) ? below : above;
  }
  if (!fits(y)) y = Math.max(minY, Math.min(y, maxY));
  x = Math.max(m, Math.min(x, a.viewport.w - m - w));
  return { x: Math.round(x), y: Math.round(y) };
}
