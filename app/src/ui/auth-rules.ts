import { copy } from "../copy";

// Mirrors `validate_username` / `validate_password` in backend/src/auth/mod.rs: keep both in step.
// The backend stays the authority; these only let "Criar conta" show the rules before a submit.
export const USERNAME_LENGTH = { min: 3, max: 32 } as const;
export const PASSWORD_LENGTH = { min: 8, max: 128 } as const;
export const RESERVED_USERNAMES = ["todos", "admin", "system"] as const;
const USERNAME_CHARS = /^[A-Za-z0-9._-]*$/;

export type UsernameProblem = "chars" | "length" | "reserved";

/** Code points, like the backend's `chars().count()`. */
function length(s: string): number {
  return [...s].length;
}

/** Judges the username as the screen sends it (trimmed); characters first, then length, then reserved. */
export function usernameProblem(raw: string): UsernameProblem | null {
  const name = raw.trim();
  if (!USERNAME_CHARS.test(name)) return "chars";
  const n = length(name);
  if (n < USERNAME_LENGTH.min || n > USERNAME_LENGTH.max) return "length";
  if ((RESERVED_USERNAMES as readonly string[]).includes(name.toLowerCase())) return "reserved";
  return null;
}

/** The password as typed (never trimmed). */
export function passwordOk(password: string): boolean {
  const n = length(password);
  return n >= PASSWORD_LENGTH.min && n <= PASSWORD_LENGTH.max;
}

export type FieldHint = { text: string; bad: boolean } | null;

/**
 * Hints under the "Criar conta" fields. A forbidden character shows at once; a length or
 * reserved problem only after the field lost the focus once; the repeat mismatch after its
 * blur or once the repeat is as long as the password; an empty repeat only after a submit.
 * A problem always changes the text (never colour alone), so the live region announces it.
 */
export function registerHints(
  f: { username: string; password: string; repeat: string },
  touched: { username: boolean; password: boolean; repeat: boolean; submitted?: boolean },
): { username: { text: string; bad: boolean }; password: FieldHint; repeat: FieldHint } {
  const problem = usernameProblem(f.username);
  const username =
    problem === "chars"
      ? { text: copy.login.usernameBadChars, bad: true }
      : problem === "length" && touched.username
        ? { text: copy.login.usernameBadLength, bad: true }
        : problem === "reserved" && touched.username
          ? { text: copy.errors.byCode.reserved_username!, bad: true }
          : { text: copy.login.usernameHint, bad: false };
  const password =
    touched.password && f.password !== "" && !passwordOk(f.password)
      ? { text: copy.errors.byCode.invalid_password!, bad: true }
      : null;
  const repeat =
    f.repeat === ""
      ? touched.submitted && f.password !== ""
        ? { text: copy.login.repeatMissing, bad: true }
        : null
      : f.repeat !== f.password && (touched.repeat || length(f.repeat) >= length(f.password))
        ? { text: copy.login.passwordMismatch, bad: true }
        : null;
  return { username, password, repeat };
}
