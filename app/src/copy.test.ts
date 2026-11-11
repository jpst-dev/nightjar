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

  it("has the chat sketch's strings", () => {
    expect(copy.chat.placeholder("Sala principal")).toBe("Mensagem em Sala principal");
    expect(copy.chat.at("Hoje", "21:05")).toBe("Hoje às 21:05");
    expect(copy.chat.inCall(4)).toBe("4 na chamada");
    expect(copy.chat.sending).toBe("enviando…");
    expect([copy.chat.failed, copy.chat.retry, copy.chat.discard]).toEqual([
      "Não foi enviada",
      "Tentar de novo",
      "Descartar",
    ]);
    expect(copy.chat.editHint).toEqual({ saveKey: "Enter", save: "salva", cancelKey: "Esc", cancel: "cancela" });
    expect(copy.chat.confirmDelete.body).toBe("Ela some para todos na sala, e não dá para desfazer.");
  });

  it("names the chat buttons by room", () => {
    expect(copy.chat.open("Sala principal")).toBe("Abrir chat de Sala principal");
  });

  it("maps the chat's error codes", () => {
    expect(copy.errors.byCode.empty_message).toBe("A mensagem está vazia.");
    expect(copy.errors.byCode.message_too_long).toBe("A mensagem passa de 4.000 caracteres.");
    expect(copy.errors.byCode.invalid_client_id).toBe("Algo deu errado ao enviar.");
    expect(copy.errors.byCode.invalid_query).toBe("Algo deu errado ao carregar as mensagens.");
  });

  it("warns_that_deleting_a_room_deletes_its_chat_history", () => {
    expect(copy.admin.channels.confirmDelete("Sala principal")).toBe(
      "Apagar Sala principal? Quem estiver nele sai da chamada. O histórico do chat será apagado junto.",
    );
  });
});
