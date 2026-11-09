import { describe, expect, it } from "vitest";
import { copy } from "./copy";

describe("copy", () => {
  it("mute_failed_copy_mentions_deafen", () => {
    expect(copy.stage.muteFailedDeafen).toBe("Não deu para silenciar o microfone, então o áudio também voltou.");
  });

  it("has the spec text for an unreachable server", () => {
    expect(copy.connection.unreachable).toBe(
      "Não foi possível falar com o servidor. Confira se o Tailscale está ligado e conectado.",
    );
  });

  it("has a short message for a failed mute/unmute", () => {
    expect(copy.stage.muteFailed).toBe("Não foi possível mudar o microfone. Tente de novo.");
  });

  it("explains_a_call_dropped_by_the_same_account_joining_elsewhere", () => {
    expect(copy.stage.drop.elsewhere).toBe("A chamada caiu porque sua conta entrou de outro lugar.");
  });

  it("has retry and logout on the update-required screen", () => {
    expect(copy.update.retry).toBe("Tentar de novo");
    expect(copy.update.logout).toBe("Sair");
  });
});
