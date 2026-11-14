import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PeoplePanel, PeopleToggle } from "./PeoplePanel";

const rows = {
  online: [{ id: 2, name: "Ana", login: "ana", photo: null, shown: "away" as const, line: "na Geral", serverMuted: false, serverDeafened: false }],
  offline: [
    { id: 3, name: "Bia", login: "bia", photo: null, shown: "offline" as const, line: null, serverMuted: false, serverDeafened: false },
    { id: 4, name: "Caio", login: "caio", photo: null, shown: "offline" as const, line: null, serverMuted: false, serverDeafened: false },
  ],
};

describe("PeoplePanel", () => {
  const html = renderToStaticMarkup(<PeoplePanel rows={rows} />);

  it("renders the labelled aside with both headings", () => {
    expect(html).toContain('<aside class="people-col" aria-label="Pessoas">');
    expect(html).toContain("Online — 1");
    expect(html).toContain("Offline — 2");
  });

  it("renders a row with mark, line and a hidden state label", () => {
    expect(html).toContain("st st-away");
    expect(html).toContain("na Geral");
    expect(html).toContain('<span class="sr-only">Ausente</span>');
    expect(html).toContain('<span class="sr-only">Offline</span>');
  });

  it("has no buttons or links", () => {
    expect(html).not.toContain("<button");
    expect(html).not.toContain("<a ");
  });

  it("takes an extra class", () => {
    expect(renderToStaticMarkup(<PeoplePanel rows={rows} className="x" />)).toContain("people-col x");
  });
});

describe("PeopleToggle", () => {
  // Like the call's chat button: a constant name, the state in aria-pressed, only the tooltip says what a click does.
  it("is_named_pessoas_pressed_with_the_hide_tooltip_when_open", () => {
    const html = renderToStaticMarkup(<PeopleToggle open onClick={() => {}} />);
    expect(html).toContain("btn icon-btn");
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('title="Esconder pessoas"');
    expect(html).toContain('aria-label="Pessoas"');
  });

  it("is_named_pessoas_not_pressed_with_the_show_tooltip_when_closed", () => {
    const html = renderToStaticMarkup(<PeopleToggle open={false} onClick={() => {}} />);
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('title="Mostrar pessoas"');
    expect(html).toContain('aria-label="Pessoas"');
  });
});

describe("PeopleToggle focus hook", () => {
  it("carries_the_marker_Shell_focuses_after_the_chat_panel_closes", () => {
    expect(renderToStaticMarkup(<PeopleToggle open={false} onClick={() => {}} />)).toContain('data-people-toggle=""');
  });
});

describe("PeoplePanel server marks", () => {
  const marked = (over: object) => ({
    online: [{ id: 2, name: "Ana", login: "ana", photo: null, shown: "online" as const, line: null, serverMuted: false, serverDeafened: false, ...over }],
    offline: [],
  });

  it("shows a red mic with the server label for a server-muted person, outside any call", () => {
    const h = renderToStaticMarkup(<PeoplePanel rows={marked({ serverMuted: true })} />);
    expect(h).toContain('<span class="icon-off server">');
    expect(h).toContain('aria-label="Silenciado no servidor"');
  });

  it("shows a red headphone for a server-deafened person", () => {
    const h = renderToStaticMarkup(<PeoplePanel rows={marked({ serverDeafened: true })} />);
    expect(h).toContain('<span class="icon-off server">');
    expect(h).toContain('aria-label="Áudio desativado no servidor"');
  });

  it("shows no mark for an unblocked person", () => {
    expect(renderToStaticMarkup(<PeoplePanel rows={marked({})} />)).not.toContain("icon-off");
  });
});
