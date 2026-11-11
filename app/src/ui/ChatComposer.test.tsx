import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { ChatComposer, composerKey, counterLabel } from "./ChatComposer";

const render = (draft: string, disabled = false) =>
  renderToStaticMarkup(
    <ChatComposer place="Sala principal" draft={draft} onDraft={() => {}} onSend={() => {}} disabled={disabled} />,
  );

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

  it("keeps the draft while disabled", () => {
    expect(render("rascunho", true)).toContain(">rascunho</textarea>");
  });
});
