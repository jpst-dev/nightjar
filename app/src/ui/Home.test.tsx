import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { Home, HomeAway } from "./Home";
import type { HomeRoom } from "./home-model";

const noop = () => {};
const rooms: HomeRoom[] = [
  { id: 1, name: "Geral", people: [] },
  { id: 2, name: "Jogatina", people: [{ id: 7, name: "ana", photo: null }] },
];

describe("HomeAway", () => {
  it("says what is wrong and what to check", () => {
    const html = renderToStaticMarkup(<HomeAway rooms={null} />);
    expect(html).toContain(`<h1>${copy.home.away.title}</h1>`);
    expect(html).toContain(copy.home.away.hint);
    expect(copy.home.away.hint).toContain("Tailscale");
  });

  it("without a last list shows no caption and no list", () => {
    const html = renderToStaticMarkup(<HomeAway rooms={null} />);
    expect(html).not.toContain(copy.home.away.lastList);
    expect(html).not.toContain("<ul");
  });

  it("shows the last list read-only: rooms and people, nothing to click", () => {
    const html = renderToStaticMarkup(<HomeAway rooms={rooms} />);
    expect(html).toContain(copy.home.away.lastList);
    expect(html).toContain('class="home-rooms stale"');
    expect(html).toContain("Geral");
    expect(html).toContain(copy.home.empty);
    expect(html).toContain("Jogatina");
    expect(html).toContain("ana");
    expect(html).not.toContain("<button");
    expect(html).not.toContain("tabindex");
    expect(html).not.toContain('role="status"');
  });
});

describe("Home", () => {
  it("renders nothing while away until the grace ends", () => {
    const html = renderToStaticMarkup(<Home view={{ kind: "away", rooms }} onJoin={noop} onOpenAdmin={noop} />);
    expect(html).toBe("");
  });

  it("online rooms still offer Entrar", () => {
    const [primary, other] = rooms as [HomeRoom, HomeRoom];
    const html = renderToStaticMarkup(
      <Home
        view={{ kind: "rooms", headline: "h", line: null, primary, others: [other] }}
        onJoin={noop}
        onOpenAdmin={noop}
      />,
    );
    expect(html).toContain(copy.shell.join("Geral"));
    expect(html).toContain(`>${copy.home.join}</button>`);
  });
});
