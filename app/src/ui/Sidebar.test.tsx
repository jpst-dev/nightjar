import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SidebarChannel, SidebarTextChannel } from "./shell-model";
import { Sidebar, TextChannelRow, type SidebarProps } from "./Sidebar";

const room: SidebarChannel = { id: 1, name: "Geral", here: false, people: [], mentions: 0, muted: false };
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
  me: { id: 7, name: "jp", isAdmin: false },
  location: { text: "Fora de chamada", inCall: false },
  audio: { micMuted: false, deafened: false, mutedBeforeDeafen: false },
  openChatId: null,
  onJoin: () => {},
  onOpenChat: () => {},
  onToggleMute: () => {},
  onToggleDeafen: () => {},
  onOpenSettings: () => {},
  onOpenAdmin: () => {},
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
    const button = TextChannelRow(rows[0]!.props as Parameters<typeof TextChannelRow>[0]) as {
      props: { onClick: () => void; "data-text-channel": number };
    };
    expect(button.props["data-text-channel"]).toBe(12);
    button.props.onClick();
    expect(opened).toEqual([12]);
    expect(joined).toEqual([]);
  });

  it("sidebar_is_labelled_channels", () => {
    expect(html()).toMatch(/^<aside class="side" aria-label="Canais">/);
  });
});
