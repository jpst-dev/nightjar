import type { MessagePreview } from "@api/index";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { copy } from "../copy";

const openUrl = vi.hoisted(() => vi.fn(async (_href: string) => {}));
vi.mock("../chat/open-url", () => ({ openUrl }));

import { ChatPreview, openPreview, previewLabel } from "./ChatPreview";

const image = { url: "/files/thumb1", width: 1280, height: 720, content_type: "image/jpeg" };
const full: MessagePreview = {
  url: "https://example.com/a",
  site: "example.com",
  title: "Um título",
  description: "Uma descrição",
  image,
};
const render = (preview: MessagePreview, over: { imagesHidden?: boolean; tabIndex?: number } = {}) =>
  renderToStaticMarkup(<ChatPreview preview={preview} serverUrl="https://srv" imagesHidden={false} {...over} />);

describe("ChatPreview", () => {
  beforeEach(() => openUrl.mockClear());

  it("card_shows_site_title_description_and_thumbnail", () => {
    const html = render(full);
    expect(html).toMatch(
      /<span class="chat-preview-site">example\.com<\/span><span class="chat-preview-title">Um título<\/span><span class="chat-preview-desc">Uma descrição<\/span>/,
    );
    expect(html).toContain('class="chat-preview-thumb"');
    expect(html).toMatch(/<img src="https:\/\/srv\/files\/thumb1" alt=""[^>]*loading="lazy"/);
  });

  it("no_image_no_thumbnail", () => {
    const html = render({ ...full, image: null });
    expect(html).not.toContain("chat-preview-thumb");
    expect(html).not.toContain("<img");
  });

  it("hidden_window_draws_no_img", () => {
    const html = render(full, { imagesHidden: true });
    expect(html).toContain("chat-preview-thumb");
    expect(html).not.toContain("<img");
  });

  it("missing_fields_are_left_out", () => {
    const html = render({ url: "https://example.com/a", title: "Só título" });
    expect(html).toContain("chat-preview-title");
    expect(html).not.toContain("chat-preview-site");
    expect(html).not.toContain("chat-preview-desc");
  });

  it("card_is_a_button_with_label", () => {
    const html = render(full, { tabIndex: -1 });
    expect(html).toMatch(/^<button type="button" class="chat-preview"/);
    expect(html).toContain(`aria-label="${copy.chat.preview.open("Um título")}"`);
    expect(html).toContain('tabindex="-1"');
    expect(copy.chat.preview.open("x")).toBe("Abrir x no navegador");
  });

  it("label_is_title_then_site_then_url", () => {
    expect(previewLabel(full)).toBe("Um título");
    expect(previewLabel({ url: "https://e.com/a", site: "e.com" })).toBe("e.com");
    expect(previewLabel({ url: "https://e.com/a" })).toBe("https://e.com/a");
  });

  it("text_is_not_markup", () => {
    const html = render({ ...full, title: "<b>x</b>" });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>");
  });

  it("click_opens_the_url_in_the_system_browser", () => {
    openPreview(full);
    expect(openUrl).toHaveBeenCalledWith("https://example.com/a");
  });
});
