import { describe, expect, it, vi } from "vitest";
import { createLayerStack, menuMove, trapIndex } from "./layers";

function key(k: string) {
  return { key: k, preventDefault: vi.fn(), stopPropagation: vi.fn() };
}

describe("createLayerStack", () => {
  it("Escape closes only the top layer", () => {
    const stack = createLayerStack();
    const popover = vi.fn();
    const dialog = vi.fn();
    stack.push(popover);
    stack.push(dialog);
    const e = key("Escape");
    expect(stack.handleKey(e)).toBe(true);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(popover).not.toHaveBeenCalled();
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
  });

  it("after the top layer pops, the next Escape reaches the one below", () => {
    const stack = createLayerStack();
    const popover = vi.fn();
    const dialog = vi.fn();
    stack.push(popover);
    const pop = stack.push(dialog);
    pop();
    stack.handleKey(key("Escape"));
    expect(popover).toHaveBeenCalledTimes(1);
    expect(dialog).not.toHaveBeenCalled();
  });

  it("popping a lower layer keeps the top one on top", () => {
    const stack = createLayerStack();
    const a = vi.fn();
    const b = vi.fn();
    const popA = stack.push(a);
    stack.push(b);
    popA();
    stack.handleKey(key("Escape"));
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
  });

  it("pop is idempotent and does not remove another layer", () => {
    const stack = createLayerStack();
    const a = vi.fn();
    const popA = stack.push(a);
    popA();
    const b = vi.fn();
    stack.push(b);
    popA();
    stack.handleKey(key("Escape"));
    expect(b).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys and an empty stack", () => {
    const stack = createLayerStack();
    const e = key("Escape");
    expect(stack.handleKey(e)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    const a = vi.fn();
    stack.push(a);
    expect(stack.handleKey(key("Enter"))).toBe(false);
    expect(a).not.toHaveBeenCalled();
  });

  it("the same handler pushed twice is two layers", () => {
    const stack = createLayerStack();
    const a = vi.fn();
    const pop1 = stack.push(a);
    stack.push(a);
    pop1();
    stack.handleKey(key("Escape"));
    expect(a).toHaveBeenCalledTimes(1);
    expect(stack.handleKey(key("Escape"))).toBe(true);
  });
});

describe("yielding layers", () => {
  it("a_yielding_top_layer_passes_escape_to_the_one_below", () => {
    const stack = createLayerStack();
    const dialog = vi.fn();
    const chat = vi.fn();
    let modalOpen = true;
    stack.push(dialog);
    // The chat's layer mounted after the dialog (a join resolving while Settings is open) yields to it.
    stack.push(chat, () => modalOpen);
    expect(stack.handleKey(key("Escape"))).toBe(true);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(chat).not.toHaveBeenCalled();
    modalOpen = false;
    stack.handleKey(key("Escape"));
    expect(chat).toHaveBeenCalledTimes(1);
  });

  it("every_layer_yielding_leaves_escape_to_the_browser", () => {
    const stack = createLayerStack();
    const chat = vi.fn();
    stack.push(chat, () => true);
    const e = key("Escape");
    expect(stack.handleKey(e)).toBe(false);
    expect(chat).not.toHaveBeenCalled();
    expect(e.preventDefault).not.toHaveBeenCalled();
  });
});

describe("trapIndex", () => {
  it("wraps Tab from the last to the first and Shift+Tab from the first to the last", () => {
    expect(trapIndex(3, 2, false)).toBe(0);
    expect(trapIndex(3, 0, true)).toBe(2);
  });

  it("lets the browser move focus inside the range", () => {
    expect(trapIndex(3, 0, false)).toBeNull();
    expect(trapIndex(3, 1, true)).toBeNull();
  });

  it("focus outside the dialog goes to the first (or last with Shift)", () => {
    expect(trapIndex(3, -1, false)).toBe(0);
    expect(trapIndex(3, -1, true)).toBe(2);
  });

  it("nothing focusable: keep focus where it is", () => {
    expect(trapIndex(0, -1, false)).toBeNull();
  });
});

describe("menuMove", () => {
  it("moves one step inside the range", () => {
    expect(menuMove(3, 0, "ArrowDown")).toBe(1);
    expect(menuMove(3, 2, "ArrowUp")).toBe(1);
  });

  it("down from the last wraps to the first", () => {
    expect(menuMove(3, 2, "ArrowDown")).toBe(0);
  });

  it("up from the first wraps to the last", () => {
    expect(menuMove(3, 0, "ArrowUp")).toBe(2);
  });

  it("Home and End go to the ends from anywhere", () => {
    expect(menuMove(3, 1, "Home")).toBe(0);
    expect(menuMove(3, 1, "End")).toBe(2);
  });

  it("a single item stays where it is", () => {
    for (const key of ["ArrowDown", "ArrowUp", "Home", "End"] as const) {
      expect(menuMove(1, 0, key)).toBe(0);
    }
  });
});
