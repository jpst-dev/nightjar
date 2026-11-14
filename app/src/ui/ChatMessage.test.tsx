import type { Message, User } from "@api/index";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Pending, Row } from "../chat/timeline";
import { copy } from "../copy";
import { composerKey } from "./ChatComposer";
import { ChatMessage, editDecision, failActions, sameMessageProps, type ChatMessageProps } from "./ChatMessage";
import shellCss from "./shell.css?raw";

const at = (h: number, m: number) => new Date(2026, 10, 11, h, m).getTime() / 1000;

const msg = (over: Partial<Message> = {}): Message => ({
  id: 10,
  channel_id: 1,
  author_id: 2,
  client_id: "c-10",
  body: "oi",
  created_at: at(21, 5),
  edited_at: null,
  mentions: [],
  mentions_everyone: false,
  ...over,
});

const ana: User = { id: 2, username: "ana", is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null };
const me: User = { id: 1, username: "jp", is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null };
const names = new Map([
  [1, "jp"],
  [2, "ana"],
  [3, "bia"],
]);
const nameOf = (id: number) => names.get(id) ?? null;

type MessageRow = Extract<Row, { kind: "message" }>;
type PendingRow = Extract<Row, { kind: "pending" }>;

const messageRow = (m: Message, first = true): MessageRow => ({ kind: "message", message: m, first, key: `m:${m.id}` });
const pendingRow = (p: Partial<Pending>, first = true): PendingRow => ({
  kind: "pending",
  pending: { clientId: "c-1", body: "comprei a DLC", state: "sending", createdAt: at(21, 13), ...p },
  first,
  key: "p:c-1",
});

const noop = () => {};
const render = (over: Partial<ChatMessageProps> & Pick<ChatMessageProps, "row">) =>
  renderToStaticMarkup(
    <ChatMessage
      author={ana}
      meId={1}
      nameOf={nameOf}
      mine={false}
      canDelete={false}
      editing={false}
      tabStop
      serverUrl="https://srv"
      imagesHidden={false}
      onEdit={noop}
      onEditSave={async () => null}
      onEditCancel={noop}
      onDelete={noop}
      onRetry={noop}
      onDiscard={noop}
      onCancel={noop}
      onOpenImage={noop}
      {...over}
    />,
  );

/** The declarations of every rule whose selector list includes `selector` (comments dropped). */
function rulesFor(css: string, selector: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...text.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, sel]) => sel!.split(",").some((s) => s.trim() === selector))
    .map(([, , body]) => body!);
}

describe("ChatMessage memo", () => {
  const base: ChatMessageProps = {
    row: messageRow(msg()),
    author: ana,
    meId: 1,
    nameOf,
    mine: false,
    canDelete: false,
    editing: false,
    tabStop: false,
    serverUrl: "https://srv",
    imagesHidden: false,
    onEdit: noop,
    onEditSave: async () => null,
    onEditCancel: noop,
    onDelete: noop,
    onRetry: noop,
    onDiscard: noop,
    onCancel: noop,
    onOpenImage: noop,
  };

  it("same_row_content_and_handlers_skip_the_render", () => {
    // A new row object for the same message (the timeline keeps message objects across lists).
    expect(sameMessageProps(base, { ...base, row: { ...base.row } })).toBe(true);
    const p = pendingRow({});
    expect(sameMessageProps({ ...base, row: p }, { ...base, row: { ...p } })).toBe(true);
  });

  it("any_change_renders_again", () => {
    const row = base.row as Extract<Row, { kind: "message" }>;
    expect(sameMessageProps(base, { ...base, row: { ...row, first: false } })).toBe(false);
    expect(sameMessageProps(base, { ...base, row: { ...row, message: { ...row.message } } })).toBe(false);
    expect(sameMessageProps(base, { ...base, row: messageRow(msg({ id: 11 })) })).toBe(false);
    const p = pendingRow({});
    expect(sameMessageProps({ ...base, row: p }, { ...base, row: { ...p, pending: { ...p.pending } } })).toBe(false);
    expect(sameMessageProps(base, { ...base, editing: true })).toBe(false);
    expect(sameMessageProps(base, { ...base, tabStop: true })).toBe(false);
    expect(sameMessageProps(base, { ...base, author: { ...ana } })).toBe(false);
    expect(sameMessageProps(base, { ...base, onDelete: () => {} })).toBe(false);
    expect(sameMessageProps(base, { ...base, imagesHidden: true })).toBe(false);
    expect(sameMessageProps(base, { ...base, nameOf: () => null })).toBe(false);
  });

  it("the window hiding and showing again redraws a memoized image row both ways", () => {
    // ChatView keeps the row object and its callbacks; only `imagesHidden` follows the window.
    const image = { url: "/files/abc", width: 800, height: 450, content_type: "image/png" };
    const shown: ChatMessageProps = { ...base, row: messageRow(msg({ image })) };
    const hidden: ChatMessageProps = { ...shown, imagesHidden: true };
    expect(sameMessageProps(shown, hidden)).toBe(false);
    expect(sameMessageProps(hidden, shown)).toBe(false);
    const html = (p: ChatMessageProps) => renderToStaticMarkup(<ChatMessage {...p} />);
    expect(html(shown)).toContain("<img ");
    expect(html(hidden)).not.toContain("<img");
    expect(html({ ...hidden, imagesHidden: false })).toContain("<img ");
  });
});

describe("ChatMessage", () => {
  it("message_text_is_rendered_as_text", () => {
    const html = render({ row: messageRow(msg({ body: "<b>x</b>" })) });
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
  });

  it("links_render_as_underlined_anchors", () => {
    const html = render({ row: messageRow(msg({ body: "olha www.example.com/a." })) });
    expect(html).toContain('<a class="chat-link" href="https://www.example.com/a"');
    expect(html).toContain(">www.example.com/a</a>.");
    const link = rulesFor(shellCss, ".chat-link").join(";");
    expect(link).toMatch(/color:\s*var\(--chat-link\)/);
    expect(link).toMatch(/text-decoration:\s*underline/);
  });

  it("grouped_rows_hide_name_and_avatar", () => {
    const first = render({ row: messageRow(msg(), true) });
    expect(first).toContain("avatar");
    expect(first).toContain(">ana<");
    expect(first).toContain(">21:05</time>");
    expect(first).toContain("chat-msg first");

    const later = render({ row: messageRow(msg(), false) });
    expect(later).not.toContain("avatar");
    expect(later).not.toContain(">ana<");
    expect(later).toContain('class="chat-gut"');
    expect(later).toContain(">21:05</time>");
  });

  it("edited_marker_and_disabled_author", () => {
    const edited = render({ row: messageRow(msg({ edited_at: at(21, 9) })) });
    expect(edited).toContain(`<span class="chat-edited">${copy.chat.edited}</span>`);
    expect(render({ row: messageRow(msg()) })).not.toContain(copy.chat.edited);

    const gone = render({ row: messageRow(msg()), author: { ...ana, disabled: true } });
    expect(gone).toContain("chat-msg first disabled");
    expect(gone).toContain(copy.chat.disabledAccount);
    expect(render({ row: messageRow(msg()) })).not.toContain(copy.chat.disabledAccount);

    const unknown = render({ row: messageRow(msg({ author_id: 7 })), author: undefined });
    expect(unknown).toContain(">#7<");
  });

  it("actions_mine_edit_and_delete_admin_delete_only", () => {
    const mine = render({ row: messageRow(msg({ author_id: 1 })), author: me, mine: true, canDelete: true });
    expect(mine).toContain(`aria-label="${copy.chat.edit}"`);
    expect(mine).toContain(`aria-label="${copy.chat.delete}"`);

    const admin = render({ row: messageRow(msg()), canDelete: true });
    expect(admin).not.toContain(`aria-label="${copy.chat.edit}"`);
    expect(admin).toContain(`aria-label="${copy.chat.delete}"`);

    const member = render({ row: messageRow(msg()) });
    expect(member).not.toContain("chat-acts");

    const editing = render({
      row: messageRow(msg({ author_id: 1 })),
      author: me,
      mine: true,
      canDelete: true,
      editing: true,
    });
    expect(editing).not.toContain("chat-acts");
  });

  it("actions_show_on_keyboard_focus", () => {
    expect(render({ row: messageRow(msg()), canDelete: true })).toMatch(/<div class="chat-msg[^"]*"[^>]*tabindex="0"/);
    expect(render({ row: messageRow(msg()), canDelete: true, tabStop: false })).toMatch(
      /<div class="chat-msg[^"]*"[^>]*tabindex="-1"/,
    );
    const hover = rulesFor(shellCss, ".chat-msg:hover .chat-acts");
    const focus = rulesFor(shellCss, ".chat-msg:focus-within .chat-acts");
    expect(focus.length).toBeGreaterThan(0);
    expect(focus).toEqual(hover);
    expect(focus.join(";")).toMatch(/display:\s*flex/);
  });

  it("only_the_tab_stop_row_has_tabbable_links_and_buttons", () => {
    const row = messageRow(msg({ author_id: 1, body: "olha www.example.com" }));
    const stop = render({ row, author: me, mine: true, canDelete: true });
    expect(stop).not.toContain('tabindex="-1"');
    const other = render({ row, author: me, mine: true, canDelete: true, tabStop: false });
    expect(other).toContain('<a class="chat-link" href="https://www.example.com" rel="noreferrer" tabindex="-1">');
    expect(other.match(/<button[^>]*tabindex="-1"/g)).toHaveLength(2);
    expect(other.match(/<button/g)).toHaveLength(2);

    const failed = render({ row: pendingRow({ state: "failed" }), author: me, mine: true, tabStop: false });
    expect(failed.match(/<button[^>]*tabindex="-1"/g)).toHaveLength(2);
    expect(render({ row: pendingRow({ state: "failed" }), author: me, mine: true })).not.toContain('tabindex="-1"');
  });

  it("pending_and_failed_rows", () => {
    const sending = render({ row: pendingRow({}), author: me, mine: true });
    expect(sending).toContain("chat-msg first sending");
    expect(sending).toContain(copy.chat.sending);
    expect(sending).not.toContain("chat-acts");

    const failed = render({ row: pendingRow({ state: "failed" }), author: me, mine: true });
    expect(failed).toContain("chat-msg first failed");
    expect(failed).toContain(copy.chat.failed);
    expect(failed).toContain(`>${copy.chat.retry}</button>`);
    expect(failed).toContain(`>${copy.chat.discard}</button>`);
    expect(failed).toContain('<span class="chat-err"><svg');
    expect(failed).not.toContain(copy.chat.sending);
    expect(failActions({ clientId: "c", body: "x", state: "failed", createdAt: 0 })).toEqual({
      reason: copy.chat.failed,
      retry: true,
    });
  });

  it("four_xx_failure_shows_reason_without_retry", () => {
    const reason = copy.errors.byCode.message_too_long!;
    const html = render({ row: pendingRow({ state: "failed", error: reason }), author: me, mine: true });
    expect(html).toContain(reason);
    expect(html).toContain(`>${copy.chat.discard}</button>`);
    expect(html).not.toContain(copy.chat.retry);
    expect(html).not.toContain(copy.chat.failed);
    expect(failActions({ clientId: "c", body: "x", state: "failed", createdAt: 0, error: reason })).toEqual({
      reason,
      retry: false,
    });
  });

  it("editing_shows_the_field_and_the_hint", () => {
    const row = messageRow(msg({ author_id: 1, body: "plano" }));
    const html = render({ row, author: me, mine: true, editing: true });
    expect(html).toContain('<textarea class="chat-editfield"');
    expect(html).toContain(">plano</textarea>");
    expect(html).toContain(`>${copy.chat.editHint.save}</button>`);
    expect(html).toContain(`>${copy.chat.editHint.cancel}</button>`);
    expect(html).not.toContain('class="chat-text"');
  });

  it("an image message draws the image under its text, as a button that opens the viewer", () => {
    const image = { url: "/files/abc", width: 800, height: 600, content_type: "image/png" };
    const html = render({ row: messageRow(msg({ body: "achei o print!", image })) });
    expect(html).toContain('<div class="chat-text">achei o print!</div>');
    const label = copy.chat.image.alt("ana");
    expect(html).toMatch(
      new RegExp(`<button type="button" class="chat-img" aria-label="${label}"[^>]*style="width:400px;aspect-ratio:400 / 300"`),
    );
    expect(html).toContain('src="https://srv/files/abc"');
    expect(html.indexOf("chat-text")).toBeLessThan(html.indexOf("chat-img"));
    // The image's button follows the row's tab stop, like its links.
    const notStop = render({ row: messageRow(msg({ image })), tabStop: false });
    expect(notStop).toMatch(/<button type="button" class="chat-img"[^>]*tabindex="-1"/);
    // Empty text with an image: no empty text block.
    expect(render({ row: messageRow(msg({ body: "", image })) })).not.toContain("chat-text");
    // A text-only message has no image.
    expect(render({ row: messageRow(msg()) })).not.toContain("chat-img");
  });

  it("message_with_preview_shows_card_after_image", () => {
    const image = { url: "/files/abc", width: 800, height: 600, content_type: "image/png" };
    const preview = { url: "https://example.com/a", site: "example.com", title: "Um título" };
    const html = render({ row: messageRow(msg({ body: "olha https://example.com/a", image, preview })) });
    expect(html).toContain('class="chat-preview"');
    expect(html.indexOf("chat-img")).toBeLessThan(html.indexOf("chat-preview"));
    expect(render({ row: messageRow(msg()) })).not.toContain("chat-preview");
  });

  it("my uploading image shows its progress and the X, faded, with my name", () => {
    const image = { localUrl: "blob:nightjar/1", width: 300, height: 200, progress: 0.62 };
    const html = render({ row: pendingRow({ state: "uploading", body: "e esse", image }), author: me, mine: true });
    expect(html).toContain("chat-msg first uploading");
    expect(html).toContain('class="chat-img uploading"');
    expect(html).toContain('src="blob:nightjar/1"');
    expect(html).toContain(`alt="${copy.chat.image.alt("jp")}"`);
    expect(html).toContain(copy.chat.image.sending(62));
    expect(html).toContain(`aria-label="${copy.chat.image.cancel}"`);
    // Once uploaded (its message being posted) or failed: the picture stays, without the progress.
    for (const state of ["sending", "failed"] as const) {
      const row = pendingRow({ state, image: { ...image, progress: 1, name: "n" } });
      const after = render({ row, author: me, mine: true });
      expect(after).toContain('class="chat-img"');
      expect(after).not.toContain(copy.chat.image.cancel);
    }
  });

  it("edit_of_image_message_may_be_empty", () => {
    expect(editDecision("   ", "achei o print!", true)).toBe("save");
    expect(editDecision("", "", true)).toBe("cancel");
    expect(editDecision("x".repeat(4001), "velho", true)).toBe("none");
    expect(editDecision("   ", "velho", false)).toBe("none");
    expect(editDecision("   ", "velho")).toBe("none");
    // Enter in the edit field saves an empty text only for an image message.
    const enter = { key: "Enter", shiftKey: false, isComposing: false };
    expect(composerKey(enter, "  ", false, true)).toBe("send");
    expect(composerKey(enter, "  ", false)).toBe("block");
    expect(composerKey(enter, "  ", true, true)).toBe("block");
  });

  it("edit_saves_changed_text_cancels_unchanged_and_ignores_empty", () => {
    expect(editDecision("  novo  ", "velho")).toBe("save");
    expect(editDecision("velho ", "velho")).toBe("cancel");
    expect(editDecision("   ", "velho")).toBe("none");
    expect(editDecision("x".repeat(4001), "velho")).toBe("none");
    expect(editDecision("x".repeat(4000), "velho")).toBe("save");
  });
});

describe("mentions in a message", () => {
  it("mention_row_is_tinted", () => {
    const html = render({ row: messageRow(msg({ body: "@jp foi você que criou", mentions: [1] })) });
    expect(html).toContain('class="chat-msg first mention"');
    expect(html).toContain('<span class="at me">@jp</span> foi você que criou');
    // `@todos` mentions me too.
    const all = render({ row: messageRow(msg({ body: "@todos campeonato amanhã", mentions_everyone: true })) });
    expect(all).toContain('class="chat-msg first mention"');
    expect(all).toContain('<span class="at me">@todos</span>');
    // My own `@todos` (or a mention of myself) is styled but never tints my row.
    const own = render({
      row: messageRow(msg({ author_id: 1, body: "@todos bora, @jp também", mentions: [1], mentions_everyone: true })),
      author: me,
      mine: true,
    });
    expect(own).toContain('class="chat-msg first"');
    expect(own).not.toMatch(/class="chat-msg[^"]*mention/);
    expect(own).toContain('<span class="at me">@todos</span>');
  });

  it("other_mention_token", () => {
    const html = render({ row: messageRow(msg({ body: "@BIA teu mic tá chiando, @zé e @lu", mentions: [3] })) });
    // Stored, not me: `.at` without `me`, as written; the row is not tinted.
    expect(html).toContain('<span class="at">@BIA</span> teu mic tá chiando, @zé e @lu');
    expect(html).toContain('class="chat-msg first"');
    // Unstored names stay plain text: `@zé` (no such user) and `@lu` (not stored by the server).
    expect(html.match(/class="at/g)).toHaveLength(1);
    // A trailing dot is dropped until the name matches; the dot stays text.
    const dot = render({ row: messageRow(msg({ body: "oi @bia...", mentions: [3] })) });
    expect(dot).toContain('oi <span class="at">@bia</span>...');
  });

  it("mention_inside_a_link_is_not_styled", () => {
    const html = render({ row: messageRow(msg({ body: "olha https://x.com/@jp aqui @jp", mentions: [1] })) });
    expect(html).toContain('href="https://x.com/@jp"');
    expect(html).toContain(">https://x.com/@jp</a>");
    expect(html).toContain(' aqui <span class="at me">@jp</span>');
    expect(html.match(/class="at/g)).toHaveLength(1);
  });

  it("pending_row_has_no_styled_mention", () => {
    const html = render({ row: pendingRow({ body: "@jp oi" }), author: me, mine: true });
    expect(html).not.toContain('class="at');
    expect(html).toContain("@jp oi");
  });
});

describe("ChatMessage profile", () => {
  it("shows the display name with the login as a tooltip, and the photo", () => {
    const named: User = { ...ana, display_name: "Ana Souza", avatar: "a.webp" };
    const html = render({ row: messageRow(msg()), author: named });
    expect(html).toContain('<span class="chat-who" title="@ana">Ana Souza</span>');
    expect(html).toContain('src="https://srv/files/a.webp"');
  });
});
