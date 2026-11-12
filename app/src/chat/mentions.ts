// Mentions in message text: the finder (the same rule as `find_mentions` in backend/src/mentions.rs,
// with the same case table in both test files), the display split and the "mentions me" check.
//
// A mention starts at an `@` at the start of the text or after a character that is not a letter or
// digit (any script), `_`, `.`, `-`, `/` or `@`. The name is the run of `[A-Za-z0-9_.-]` after it,
// compared without case. When nothing matches and the run ends in `.`, `-` or `_`, that character is
// dropped and the run is compared again, one character at a time.
//
// Rust's `char::is_alphanumeric` is `Alphabetic` or `Numeric`; `\p{Alphabetic}` and `\p{N}` agree with it.

import type { Message } from "@api/index";

const LETTER_OR_DIGIT = /[\p{Alphabetic}\p{N}]/u;
const NAME_CHAR = /[A-Za-z0-9_.-]/;
const DROPPABLE = "._-";

/** A character that, right before an `@`, means it is not the start of a mention. */
function blocksStart(c: string): boolean {
  return LETTER_OR_DIGIT.test(c) || "_.-/@".includes(c);
}

/** ASCII-only lowercase, like Rust's `eq_ignore_ascii_case`. */
function lower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** Every mention start in `chars` (code points): the index of its `@` and the name run after it. */
function tokens(chars: string[]): { at: number; run: string }[] {
  const found: { at: number; run: string }[] = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== "@") continue;
    const prev = i > 0 ? chars[i - 1]! : null;
    if (prev !== null && blocksStart(prev)) continue;
    let end = i + 1;
    while (end < chars.length && NAME_CHAR.test(chars[end]!)) end++;
    found.push({ at: i, run: chars.slice(i + 1, end).join("") });
  }
  return found;
}

/**
 * The first of `run` and its shorter forms (trailing `.`, `-`, `_` dropped one at a time) that `match`
 * accepts: the matched name and `match`'s result.
 */
function resolve<T>(run: string, match: (name: string) => T | null): { name: string; value: T } | null {
  let name = run;
  while (name.length > 0) {
    const value = match(name);
    if (value !== null) return { name, value };
    if (!DROPPABLE.includes(name[name.length - 1]!)) return null;
    name = name.slice(0, -1);
  }
  return null;
}

/** The active users' ids (sorted, each once) and whether the text has `@todos`. */
export function findMentions(
  text: string,
  active: { id: number; username: string }[],
): { userIds: number[]; everyone: boolean } {
  const ids = new Set<number>();
  let everyone = false;
  for (const { run } of tokens([...text])) {
    const hit = resolve<{ id: number } | "todos">(run, (name) => {
      const n = lower(name);
      if (n === "todos") return "todos";
      return active.find((u) => lower(u.username) === n) ?? null;
    });
    if (hit === null) continue;
    if (hit.value === "todos") everyone = true;
    else ids.add(hit.value.id);
  }
  return { userIds: [...ids].sort((a, b) => a - b), everyone };
}

export type MentionPiece = { kind: "text"; text: string } | { kind: "mention"; text: string; me: boolean };

/**
 * Splits `text` into plain text and styled mentions. A token is styled only when `stored` (given the name as
 * written, without the `@`) returns something: the server's stored mentions decide, never this finder alone.
 * The pieces' text joins back to the input.
 */
export function splitMentions(text: string, stored: (name: string) => { me: boolean } | null): MentionPiece[] {
  const chars = [...text];
  const pieces: MentionPiece[] = [];
  let plain = "";
  let pos = 0;
  const flush = () => {
    if (plain !== "") pieces.push({ kind: "text", text: plain });
    plain = "";
  };
  for (const { at, run } of tokens(chars)) {
    if (at < pos) continue;
    const hit = resolve(run, stored);
    if (hit === null) continue;
    const stop = at + 1 + [...hit.name].length;
    plain += chars.slice(pos, at).join("");
    flush();
    pieces.push({ kind: "mention", text: chars.slice(at, stop).join(""), me: hit.value.me });
    pos = stop;
  }
  plain += chars.slice(pos).join("");
  flush();
  return pieces;
}

/** Someone else's message that mentions me directly or with `@todos`. My own message never counts. */
export function mentionsMe(m: Message, meId: number): boolean {
  return m.author_id !== meId && (m.mentions_everyone === true || (m.mentions ?? []).includes(meId));
}
