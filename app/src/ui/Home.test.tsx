import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { Home, HomeAway, MicNudge } from "./Home";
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

  it("without a last list, or with no rooms in it, shows no caption and no list", () => {
    for (const none of [null, []]) {
      const html = renderToStaticMarkup(<HomeAway rooms={none} />);
      expect(html).not.toContain(copy.home.away.lastList);
      expect(html).not.toContain("<ul");
    }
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
  it("online rooms still offer Entrar", () => {
    const [primary, other] = rooms as [HomeRoom, HomeRoom];
    const html = renderToStaticMarkup(
      <Home
        view={{ kind: "rooms", headline: "h", line: null, primary, others: [other] }}
        onJoin={noop}
        onOpenAdmin={noop}
        onOpenSettings={noop}
      />,
    );
    expect(html).toContain(copy.shell.join("Geral"));
    expect(html).toContain(`>${copy.home.join}</button>`);
  });
});

describe("MicNudge", () => {
  it("points to the mic test with two buttons and starts nothing", () => {
    const html = renderToStaticMarkup(<MicNudge onOpenSettings={noop} initiallyShown />);
    expect(html).toContain('role="status"');
    expect(html).toContain(copy.home.micNudge.text);
    expect(html).toContain(copy.home.micNudge.open);
    expect(html).toContain(copy.home.micNudge.dismiss);
    expect(html).toContain('class="home-nudge"');
    expect(html.match(/<button/g)).toHaveLength(2);
  });

  it("renders nothing when not pending (no storage here)", () => {
    expect(renderToStaticMarkup(<MicNudge onOpenSettings={noop} />)).toBe("");
  });
});
