import { copy } from "./copy";
import type { Session } from "./settings/settings";
import { passwordOk, usernameProblem } from "./ui/auth-rules";

export const APP_API_VERSION = 1;

export type StartupDecision =
  | { screen: "main"; session: Session }
  | { screen: "login"; notice: string | null };

/** Session present -> main (and connect); absent -> login; a rejected session shows the unauthorized notice (the caller clears it). */
export function decideStartup(session: Session | null, unauthorized: boolean): StartupDecision {
  if (session && unauthorized) {
    return { screen: "login", notice: copy.errors.unauthorized };
  }
  if (session) return { screen: "main", session };
  return { screen: "login", notice: null };
}

/**
 * Text for the update-required screen. A 0/0 range means the server closed with 4000
 * without telling its range: unknown, so use the generic app text.
 */
export function versionScreenText(appVersion: number, serverMin: number, serverMax: number): string {
  return appIsOutdated(appVersion, serverMin, serverMax) ? copy.update.appOutdated : copy.update.serverOutdated;
}

/** True when the app is the side to update (same rule as versionScreenText; 0/0 = unknown range). */
export function appIsOutdated(appVersion: number, serverMin: number, serverMax: number): boolean {
  if (serverMin === 0 && serverMax === 0) return true;
  return appVersion < serverMin;
}

export type AuthMode = "login" | "register";

/**
 * The checks that need no server answer (everything but the invite rule): the login screen runs
 * them before `GET /api/setup`, so a sign-up with a broken rule sends nothing.
 */
export function accountFormError(
  mode: AuthMode,
  f: { username: string; password: string; repeat: string },
): string | null {
  if (!f.username.trim() || !f.password) return copy.login.missingFields;
  if (mode !== "register") return null; // "Entrar" never judges: the server decides
  const problem = usernameProblem(f.username);
  if (problem === "chars" || problem === "length") return copy.errors.byCode.invalid_username!;
  if (problem === "reserved") return copy.errors.byCode.reserved_username!;
  if (!passwordOk(f.password)) return copy.errors.byCode.invalid_password!;
  if (f.repeat === "") return copy.login.repeatMissing;
  if (f.repeat !== f.password) return copy.login.passwordMismatch;
  return null;
}

/** The field that takes the focus after a submit refused with `error` (only the empty repeat, for now). */
export function accountErrorField(error: string): "repeat" | null {
  return error === copy.login.repeatMissing ? "repeat" : null;
}

/** Returns a user-facing error, or null when the form can be submitted. */
export function validateAuthForm(
  mode: AuthMode,
  f: { username: string; password: string; repeat: string; invite: string; needsFirstUser: boolean },
): string | null {
  const account = accountFormError(mode, f);
  if (account) return account;
  if (mode === "register" && !f.needsFirstUser && !f.invite.trim()) {
    return copy.errors.byCode.invite_required!;
  }
  return null;
}
