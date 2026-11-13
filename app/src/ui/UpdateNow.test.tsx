import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createUpdateController, type UpdateController } from "../update/controller";
import type { Offer } from "../update/launch";
import { UpdateNow } from "./UpdateNow";

function controller(enabled: boolean, offer: Offer | null): UpdateController {
  const c = createUpdateController({
    native: {
      status: async () => ({ enabled, version: "0.2.0" }),
      check: async () => null,
      download: async () => "0.3.0",
      install: () => new Promise<void>(() => {}), // the process ends: never settles
    },
    saveTried: () => {},
    now: () => 0,
    afterLeave: async (fn) => fn(),
    setInterval: () => null,
    clearInterval: () => {},
  });
  c.start({ enabled, version: "0.2.0", offer });
  return c;
}

const html = (c: UpdateController) => renderToStaticMarkup(<UpdateNow update={c} />);
/** "class: text" of every button, in order, with " (disabled)" when it is. */
const buttons = (h: string) =>
  [...h.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map((m) => {
    const cls = /class="([^"]*)"/.exec(m[1])?.[1] ?? "";
    return `${cls}: ${m[2]}${m[1].includes("disabled") ? " (disabled)" : ""}`;
  });

describe("UpdateNow (update-required screen)", () => {
  it("renders_nothing_when_the_updater_is_off", () => {
    expect(html(controller(false, null))).toBe("");
  });

  it("without_an_offer_only_the_button", () => {
    expect(buttons(html(controller(true, null)))).toEqual(["btn btn-primary: Atualizar agora"]);
  });

  it("a_tried_offer_shows_the_notice_with_the_installer_download_above_the_button", () => {
    const h = html(controller(true, { version: "0.3.0", tried: true }));
    expect(h).toContain("O Nightjar 0.3.0 está pronto.");
    expect(h).not.toContain("Não foi possível procurar atualização.");
    expect(buttons(h)).toEqual([
      "btn btn-primary: Reiniciar e atualizar",
      "btn: Depois",
      "btn: Baixar o instalador",
      "btn btn-primary: Atualizar agora",
    ]);
  });

  it("the_button_is_disabled_while_an_install_starts", () => {
    const c = controller(true, { version: "0.3.0", tried: false });
    c.dispatch({ type: "install", inCall: false });
    expect(buttons(html(c))).toContain("btn btn-primary: Atualizar agora (disabled)");
  });
});
