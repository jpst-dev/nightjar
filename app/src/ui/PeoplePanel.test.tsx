import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PeoplePanel } from "./PeoplePanel";

const rows = {
  online: [{ id: 2, name: "Ana", shown: "away" as const, line: "na Geral" }],
  offline: [
    { id: 3, name: "Bia", shown: "offline" as const, line: null },
    { id: 4, name: "Caio", shown: "offline" as const, line: null },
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
