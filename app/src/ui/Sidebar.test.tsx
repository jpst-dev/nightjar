import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SidebarChannel, SidebarTextChannel } from "./shell-model";
import { MenuButton } from "./Menu";
import { copy } from "../copy";
import type { CallRowProps } from "./CallRow";
import { MicButton, Sidebar, TextChannelRow, type SidebarProps } from "./Sidebar";

// The drawings, as icons.tsx has them: the crossed bell (muted) and the ⋯ (the row menu).
const BELL_OFF_PATH = '<path d="M8.5 5.2A6 6 0 0 1 18 10v4l1.5 2.5M6 9.5V14l-1.5 2.5h10M10 20h4M3 3l18 18"></path>';
const MORE_SVG =
  '<circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle>';

const room: SidebarChannel = { id: 1, name: "Geral", here: false, people: [], mentions: 0, muted: false, unread: false };
const tx = (over: Partial<SidebarTextChannel> & { id: number }): SidebarTextChannel => ({
  name: `canal-${over.id}`,
  open: false,
  unread: false,
  mentions: 0,
  muted: false,
  ...over,
});

const props = (over: Partial<SidebarProps> = {}): SidebarProps => ({
  channels: [room],
  textChannels: [],
  server: { name: null, icon: null },
  me: { id: 7, name: "jp", photo: null, isAdmin: false, status: null, chosen: "online" },
  location: { text: "Fora de chamada", inCall: false },
  audio: { micMuted: false, deafened: false, mutedBeforeDeafen: false },
  openChatId: null,
  onJoin: () => {},
  onOpenChat: () => {},
  onToggleMute: () => {},
  onToggleDeafen: () => {},
  onOpenSettings: () => {},
  onOpenAdmin: () => {},
  onSetMute: () => {},
  onSetStatus: () => {},
  onEditProfile: () => {},
  call: null,
  openPersonId: null,
  onOpenPerson: () => {},
  ...over,
});

const html = (over: Partial<SidebarProps> = {}) => renderToStaticMarkup(<Sidebar {...props(over)} />);

/** The opening tag of the text row button for `id`. */
const rowTag = (h: string, id: number) => new RegExp(`<button[^>]*data-text-channel="${id}"[^>]*>`).exec(h)?.[0];
/** The whole text row button for `id`. */
const row = (h: string, id: number) =>
  new RegExp(`<button[^>]*data-text-channel="${id}"[^>]*>.*?</button>`).exec(h)?.[0];

type Node = { type?: unknown; props?: { children?: unknown } } | null | undefined | string | number | boolean;

/** Every element of `type` in a returned element tree (no rendering: function components are not called). */
function findAll(node: unknown, type: unknown): { props: unknown }[] {
  if (Array.isArray(node)) return node.flatMap((n) => findAll(n, type));
  if (node === null || typeof node !== "object") return [];
  const el = node as Exclude<Node, string | number | boolean | null | undefined>;
  const here = el.type === type ? [el as { props: unknown }] : [];
  return [...here, ...findAll(el.props?.children, type)];
}

describe("Sidebar", () => {
  it("no_text_label_without_text_channels", () => {
    const h = html();
    expect(h).not.toContain("Canais de texto");
    expect(h).not.toContain("data-text-channel");
    expect(h).toContain("Canais de voz");
  });

  it("text_channels_above_rooms", () => {
    const h = html({ textChannels: [tx({ id: 9, name: "avisos" }), tx({ id: 4, name: "memes" })] });
    const label = h.indexOf('<h3 class="side-label">Canais de texto</h3>');
    const rooms = h.indexOf('<h3 class="side-label">Canais de voz</h3>');
    expect(label).toBeGreaterThan(-1);
    expect(rooms).toBeGreaterThan(label);
    // Both sections live in the same list.
    const nav = /<nav class="side-list">[\s\S]*<\/nav>/.exec(h)![0];
    expect(nav).toContain("Canais de texto");
    expect(nav).toContain("Canais de voz");
    // The given order, all between the two labels.
    const ids = [...h.matchAll(/data-text-channel="(\d+)"/g)].map((m) => [Number(m[1]), m.index!]);
    expect(ids.map(([id]) => id)).toEqual([9, 4]);
    for (const [, at] of ids) {
      expect(at).toBeGreaterThan(label);
      expect(at).toBeLessThan(rooms);
    }
    expect(row(h, 9)).toContain('<span class="name">avisos</span>');
    expect(row(h, 9)).toMatch(/^<button type="button" class="chan tx"/);
    expect(row(h, 9)).toContain("<svg");
  });

  it("text_row_marks_open_and_unread", () => {
    const h = html({
      textChannels: [tx({ id: 1, open: true }), tx({ id: 2, unread: true }), tx({ id: 3 })],
    });
    const open = rowTag(h, 1)!;
    expect(open).toContain('aria-current="true"');
    expect(/class="([^"]*)"/.exec(open)![1]!.split(" ")).toContain("here");

    const unread = row(h, 2)!;
    expect(/class="([^"]*)"/.exec(unread)![1]!.split(" ")).toContain("unread");
    expect(unread).toContain('class="dot"');
    expect(unread).toContain('<span class="sr-only">mensagens não lidas</span>');
    expect(unread).not.toContain("aria-current");

    const read = row(h, 3)!;
    const classes = /class="([^"]*)"/.exec(read)![1]!.split(" ");
    expect(classes).not.toContain("here");
    expect(classes).not.toContain("unread");
    expect(read).not.toContain("aria-current");
    expect(read).not.toContain('class="dot"');
    expect(read).not.toContain("mensagens não lidas");
  });

  it("text_row_click_opens_the_chat", () => {
    // Through Sidebar itself, so its wiring of the row (onOpenChat, never onJoin) is what is checked.
    const opened: number[] = [];
    const joined: number[] = [];
    const tree = Sidebar(
      props({
        textChannels: [tx({ id: 12 })],
        onOpenChat: (id) => opened.push(id),
        onJoin: (id) => joined.push(id),
      }),
    );
    const rows = findAll(tree, TextChannelRow);
    expect(rows).toHaveLength(1);
    const rowTree = TextChannelRow(rows[0]!.props as Parameters<typeof TextChannelRow>[0]);
    // The row's first button (the ⋯ menu after it is a MenuButton, not a plain button).
    const button = findAll(rowTree, "button")[0] as {
      props: { onClick: () => void; "data-text-channel": number };
    };
    expect(button.props["data-text-channel"]).toBe(12);
    button.props.onClick();
    expect(opened).toEqual([12]);
    expect(joined).toEqual([]);
  });

  it("text_row_count_replaces_the_dot", () => {
    const h = html({ textChannels: [tx({ id: 5, unread: true, mentions: 2 }), tx({ id: 6, unread: true, mentions: 150 })] });
    const r = row(h, 5)!;
    expect(r).toContain('<span class="mention-count"><span aria-hidden="true">2</span>');
    expect(r).toContain('<span class="sr-only">2 menções</span>');
    expect(r).not.toContain('class="dot"');
    expect(r).not.toContain("mensagens não lidas");
    // Above 99 the pill reads "99+"; the screen reader still hears the number.
    const big = row(h, 6)!;
    expect(big).toContain('<span aria-hidden="true">99+</span>');
    expect(big).toContain('<span class="sr-only">150 menções</span>');
    // One mention reads in the singular.
    expect(row(html({ textChannels: [tx({ id: 7, mentions: 1 })] }), 7)).toContain(
      '<span class="sr-only">1 menção</span>',
    );
  });

  it("muted_text_row", () => {
    const h = html({
      textChannels: [tx({ id: 3, name: "memes", muted: true, unread: true }), tx({ id: 4, muted: true })],
    });
    const r = row(h, 3)!;
    const classes = /class="([^"]*)"/.exec(r)![1]!.split(" ");
    expect(classes).toContain("muted");
    // The crossed bell, labelled for a screen reader, after the name; the dot while unread, never a count.
    expect(r).toContain('aria-label="silenciado"');
    expect(r).toContain(BELL_OFF_PATH);
    expect(r.indexOf(BELL_OFF_PATH)).toBeGreaterThan(r.indexOf('<span class="name">memes</span>'));
    expect(r).toContain('class="dot"');
    expect(r).not.toContain("mention-count");
    // Read and muted: the bell, no dot.
    const read = row(h, 4)!;
    expect(read).toContain(BELL_OFF_PATH);
    expect(read).not.toContain('class="dot"');
    // Not muted: no bell.
    expect(row(html({ textChannels: [tx({ id: 8 })] }), 8)).not.toContain("silenciado");
  });

  it("room_chat_button_shows_the_count", () => {
    const h = html({ channels: [{ ...room, mentions: 3 }, { ...room, id: 2, name: "Jogatina" }] });
    const chat = (id: number) =>
      new RegExp(`<button[^>]*data-room-chat="${id}"[^>]*>.*?</button>`).exec(h)?.[0] ?? "";
    const lit = chat(1);
    expect(/class="([^"]*)"/.exec(lit)![1]!.split(" ")).toContain("has-count");
    expect(lit).toContain('<span class="mention-count"><span aria-hidden="true">3</span>');
    // The button's name says it too (its aria-label replaces the content's text).
    expect(lit).toContain('aria-label="Abrir chat de Geral, 3 menções"');
    const plain = chat(2);
    expect(plain).not.toContain("has-count");
    expect(plain).not.toContain("mention-count");
    expect(plain).toContain('aria-label="Abrir chat de Jogatina"');
  });

  const roomChat = (h: string) => /<button[^>]*data-room-chat="1"[^>]*>.*?<\/button>/.exec(h)?.[0] ?? "";
  const roomBtn = (h: string) => /<button[^>]*data-room="1"[^>]*>.*?<\/button>/.exec(h)?.[0] ?? "";
  const classes = (tag: string) => /class="([^"]*)"/.exec(tag)![1]!.split(" ");

  it("room_chat_button_shows_the_dot", () => {
    const h = html({ channels: [{ ...room, unread: true }] });
    const chat = roomChat(h);
    expect(classes(chat)).toContain("has-dot");
    expect(chat).toContain('<i class="dot" aria-hidden="true"></i>');
    expect(chat).toContain('aria-label="Abrir chat de Geral, mensagens não lidas"');
    expect(chat).toContain('title="Abrir chat de Geral"');
    const button = roomBtn(h);
    expect(classes(button)).toContain("unread");
    expect(button).not.toContain("dot");
  });

  it("room_chat_count_replaces_the_dot", () => {
    const h = html({ channels: [{ ...room, unread: true, mentions: 3 }] });
    const chat = roomChat(h);
    expect(classes(chat)).toContain("has-count");
    expect(classes(chat)).not.toContain("has-dot");
    expect(chat).not.toContain('class="dot"');
    expect(chat).toContain('aria-label="Abrir chat de Geral, 3 menções"');
    expect(classes(roomBtn(h))).toContain("unread");
  });

  it("muted_room_keeps_a_dim_dot", () => {
    const h = html({ channels: [{ ...room, unread: true, muted: true }] });
    const chat = roomChat(h);
    expect(classes(chat)).toContain("has-dot");
    expect(classes(chat)).toContain("muted");
    const button = roomBtn(h);
    expect(classes(button)).not.toContain("unread");
    expect(button).toContain(BELL_OFF_PATH);
  });

  it("read_room_has_no_dot", () => {
    const h = html({ channels: [room] });
    const chat = roomChat(h);
    expect(chat).not.toContain("has-dot");
    expect(chat).not.toContain('class="dot"');
    expect(classes(roomBtn(h))).not.toContain("unread");
    expect(chat).toContain('aria-label="Abrir chat de Geral"');
  });

  it("muted_room_row_shows_the_bell", () => {
    const h = html({ channels: [{ ...room, muted: true }] });
    const roomButton = /<button[^>]*data-room="1"[^>]*>.*?<\/button>/.exec(h)![0];
    expect(roomButton).toContain(BELL_OFF_PATH);
    expect(roomButton).toContain('aria-label="silenciado"');
    expect(h).not.toContain("has-count");
  });

  it("row_menu_items", () => {
    const calls: [number, boolean][] = [];
    const onSetMute = (id: number, muted: boolean) => calls.push([id, muted]);
    const tree = Sidebar(
      props({
        channels: [{ ...room, id: 2, name: "Sala" }, { ...room, id: 3, name: "Quieta", muted: true }],
        textChannels: [tx({ id: 9, name: "geral" }), tx({ id: 10, name: "memes", muted: true })],
        onSetMute,
      }),
    );
    type Menu = { label: string; items: { id: string; label: string; icon: string }[]; onSelect(id: string): void };
    // Text rows: through TextChannelRow, as Sidebar wires it.
    const textMenus = findAll(tree, TextChannelRow).map(
      (r) => findAll(TextChannelRow(r.props as Parameters<typeof TextChannelRow>[0]), MenuButton)[0]!.props as Menu,
    );
    // Room rows: the menus in Sidebar's own tree.
    const roomMenus = findAll(tree, MenuButton).map((m) => m.props as Menu);
    expect(textMenus.map((m) => m.label)).toEqual(["Opções de geral", "Opções de memes"]);
    expect(roomMenus.map((m) => m.label)).toEqual(["Opções de Sala", "Opções de Quieta"]);
    for (const [menus, ids] of [
      [textMenus, [9, 10]],
      [roomMenus, [2, 3]],
    ] as const) {
      expect(menus[0]!.items.map((i) => [i.label, i.icon])).toEqual([["Silenciar", "bellOff"]]);
      expect(menus[1]!.items.map((i) => [i.label, i.icon])).toEqual([["Reativar", "bell"]]);
      calls.length = 0;
      menus[0]!.onSelect(menus[0]!.items[0]!.id);
      menus[1]!.onSelect(menus[1]!.items[0]!.id);
      expect(calls).toEqual([
        [ids[0], true],
        [ids[1], false],
      ]);
    }
  });

  it("row_menu_button_is_an_icon_with_its_label", () => {
    const h = html({ textChannels: [tx({ id: 9, name: "geral" })] });
    const more = /<button[^>]*data-row-menu="9"[^>]*>.*?<\/button>/.exec(h)?.[0] ?? "";
    expect(more).toContain('aria-label="Opções de geral"');
    expect(more).toContain('title="Opções de geral"');
    expect(more).toContain('aria-haspopup="menu"');
    // Only the ⋯: no text and no chevron.
    expect(more).toContain(MORE_SVG);
    expect(more).not.toContain("Opções de geral</");
    expect(more).not.toContain("M6 9l6 6 6-6");
    // After the row button, inside the row; the room's after its chat button.
    expect(h.indexOf('data-row-menu="9"')).toBeGreaterThan(h.indexOf('data-text-channel="9"'));
    expect(h.indexOf('data-row-menu="1"')).toBeGreaterThan(h.indexOf('data-room-chat="1"'));
    expect(h).toMatch(/<div class="chan-row"><button type="button" class="chan tx"[^>]*data-text-channel="9"/);
  });

  it("sidebar_is_labelled_channels", () => {
    expect(html()).toMatch(/^<aside class="side" aria-label="Canais">/);
  });

  describe("status menu", () => {
    type StatusMenu = {
      label: string;
      className: string;
      items: { id: string; label: string; hint?: string; checked?: boolean; mark?: unknown }[];
      onSelect(id: string): void;
    };
    const withStatus = (over: Partial<SidebarProps> = {}) =>
      props({ me: { id: 7, name: "jp", photo: null, isAdmin: false, status: "away", chosen: "away" }, ...over });
    const menuOf = (p: SidebarProps) =>
      findAll(Sidebar(p), MenuButton)
        .map((m) => m.props as StatusMenu)
        .find((m) => m.label === "Mudar status")!;

    it("name_opens_the_status_menu_with_four_items_and_the_current_one_checked", () => {
      const m = menuOf(withStatus());
      expect(m.label).toBe("Mudar status");
      expect(m.items.map((i) => [i.id, i.label, i.hint, i.checked])).toEqual([
        ["online", "Disponível", undefined, false],
        ["away", "Ausente", "entra sozinho após 10 min parado", true],
        ["dnd", "Não perturbe", "sem avisos do Windows", false],
        ["invisible", "Invisível", "aparece offline para os outros", false],
        ["profile", "Editar perfil", undefined, undefined],
      ]);
      expect(m.items.slice(0, 4).every((i) => i.mark !== undefined)).toBe(true);
      // The bar's avatar carries the mark.
      expect(html({ me: withStatus().me })).toMatch(/<i class="st st-away"><\/i>/);
    });

    it("checked_follows_the_chosen_status_not_the_shown_one", () => {
      // Automatic away: shown "away", chosen "online".
      const m = menuOf(withStatus({ me: { id: 7, name: "jp", photo: null, isAdmin: false, status: "away", chosen: "online" } }));
      expect(m.items.filter((i) => i.checked).map((i) => i.id)).toEqual(["online"]);
    });

    it("editar_perfil_opens_the_profile_and_sets_no_status", () => {
      const calls: string[] = [];
      const m = menuOf(withStatus({ onSetStatus: (s) => calls.push(s), onEditProfile: () => calls.push("edit") }));
      m.onSelect("profile");
      expect(calls).toEqual(["edit"]);
    });

    it("choosing_an_item_calls_onSetStatus", () => {
      const chosen: string[] = [];
      const m = menuOf(withStatus({ onSetStatus: (s) => chosen.push(s) }));
      m.onSelect("dnd");
      m.onSelect("invisible");
      expect(chosen).toEqual(["dnd", "invisible"]);
    });

    it("old_server_keeps_the_plain_bar", () => {
      const h = html();
      expect(h).not.toContain("Mudar status");
      expect(h).not.toContain('class="st ');
      expect(h).toContain("<b>jp</b>");
    });

    it("out_of_a_call_the_second_line_shows_the_state", () => {
      const h = html({ me: withStatus().me, location: { text: "Ausente", inCall: false } });
      expect(h).toContain("<span>Ausente</span>");
    });
  });
});

describe("Sidebar head", () => {
  it("sidebar shows the server name and icon", () => {
    const h = html({ server: { name: "Os Amigos", icon: "http://x/files/i.webp" } });
    expect(h).toContain("<h2>Os Amigos</h2>");
    expect(h).toContain('<img class="side-icon" alt="" src="http://x/files/i.webp"/>');
    expect(h).not.toContain("Nightjar");
  });

  it("sidebar falls back to Nightjar and the logo", () => {
    const h = html({ server: { name: null, icon: null } });
    expect(h).toContain("<h2>Nightjar</h2>");
    expect(h).not.toContain("side-icon");
    expect(h).toContain("<svg");
  });
});

describe("call row", () => {
  const CALL: CallRowProps = {
    status: { text: "Conectado", full: "Conectado ao servidor", tone: "ok" },
    announce: false,
    room: "Sala principal",
    share: { kind: "start", disabled: false, label: "Compartilhar" },
    noiseMode: "standard",
    onBackToCall: () => {},
    onShareAction: () => {},
    onNoiseMode: () => {},
    onLeave: () => {},
  };

  it("no_call_row_out_of_a_call", () => {
    const h = html();
    expect(h).not.toContain("call-row");
    expect(h).not.toContain("with-call");
  });

  it("call_row_sits_first_in_my_bar", () => {
    const h = html({ call: CALL });
    expect(h).toContain('class="me-bar with-call"');
    const at = (s: string) => {
      const i = h.indexOf(s, h.indexOf("me-bar with-call"));
      expect(i, s).toBeGreaterThan(-1);
      return i;
    };
    const order = [
      at("call-row"),
      at('title="Conectado ao servidor"'),
      at(">Conectado<"),
      at(`aria-label="${copy.shell.callRow.backToCall}: Sala principal"`),
      at("Sala principal"),
      at('aria-label="Compartilhar"'),
      at(`aria-label="${copy.voiceSettings.noise}: Padrão"`),
      at(`aria-label="${copy.stage.dock.leaveLabel}"`),
      at('class="avatar'),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("announces_only_when_asked", () => {
    const bar = (announce: boolean) => html({ call: { ...CALL, announce } }).slice(html().indexOf("me-bar"));
    expect(bar(false)).not.toContain('role="status"');
    expect(bar(true)).toContain('role="status"');
  });

  it("live_share_is_the_share_menu", () => {
    const h = html({ call: { ...CALL, share: { kind: "live" } } });
    const tag = new RegExp(`<button[^>]*aria-label="${copy.stage.dock.sharing}"[^>]*>`).exec(h)?.[0];
    expect(tag).toContain('aria-haspopup="menu"');
    expect(tag).toMatch(/class="[^"]*\blive\b/);
  });
});

describe("Sidebar server marks and locked buttons", () => {
  const person = (over: Partial<SidebarChannel["people"][number]>) => ({
    id: 2,
    name: "ana",
    photo: null,
    screenSharing: false,
    speaking: false,
    micMuted: false,
    deafened: false,
    serverMuted: false,
    serverDeafened: false,
    localMuted: false,
    ...over,
  });
  const withPeople = (p: SidebarChannel["people"]) => html({ channels: [{ ...room, people: p }] });

  it("marks a server-muted person with a red mic and the server label", () => {
    const h = withPeople([person({ serverMuted: true })]);
    expect(h).toContain('<span class="icon-off server">');
    expect(h).toContain(`aria-label="${copy.moderation.serverMuted}"`);
  });

  it("marks a server-deafened person with a red headphone and the server label", () => {
    const h = withPeople([person({ serverDeafened: true })]);
    expect(h).toContain('<span class="icon-off server">');
    expect(h).toContain(`aria-label="${copy.moderation.serverDeafened}"`);
  });

  it("keeps the ordinary label for an ordinary mute", () => {
    const h = withPeople([person({ micMuted: true })]);
    expect(h).toContain('<span class="icon-off">');
    expect(h).not.toContain(copy.moderation.serverMuted);
  });

  it("a locked mic button stays focusable, aria-disabled, with the server tooltip", () => {
    const h = html({ audio: { micMuted: true, deafened: false, mutedBeforeDeafen: false, micLocked: true } });
    const tag = /<button[^>]*title="Silenciado no servidor"[^>]*>/.exec(h)?.[0] ?? "";
    expect(tag).toContain('aria-disabled="true"');
    expect(tag).not.toMatch(/\sdisabled(=|\s|>)/);
  });

  it("a locked audio button says the server turned the audio off", () => {
    const h = html({ audio: { micMuted: true, deafened: true, mutedBeforeDeafen: false, micLocked: true, audioLocked: true } });
    const tag = /<button[^>]*title="Áudio desativado no servidor"[^>]*>/.exec(h)?.[0] ?? "";
    expect(tag).toContain('aria-disabled="true"');
  });

  it("a locked button's click does nothing", () => {
    let clicks = 0;
    const el = MicButton({ audio: { micMuted: true, deafened: false, micLocked: true }, onClick: () => clicks++, className: "btn" });
    (el.props as { onClick?(): void }).onClick?.();
    expect(clicks).toBe(0);
    const open = MicButton({ audio: { micMuted: false, deafened: false }, onClick: () => clicks++, className: "btn" });
    (open.props as { onClick(): void }).onClick();
    expect(clicks).toBe(1);
  });

  it("a_missing_mic_button_says_so_and_stays_clickable", () => {
    const onClick = () => {};
    const props = (el: ReturnType<typeof MicButton>) =>
      el.props as { title?: string; "aria-label"?: string; "aria-disabled"?: boolean; className: string; onClick?(): void };
    const missing = props(MicButton({ audio: { micMuted: true, deafened: false, micMissing: true }, onClick, className: "btn" }));
    expect(missing.title).toBe(copy.shell.noMic);
    expect(missing["aria-label"]).toBe(copy.shell.noMic);
    expect(missing["aria-disabled"]).toBeUndefined();
    expect(missing.className).toBe("btn off");
    expect(missing.onClick).toBe(onClick);
    // A server lock wins: no retry from the button.
    const locked = props(
      MicButton({ audio: { micMuted: true, deafened: false, micMissing: true, micLocked: true }, onClick, className: "btn" }),
    );
    expect(locked.title).toBe(copy.moderation.serverMuted);
    expect(locked.onClick).toBeUndefined();
  });
});

describe("Sidebar person rows", () => {
  const ana = {
    id: 2,
    name: "ana",
    photo: null,
    screenSharing: false,
    speaking: false,
    micMuted: false,
    deafened: false,
    serverMuted: false,
    serverDeafened: false,
    localMuted: false,
  };
  const withAna = (over: Partial<SidebarProps> = {}, person = ana): SidebarProps => ({
    ...props(over),
    channels: [{ ...room, people: [person] }],
  });
  type PersonButton = {
    props: {
      onClick(e: unknown): void;
      onContextMenu(e: unknown): void;
      onKeyDown(e: unknown): void;
    };
  };
  const personButton = (p: SidebarProps) =>
    findAll(Sidebar(p), "button").find((b) => (b.props as { "data-person"?: number })["data-person"] === 2) as
      | PersonButton
      | undefined;

  it("a person row is a button that opens a dialog", () => {
    const h = renderToStaticMarkup(<Sidebar {...withAna()} />);
    const tag = /<button[^>]*data-person="2"[^>]*>/.exec(h)?.[0] ?? "";
    expect(tag).toContain('type="button"');
    expect(tag).toContain('class="person"');
    expect(tag).toContain('aria-haspopup="dialog"');
    expect(tag).toContain('aria-expanded="false"');
    expect(renderToStaticMarkup(<Sidebar {...withAna({ openPersonId: 2 })} />)).toMatch(
      /<button[^>]*data-person="2"[^>]*aria-expanded="true"/,
    );
  });

  it("click and contextmenu open the menu", () => {
    const opened: [number, unknown][] = [];
    const b = personButton(withAna({ onOpenPerson: (id, anchor) => opened.push([id, anchor]) }))!;
    const el = {};
    b.props.onClick({ currentTarget: el });
    let prevented = 0;
    b.props.onContextMenu({ currentTarget: el, clientX: 12, clientY: 34, button: 2, preventDefault: () => prevented++ });
    expect(prevented).toBe(1);
    expect(opened).toEqual([
      [2, { el, point: null }],
      [2, { el, point: { x: 12, y: 34 } }],
    ]);
  });

  it("Shift+F10 opens it", () => {
    const opened: number[] = [];
    const b = personButton(withAna({ onOpenPerson: (id) => opened.push(id) }))!;
    b.props.onKeyDown({ key: "F10", shiftKey: true, currentTarget: {}, preventDefault: () => {} });
    b.props.onKeyDown({ key: "ContextMenu", shiftKey: false, currentTarget: {}, preventDefault: () => {} });
    expect(opened).toEqual([2, 2]);
  });

  it("a person I muted for myself shows the grey mark", () => {
    const h = renderToStaticMarkup(<Sidebar {...withAna({}, { ...ana, localMuted: true })} />);
    expect(h).toContain('<span class="icon-local">');
    expect(h).toContain('aria-label="Silenciado para mim"');
    expect(renderToStaticMarkup(<Sidebar {...withAna()} />)).not.toContain("Silenciado para mim");
  });
});

describe("Sidebar person drag", () => {
  const person = (id: number) => ({
    id,
    name: `p${id}`,
    photo: null,
    screenSharing: false,
    speaking: false,
    micMuted: false,
    deafened: false,
    serverMuted: false,
    serverDeafened: false,
    localMuted: false,
  });
  const room2: SidebarChannel = { ...room, id: 2, name: "Jogos" };
  const withRooms = (over: Partial<SidebarProps> = {}): SidebarProps => ({
    ...props(over),
    channels: [{ ...room, people: [person(2)] }, room2],
  });
  const tag = (h: string) => /<button[^>]*data-person="2"[^>]*>/.exec(h)?.[0] ?? "";
  type Handlers = {
    onDragStart(e: unknown): void;
    onDragEnd(): void;
    onDragOver(e: unknown): void;
    onDragLeave(e: unknown): void;
    onDrop(e: unknown): void;
  };
  const group = (p: SidebarProps, id: number) =>
    findAll(Sidebar(p), "div").find((d) => (d.props as { "data-drop-room"?: number })["data-drop-room"] === id) as
      | { props: Handlers & { className: string } }
      | undefined;
  const personEl = (p: SidebarProps) =>
    findAll(Sidebar(p), "button").find((b) => (b.props as { "data-person"?: number })["data-person"] === 2) as
      | { props: Handlers }
      | undefined;
  const ev = (types: string[]) => {
    const log: string[] = [];
    const dt = { types, dropEffect: "none", effectAllowed: "none", setData: (t: string) => log.push(`set ${t}`) };
    return { e: { dataTransfer: dt, preventDefault: () => log.push("prevented"), currentTarget: { contains: () => false }, relatedTarget: null }, log, dt };
  };

  it("an admin's people rows are draggable, a member's are not", () => {
    expect(tag(renderToStaticMarkup(<Sidebar {...withRooms({ canMove: true })} />))).toContain('draggable="true"');
    expect(tag(renderToStaticMarkup(<Sidebar {...withRooms({ canMove: false })} />))).not.toContain("draggable");
  });

  it("starting a drag marks it, reports it and ends cleanly", () => {
    const log: unknown[] = [];
    const p = withRooms({ canMove: true, onDragPerson: (d) => log.push(d) });
    const { e, dt } = ev([]);
    personEl(p)!.props.onDragStart(e);
    personEl(p)!.props.onDragEnd();
    expect(log).toEqual([{ userId: 2, fromChannel: 1 }, null]);
    expect(dt.effectAllowed).toBe("move");
  });

  it("dropping a person on another room moves them; the own room and a file drag do nothing", () => {
    const moved: [number, number][] = [];
    const p = withRooms({
      canMove: true,
      dragging: { userId: 2, fromChannel: 1 },
      onMovePerson: (u, c) => moved.push([u, c]),
    });
    const ok = ev(["application/x-nightjar-person"]);
    group(p, 2)!.props.onDrop(ok.e);
    expect(moved).toEqual([[2, 2]]);
    expect(ok.log).toContain("prevented");
    const same = ev(["application/x-nightjar-person"]);
    group(p, 1)!.props.onDrop(same.e);
    expect(same.log).toEqual([]);
    const file = ev(["Files"]);
    group(p, 2)!.props.onDrop(file.e);
    expect(file.log).toEqual([]);
    expect(moved).toEqual([[2, 2]]);
  });

  it("dragover over a valid target is allowed and reported; elsewhere it is left alone", () => {
    const over: (number | null)[] = [];
    const p = withRooms({ canMove: true, dragging: { userId: 2, fromChannel: 1 }, onDragOver: (c) => over.push(c) });
    const ok = ev(["application/x-nightjar-person"]);
    group(p, 2)!.props.onDragOver(ok.e);
    expect(ok.log).toEqual(["prevented"]);
    expect(ok.dt.dropEffect).toBe("move");
    const own = ev(["application/x-nightjar-person"]);
    group(p, 1)!.props.onDragOver(own.e);
    expect(own.log).toEqual([]);
    expect(over).toEqual([2, null]);
  });

  it("only the hovered target room gets drop-target", () => {
    const h = renderToStaticMarkup(
      <Sidebar {...withRooms({ canMove: true, dragging: { userId: 2, fromChannel: 1 }, overChannel: 2 })} />,
    );
    expect(h.match(/drop-target/g)?.length).toBe(1);
    const own = renderToStaticMarkup(
      <Sidebar {...withRooms({ canMove: true, dragging: { userId: 2, fromChannel: 1 }, overChannel: 1 })} />,
    );
    expect(own).not.toContain("drop-target");
    expect(renderToStaticMarkup(<Sidebar {...withRooms({ canMove: true, overChannel: 2 })} />)).not.toContain("drop-target");
  });
});
