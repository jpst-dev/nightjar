import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WindowControls } from "../lib/window-controls";
import { IN_TAB_ORDER, TitleBar, WinButton } from "./TitleBar";
import { windowButtons } from "./titlebar-model";

const fake: WindowControls = {
  minimize: () => {},
  toggleMaximize: () => {},
  close: () => {},
  watchMaximized: () => () => {},
};

const html = (p: { wide?: boolean; controls?: WindowControls | null; tag?: string | null } = {}) =>
  renderToStaticMarkup(
    <TitleBar wide={p.wide ?? false} controls={p.controls === undefined ? fake : p.controls} tag={p.tag} />,
  );

const buttons = (h: string) => h.match(/<button\b[^>]*>/g) ?? [];

describe("TitleBar", () => {
  it("renders_nothing_without_controls", () => expect(html({ controls: null })).toBe(""));

  it("strip_is_a_drag_region_with_a_labelled_group", () => {
    const h = html();
    expect(h).toMatch(/^<div class="titlebar" data-tauri-drag-region="">/);
    expect(html({ wide: true })).toMatch(/^<div class="titlebar wide" data-tauri-drag-region="">/);
    expect(h).toContain('role="group"');
    expect(h).toContain('aria-label="Janela"');
    const bs = buttons(h);
    expect(bs).toHaveLength(3);
    for (const b of bs) expect(b).toContain('type="button"');
    expect(bs.map((b) => /class="([^"]*)"/.exec(b)![1])).toEqual(["win-btn", "win-btn", "win-btn close"]);
    for (const label of ["Minimizar", "Maximizar", "Fechar"]) {
      expect(h).toContain(`title="${label}"`);
      expect(h).toContain(`aria-label="${label}"`);
    }
    expect(h.match(/<span class="win-face">/g)).toHaveLength(3);
    // Buttons are never drag regions.
    expect(bs.join("")).not.toContain("data-tauri-drag-region");
  });

  it("a_press_keeps_the_focus_where_it_was", () => {
    // Native caption buttons never take the focus: a click must not leave it on the button (Space/Enter would
    // repeat the action, and a modal's focus would escape).
    let pressed = 0;
    const props = WinButton({ button: windowButtons(false)[0]!, onPress: () => pressed++ }).props as {
      onMouseDown: (e: { preventDefault(): void }) => void;
      onClick: () => void;
    };
    let prevented = false;
    props.onMouseDown({ preventDefault: () => (prevented = true) });
    expect(prevented).toBe(true);
    props.onClick();
    expect(pressed).toBe(1);
  });

  it("a_test_build_shows_its_tag_before_the_buttons", () => {
    const h = html({ tag: "TESTE · 6d28ebb" });
    expect(h).toContain('<span class="build-tag">TESTE · 6d28ebb</span><div class="win-ctl"');
    expect(html()).not.toContain("build-tag");
    expect(html({ tag: null })).not.toContain("build-tag");
  });

  it("tab_order_follows_the_frame_check", () => {
    for (const b of buttons(html())) {
      if (IN_TAB_ORDER) expect(b).not.toContain("tabindex");
      else expect(b).toContain('tabindex="-1"');
    }
  });
});
