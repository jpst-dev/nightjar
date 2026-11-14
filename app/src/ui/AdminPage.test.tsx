import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Channel, User } from "@api/index";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import { AdminPage, ServerCard } from "./AdminPage";
import { Icon } from "./icons";

const HASH = renderToStaticMarkup(<Icon name="hash" />).replace(/^.*?>(<path.*?)<\/svg>$/, "$1");
const SPEAKER = renderToStaticMarkup(<Icon name="speaker" />).replace(/^.*?>(<path.*?)<\/svg>$/, "$1");

const ch = (id: number, kind: "text" | "voice", name: string): Channel =>
  ({ id, kind, name, position: id }) as Channel;

const html = (textChannels: Channel[], voiceChannels: Channel[]) =>
  renderToStaticMarkup(
    <AdminPage
      api={{} as Api}
      textChannels={textChannels}
      voiceChannels={voiceChannels}
      users={[]}
      server={{ name: null, icon: null }}
      serverUrl=""
      inCall={false}
      onClose={() => {}}
    />,
  );

/** The markup of the card whose heading id is `id`. */
const card = (h: string, id: string) => new RegExp(`<section[^>]*aria-labelledby="${id}".*?</section>`).exec(h)?.[0] ?? "";

describe("AdminPage channel cards", () => {
  it("text_card_above_voice_card", () => {
    const h = html([], []);
    expect(h.indexOf("Canais de texto")).toBeGreaterThan(-1);
    expect(h.indexOf("Canais de texto")).toBeLessThan(h.indexOf("Canais de voz"));
  });

  it("text_card_empty_text", () => {
    const text = card(html([], [ch(2, "voice", "Sala")]), "admin-channels-text");
    expect(text).toContain("Nenhum canal de texto ainda.");
    expect(text).toContain("Novo canal de texto");
  });

  it("each card lists only its kind, with its own icon", () => {
    const h = html([ch(1, "text", "geral")], [ch(2, "voice", "Sala")]);
    const text = card(h, "admin-channels-text");
    const voice = card(h, "admin-channels-voice");
    expect(text).toContain("geral");
    expect(text).not.toContain("Sala");
    expect(text).toContain(HASH);
    expect(text).not.toContain(SPEAKER);
    expect(voice).toContain("Sala");
    expect(voice).not.toContain("geral");
    expect(voice).toContain(SPEAKER);
    expect(voice).not.toContain(HASH);
    expect(voice).toContain("Novo canal de voz");
  });

  it("text_delete_confirm_text", () => {
    expect(copy.admin.textChannels.confirmDelete("geral")).toBe(
      "Apagar #geral? O histórico do chat será apagado junto.",
    );
  });
});

describe("AdminPage invites card", () => {
  it("invites form comes before the list", () => {
    const h = renderToStaticMarkup(
      <AdminPage
        api={{} as Api}
        textChannels={[]}
        voiceChannels={[]}
        users={[]}
        server={{ name: null, icon: null }}
        serverUrl="https://meu-pc.tailnet.ts.net"
        inCall={false}
        onClose={() => {}}
      />,
    );
    const invites = card(h, "admin-invites");
    expect(invites.indexOf(copy.admin.invites.create)).toBeGreaterThan(-1);
    expect(invites.indexOf(copy.admin.invites.create)).toBeLessThan(invites.indexOf(copy.admin.invites.loading));
    expect(invites).toContain(renderToStaticMarkup(<>{copy.admin.invites.hint("meu-pc.tailnet.ts.net")}</>));
    expect(invites).toContain('value="168"');
  });
});

describe("AdminPage users card", () => {
  it("user_rows_carry_the_wrapping_class", () => {
    const users = [
      { id: 1, username: "ana", display_name: "Ana Maria", avatar: "a.webp", is_admin: true, server_muted: false, server_deafened: false, disabled: false },
      { id: 2, username: "bia", display_name: null, avatar: null, is_admin: false, server_muted: false, server_deafened: false, disabled: false },
    ] as unknown as User[];
    const h = renderToStaticMarkup(
      <AdminPage
        api={{} as Api}
        textChannels={[]}
        voiceChannels={[]}
        users={users}
        server={{ name: null, icon: null }}
        serverUrl=""
        inCall={false}
        onClose={() => {}}
      />,
    );
    const rows = card(h, "admin-users").match(/<li class="[^"]*"/g) ?? [];
    expect(rows).toEqual(['<li class="r user"', '<li class="r user"']);
  });
});

describe("ServerCard", () => {
  const cardHtml = (icon: string | null) =>
    renderToStaticMarkup(<ServerCard api={{} as Api} server={{ name: "Os Amigos", icon }} serverUrl="http://x" />);

  it("server card shows remove only with an icon", () => {
    expect(cardHtml(null)).toContain(copy.admin.server.changeIcon);
    expect(cardHtml(null)).not.toContain(copy.admin.server.removeIcon);
    expect(cardHtml("i.webp")).toContain(copy.admin.server.removeIcon);
  });
});
