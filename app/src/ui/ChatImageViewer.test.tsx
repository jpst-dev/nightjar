import type { User } from "@api/index";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { copy } from "../copy";
import { ChatImageViewer, viewerOpenFor, type ChatImageViewerProps } from "./ChatImageViewer";
import { createLayerStack } from "./layers";

const now = new Date(2026, 10, 11, 22, 0);
const bia: User = { id: 4, username: "bia", is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null };
const base: ChatImageViewerProps = {
  src: "https://srv/files/abc",
  width: 1600,
  height: 900,
  author: bia,
  authorId: 4,
  at: new Date(2026, 10, 11, 21, 20).getTime() / 1000,
  onClose: () => {},
  hidden: false,
  now,
};
const render = (over: Partial<ChatImageViewerProps> = {}) =>
  renderToStaticMarkup(<ChatImageViewer {...base} {...over} />);

describe("ChatImageViewer", () => {
  it("viewer_shows_author_time_close_and_hint", () => {
    const html = render();
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="avatar avatar-sm"');
    expect(html).toContain(">bia<");
    expect(html).toContain(copy.chat.at(copy.chat.today, "21:20"));
    expect(html).toMatch(new RegExp(`<button[^>]*aria-label="${copy.chat.image.close}"`));
    expect(html).toContain(`>${copy.chat.image.escCloses}<`);
    expect(html).toContain('src="https://srv/files/abc"');
    expect(html).toContain(`alt="${copy.chat.image.alt("bia")}"`);
  });

  it("names an unknown author by id", () => {
    expect(render({ author: undefined })).toContain(">#4<");
  });

  it("viewer_draws_no_image_while_the_window_is_hidden", () => {
    const html = render({ hidden: true });
    expect(html).not.toContain("<img");
    // Still open, and the box keeps its place.
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('class="viewer-img"');
  });

  it("gives the image its size as attributes only: the ratio before decode, the CSS caps the drawn size", () => {
    const img = /<img[^>]*>/.exec(render({ width: 16000, height: 40 }))?.[0];
    expect(img).toBeDefined();
    expect(img).toContain('width="16000"');
    expect(img).toContain('height="40"');
    expect(img).not.toContain("style=");
  });

  it("tab_stays_inside_the_viewer: the close button is the only tab stop", () => {
    const html = render();
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html).not.toMatch(/<(a|input|select|textarea)\b/);
    expect(html).not.toContain("tabindex");
  });
});

describe("viewer escape layer", () => {
  it("esc_closes_the_viewer_before_the_chat", () => {
    const stack = createLayerStack();
    const chat = vi.fn();
    const viewer = vi.fn();
    stack.push(chat);
    const remove = stack.push(viewer);
    const key = { key: "Escape", preventDefault: vi.fn(), stopPropagation: vi.fn() };
    expect(stack.handleKey(key)).toBe(true);
    expect(viewer).toHaveBeenCalledTimes(1);
    expect(chat).not.toHaveBeenCalled();
    remove();
    stack.handleKey(key);
    expect(chat).toHaveBeenCalledTimes(1);
  });
});

describe("viewerOpenFor", () => {
  const messages = [
    { id: 1, image: { url: "/files/a", width: 1, height: 1, content_type: "image/png" } },
    { id: 2, image: null },
  ];
  it("viewer_closes_when_its_message_is_deleted", () => {
    expect(viewerOpenFor(messages, 1)?.id).toBe(1);
    // Deleted (or gone in a reload): nothing to show, so the viewer closes.
    expect(viewerOpenFor([messages[1]!], 1)).toBeUndefined();
    expect(viewerOpenFor([], 1)).toBeUndefined();
  });
  it("stays open when the message is edited, and closed without an id", () => {
    expect(viewerOpenFor(messages.map((m) => ({ ...m, body: "edit" })), 1)?.id).toBe(1);
    expect(viewerOpenFor(messages, null)).toBeUndefined();
  });
  it("closes when the message has no image any more", () => {
    expect(viewerOpenFor(messages, 2)).toBeUndefined();
  });
});
