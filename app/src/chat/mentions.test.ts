import { describe, expect, it } from "vitest";
import type { Message } from "@api/index";
import { findMentions, mentionsMe, splitMentions } from "./mentions";

// The same users and rows as `find_mentions_case_table` in backend/src/mentions.rs.
const active = [
  { id: 1, username: "jp" },
  { id: 2, username: "jp.silva" },
  { id: 3, username: "Bia" },
];

const table: [string, number[], boolean][] = [
  ["@jp oi", [1], false],
  ["oi @JP,", [1], false],
  ["@jp.", [1], false],
  ["@jp-", [1], false],
  ["oi @jp...", [1], false],
  ["@jp._-", [1], false],
  ["@jp.silva", [2], false],
  ["@jpx", [], false],
  ["joao@jp.com", [], false],
  ["ação@jp", [], false],
  ["é@jp", [], false],
  ["https://x.com/@jp", [], false],
  ["@@jp", [], false],
  ["(@jp)", [1], false],
  ['"\n@bia', [3], false],
  ["@jp @JP @bia", [1, 3], false],
  ["@bia @jp", [1, 3], false],
  ["@todos", [], true],
  ["@Todos!", [], true],
  ["@todosx", [], false],
  ["@", [], false],
  ["@ jp", [], false],
];

describe("findMentions", () => {
  it("find_mentions_case_table", () => {
    for (const [body, ids, everyone] of table) {
      expect(findMentions(body, active), body).toEqual({ userIds: ids, everyone });
    }
  });
});

const join = (pieces: { text: string }[]) => pieces.map((p) => p.text).join("");

describe("splitMentions", () => {
  it("split_mentions_styles_only_stored_names", () => {
    const text = "@jp e @bia";
    const pieces = splitMentions(text, (name) => (name.toLowerCase() === "jp" ? { me: true } : null));
    expect(pieces).toEqual([
      { kind: "mention", text: "@jp", me: true },
      { kind: "text", text: " e @bia" },
    ]);
    expect(join(pieces)).toBe(text);
  });

  it("split_drops_trailing_punctuation_and_keeps_the_input", () => {
    const text = "oi @jp... e joao@jp.com";
    const pieces = splitMentions(text, (name) => (name === "jp" ? { me: false } : null));
    expect(pieces).toEqual([
      { kind: "text", text: "oi " },
      { kind: "mention", text: "@jp", me: false },
      { kind: "text", text: "... e joao@jp.com" },
    ]);
    expect(join(pieces)).toBe(text);
  });

  it("split_without_stored_names_is_one_text_piece", () => {
    expect(splitMentions("@jp @todos", () => null)).toEqual([{ kind: "text", text: "@jp @todos" }]);
    expect(splitMentions("", () => null)).toEqual([]);
  });
});

const message = (over: Partial<Message>): Message => ({
  id: 1,
  channel_id: 1,
  author_id: 2,
  client_id: "c",
  body: "",
  created_at: 0,
  edited_at: null,
  mentions: [],
  mentions_everyone: false,
  ...over,
});

describe("mentionsMe", () => {
  it("own_message_is_not_tinted", () => {
    expect(mentionsMe(message({ author_id: 1, mentions_everyone: true }), 1)).toBe(false);
    expect(mentionsMe(message({ author_id: 1, mentions: [1] }), 1)).toBe(false);
    expect(mentionsMe(message({ author_id: 2, mentions_everyone: true }), 1)).toBe(true);
    expect(mentionsMe(message({ author_id: 2, mentions: [3, 1] }), 1)).toBe(true);
    expect(mentionsMe(message({ author_id: 2, mentions: [3] }), 1)).toBe(false);
  });

  it("message_without_mention_fields_mentions_nobody", () => {
    // A server rolled back to the pre-4d build sends messages without the mention fields.
    const old = { ...message({ author_id: 2 }), mentions: undefined, mentions_everyone: undefined } as unknown as Message;
    expect(mentionsMe(old, 1)).toBe(false);
  });
});
