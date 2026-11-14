import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Icon, type IconName } from "./icons";

const redesignIcons: IconName[] = [
  "shield",
  "pip",
  "chart",
  "expand",
  "collapse",
  "close",
  "volume",
  "swap",
  "stop",
  "chev",
  "user",
  "info",
  "alert",
  "chat",
  "edit",
  "trash",
  "winMin",
  "winMax",
  "winRestore",
  "hash",
  "at",
  "bell",
  "bellOff",
  "more",
  "check",
  "people",
  "noise",
];

describe("Icon", () => {
  it.each(redesignIcons)("%s_renders_an_svg_with_at_least_one_child", (name) => {
    expect(renderToStaticMarkup(<Icon name={name} />)).toMatch(/^<svg[^>]*><[a-z]/);
  });

  it("mute_and_menu_drawings_are_the_credited_ones", () => {
    // design/README.md, "Third-party drawings": Feather's bell and more-horizontal; the sketch's own crossed bell.
    expect(renderToStaticMarkup(<Icon name="bell" />)).toContain(
      '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0"></path>',
    );
    expect(renderToStaticMarkup(<Icon name="bellOff" />)).toContain(
      '<path d="M8.5 5.2A6 6 0 0 1 18 10v4l1.5 2.5M6 9.5V14l-1.5 2.5h10M10 20h4M3 3l18 18"></path>',
    );
    expect(renderToStaticMarkup(<Icon name="more" />)).toContain(
      '<circle cx="12" cy="12" r="1"></circle><circle cx="19" cy="12" r="1"></circle><circle cx="5" cy="12" r="1"></circle>',
    );
  });

  it("people_drawing_is_the_credited_one", () => {
    // design/README.md, "Third-party drawings": Feather's users, with the same geometry.
    expect(renderToStaticMarkup(<Icon name="people" />)).toContain(
      '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle>' +
        '<path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"></path>',
    );
  });

  it("headOff_mask_id_is_unique_per_instance_and_valid_in_url", () => {
    const html = renderToStaticMarkup(
      <>
        <Icon name="headOff" />
        <Icon name="headOff" />
      </>,
    );
    const ids = [...html.matchAll(/<mask id="([^"]*)"/g)].map((m) => m[1]!);
    const refs = [...html.matchAll(/mask="url\(#([^)]*)\)"/g)].map((m) => m[1]!);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(refs).toEqual(ids);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z][\w-]*$/);
  });
});
