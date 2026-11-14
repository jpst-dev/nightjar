import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { Perch, type PerchProps } from "./Perch";
import type { Tile } from "./shell-model";

const tile = (over: Partial<Tile>): Tile => ({
  id: 2,
  name: "Ana",
  photo: null,
  isMe: false,
  speaking: false,
  micMuted: false,
  deafened: false,
  sharing: false,
  serverMuted: false, serverDeafened: false, localMuted: false,
  ...over,
});

const render = (t: Tile, over: Partial<PerchProps> = {}) =>
  renderToStaticMarkup(
    <Perch
      tiles={[t]}
      openPersonId={null}
      onOpenPerson={() => {}}
      windowHidden={false}
      strip={false}
      {...over}
    />,
  );

const rings = (html: string) => html.match(/canto-ring/g)?.length ?? 0;

describe("Perch", () => {
  it("draws the canto's two rings around someone speaking", () => {
    expect(rings(render(tile({ speaking: true })))).toBe(2);
    expect(rings(render(tile({ speaking: false })))).toBe(0);
  });

  it("has no rings while the window is hidden, and the avatar keeps its speaking state", () => {
    const html = render(tile({ speaking: true }), { windowHidden: true });
    expect(rings(html)).toBe(0);
    expect(html).toContain("avatar-xl speaking");
  });

  it("says the mute state to screen readers only in the strip, where .st is not displayed", () => {
    const muted = tile({ micMuted: true });
    expect(render(muted, { strip: true })).toContain('<span class="sr-only">microfone desligado</span>');
    expect(render(muted, { strip: false })).not.toContain("sr-only");
    expect(render(tile({ speaking: true }), { strip: true })).not.toContain("sr-only");
  });

  it("a server mark on the badge carries the server class and label; an own mark does not", () => {
    const muted = render(tile({ serverMuted: true }));
    expect(muted).toContain(`<span class="perch-badge server" title="${copy.moderation.serverMuted}">`);
    const deafened = render(tile({ serverDeafened: true }));
    expect(deafened).toContain(`<span class="perch-badge server" title="${copy.moderation.serverDeafened}">`);
    const own = render(tile({ micMuted: true }));
    expect(own).toContain('<span class="perch-badge">');
    expect(own).not.toContain("perch-badge server");
  });

  it("every tile, mine too, is a button that opens the person's dialog", () => {
    for (const t of [tile({}), tile({ isMe: true })]) {
      const html = render(t);
      expect(html).toMatch(/<button type="button" class="perch-person"[^>]*aria-haspopup="dialog"/);
      expect(html).toContain('aria-expanded="false"');
    }
    expect(render(tile({}), { openPersonId: 2 })).toContain('class="perch-person open"');
    // Where Shell finds the tile again when the perch re-rows it.
    expect(render(tile({}))).toMatch(/<button[^>]*class="perch-person"[^>]*data-person="2"/);
  });

  it("a person I muted for myself shows the grey mark", () => {
    const html = render(tile({ localMuted: true }));
    expect(html).toContain('class="perch-badge local"');
    expect(html).toContain('aria-label="Silenciado para mim"');
    expect(render(tile({}))).not.toContain("Silenciado para mim");
  });
});
