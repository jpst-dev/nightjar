import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { messageFor } from "./errors";

describe("messageFor", () => {
  it("maps fixed kinds and known codes", () => {
    expect(messageFor({ kind: "unreachable" })).toBe(copy.connection.unreachable);
    expect(messageFor({ kind: "unauthorized" })).toBe(
      "Sua sessão terminou. Entre de novo.",
    );
    expect(messageFor({ kind: "api", status: 401, code: "invalid_credentials" })).toBe(
      "Usuário ou senha incorretos.",
    );
    expect(messageFor({ kind: "api", status: 429, code: "rate_limited" })).toBe(
      "Muitas tentativas. Espere alguns minutos e tente de novo.",
    );
  });

  it("unknown_code_message_includes_code", () => {
    expect(messageFor({ kind: "api", status: 500, code: "boom" })).toBe(
      "Algo deu errado (código: boom).",
    );
  });
});
