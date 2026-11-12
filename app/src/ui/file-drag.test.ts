import { describe, expect, it } from "vitest";
import { allowFileDrag, dropImages } from "./ChatView";
import { guardFileDrag, installFileDragGuard } from "./file-drag";

/** A drag event as the handlers see it: `preventDefault` marks it, like the real one. */
function drag(types: string[], files: File[] = []) {
  const log: string[] = [];
  const e = {
    dataTransfer: { types, files, dropEffect: "none" },
    defaultPrevented: false,
    preventDefault() {
      log.push("prevented");
      e.defaultPrevented = true;
    },
  };
  return { e, log };
}

describe("the window's file drag guard", () => {
  it("a file drag outside the chat never opens the file", () => {
    const over = drag(["Files"]);
    over.e.dataTransfer.dropEffect = "copy";
    guardFileDrag(over.e);
    expect(over.log).toEqual(["prevented"]);
    expect(over.e.dataTransfer.dropEffect).toBe("none");

    const dropped = drag(["Files"], [new File(["x"], "a.png", { type: "image/png" })]);
    guardFileDrag(dropped.e);
    expect(dropped.log).toEqual(["prevented"]);
  });

  it("leaves drags without files alone", () => {
    const text = drag(["text/plain", "text/html"]);
    text.e.dataTransfer.dropEffect = "move";
    guardFileDrag(text.e);
    expect(text.log).toEqual([]);
    expect(text.e.dataTransfer.dropEffect).toBe("move");
    const none = { dataTransfer: null, defaultPrevented: false, preventDefault: () => {} };
    expect(() => guardFileDrag(none)).not.toThrow();
  });

  it("the chat's own drop still sends: the guard leaves a drag the chat took", () => {
    const over = drag(["Files"]);
    allowFileDrag(over.e, "send");
    guardFileDrag(over.e);
    expect(over.e.dataTransfer.dropEffect).toBe("copy");
    expect(over.log).toEqual(["prevented"]);

    const sent: File[][] = [];
    const png = new File(["x"], "a.png", { type: "image/png" });
    const dropped = drag(["Files"], [png]);
    dropImages(dropped.e, "send", (f) => sent.push(f));
    guardFileDrag(dropped.e);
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
    const remove = installFileDragGuard(target);
    expect([...listeners.keys()].sort()).toEqual(["dragover", "drop"]);

    const over = drag(["Files"]);
    listeners.get("dragover")!(over.e as unknown as Event);
    expect(over.log).toEqual(["prevented"]);

    remove();
    expect(listeners.size).toBe(0);
  });
});
