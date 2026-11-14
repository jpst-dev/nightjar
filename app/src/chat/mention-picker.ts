// The composer's `@` list model (plan 4d, D8). Pure: indexes are into the string (UTF-16), as a textarea's.

import type { User } from "@api/index";
import { foldName, shownName } from "../state/people";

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

export type PickerItem =
  | { kind: "user"; id: number; username: string; shown: string; avatar: string | null; inCall: boolean }
  | { kind: "everyone" };

/**
 * The list for `query`: active users except me whose login starts with it (any case) or a word of whose shown name
 * starts with it (any case, accents ignored), in shown-name order, at most 8; then "todos" when it starts with the
 * query too.
 */
export function pickerItems(
  query: string,
  users: User[],
  meId: number,
  inCall: (id: number) => boolean,
): PickerItem[] {
  const q = query.toLowerCase();
  const fq = foldName(query);
  const matches = (u: User) =>
    u.username.toLowerCase().startsWith(q) ||
    foldName(shownName(u))
      .split(/\s+/)
      .some((w) => w.startsWith(fq));
  const items: PickerItem[] = users
    .filter((u) => !u.disabled && u.id !== meId && matches(u))
    .sort((a, b) => shownName(a).localeCompare(shownName(b)))
    .slice(0, MAX_USERS)
    .map((u) => ({
      kind: "user",
      id: u.id,
      username: u.username,
      shown: shownName(u),
      avatar: u.avatar ?? null,
      inCall: inCall(u.id),
    }));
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

/**
 * "Mencionar" (the person menu): `@login ` at the caret, after a space when a word ends right before it (so the `@`
 * starts a mention). The new caret is after the inserted space.
 */
export function mentionAt(text: string, caret: number, login: string): { text: string; caret: number } {
  const before = text[caret - 1];
  const lead = before !== undefined && !/\s/.test(before) ? " " : "";
  const at = caret + lead.length;
  return insertMention(text.slice(0, caret) + lead + text.slice(caret), at, at, login);
}

/** What the composer keeps for the `@` list. */
export type PickerField = {
  draft: string;
  /** The caret while the selection is collapsed; null for a range or before the field reports one. */
  caret: number | null;
  focused: boolean;
  /** The `@` of a token whose list was closed with Esc: it stays closed while the caret is in that token. */
  closedAt: number | null;
  /** The active option, for the token and query (`PickerView.key`) it was chosen in. */
  choice: { key: string; index: number };
};

/** The open list: its token (`start` up to `caret`), its options and the active one. */
export type PickerView = { start: number; caret: number; key: string; items: PickerItem[]; active: number };

/**
 * The list for the field, or null when closed: closed unless the field has the focus and a collapsed caret right
 * after an `@` token, something matches, and that token was not closed with Esc. The active option is the choice
 * made for this token and query (held at the last option), else the first: a new query starts at the top.
 */
export function pickerView(
  f: PickerField,
  users: User[],
  meId: number,
  inCall: (id: number) => boolean,
): PickerView | null {
  if (!f.focused || f.caret === null) return null;
  const caret = Math.min(f.caret, f.draft.length);
  const token = mentionQuery(f.draft, caret);
  if (token === null || token.start === f.closedAt) return null;
  const items = pickerItems(token.query, users, meId, inCall);
  if (items.length === 0) return null;
  const key = `${token.start}:${token.query}`;
  const active = f.choice.key === key ? Math.min(f.choice.index, items.length - 1) : 0;
  return { start: token.start, caret, key, items, active };
}

/** `closedAt` once the caret is at `caret` in `text`: kept only while the caret is still in that token. */
export function keepClosed(text: string, caret: number | null, closedAt: number | null): number | null {
  if (closedAt === null || caret === null) return null;
  return mentionQuery(text, caret)?.start === closedAt ? closedAt : null;
}

/** The choice after an arrow in the open list; it wraps at both ends. */
export function moveChoice(view: PickerView, dir: "up" | "down"): { key: string; index: number } {
  const n = view.items.length;
  return { key: view.key, index: (view.active + (dir === "down" ? 1 : n - 1)) % n };
}
