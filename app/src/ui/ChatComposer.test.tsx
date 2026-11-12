import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { ChatComposer, composerKey, counterLabel, pasteImages, type PasteLike } from "./ChatComposer";

const render = (draft: string, disabled = false, notice: string | null = null) =>
  renderToStaticMarkup(
    <ChatComposer
      place="Sala principal"
      draft={draft}
      onDraft={() => {}}
      onSend={() => {}}
      onImages={() => {}}
      notice={notice}
      disabled={disabled}
    />,
  );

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
});
