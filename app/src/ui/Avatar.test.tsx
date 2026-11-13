import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Avatar } from "./Avatar";

describe("Avatar", () => {
  it("status renders the mark class", () => {
    const html = renderToStaticMarkup(<Avatar id={1} name="Ana" status="away" />);
    expect(html).toContain("st st-away");
  });

  it("renders no mark without status", () => {
    const html = renderToStaticMarkup(<Avatar id={1} name="Ana" />);
    expect(html).not.toContain("st-");
    expect(html).not.toContain('class="st');
  });

  it("avatar renders the photo", () => {
    const html = renderToStaticMarkup(<Avatar id={1} name="Ana" photo="http://h/files/a.webp" />);
    expect(html).toContain('<img src="http://h/files/a.webp" alt="" draggable="false"/>');
    expect(html).not.toContain(">A<");
  });

  it("avatar falls back to initials", () => {
    expect(renderToStaticMarkup(<Avatar id={1} name="Ana" />)).toContain(">A<");
    expect(renderToStaticMarkup(<Avatar id={1} name="Ana" photo={null} />)).not.toContain("<img");
  });
});
