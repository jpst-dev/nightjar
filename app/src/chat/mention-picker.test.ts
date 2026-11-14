import { describe, expect, it } from "vitest";
import type { User } from "@api/index";
import {
  insertMention,
  keepClosed,
  mentionQuery,
  moveChoice,
  pickerItems,
  pickerView,
  type PickerField,
} from "./mention-picker";

const user = (id: number, username: string, disabled = false): User => ({
  id,
  username,
  is_admin: false,
  server_muted: false,
  server_deafened: false,
  disabled,
  display_name: null,
  avatar: null,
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
      { kind: "user", id: 2, username: "Bia", shown: "Bia", avatar: null, inCall: false },
      { kind: "user", id: 3, username: "bruno", shown: "bruno", avatar: null, inCall: true },
    ]);
  });
});

describe("pickerItems with display names", () => {
  const named = (id: number, username: string, display_name: string | null): User => ({
    ...user(id, username),
    display_name,
  });
  const people = [named(2, "cri", "Carlos Souza"), named(3, "jp", "João"), named(4, "zed", null), named(5, "amy", "Zé")];
  const logins = (q: string) =>
    pickerItems(q, people, 1, () => false).map((i) => (i.kind === "user" ? i.username : "@todos"));

  it("picker matches the login prefix", () => {
    expect(logins("cr")).toEqual(["cri"]);
    expect(logins("ZED")).toEqual(["zed"]);
  });

  it("picker matches a word of the display name", () => {
    expect(logins("car")).toEqual(["cri"]);
    expect(logins("sou")).toEqual(["cri"]);
    expect(logins("ouza")).toEqual([]);
  });

  it("picker ignores accents in the display name", () => {
    expect(logins("jo")).toEqual(["jp"]);
    expect(logins("joa")).toEqual(["jp"]);
    expect(logins("ze")).toEqual(["amy", "zed"]);
  });

  it("picker sorts by shown name", () => {
    expect(logins("")).toEqual(["cri", "jp", "amy", "zed", "@todos"]);
  });

  it("picker inserts the login", () => {
    const item = pickerItems("car", people, 1, () => false)[0]!;
    expect(item).toMatchObject({ kind: "user", username: "cri", shown: "Carlos Souza" });
    const name = item.kind === "user" ? item.username : "";
    expect(insertMention("oi @car", 7, 3, name)).toEqual({ text: "oi @cri ", caret: 8 });
  });
});

describe("insertMention", () => {
  it("insert_mention_adds_one_space", () => {
    expect(insertMention("oi @b", 5, 3, "bia")).toEqual({ text: "oi @bia ", caret: 8 });
    expect(insertMention("oi @b x", 5, 3, "bia")).toEqual({ text: "oi @bia x", caret: 8 });
    expect(insertMention("@", 1, 0, "jp.silva")).toEqual({ text: "@jp.silva ", caret: 10 });
  });
});

describe("pickerView", () => {
  const people = [user(1, "jp"), user(2, "bia"), user(3, "bruno"), user(4, "lu")];
  const none = () => false;
  /** The field focused with the caret at `|`, nothing closed, no choice yet. */
  const field = (marked: string, over: Partial<PickerField> = {}): PickerField => ({
    draft: marked.replace("|", ""),
    caret: marked.indexOf("|"),
    focused: true,
    closedAt: null,
    choice: { key: "", index: 0 },
    ...over,
  });
  const view = (f: PickerField) => pickerView(f, people, 1, none);

  it("opens_on_a_token_with_matches_only", () => {
    const open = view(field("chama o @b|"))!;
    expect(open.start).toBe(8);
    expect(open.items.map((i) => (i.kind === "user" ? i.username : "todos"))).toEqual(["bia", "bruno"]);
    expect(open.active).toBe(0);
    // Not focused, a selected range, no token, or nothing matches: closed.
    expect(view(field("chama o @b|", { focused: false }))).toBeNull();
    expect(view(field("chama o @b|", { caret: null }))).toBeNull();
    expect(view(field("joao@b|"))).toBeNull();
    expect(view(field("chama o @x|"))).toBeNull();
    // A caret past the end (the draft changed under it) reads as the end.
    expect(view(field("@b", { caret: 9 }))?.start).toBe(0);
  });

  it("esc_closes_that_token_until_the_caret_leaves_it", () => {
    // Esc sets `closedAt` to the token's `@`: closed while typing on in that token.
    expect(view(field("oi @b|", { closedAt: 3 }))).toBeNull();
    expect(view(field("oi @br|", { closedAt: 3 }))).toBeNull();
    expect(keepClosed("oi @br", 6, 3)).toBe(3);
    // The caret leaves the token (a space, a move away, a range): `closedAt` clears, and a new `@` opens again.
    expect(keepClosed("oi @br ", 7, 3)).toBeNull();
    expect(keepClosed("oi @br", 1, 3)).toBeNull();
    expect(keepClosed("oi @br", null, 3)).toBeNull();
    expect(view(field("oi @br @b|", { closedAt: keepClosed("oi @br @b", 9, 3) }))?.start).toBe(7);
    // Back into the closed token after leaving it: open again (`closedAt` was cleared on the way out).
    expect(view(field("oi @b|", { closedAt: keepClosed("oi @b ", 6, 3) }))?.start).toBe(3);
    // Nothing closed stays nothing closed.
    expect(keepClosed("oi @b", 5, null)).toBeNull();
  });

  it("active_option_moves_wraps_and_resets_when_the_query_changes", () => {
    const first = view(field("@|"))!;
    expect(first.items).toHaveLength(4); // bia, bruno, lu, todos
    const down = moveChoice(first, "down");
    expect(view(field("@|", { choice: down }))!.active).toBe(1);
    expect(view(field("@|", { choice: moveChoice(first, "up") }))!.active).toBe(3);
    const last = view(field("@|", { choice: { key: first.key, index: 3 } }))!;
    expect(view(field("@|", { choice: moveChoice(last, "down") }))!.active).toBe(0);
    // The same choice after another letter: a new query starts at the first option.
    expect(view(field("@b|", { choice: down }))!.active).toBe(0);
    // A choice past the end of a shorter list (same key) is held at the last option.
    const b = view(field("@b|"))!;
    expect(view(field("@b|", { choice: { key: b.key, index: 7 } }))!.active).toBe(1);
  });
});
