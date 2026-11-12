import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fitBox } from "../chat/image-file";
import { copy } from "../copy";
import { ChatImage, imageSrc, type ChatImageProps } from "./ChatImage";

const base: ChatImageProps = {
  src: "https://srv/files/abc",
  width: 1920,
  height: 1080,
  alt: "Imagem de ana",
  hidden: false,
};
const render = (over: Partial<ChatImageProps> = {}) => renderToStaticMarkup(<ChatImage {...base} {...over} />);

/** The props of the first element in `el`'s tree that `pick` accepts (the component holds no hooks). */
function findProps(el: ReactElement, pick: (p: Record<string, unknown>) => boolean): Record<string, unknown> | null {
  const props = el.props as Record<string, unknown>;
  if (pick(props)) return props;
  const children = ([] as unknown[]).concat(props.children ?? []);
  for (const c of children) {
    if (c && typeof c === "object" && "props" in c) {
      const found = findProps(c as ReactElement, pick);
      if (found) return found;
    }
  }
  return null;
}

describe("ChatImage", () => {
  it("inline_image_reserves_its_fitted_box", () => {
    const box = fitBox(1920, 1080, 400, 300);
    expect(box).toEqual({ width: 400, height: 225 });
    const html = render();
    // The width and the ratio: the height is reserved, and a narrower column (the side panel) scales the box
    // down without changing its shape (`max-width: 100%` in shell.css).
    expect(html).toContain(`style="width:${box.width}px;aspect-ratio:${box.width} / ${box.height}"`);
    expect(html).toMatch(/<img[^>]*src="https:\/\/srv\/files\/abc"/);
    // A tall strip stays inside the box and never collapses.
    expect(render({ width: 1, height: 5000 })).toContain('style="width:1px;aspect-ratio:1 / 300"');
    // A smaller image keeps its own size.
    expect(render({ width: 120, height: 80 })).toContain('style="width:120px;aspect-ratio:120 / 80"');
  });

  it("pending_image_shows_progress_and_cancel", () => {
    const calls: string[] = [];
    const html = render({ progress: 0.62, onCancel: () => calls.push("cancel") });
    expect(html).toContain('class="chat-img uploading"');
    expect(html).toContain(copy.chat.image.sending(62));
    expect(html).toContain("Enviando… 62 %");
    expect(html).toContain('<i style="width:62%"></i>');
    expect(html).toContain(`aria-label="${copy.chat.image.cancel}"`);
    // Not a button that opens the viewer while it is still uploading.
    expect(html).not.toMatch(/<button[^>]*class="chat-img[" ]/);

    const cancel = findProps(
      ChatImage({ ...base, progress: 0.62, onCancel: () => calls.push("cancel") }),
      (p) => p["aria-label"] === copy.chat.image.cancel,
    );
    (cancel!.onClick as () => void)();
    expect(calls).toEqual(["cancel"]);
    // The fraction is shown in whole percents.
    expect(render({ progress: 0.004 })).toContain("Enviando… 0 %");
    expect(render({ progress: 1 })).toContain('<i style="width:100%"></i>');
  });

  it("image_is_a_button_that_opens_the_viewer", () => {
    const calls: string[] = [];
    const html = render({ onOpen: () => calls.push("open") });
    const label = copy.chat.image.alt("ana");
    expect(html).toMatch(new RegExp(`<button type="button" class="chat-img" aria-label="${label}"`));
    expect(copy.chat.image.alt("ana")).toBe("Imagem de ana");
    const button = findProps(ChatImage({ ...base, onOpen: () => calls.push("open") }), (p) => p.type === "button");
    (button!.onClick as () => void)();
    expect(calls).toEqual(["open"]);
    // Without `onOpen` (the delete dialog's quote) it is not a button.
    expect(render()).not.toContain("<button");
  });

  it("images_are_not_drawn_while_the_window_is_hidden", () => {
    for (const over of [{}, { onOpen: () => {} }, { progress: 0.3, onCancel: () => {} }]) {
      const hidden = render({ ...over, hidden: true });
      expect(hidden).not.toContain("<img");
      // The box keeps its size, so the list does not jump when the window shows again.
      expect(hidden).toContain('style="width:400px;aspect-ratio:400 / 225"');
      expect(render({ ...over, hidden: false })).toContain("<img");
    }
  });

  it("a dragged image is not offered as a file to drop back", () => {
    expect(render()).toContain('draggable="false"');
  });

  it("image_src_is_the_server_url_and_the_path", () => {
    const image = { url: "/files/0123456789abcdef0123456789abcdef", width: 1, height: 1, content_type: "image/png" };
    expect(imageSrc("https://jpst.example.ts.net", image)).toBe(
      "https://jpst.example.ts.net/files/0123456789abcdef0123456789abcdef",
    );
  });
});
