import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Channel, Invite, User } from "@api/index";
import { copy } from "../copy";
import type { Api } from "../lib/api";
import { AdminPage, InviteList, ResetResultRow, ServerCard } from "./AdminPage";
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

  const inv = (code: string, created_at: number, expires_at: number): Invite =>
    ({ code, created_at, expires_at, max_uses: 1, uses: 0 }) as Invite;
  const list = (invites: Invite[] | null, copied: string | null = null) =>
    renderToStaticMarkup(
      <ul>
        <InviteList invites={invites} now={1000} copied={copied} busy={false} onCopy={() => {}} onRevoke={() => {}} />
      </ul>,
    );
  /** The `<li>` of the row whose code is `code`. */
  const row = (h: string, code: string) => new RegExp(`<li[^>]*>(?:(?!</li>).)*?${code}.*?</li>`).exec(h)?.[0] ?? "";

  it("invite rows read Copiar convite, newest first", () => {
    const h = list([inv("OLDER", 1, 5000), inv("NEWER", 2, 5000)]);
    expect(h.indexOf("NEWER")).toBeGreaterThan(-1);
    expect(h.indexOf("NEWER")).toBeLessThan(h.indexOf("OLDER"));
    expect(row(h, "NEWER")).toContain(`>${copy.admin.invites.copyInvite}</button>`);
    expect(row(h, "NEWER")).not.toMatch(/<button[^>]*disabled[^>]*>Copiar convite/);
  });

  it("an expired row cannot be copied", () => {
    const h = list([inv("GONE", 1, 1000), inv("LIVE", 2, 1001)]);
    expect(row(h, "GONE")).toMatch(/<button[^>]*disabled=""[^>]*>Copiar convite<\/button>/);
    expect(row(h, "LIVE")).not.toMatch(/<button[^>]*disabled[^>]*>Copiar convite/);
  });

  it("the copied row says Copiado; loading and empty texts", () => {
    expect(row(list([inv("ONE", 1, 5000)], "ONE"), "ONE")).toContain(`>${copy.admin.invites.copied}</button>`);
    expect(list(null)).toContain(copy.admin.invites.loading);
    expect(list([])).toContain(copy.admin.invites.empty);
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

  it("only a member's row offers Redefinir senha; the hint keeps the CLI for the admin", () => {
    const users = [
      { id: 1, username: "ana", display_name: null, avatar: null, is_admin: true, server_muted: false, server_deafened: false, disabled: false },
      { id: 2, username: "bia", display_name: null, avatar: null, is_admin: false, server_muted: false, server_deafened: false, disabled: false },
      { id: 3, username: "caio", display_name: null, avatar: null, is_admin: false, server_muted: false, server_deafened: false, disabled: true },
    ] as unknown as User[];
    const h = card(
      renderToStaticMarkup(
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
      ),
      "admin-users",
    );
    const rows = h.match(/<li class="r[^"]*".*?<\/li>/g) ?? [];
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain("ana");
    expect(rows[0]).not.toContain("Redefinir senha");
    expect(rows[1]).toContain("bia");
    expect(rows[1]).toContain(">Redefinir senha</button>");
    expect(rows[2]).toContain("caio");
    expect(rows[2]).not.toContain("Redefinir senha");
    expect(h).toContain('&quot;Redefinir senha&quot; gera uma senha temporária para a pessoa. Esqueceu a sua senha de admin? Rode');
    expect(h).toContain('<span class="code">--reset-password</span> no PC do servidor.');
  });

  it("the result row shows the password once, with Copiar and Fechar", () => {
    const h = renderToStaticMarkup(
      <ul>
        <ResetResultRow name="Bia" password="Abc123def456GHI7" copied={false} onCopy={() => {}} onClose={() => {}} />
      </ul>,
    );
    expect(h).toContain("Senha temporária de Bia:");
    expect(h).toContain('<span class="code reset-pw">Abc123def456GHI7</span>');
    expect(h).toContain("Ela aparece só agora. Mande para a pessoa; ela troca em Configurações → Conta.");
    expect(h).toContain('<span aria-live="polite">Copiar</span></button>');
    expect(h.match(/aria-live/g)).toHaveLength(1);
    expect(h).toContain(">Fechar</button>");
    const copied = renderToStaticMarkup(
      <ResetResultRow name="Bia" password="x" copied onCopy={() => {}} onClose={() => {}} />,
    );
    expect(copied).toContain('<span aria-live="polite">Copiado</span></button>');
    expect(copy.admin.users.reset).toBe("Redefinir senha");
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
