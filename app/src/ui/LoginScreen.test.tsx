import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { LoginScreen } from "./LoginScreen";

const html = (initialServerUrl: string | null) =>
  renderToStaticMarkup(
    <LoginScreen initialServerUrl={initialServerUrl} notice={null} onLoggedIn={() => {}} onServerUrl={() => {}} />,
  );

/** Index of each text in `h`, in the given order (-1 when missing). */
const at = (h: string, texts: string[]) => texts.map((t) => h.indexOf(renderToStaticMarkup(<>{t}</>)));
const selectedTab = (h: string) => /<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>([^<]*)</.exec(h)?.[1];
const L = copy.login;

describe("LoginScreen", () => {
  it("first start opens on Criar conta, address and invite before the account", () => {
    const h = html(null);
    expect(selectedTab(h)).toBe(L.tabRegister);
    const order = at(h, [L.server, L.invite, L.username, L.usernameHint, L.passwordWithRule, L.repeatPassword]);
    expect(order.every((i) => i > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(h).toContain(`placeholder="${L.invitePlaceholder}"`);
    expect(h).not.toContain(L.haveInvite);
  });

  it("hints sit beside their labels, tied by aria-describedby and live", () => {
    const h = html(null);
    expect(h).toMatch(/<\/label><p id="reg-user-hint" class="field-hint" aria-live="polite">/);
    expect(h).toMatch(/aria-describedby="reg-user-hint"/);
    expect(h).not.toMatch(/<label[^>]*>(?:(?!<\/label>).)*field-hint/);
  });

  it("a saved address opens on Entrar with the invite line, no rules", () => {
    const h = html("https://meu-pc.tailnet.ts.net");
    expect(selectedTab(h)).toBe(L.tabLogin);
    const [user, pass, line] = at(h, [L.username, L.password, L.haveInvite]);
    expect(user).toBeGreaterThan(-1);
    expect(user).toBeLessThan(pass);
    expect(h.indexOf('type="submit"')).toBeGreaterThan(pass);
    expect(h.indexOf('type="submit"')).toBeLessThan(line);
    expect(h).toContain(`<p class="gate-switch">${L.haveInvite} <button type="button">${L.haveInviteAction}</button></p>`);
    expect(h).toContain("meu-pc.tailnet.ts.net");
    for (const t of [L.usernameHint, L.repeatPassword, L.passwordWithRule, L.invite]) expect(h).not.toContain(t);
  });
});
