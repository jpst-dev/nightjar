import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { afterCheck, checkLine } from "./update-model";

describe("afterCheck", () => {
  it("latest_depends_on_where", () => {
    expect(afterCheck("latest", "settings")).toBe("latest");
    expect(afterCheck("latest", "required")).toBe("none");
  });
  it("failed_and_offer", () => {
    expect(afterCheck("failed", "settings")).toBe("failed");
    expect(afterCheck("failed", "required")).toBe("failed");
    expect(afterCheck("offer", "settings")).toBe("idle");
    expect(afterCheck("offer", "required")).toBe("idle");
  });
});

describe("checkLine", () => {
  it("lines", () => {
    expect(checkLine("latest", "settings")).toBe("Você já está na versão mais nova.");
    expect(checkLine("none", "required")).toBe(
      "Ainda não há uma versão nova publicada. Fale com quem cuida do servidor.",
    );
    expect(checkLine("failed", "settings")).toBe("Não foi possível procurar atualização.");
    expect(checkLine("searching", "required")).toBe(copy.update.searching);
    expect(checkLine("idle", "settings")).toBeNull();
  });
});
