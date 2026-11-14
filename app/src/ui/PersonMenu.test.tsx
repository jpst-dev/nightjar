import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@api/index";
import { personMenu, type PersonMenuModel } from "./person-menu-model";

// The Escape layer, as the real stack handles it: the mocked hook registers into a stack the test presses keys on.
// A server render runs no effect cleanup, so each test starts from an empty stack instead of popping.
const layers = vi.hoisted(() => ({
  stack: null as null | import("./layers").LayerStack,
  create: null as null | (() => import("./layers").LayerStack),
}));
vi.mock("./layers", async (importOriginal) => {
  const real = await importOriginal<typeof import("./layers")>();
  layers.create = real.createLayerStack;
  return { ...real, useEscapeLayer: (onEscape: () => void) => void layers.stack!.push(onEscape) };
});
beforeEach(() => {
  layers.stack = layers.create!();
});

const { PersonMenu, PersonMenuView } = await import("./PersonMenu");
type Props = import("./PersonMenu").PersonMenuProps;
const { ProfileCard, ProfileCardView } = await import("./ProfileCard");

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
const admin = user(9, { is_admin: true });
const bob = user(2, { username: "bob", display_name: "Bob" });
const anchor = { el: {} as HTMLElement, point: null };
const full = personMenu({
  me: admin,
  person: bob,
  inVoice: true,
  sharingWithAudio: true,
  chatOnScreen: true,
  otherVoiceRooms: [{ id: 30, name: "Música" }],
});

const props = (over: Partial<Props> = {}): Props => ({
  model: full,
  person: bob,
  anchor,
  volume: 80,
  shareVolume: 120,
  localMuted: false,
  onVolume: () => {},
  onShareVolume: () => {},
  onLocalMute: () => {},
  onProfile: () => {},
  onMention: () => {},
  onMove: () => {},
  onServerMute: () => {},
  onServerDeafen: () => {},
  onDisconnect: () => {},
  onClose: () => {},
  ...over,
});

type El = { type?: unknown; props?: Record<string, unknown> & { children?: unknown } };
/** Every element of `type` in a returned element tree (function components are not called). */
function findAll(node: unknown, type: string): El[] {
  if (Array.isArray(node)) return node.flatMap((n) => findAll(n, type));
  if (node === null || typeof node !== "object") return [];
  const el = node as El;
  const here = el.type === type ? [el] : [];
  return [...here, ...findAll(el.props?.children, type)];
}
const view = (over: Partial<Props> = {}, moveOpen = false) =>
  PersonMenuView({ ...props(over), nameId: "n", moveOpen, onToggleMove: () => {} });
const checkbox = (tree: unknown, label: string) =>
  findAll(tree, "label").find((l) => JSON.stringify(l.props?.children).includes(label))!;
const inputOf = (label: El) => findAll(label.props?.children, "input")[0]!;

describe("PersonMenu", () => {
  it("renders the pt-BR labels", () => {
    const html = renderToStaticMarkup(<PersonMenu {...props()} />);
    for (const label of [
      "Perfil",
      "Mencionar",
      "Volume da voz",
      "Volume da transmissão",
      "Silenciar para mim",
      "Mover para",
      "Silenciar no servidor",
      "Desativar áudio no servidor",
      "Desconectar da chamada",
    ]) {
      expect(html).toContain(label);
    }
  });

  it("is a dialog labelled by the person's shown name", () => {
    const html = renderToStaticMarkup(<PersonMenu {...props()} />);
    const id = /<h3 id="([^"]+)"[^>]*>Bob<\/h3>/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`role="dialog" aria-labelledby="${id}"`);
    expect(html).not.toContain('role="menu"');
  });

  it("the root takes the focus when no control can (tabindex -1)", () => {
    const html = renderToStaticMarkup(<PersonMenu {...props()} />);
    expect(html).toMatch(/<div class="person-pop" role="dialog" aria-labelledby="[^"]+" tabindex="-1"/);
  });

  it("the three moderation items use the danger styling", () => {
    const html = renderToStaticMarkup(<PersonMenu {...props()} />);
    for (const label of ["Silenciar no servidor", "Desativar áudio no servidor", "Desconectar da chamada"]) {
      expect(html).toMatch(new RegExp(`class="[^"]*\\bdanger\\b[^"]*"[^>]*>(<[^>]+>)*[^<]*${label}`));
    }
  });

  it("leaves out the groups the model leaves out", () => {
    const own: PersonMenuModel = { mention: false, local: false, shareVolume: false, moderation: null };
    const html = renderToStaticMarkup(<PersonMenu {...props({ model: own })} />);
    expect(html).toContain("Perfil");
    for (const label of ["Mencionar", "Volume da voz", "Silenciar para mim", "Mover para", "Silenciar no servidor"]) {
      expect(html).not.toContain(label);
    }
  });

  it("toggling a server box calls its handler once with the new value", () => {
    const mutes: boolean[] = [];
    const deafens: boolean[] = [];
    const tree = view({ onServerMute: (on) => mutes.push(on), onServerDeafen: (on) => deafens.push(on) });
    (inputOf(checkbox(tree, "Silenciar no servidor")).props!.onChange as (e: unknown) => void)({
      currentTarget: { checked: true },
    });
    (inputOf(checkbox(tree, "Desativar áudio no servidor")).props!.onChange as (e: unknown) => void)({
      currentTarget: { checked: true },
    });
    expect(mutes).toEqual([true]);
    expect(deafens).toEqual([true]);
  });

  it("server mute shows checked and disabled while the person is server-deafened", () => {
    const deaf = { ...bob, server_deafened: true };
    const model = personMenu({ me: admin, person: deaf, inVoice: true, sharingWithAudio: false, chatOnScreen: false, otherVoiceRooms: [] });
    const box = inputOf(checkbox(view({ model, person: deaf }), "Silenciar no servidor"));
    expect(box.props!.checked).toBe(true);
    expect(box.props!.disabled).toBe(true);
  });

  it("Silenciar para mim reports the new value", () => {
    const got: boolean[] = [];
    const tree = view({ onLocalMute: (on) => got.push(on) });
    (inputOf(checkbox(tree, "Silenciar para mim")).props!.onChange as (e: unknown) => void)({
      currentTarget: { checked: true },
    });
    expect(got).toEqual([true]);
  });

  it("the voice slider reports its value", () => {
    const got: number[] = [];
    const tree = view({ onVolume: (pct) => got.push(pct) });
    const range = findAll(tree, "input").find((i) => i.props?.type === "range")!;
    expect(range.props!.value).toBe(80);
    (range.props!.onChange as (e: unknown) => void)({ currentTarget: { value: "150" } });
    expect(got).toEqual([150]);
  });

  it("Mover para expands the other rooms; choosing one moves", () => {
    const moved: number[] = [];
    let toggled = 0;
    const closed = PersonMenuView({ ...props(), nameId: "n", moveOpen: false, onToggleMove: () => toggled++ });
    const opener = findAll(closed, "button").find((b) => JSON.stringify(b.props?.children).includes("Mover para"))!;
    expect(opener.props!["aria-expanded"]).toBe(false);
    (opener.props!.onClick as () => void)();
    expect(toggled).toBe(1);
    expect(JSON.stringify(closed)).not.toContain("Música");

    const open = view({ onMove: (id) => moved.push(id) }, true);
    const room = findAll(open, "button").find((b) => JSON.stringify(b.props?.children).includes("Música"))!;
    (room.props!.onClick as () => void)();
    expect(moved).toEqual([30]);
  });

  it("the popover keeps the native context menu away (the context-menu key's contextmenu lands inside it)", () => {
    const root = view() as El;
    expect(root.type).toBe("div");
    expect(root.props!.role).toBe("dialog");
    let prevented = 0;
    (root.props!.onContextMenu as (e: unknown) => void)({ preventDefault: () => prevented++ });
    expect(prevented).toBe(1);
  });

  it("Escape calls onClose", () => {
    expect(layers.stack!.handleKey({ key: "Escape", preventDefault: () => {}, stopPropagation: () => {} })).toBe(false);
    let closed = 0;
    renderToStaticMarkup(<PersonMenu {...props({ onClose: () => closed++ })} />);
    const handled = layers.stack!.handleKey({ key: "Escape", preventDefault: () => {}, stopPropagation: () => {} });
    expect(handled).toBe(true);
    expect(closed).toBe(1);
  });
});

describe("ProfileCard", () => {
  const card = (over: Partial<Parameters<typeof ProfileCard>[0]> = {}) =>
    renderToStaticMarkup(
      <ProfileCard person={bob} photo={null} shown="online" anchor={anchor} onClose={() => {}} {...over} />,
    );

  it("shows the large photo, the shown name, the login and the online status", () => {
    const html = card();
    expect(html).toContain("avatar-xl");
    expect(html).toContain("Bob");
    expect(html).toContain("@bob");
    expect(html).toContain("Disponível");
    expect(html).toMatch(/role="dialog" aria-labelledby="[^"]+"/);
  });

  it("keeps the native context menu away", () => {
    const root = ProfileCardView({ person: bob, photo: null, shown: "online", onClose: () => {}, nameId: "n" }) as El;
    expect(root.props!.role).toBe("dialog");
    let prevented = 0;
    (root.props!.onContextMenu as (e: unknown) => void)({ preventDefault: () => prevented++ });
    expect(prevented).toBe(1);
  });

  it("has a close button and Escape closes it", () => {
    let closed = 0;
    const html = card({ onClose: () => closed++, shown: "offline" });
    expect(html).toContain('aria-label="Fechar"');
    expect(html).toContain("Offline");
    layers.stack!.handleKey({ key: "Escape", preventDefault: () => {}, stopPropagation: () => {} });
    expect(closed).toBe(1);
  });
});
