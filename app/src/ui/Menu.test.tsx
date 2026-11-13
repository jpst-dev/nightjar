import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MenuButton, MenuItems } from "./Menu";

describe("MenuItems", () => {
  it("hint_and_checked_render_and_plain_items_are_unchanged", () => {
    const h = renderToStaticMarkup(
      <MenuItems
        items={[
          { id: "plain", label: "Simples", icon: "bell" },
          { id: "hinted", label: "Ausente", mark: <i className="st" />, hint: "entra sozinho", checked: true },
          { id: "unchecked", label: "Outro", mark: <i className="st" />, checked: false },
        ]}
        onChoose={() => {}}
      />,
    );
    const buttons = h.match(/<button[^>]*>.*?<\/button>/g)!;
    // A plain item: as before.
    expect(buttons[0]).toContain('role="menuitem"');
    expect(buttons[0]).not.toContain("aria-checked");
    expect(buttons[0]).not.toContain("menu-hint");
    expect(buttons[0]).toMatch(/<\/svg>Simples<\/button>$/);
    // A checked item: a radio with the mark, the hint and the check.
    expect(buttons[1]).toContain('role="menuitemradio"');
    expect(buttons[1]).toContain('aria-checked="true"');
    expect(buttons[1]).toContain('<i class="st"></i>');
    expect(buttons[1]).toContain("entra sozinho");
    expect(buttons[1]).toContain("menu-hint");
    expect(buttons[1]).toContain("menu-check");
    // checked false: still a radio, not checked, no check mark.
    expect(buttons[2]).toContain('role="menuitemradio"');
    expect(buttons[2]).toContain('aria-checked="false"');
    expect(buttons[2]).not.toContain("menu-check");
  });
});

describe("MenuButton content", () => {
  it("content_replaces_icon_label_and_chevron", () => {
    const h = renderToStaticMarkup(
      <MenuButton label="Mudar status" icon="more" className="who" content={<b>jp</b>} items={[]} onSelect={() => {}} />,
    );
    expect(h).toContain('aria-haspopup="menu"');
    expect(h).toContain("<b>jp</b>");
    expect(h).not.toContain("<svg");
    expect(h).not.toContain("Mudar status</button>");
  });
});
