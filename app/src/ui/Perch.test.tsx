import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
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
      getVolume={() => 100}
      onVolume={() => {}}
      shareCards={[]}
      getShareVolume={() => 100}
      onShareVolume={() => {}}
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
});
