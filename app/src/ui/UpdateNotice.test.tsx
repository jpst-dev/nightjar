import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createUpdateController, type UpdateController } from "../update/controller";
import type { Offer } from "../update/launch";
import { UpdateNotice } from "./UpdateNotice";

function controller(offer: Offer | null): UpdateController {
  const c = createUpdateController({
    native: {
      status: async () => ({ enabled: true, version: "0.2.0" }),
      check: async () => null,
      download: async () => "0.3.0",
      install: () => new Promise<void>(() => {}),
    },
    saveTried: () => {},
    now: () => 0,
    afterLeave: async (fn) => fn(),
    setInterval: () => null,
    clearInterval: () => {},
  });
  c.start({ enabled: false, version: "0.2.0", offer });
  return c;
}

const html = (c: UpdateController, inCall = false) =>
  renderToStaticMarkup(<UpdateNotice update={c} inCall={inCall} />);
/** "class: text" of every button, in order. */
const buttons = (h: string) =>
  [...h.matchAll(/<button[^>]*class="([^"]*)"[^>]*>([^<]*)<\/button>/g)].map((m) => `${m[1]}: ${m[2]}`);

describe("UpdateNotice", () => {
  it("renders_nothing_without_an_offer_or_after_later", () => {
    expect(html(controller(null))).toBe("");
    const c = controller({ version: "0.3.0", tried: false });
    c.dispatch({ type: "later" });
    expect(html(c)).toBe("");
  });

  it("ready_offers_restart_and_later_as_an_info_banner", () => {
    const h = html(controller({ version: "0.3.0", tried: false }));
    expect(h).toContain('role="status"');
    expect(h).toContain("O Nightjar 0.3.0 está pronto.");
    expect(buttons(h)).toEqual(["btn btn-primary: Reiniciar e atualizar", "btn: Depois"]);
  });

  it("a_tried_offer_also_offers_the_installer_download", () => {
    const h = html(controller({ version: "0.3.0", tried: true }));
    expect(buttons(h)).toEqual([
      "btn btn-primary: Reiniciar e atualizar",
      "btn: Depois",
      "btn: Baixar o instalador",
    ]);
  });

  it("in_a_call_restart_asks_first", () => {
    const c = controller({ version: "0.3.0", tried: false });
    c.dispatch({ type: "install", inCall: true });
    const h = html(c, true);
    expect(h).toContain("Você vai sair da chamada para atualizar.");
    expect(buttons(h)).toEqual(["btn btn-primary: Atualizar agora", "btn: Depois"]);
  });
});
