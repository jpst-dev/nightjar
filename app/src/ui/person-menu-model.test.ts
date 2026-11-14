import { describe, expect, it } from "vitest";
import type { User } from "@api/index";
import {
  needsRefocus,
  openerSelector,
  opensPersonMenu,
  personMenu,
  personTrigger,
  placePopover,
  type PersonAnchor,
  type PersonMenuInput,
} from "./person-menu-model";

const user = (id: number, over: Partial<User> = {}): User => ({
  id,
  username: `u${id}`,
  is_admin: false,
  server_muted: false,
  server_deafened: false,
  disabled: false,
  display_name: null,
  avatar: null,
  ...over,
});
const member = user(1);
const admin = user(9, { is_admin: true });
const rooms = [
  { id: 20, name: "Jogos" },
  { id: 30, name: "Música" },
];
const input = (over: Partial<PersonMenuInput>): PersonMenuInput => ({
  me: member,
  person: user(2),
  inVoice: true,
  sharingWithAudio: false,
  chatOnScreen: false,
  otherVoiceRooms: rooms,
  ...over,
});

describe("personMenu", () => {
  it("keeps the server boxes while the menu that showed them stays open (flags cleared, not in voice)", () => {
    const m = personMenu(input({ me: admin, person: user(2), inVoice: false, moderationShown: true }));
    expect(m.moderation).toEqual({
      move: null,
      serverMute: { checked: false, disabled: false },
      serverDeafen: { checked: false },
      disconnect: false,
    });
  });

  it("a fresh open with no flags and not in voice has no moderation", () => {
    expect(personMenu(input({ me: admin, person: user(2), inVoice: false })).moderation).toBeNull();
    expect(personMenu(input({ me: admin, person: user(2), inVoice: false, moderationShown: false })).moderation).toBeNull();
  });

  it("the sticky boxes never give moderation to a member", () => {
    expect(personMenu(input({ inVoice: false, moderationShown: true })).moderation).toBeNull();
  });

  it("member opening another member in voice: no moderation, local controls", () => {
    const m = personMenu(input({}));
    expect(m.moderation).toBeNull();
    expect(m.local).toBe(true);
    expect(m.shareVolume).toBe(false);
  });

  it("admin opening a member in voice: every moderation item, move lists the other rooms", () => {
    const m = personMenu(input({ me: admin }));
    expect(m.moderation).toEqual({
      move: rooms,
      serverMute: { checked: false, disabled: false },
      serverDeafen: { checked: false },
      disconnect: true,
    });
  });

  it("admin opening a server-muted member not in voice: the boxes, no move, no disconnect", () => {
    const m = personMenu(input({ me: admin, person: user(2, { server_muted: true }), inVoice: false }));
    expect(m.moderation?.serverMute.checked).toBe(true);
    expect(m.moderation?.move).toBeNull();
    expect(m.moderation?.disconnect).toBe(false);
  });

  it("admin opening a member out of voice with no flag: no moderation", () => {
    expect(personMenu(input({ me: admin, inVoice: false })).moderation).toBeNull();
  });

  it("own menu shows server boxes to an admin who carries a block", () => {
    const me = user(9, { is_admin: true, server_muted: true });
    const m = personMenu(input({ me, person: me, inVoice: false }));
    expect(m.moderation?.serverMute.checked).toBe(true);
    expect(m.local).toBe(false);
    expect(m.shareVolume).toBe(false);
  });

  it("own menu in voice: the boxes only, never move or disconnect", () => {
    const m = personMenu(input({ me: admin, person: admin, inVoice: true }));
    expect(m.moderation?.move).toBeNull();
    expect(m.moderation?.disconnect).toBe(false);
  });

  it("own menu for a member: no local controls, no moderation", () => {
    const m = personMenu(input({ person: member, sharingWithAudio: true }));
    expect(m.local).toBe(false);
    expect(m.shareVolume).toBe(false);
    expect(m.moderation).toBeNull();
  });

  it("a deafened person's server mute is checked and disabled", () => {
    const m = personMenu(input({ me: admin, person: user(2, { server_deafened: true }) }));
    expect(m.moderation?.serverMute).toEqual({ checked: true, disabled: true });
    expect(m.moderation?.serverDeafen).toEqual({ checked: true });
  });

  it("share volume only for someone sharing with audio", () => {
    expect(personMenu(input({ sharingWithAudio: true })).shareVolume).toBe(true);
  });

  it("mention follows chatOnScreen", () => {
    expect(personMenu(input({ chatOnScreen: true })).mention).toBe(true);
    expect(personMenu(input({ chatOnScreen: false })).mention).toBe(false);
  });
});

describe("opensPersonMenu", () => {
  it("the context-menu key and Shift+F10 open it", () => {
    expect(opensPersonMenu({ key: "ContextMenu", shiftKey: false })).toBe(true);
    expect(opensPersonMenu({ key: "F10", shiftKey: true })).toBe(true);
  });

  it("F10 alone and other keys do not", () => {
    expect(opensPersonMenu({ key: "F10", shiftKey: false })).toBe(false);
    expect(opensPersonMenu({ key: "Enter", shiftKey: false })).toBe(false);
    expect(opensPersonMenu({ key: "a", shiftKey: true })).toBe(false);
  });
});

describe("personTrigger", () => {
  const el = { tag: "button" } as unknown as HTMLElement;
  const record = () => {
    const calls: [number, PersonAnchor][] = [];
    return { calls, t: personTrigger(5, (id, anchor) => calls.push([id, anchor])) };
  };

  it("a click opens it on the element", () => {
    const { calls, t } = record();
    t.onClick({ currentTarget: el });
    expect(calls).toEqual([[5, { el, point: null }]]);
  });

  it("a right-click opens it at the pointer and keeps the browser's menu away", () => {
    const { calls, t } = record();
    let prevented = 0;
    t.onContextMenu({ currentTarget: el, clientX: 40, clientY: 70, button: 2, preventDefault: () => prevented++ });
    expect(prevented).toBe(1);
    expect(calls).toEqual([[5, { el, point: { x: 40, y: 70 } }]]);
  });

  it("a contextmenu from the keyboard opens it on the element, wherever Chromium puts its coordinates", () => {
    // Chromium gives a keyboard contextmenu button 0 and the focused element's position, never the pointer's.
    const { calls, t } = record();
    let prevented = 0;
    t.onContextMenu({ currentTarget: el, clientX: 120, clientY: 300, button: 0, preventDefault: () => prevented++ });
    expect(prevented).toBe(1);
    expect(calls).toEqual([[5, { el, point: null }]]);
  });

  it("Shift+F10 opens it on the element; another key does nothing", () => {
    const { calls, t } = record();
    let prevented = 0;
    t.onKeyDown({ key: "F10", shiftKey: true, currentTarget: el, preventDefault: () => prevented++ });
    t.onKeyDown({ key: "x", shiftKey: false, currentTarget: el, preventDefault: () => prevented++ });
    expect(prevented).toBe(1);
    expect(calls).toEqual([[5, { el, point: null }]]);
  });
});

describe("openerSelector", () => {
  it("finds the person again in the list that opened the menu, and only there", () => {
    expect(openerSelector("side", 4)).toBe('.side [data-person="4"]');
    expect(openerSelector("perch", 4)).toBe('.perch [data-person="4"]');
    expect(openerSelector("people", 4)).toBe('.people-col [data-person="4"]');
  });
});

describe("placePopover", () => {
  const viewport = { w: 1000, h: 700 };
  const size = { w: 260, h: 300 };
  const rect = (left: number, top: number, w: number, h: number) => ({ left, top, right: left + w, bottom: top + h });

  it("below the anchor, centred on it", () => {
    expect(placePopover({ anchor: rect(400, 100, 100, 40), point: null, size, viewport, top: 40 })).toEqual({
      x: 320,
      y: 146,
    });
  });

  it("above the anchor when there is no room below", () => {
    expect(placePopover({ anchor: rect(400, 500, 100, 40), point: null, size, viewport, top: 40 })).toEqual({
      x: 320,
      y: 194,
    });
  });

  it("kept inside the window's sides", () => {
    expect(placePopover({ anchor: rect(0, 100, 60, 30), point: null, size, viewport, top: 40 }).x).toBe(8);
    expect(placePopover({ anchor: rect(960, 100, 40, 30), point: null, size, viewport, top: 40 }).x).toBe(732);
  });

  it("never above the title strip, even when it fits nowhere", () => {
    const tall = { w: 260, h: 680 };
    expect(placePopover({ anchor: rect(400, 300, 100, 40), point: null, size: tall, viewport, top: 40 }).y).toBe(48);
  });

  it("at the pointer for a right-click, flipped up near the bottom", () => {
    expect(placePopover({ anchor: rect(0, 0, 10, 10), point: { x: 300, y: 200 }, size, viewport, top: 40 })).toEqual({
      x: 300,
      y: 200,
    });
    expect(placePopover({ anchor: rect(0, 0, 10, 10), point: { x: 300, y: 600 }, size, viewport, top: 40 })).toEqual({
      x: 300,
      y: 300,
    });
  });
});

describe("needsRefocus", () => {
  const body = { tag: "body" } as unknown as Element;
  const root = { tag: "root" } as unknown as Element;
  const inside = { tag: "button" } as unknown as Element;

  it("pulls the focus back when it fell to the body (a focused control was removed)", () => {
    expect(needsRefocus({ active: body, body, root })).toBe(true);
    expect(needsRefocus({ active: null, body, root })).toBe(true);
  });

  it("leaves a focus that is somewhere, or a popover that is not there", () => {
    expect(needsRefocus({ active: inside, body, root })).toBe(false);
    expect(needsRefocus({ active: body, body, root: null })).toBe(false);
  });
});
