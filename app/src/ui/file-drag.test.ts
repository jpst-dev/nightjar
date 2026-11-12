import { describe, expect, it } from "vitest";
import { allowFileDrag, dropImages } from "./ChatView";
import { guardDrop, installDropGuard } from "./file-drag";

/** An element as the guard sees it (no DOM in the tests): its tag, an input's type, contenteditable. */
const el = (tagName: string, more: { type?: string; isContentEditable?: boolean } = {}) => ({
  tagName,
  isContentEditable: false,
  ...more,
});

/** A drag event as the handlers see it: `preventDefault` marks it, like the real one. */
function drag(types: string[], files: File[] = [], target: unknown = el("DIV")) {
  const log: string[] = [];
  const e = {
    dataTransfer: { types, files, dropEffect: "none" },
    defaultPrevented: false,
    target,
    preventDefault() {
      log.push("prevented");
      e.defaultPrevented = true;
    },
  };
  return { e, log };
}

describe("the window's drop guard", () => {
  it("a file drag outside the chat never opens the file", () => {
    const over = drag(["Files"]);
    over.e.dataTransfer.dropEffect = "copy";
    guardDrop(over.e);
    expect(over.log).toEqual(["prevented"]);
    expect(over.e.dataTransfer.dropEffect).toBe("none");

    const dropped = drag(["Files"], [new File(["x"], "a.png", { type: "image/png" })]);
    guardDrop(dropped.e);
    expect(dropped.log).toEqual(["prevented"]);
  });

  it("a file drag over a text field is cancelled too: only text drags keep the field's default", () => {
    const over = drag(["Files"], [], el("TEXTAREA"));
    guardDrop(over.e);
    expect(over.log).toEqual(["prevented"]);
  });

  it("a dropped link never navigates the webview away", () => {
    const over = drag(["text/uri-list", "text/plain"]);
    over.e.dataTransfer.dropEffect = "link";
    guardDrop(over.e);
    expect(over.log).toEqual(["prevented"]);
    expect(over.e.dataTransfer.dropEffect).toBe("none");

    const dropped = drag(["text/uri-list"], [], el("IMG"));
    guardDrop(dropped.e);
    expect(dropped.log).toEqual(["prevented"]);

    // Any other drag the page did not take, on a non-editable target, and one with no target or data at all.
    const html = drag(["text/html"], [], el("BUTTON"));
    guardDrop(html.e);
    expect(html.log).toEqual(["prevented"]);
    const bare = drag(["text/plain"], [], null);
    guardDrop(bare.e);
    expect(bare.log).toEqual(["prevented"]);
    const log: string[] = [];
    const none = { dataTransfer: null, defaultPrevented: false, target: null, preventDefault: () => log.push("p") };
    expect(() => guardDrop(none)).not.toThrow();
    expect(log).toEqual(["p"]);
  });

  it("text dragged onto an editable field keeps the browser default (it goes into the field)", () => {
    for (const target of [
      el("TEXTAREA"),
      el("INPUT", { type: "text" }),
      el("INPUT", { type: "search" }),
      el("INPUT"), // no type attribute: a text input
      el("DIV", { isContentEditable: true }),
    ]) {
      const text = drag(["text/plain", "text/html"], [], target);
      text.e.dataTransfer.dropEffect = "move";
      guardDrop(text.e);
      expect(text.log).toEqual([]);
      expect(text.e.dataTransfer.dropEffect).toBe("move");
    }
    // A link dragged into the field is text there too.
    const link = drag(["text/uri-list", "text/plain"], [], el("TEXTAREA"));
    guardDrop(link.e);
    expect(link.log).toEqual([]);
    // Inputs that take no text, and a field that takes no drop (the composer while the chat is not ready), are
    // not editable for this.
    for (const target of [
      ...["checkbox", "button", "range", "file"].map((type) => el("INPUT", { type })),
      { ...el("TEXTAREA"), disabled: true },
      { ...el("INPUT", { type: "text" }), readOnly: true },
    ]) {
      const over = drag(["text/uri-list", "text/plain"], [], target);
      guardDrop(over.e);
      expect(over.log).toEqual(["prevented"]);
    }
  });

  it("leaves an event the page already handled alone", () => {
    const handled = drag(["text/uri-list"]);
    handled.e.defaultPrevented = true;
    handled.e.dataTransfer.dropEffect = "copy";
    guardDrop(handled.e);
    expect(handled.log).toEqual([]);
    expect(handled.e.dataTransfer.dropEffect).toBe("copy");
  });

  it("the chat's own drop still sends: the guard leaves a drag the chat took", () => {
    const over = drag(["Files"]);
    allowFileDrag(over.e, "send");
    guardDrop(over.e);
    expect(over.e.dataTransfer.dropEffect).toBe("copy");
    expect(over.log).toEqual(["prevented"]);

    const sent: File[][] = [];
    const png = new File(["x"], "a.png", { type: "image/png" });
    const dropped = drag(["Files"], [png]);
    dropImages(dropped.e, "send", (f) => sent.push(f));
    guardDrop(dropped.e);
    expect(sent).toEqual([[png]]);
    expect(dropped.log).toEqual(["prevented"]);
  });

  it("is installed for dragover and drop, and removed by its cleanup", () => {
    const listeners = new Map<string, EventListener>();
    const target = {
      addEventListener: (type: string, fn: EventListener) => listeners.set(type, fn),
      removeEventListener: (type: string, fn: EventListener) => {
        if (listeners.get(type) === fn) listeners.delete(type);
      },
    } as unknown as Pick<EventTarget, "addEventListener" | "removeEventListener">;
    const remove = installDropGuard(target);
    expect([...listeners.keys()].sort()).toEqual(["dragover", "drop"]);

    const over = drag(["text/uri-list"]);
    listeners.get("dragover")!(over.e as unknown as Event);
    expect(over.log).toEqual(["prevented"]);

    remove();
    expect(listeners.size).toBe(0);
  });
});
