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

  it("formats_chat_day_labels_with_pt_br_months", () => {
    expect(copy.chat.date(12, 10)).toBe("12 de novembro");
    expect(copy.chat.date(1, 0)).toBe("1 de janeiro");
    expect(copy.chat.date(31, 11, 2025)).toBe("31 de dezembro de 2025");
    const months = Array.from({ length: 12 }, (_, m) => copy.chat.date(1, m).slice("1 de ".length));
    expect(months).toEqual([
      "janeiro",
      "fevereiro",
      "março",
      "abril",
      "maio",
      "junho",
      "julho",
      "agosto",
      "setembro",
      "outubro",
      "novembro",
      "dezembro",
    ]);
  });

  it("names the chat buttons by room", () => {
    expect(copy.chat.open("Sala principal")).toBe("Abrir chat de Sala principal");
  });

  it("names_a_room_chat_button_with_its_mention_count", () => {
    expect(copy.chat.openWithMentions("Jogatina", 1)).toBe("Abrir chat de Jogatina, 1 menção");
    expect(copy.chat.openWithMentions("Jogatina", 3)).toBe("Abrir chat de Jogatina, 3 menções");
    expect(copy.chat.openWithMentions("Jogatina", 150)).toBe("Abrir chat de Jogatina, 150 menções");
  });

  it("chat_open_with_unread", () => {
    expect(copy.chat.openWithUnread("Jogatina")).toBe("Abrir chat de Jogatina, mensagens não lidas");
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

describe("image copy (plan 4b, provisional)", () => {
  it("pins_the_image_strings", () => {
    expect(copy.chat.image.add).toBe("Enviar imagem");
    expect(copy.chat.image.sending(42)).toBe("Enviando… 42 %");
    expect(copy.chat.image.cancel).toBe("Cancelar envio");
    expect(copy.chat.image.alt("ana")).toBe("Imagem de ana");
    expect(copy.chat.image.close).toBe("Fechar imagem");
    expect(copy.chat.image.escCloses).toBe("Esc fecha");
    expect(copy.chat.image.unreadable).toBe("Não deu para ler essa imagem.");
    expect(copy.chat.image.notReady).toBe("Espere o chat carregar para mandar imagens.");
  });

  it("maps_the_upload_error_codes", () => {
    expect(copy.errors.byCode.unsupported_media_type).toBe("Só dá para mandar imagens PNG, JPEG, GIF ou WebP.");
    expect(copy.errors.byCode.upload_too_large).toBe("A imagem passa de 25 MB.");
    expect(copy.errors.byCode.image_too_large).toBe("Imagem grande demais (máx. 50 megapixels).");
    expect(copy.errors.byCode.invalid_image).toBe("Não deu para anexar a imagem.");
  });
});
