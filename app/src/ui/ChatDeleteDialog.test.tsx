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
};
const jp: User = { id: 1, username: "jp", is_admin: false, disabled: false };

const render = (author: User | undefined) =>
  renderToStaticMarkup(
    <ChatDeleteDialog message={message} author={author} onCancel={() => {}} onConfirm={async () => null} now={now} />,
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

  it("names an unknown author by id", () => {
    expect(render(undefined)).toContain(">#1<");
  });
});
