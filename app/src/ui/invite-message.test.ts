import { describe, expect, it, vi } from "vitest";
import type { Invite } from "@api/Invite";
import { normalizeServerUrl } from "../lib/server-url";
import {
  GUIDE_URL,
  buildInviteMessage,
  copyInviteMessage,
  inviteAddress,
  inviteDeadline,
  invitePeople,
} from "./invite-message";
import { RELEASES_URL } from "../update/releases";

const inv = (o: Partial<Invite> = {}): Invite =>
  ({ code: "K7MPQ2XRTA", created_at: 0, expires_at: 1795282200, max_uses: 1, uses: 0, ...o }) as Invite;
const TZ = "America/Sao_Paulo";

// The spec's text block ("N1"), verbatim.
const SPEC_MESSAGE = `Convite para o servidor "Os Amigos" no Nightjar (voz e tela do grupo).

1. Instale o Tailscale (https://tailscale.com/download) e crie uma conta grátis. Depois abra o link de compartilhamento do Tailscale que vou te mandar e aceite.
2. Baixe o Nightjar: https://github.com/jpst-dev/nightjar-releases/releases/latest
Se o Windows avisar que protegeu o computador, clique em "Mais informações" e depois em "Executar assim mesmo".
3. Abra o Nightjar, clique em "Criar conta" e preencha:
Endereço do servidor: meu-pc.tailnet.ts.net
Código de convite: K7MPQ2XRTA
4. Em Configurações → Voz e áudio, use "Testar microfone".

O convite vale para 1 pessoa, até 21/11 às 14:30.
Passo a passo: https://github.com/jpst-dev/nightjar-releases#readme`;

describe("invite message", () => {
  it("address keeps the port and passes a non-https origin whole", () => {
    expect(inviteAddress("https://meu-pc.tailnet.ts.net")).toBe("meu-pc.tailnet.ts.net");
    expect(inviteAddress("https://meu-pc.tailnet.ts.net:8443")).toBe("meu-pc.tailnet.ts.net:8443");
    expect(inviteAddress("http://127.0.0.1:3100")).toBe("http://127.0.0.1:3100");
    expect(normalizeServerUrl(inviteAddress("https://meu-pc.tailnet.ts.net:8443"))?.http).toBe(
      "https://meu-pc.tailnet.ts.net:8443",
    );
  });
  it("people counts the uses left", () => {
    expect(invitePeople(inv({ max_uses: 3, uses: 1 }))).toBe(2);
    expect(invitePeople(inv({ max_uses: 2, uses: 2 }))).toBe(0);
  });
  it("deadline is local, 24 h, day/month", () => {
    expect(inviteDeadline(1795282200, TZ)).toBe("21/11 às 14:30");
    expect(inviteDeadline(1793498700, TZ)).toBe("31/10 às 23:05"); // 02:05 UTC on 1 Nov
  });
  it("builds the spec's message for a named server", () => {
    expect(
      buildInviteMessage({ serverUrl: "https://meu-pc.tailnet.ts.net", serverName: "Os Amigos", invite: inv() }, TZ),
    ).toBe(SPEC_MESSAGE.replace(/\r\n/g, "\n"));
  });
  it("unnamed server and several people", () => {
    const m = buildInviteMessage(
      { serverUrl: "https://meu-pc.tailnet.ts.net", serverName: null, invite: inv({ max_uses: 3 }) },
      TZ,
    );
    expect(m.split("\n")[0]).toBe("Convite para o Nightjar (voz e tela do grupo).");
    expect(m).toContain("O convite vale para 3 pessoas, até 21/11 às 14:30.");
    expect(m.endsWith("\n")).toBe(false);
  });
  it("copy refuses an invite that expired while the page was open", async () => {
    const write = vi.fn(async () => {});
    const input = { serverUrl: "https://meu-pc.tailnet.ts.net", serverName: null, invite: inv({ expires_at: 100 }) };
    expect(await copyInviteMessage(input, 100, write)).toBe("expired");
    expect(write).not.toHaveBeenCalled();
  });
  it("copy reports a clipboard failure", async () => {
    const input = { serverUrl: "https://meu-pc.tailnet.ts.net", serverName: null, invite: inv() };
    expect(await copyInviteMessage(input, 0, async () => Promise.reject(new Error("denied")))).toBe("failed");
  });
  it("copy writes the whole message", async () => {
    const write = vi.fn(async (_text: string) => {});
    const input = { serverUrl: "https://meu-pc.tailnet.ts.net", serverName: "Os Amigos", invite: inv() };
    expect(await copyInviteMessage(input, 0, write, TZ)).toBe("copied");
    expect(write).toHaveBeenCalledWith(SPEC_MESSAGE.replace(/\r\n/g, "\n"));
  });
  it("links come from the releases repo", () => {
    expect(RELEASES_URL.startsWith(GUIDE_URL.replace("#readme", ""))).toBe(true);
  });
});
