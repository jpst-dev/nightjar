import type { Message, User } from "@api/index";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { ChatDeleteDialog } from "./ChatDeleteDialog";

const now = new Date(2026, 10, 11, 22, 0);
const message: Message = {
  id: 10,
  channel_id: 1,
  author_id: 1,
  client_id: "c-10",
  body: "quem não tiver a DLC <nova> me avisa",
  created_at: new Date(2026, 10, 11, 21, 5).getTime() / 1000,
  edited_at: null,
  mentions: [],
  mentions_everyone: false,
};
const jp: User = { id: 1, username: "jp", is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null };

const render = (
  author: User | undefined,
  m: Message = message,
  imagesHidden = false,
  deleteBody: string = copy.chat.confirmDelete.body,
) =>
  renderToStaticMarkup(
    <ChatDeleteDialog
      message={m}
      author={author}
      deleteBody={deleteBody}
      serverUrl="https://srv"
      imagesHidden={imagesHidden}
      onCancel={() => {}}
      onConfirm={async () => null}
      now={now}
    />,
  );

describe("ChatDeleteDialog", () => {
  it("asks with the quoted message, its author and when it was sent", () => {
    const html = render(jp);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain(copy.chat.confirmDelete.title);
    expect(html).toContain(copy.chat.confirmDelete.body);
    expect(html).toContain(">jp<");
    expect(html).toContain(copy.chat.at(copy.chat.today, "21:05"));
    expect(html).toContain("quem não tiver a DLC &lt;nova&gt; me avisa");
    expect(html).toContain(`>${copy.chat.confirmDelete.cancel}</button>`);
    expect(html).toMatch(new RegExp(`class="btn btn-danger-solid"[^>]*>${copy.chat.confirmDelete.confirm}</button>`));
  });

  it("delete_dialog_shows_the_image", () => {
    const image = { url: "/files/abc", width: 1600, height: 900, content_type: "image/jpeg" };
    const html = render(jp, { ...message, body: "", image });
    expect(html).toContain('class="chat-img"');
    expect(html).toContain('src="https://srv/files/abc"');
    expect(html).toContain(`alt="${copy.chat.image.alt("jp")}"`);
    // A smaller box than the list's, and not a button: the dialog only quotes it.
    expect(html).toContain('style="width:240px;aspect-ratio:240 / 135"');
    expect(html).not.toMatch(/<button[^>]*class="chat-img[" ]/);
    // No empty text block for an image without text.
    expect(html).not.toContain('class="chat-text"');
    // Not drawn while the window is hidden; the box stays.
    const hidden = render(jp, { ...message, image }, true);
    expect(hidden).not.toContain("<img");
    expect(hidden).toContain('style="width:240px;aspect-ratio:240 / 135"');
    expect(render(jp)).not.toContain("chat-img");
  });

  it("delete_dialog_body_follows_the_chat", () => {
    const { body, bodyText } = copy.chat.confirmDelete;
    // A text channel says "no canal"; a room keeps "na sala".
    const text = render(jp, message, false, bodyText);
    expect(text).toContain(`<p>${bodyText}</p>`);
    expect(text).not.toContain(body);
    const room = render(jp, message, false, body);
    expect(room).toContain(`<p>${body}</p>`);
    expect(room).not.toContain(bodyText);
  });

  it("names an unknown author by id", () => {
    expect(render(undefined)).toContain(">#1<");
  });
});
