import { copy } from "../copy";

export type AppError =
  | { kind: "unreachable" }
  | { kind: "unauthorized" }
  | { kind: "api"; status: number; code: string };

export function messageFor(e: AppError): string {
  if (e.kind === "unreachable") return copy.connection.unreachable;
  if (e.kind === "unauthorized") return copy.errors.unauthorized;
  return Object.hasOwn(copy.errors.byCode, e.code)
    ? copy.errors.byCode[e.code]!
    : copy.errors.unknown(e.code);
}
