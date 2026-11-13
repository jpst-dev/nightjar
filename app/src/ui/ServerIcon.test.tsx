import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { iconShown, ServerIcon } from "./ServerIcon";

describe("iconShown", () => {
  it("shows a url that has not failed", () => {
    expect(iconShown("/files/a", null)).toBe(true);
  });
  it("hides the url that failed, but not a new one", () => {
    expect(iconShown("/files/a", "/files/a")).toBe(false);
    expect(iconShown("/files/b", "/files/a")).toBe(true);
  });
  it("hides a missing url", () => {
    expect(iconShown(null, null)).toBe(false);
    expect(iconShown("", null)).toBe(false);
  });
});

describe("ServerIcon", () => {
  it("renders the image with the url", () => {
    const html = renderToStaticMarkup(<ServerIcon src="/files/a" className="side-icon" fallback={<i id="fb" />} />);
    expect(html).toContain('<img class="side-icon"');
    expect(html).toContain('src="/files/a"');
    expect(html).not.toContain('id="fb"');
  });
  it("renders the fallback without a url", () => {
    const html = renderToStaticMarkup(<ServerIcon src={null} className="side-icon" fallback={<i id="fb" />} />);
    expect(html).toContain('id="fb"');
    expect(html).not.toContain("<img");
  });
});
