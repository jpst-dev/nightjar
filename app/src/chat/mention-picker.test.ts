import { describe, expect, it } from "vitest";
import type { User } from "@api/index";
import { insertMention, mentionQuery, pickerItems } from "./mention-picker";

const user = (id: number, username: string, disabled = false): User => ({
  id,
  username,
  is_admin: false,
  disabled,
});

/** `text` with the caret marked by `|`. */
const at = (marked: string) => mentionQuery(marked.replace("|", ""), marked.indexOf("|"));

describe("mentionQuery", () => {
  it("query_after_at", () => {
    expect(at("oi @b|")).toEqual({ start: 3, query: "b" });
    expect(at("oi @|")).toEqual({ start: 3, query: "" });
    expect(at("@jp.si|")).toEqual({ start: 0, query: "jp.si" });
    expect(at("a@b|")).toBeNull();
    expect(at("@b c|")).toBeNull();
    expect(at("@@b|")).toBeNull();
    expect(at("oi|")).toBeNull();
    expect(at("é@b|")).toBeNull();
  });
});

const users = [user(1, "ana"), user(2, "Bia"), user(3, "bruno"), user(4, "beto", true), user(5, "caio")];

describe("pickerItems", () => {
  it("the_at_list_filter", () => {
    const names = (q: string, meId = 1) =>
      pickerItems(q, users, meId, () => false).map((i) => (i.kind === "user" ? i.username : "@todos"));
    // Me and disabled users are left out; name order; todos last.
    expect(names("")).toEqual(["Bia", "bruno", "caio", "@todos"]);
    expect(names("", 2)).toEqual(["ana", "bruno", "caio", "@todos"]);
    expect(names("b")).toEqual(["Bia", "bruno"]);
    expect(names("BR")).toEqual(["bruno"]);
    expect(names("to")).toEqual(["@todos"]);
    expect(names("zzz")).toEqual([]);
    expect(names("be")).toEqual([]);
    const many = Array.from({ length: 12 }, (_, i) => user(100 + i, `u${String(i).padStart(2, "0")}`));
    const eight = pickerItems("u", many, 1, () => false);
    expect(eight).toHaveLength(8);
    expect(eight.every((i) => i.kind === "user")).toBe(true);
    const full = pickerItems("", many, 1, () => false);
    expect(full).toHaveLength(9);
    expect(full[8]).toEqual({ kind: "everyone" });
  });

  it("in_call_is_marked", () => {
    const items = pickerItems("b", users, 1, (id) => id === 3);
    expect(items).toEqual([
      { kind: "user", id: 2, username: "Bia", inCall: false },
      { kind: "user", id: 3, username: "bruno", inCall: true },
    ]);
  });
});

describe("insertMention", () => {
  it("insert_mention_adds_one_space", () => {
    expect(insertMention("oi @b", 5, 3, "bia")).toEqual({ text: "oi @bia ", caret: 8 });
    expect(insertMention("oi @b x", 5, 3, "bia")).toEqual({ text: "oi @bia x", caret: 8 });
    expect(insertMention("@", 1, 0, "jp.silva")).toEqual({ text: "@jp.silva ", caret: 10 });
  });
});
