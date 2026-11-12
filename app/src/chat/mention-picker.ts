// The composer's `@` list model (plan 4d, D8). Pure: indexes are into the string (UTF-16), as a textarea's.

import type { User } from "@api/index";

const NAME_CHAR = /[A-Za-z0-9_.-]/;
const LETTER_OR_DIGIT = /[\p{Alphabetic}\p{N}]/u;
const MAX_USERS = 8;

/**
 * The `@` token the caret sits at the end of: `start` is the `@`'s index and `query` what follows it up to the
 * caret. Null when the caret is not right after `@` plus name characters, or the `@` does not start a mention
 * (the same start rule as the finder).
 */
export function mentionQuery(text: string, caret: number): { start: number; query: string } | null {
  let i = caret;
  while (i > 0 && NAME_CHAR.test(text[i - 1]!)) i--;
  if (i === 0 || text[i - 1] !== "@") return null;
  const start = i - 1;
  const before = [...text.slice(0, start)].pop();
  if (before !== undefined && (LETTER_OR_DIGIT.test(before) || "_.-/@".includes(before))) return null;
  return { start, query: text.slice(i, caret) };
}

export type PickerItem = { kind: "user"; id: number; username: string; inCall: boolean } | { kind: "everyone" };

/**
 * The list for `query`: active users except me whose name starts with it (any case), in name order, at most 8;
 * then "todos" when it starts with the query too.
 */
export function pickerItems(
  query: string,
  users: User[],
  meId: number,
  inCall: (id: number) => boolean,
): PickerItem[] {
  const q = query.toLowerCase();
  const items: PickerItem[] = users
    .filter((u) => !u.disabled && u.id !== meId && u.username.toLowerCase().startsWith(q))
    .sort((a, b) => a.username.localeCompare(b.username))
    .slice(0, MAX_USERS)
    .map((u) => ({ kind: "user", id: u.id, username: u.username, inCall: inCall(u.id) }));
  if ("todos".startsWith(q)) items.push({ kind: "everyone" });
  return items;
}

/**
 * Replaces the token `text[start, caret)` with `@name` and one space (none added when a space already follows
 * the caret). The new caret is after that space.
 */
export function insertMention(
  text: string,
  caret: number,
  start: number,
  name: string,
): { text: string; caret: number } {
  const next = text[caret];
  const spaced = next !== undefined && /\s/.test(next);
  const inserted = `@${name}`;
  const head = text.slice(0, start) + inserted;
  return spaced
    ? { text: head + text.slice(caret), caret: head.length + 1 }
    : { text: `${head} ${text.slice(caret)}`, caret: head.length + 1 };
}
