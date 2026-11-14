import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import type { User } from "@api/index";
import { pickerView, type PickerItem } from "../chat/mention-picker";
import {
  applyMention,
  ChatComposer,
  composerKey,
  counterLabel,
  fieldKey,
  MentionPicker,
  pasteImages,
  pickerAria,
  pickerKey,
  type ChatComposerProps,
  type PasteLike,
} from "./ChatComposer";

const user = (id: number, username: string): User => ({ id, username, is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null });
const users = [user(1, "jp"), user(2, "bia"), user(3, "lu"), user(4, "cri")];

const renderWith = (over: Partial<ChatComposerProps>) =>
  renderToStaticMarkup(
    <ChatComposer
      place="Sala principal"
      draft=""
      onDraft={() => {}}
      onSend={() => {}}
      onImages={() => {}}
      disabled={false}
      users={users}
      meId={1}
      serverUrl="http://srv"
      inCall={(id) => id === 2}
      {...over}
    />,
  );
const render = (draft: string, disabled = false, notice: string | null = null) =>
  renderWith({ draft, disabled, notice });

const file = (name: string, type: string) => new File(["x"], name, { type });
/** A paste carrying `files` and `text` (its `text/plain`), recording what the handler did. */
function paste(files: File[], text = "") {
  const log: string[] = [];
  const getData = (type: string) => (type === "text/plain" ? text : "");
  const e: PasteLike = { clipboardData: { files, getData }, preventDefault: () => log.push("prevented") };
  return { e, log };
}

const enter = { key: "Enter", shiftKey: false, isComposing: false };

describe("ChatComposer", () => {
  it("shows the room in the placeholder", () => {
    expect(render("")).toContain(`placeholder="${copy.chat.placeholder("Sala principal")}"`);
  });

  it("counter_appears_at_3900_and_turns_danger_above_4000", () => {
    expect(counterLabel(3899)).toBeNull();
    expect(counterLabel(3900)).toBe("3.900 / 4.000");
    expect(counterLabel(3962)).toBe("3.962 / 4.000");
    expect(counterLabel(12001)).toBe("12.001 / 4.000");

    expect(render("x".repeat(3899))).not.toContain("chat-counter");
    expect(render("x".repeat(3962))).toContain('<span class="chat-counter">3.962 / 4.000</span>');
    expect(render("x".repeat(4000))).toContain('<span class="chat-counter">4.000 / 4.000</span>');
    expect(render("x".repeat(4001))).toContain('<span class="chat-counter over">4.001 / 4.000</span>');
    // Characters are Unicode scalar values, like the server's count.
    expect(render("😀".repeat(3900))).toContain(">3.900 / 4.000<");
  });

  it("enter_sends_shift_enter_breaks_and_blank_long_or_disabled_does_nothing", () => {
    expect(composerKey(enter, "oi", false)).toBe("send");
    expect(composerKey({ ...enter, shiftKey: true }, "oi", false)).toBe("default");
    expect(composerKey({ ...enter, isComposing: true }, "oi", false)).toBe("default");
    expect(composerKey({ ...enter, key: "a" }, "oi", false)).toBe("default");
    expect(composerKey(enter, " \n\t ", false)).toBe("block");
    expect(composerKey(enter, "x".repeat(4001), false)).toBe("block");
    expect(composerKey(enter, ` ${"x".repeat(4000)}\n`, false)).toBe("send");
    expect(composerKey(enter, "oi", true)).toBe("block");
  });

  it("plus_button_opens_the_file_picker_for_the_four_types", () => {
    const html = render("");
    expect(html).toMatch(new RegExp(`<button type="button" class="chat-plus" aria-label="${copy.chat.image.add}"`));
    expect(html).toContain('accept="image/png,image/jpeg,image/gif,image/webp"');
    expect(html).toMatch(/<input type="file"[^>]*multiple=""/);
    // The picker is reached through the + only: the input is out of the tab order and the accessibility tree.
    expect(html).toMatch(/<input type="file"[^>]*hidden=""/);
    // The + sits at the composer's left, before the field.
    expect(html.indexOf("chat-plus")).toBeLessThan(html.indexOf("chat-input"));
    // Blocked with the rest of the composer until the chat is ready.
    expect(render("", true)).toMatch(/<button type="button" class="chat-plus"[^>]*disabled=""/);
    expect(render("")).not.toMatch(/<button type="button" class="chat-plus"[^>]*disabled=""/);
  });

  it("paste_takes_only_image_files", () => {
    const sent: File[][] = [];
    const png = file("print.png", "image/png");
    const gif = file("gg.gif", "image/gif");

    const withFiles = paste([png, gif]);
    pasteImages(withFiles.e, (f) => sent.push(f));
    expect(sent).toEqual([[png, gif]]);
    expect(withFiles.log).toEqual(["prevented"]);

    // Text only (no files): a normal text paste, left to the field.
    const text = paste([]);
    pasteImages(text.e, (f) => sent.push(f));
    expect(text.log).toEqual([]);
    expect(sent).toHaveLength(1);
    const typed = paste([], "oi");
    pasteImages(typed.e, (f) => sent.push(f));
    expect(typed.log).toEqual([]);
    expect(sent).toHaveLength(1);

    // Files with blank text (a screenshot, "Copiar imagem"): still images.
    const blank = paste([png], " \n\t");
    pasteImages(blank.e, (f) => sent.push(f));
    expect(sent).toEqual([[png, gif], [png]]);
    expect(blank.log).toEqual(["prevented"]);

    // No clipboard data at all: nothing happens either.
    const log: string[] = [];
    pasteImages({ clipboardData: null, preventDefault: () => log.push("prevented") }, (f) => sent.push(f));
    expect(log).toEqual([]);
    expect(sent).toHaveLength(2);
  });

  it("paste_with_plain_text_stays_text: Excel's cells are not sent as a picture", () => {
    const sent: File[][] = [];
    // Office puts a bitmap next to the text; Chromium turns it into an image/png file of the paste.
    const cells = paste([file("image.png", "image/png")], "Nome\tPontos\nbia\t12\n");
    pasteImages(cells.e, (f) => sent.push(f));
    expect(sent).toEqual([]);
    expect(cells.log).toEqual([]);
  });

  it("shows a refused image's reason above the field", () => {
    const reason = copy.errors.byCode.unsupported_media_type!;
    expect(render("", false, reason)).toContain(`<p class="chat-hint chat-err chat-notice" role="alert">${reason}</p>`);
    expect(render("")).not.toContain('role="alert"');
  });

  it("keeps the draft while disabled", () => {
    expect(render("rascunho", true)).toContain(">rascunho</textarea>");
  });

  it("picker_renders_the_sketch_list", () => {
    const items: PickerItem[] = [
      { kind: "user", id: 2, username: "bia", shown: "bia", avatar: null, inCall: true },
      { kind: "user", id: 3, username: "lu", shown: "Lu Dias", avatar: "lu.webp", inCall: false },
      { kind: "everyone" },
    ];
    const m = copy.chat.mentions;
    const html = renderToStaticMarkup(
      <MentionPicker items={items} serverUrl="http://srv" active={0} onPick={() => {}} onActive={() => {}} onClose={() => {}} id="mp" />,
    );
    expect(html).toContain(`>${m.group}<`);
    expect(html).toContain(`>${m.inCall}<`);
    expect(html.match(new RegExp(m.inCall, "g"))).toHaveLength(1);
    expect(html).toContain('class="mention-picker-sep"');
    expect(html).toContain(`>${m.everyone}<`);
    expect(html).toContain(`>${m.everyoneHint}<`);
    expect(html).toContain(`>${m.footer}<`);
    expect(html).toContain('role="listbox" id="mp"');
    expect(html.match(/role="option"/g)).toHaveLength(3);
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1);
    expect(html).toMatch(/id="mp-0"[^>]*aria-selected="true"/);
    // The order of the sketch: people, the separator, then todos.
    expect(html.indexOf(">@bia<")).toBeLessThan(html.indexOf(">@lu<"));
    expect(html.indexOf(">@lu<")).toBeLessThan(html.indexOf("mention-picker-sep"));
    expect(html.indexOf("mention-picker-sep")).toBeLessThan(html.indexOf(`>${m.everyone}<`));

    // The login alone when the shown name is the login; `shown · @login` (and the photo) when it differs.
    expect(html).toContain('<span class="mention-picker-name"><span class="mention-picker-login">@bia</span></span>');
    expect(html).toContain('Lu Dias · <span class="mention-picker-login">@lu</span>');
    expect(html).toContain('src="http://srv/files/lu.webp"');

    // Only "todos" matches: no people label and no separator.
    const only = renderToStaticMarkup(
      <MentionPicker
        items={[{ kind: "everyone" }]}
        serverUrl="http://srv"
        active={0}
        onPick={() => {}}
        onActive={() => {}}
        onClose={() => {}}
        id="mp"
      />,
    );
    expect(only).not.toContain(`>${m.group}<`);
    expect(only).not.toContain("mention-picker-sep");
  });

  it("picker_key_mapping", () => {
    const k = (key: string, over: Partial<{ shiftKey: boolean; isComposing: boolean }> = {}) =>
      pickerKey({ key, shiftKey: false, isComposing: false, ...over });
    expect(k("ArrowUp")).toBe("up");
    expect(k("ArrowDown")).toBe("down");
    expect(k("Enter")).toBe("pick");
    expect(k("Tab")).toBe("pick");
    expect(k("Escape")).toBe("close");
    expect(k("Enter", { shiftKey: true })).toBeNull();
    expect(k("Tab", { shiftKey: true })).toBeNull();
    expect(k("Enter", { isComposing: true })).toBeNull();
    expect(k("ArrowDown", { isComposing: true })).toBeNull();
    expect(k("a")).toBeNull();
  });

  it("composer_aria_when_open", () => {
    const view = pickerView(
      { draft: "vou chamar o @b", caret: 15, focused: true, closedAt: null, choice: { key: "", index: 0 } },
      users,
      1,
      (id) => id === 2,
    );
    const pick = () => {};
    // The field's attributes and the list they point at, rendered the way ChatComposer renders them.
    const html = renderToStaticMarkup(
      <>
        <textarea {...pickerAria("mp", view)} />
        <MentionPicker items={view!.items} serverUrl="http://srv" active={view!.active} onPick={pick} onActive={pick} onClose={pick} id="mp" />
      </>,
    );
    const field = /<textarea[^>]*>/.exec(html)![0];
    expect(field).toContain('aria-autocomplete="list"');
    expect(field).toContain('aria-expanded="true"');
    expect(field).toContain('aria-controls="mp"');
    expect(field).toContain('aria-activedescendant="mp-0"');
    expect(html).toContain('role="listbox" id="mp"');
    expect(html).toMatch(/id="mp-0"[^>]*aria-selected="true"/);
    // `@b` lists bia (in a call) and nobody else; "todos" does not start with "b".
    expect(html).toContain(">@bia<");
    expect(html).not.toContain(">@lu<");
    expect(html).not.toContain(`>${copy.chat.mentions.everyone}<`);

    // Closed: no list, and the field says so.
    expect(pickerAria("mp", null)).toEqual({ "aria-autocomplete": "list", "aria-expanded": false });
    // The composer as mounted (no focus yet) renders closed even with a token at the end.
    const closed = renderWith({ draft: "vou chamar o @b" });
    expect(closed).toContain('aria-autocomplete="list"');
    expect(closed).toContain('aria-expanded="false"');
    expect(closed).not.toContain("aria-controls");
    expect(closed).not.toContain("aria-activedescendant");
    expect(closed).not.toContain('role="listbox"');
  });

  it("enter_with_the_list_open_picks_and_never_sends", () => {
    const k = (key: string, open: boolean, over: Partial<{ shiftKey: boolean; isComposing: boolean }> = {}) =>
      fieldKey({ key, shiftKey: false, isComposing: false, ...over }, open, "oi @b", false);
    // Open: the list's keys.
    expect(k("Enter", true)).toBe("pick");
    expect(k("Tab", true)).toBe("pick");
    expect(k("ArrowUp", true)).toBe("up");
    expect(k("ArrowDown", true)).toBe("down");
    // Esc is the list's Escape layer, never the field's.
    expect(k("Escape", true)).toBe("default");
    // Shift+Enter is still a new line; Enter while an IME composes is still the IME's.
    expect(k("Enter", true, { shiftKey: true })).toBe("default");
    expect(k("Enter", true, { isComposing: true })).toBe("default");
    // Closed: the composer's own keys (Enter sends; arrows and Tab are the field's).
    expect(k("Enter", false)).toBe("send");
    expect(k("ArrowDown", false)).toBe("default");
    expect(k("Tab", false)).toBe("default");
    expect(fieldKey({ key: "Enter", shiftKey: false, isComposing: false }, false, " ", false)).toBe("block");
  });
});

describe("Mencionar (the person menu)", () => {
  const field = (start: number, end = start) => {
    const f = { selectionStart: start, selectionEnd: end, focused: 0, focus: () => void f.focused++ };
    return f;
  };

  it("a new mention.seq inserts @bob and focuses", () => {
    const drafts: string[] = [];
    const f = field(3);
    const r = applyMention(f, null, { login: "bob", seq: 1 }, "oi ", (t) => drafts.push(t));
    expect(drafts).toEqual(["oi @bob "]);
    expect(f.focused).toBe(1);
    expect(r).toEqual({ seen: 1, caret: 8 });
  });

  it("the same seq twice inserts once", () => {
    const drafts: string[] = [];
    const f = field(0);
    const first = applyMention(f, null, { login: "bob", seq: 4 }, "", (t) => drafts.push(t));
    const again = applyMention(f, first.seen, { login: "bob", seq: 4 }, "@bob ", (t) => drafts.push(t));
    expect(drafts).toEqual(["@bob "]);
    expect(f.focused).toBe(1);
    expect(again).toEqual({ seen: 4, caret: null });
  });

  it("no mention does nothing", () => {
    const drafts: string[] = [];
    expect(applyMention(field(0), null, undefined, "", (t) => drafts.push(t))).toEqual({ seen: null, caret: null });
    expect(drafts).toEqual([]);
  });

  it("inserts at the caret, apart from a word before it", () => {
    const drafts: string[] = [];
    applyMention(field(2), null, { login: "bob", seq: 1 }, "oivem", (t) => drafts.push(t));
    expect(drafts).toEqual(["oi @bob vem"]);
  });
});
