import type { Message, User } from "@api/index";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChatSession, ChatSnapshot } from "../chat/session";
import { emptyList, type ChatList } from "../chat/timeline";
import { copy } from "../copy";
import {
  ChatView,
  edgeLoads,
  initialScrollTop,
  isAtBottom,
  pickAnchor,
  restoredScrollTop,
  seenId,
  type ChatViewProps,
} from "./ChatView";

const me: User = { id: 1, username: "jp", is_admin: false, disabled: false };
const ana: User = { id: 2, username: "ana", is_admin: false, disabled: false };
const users = new Map([
  [1, me],
  [2, ana],
]);

const today = (h: number, m: number) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.getTime() / 1000;
};
const msg = (id: number, author: number, body: string, created: number): Message => ({
  id,
  channel_id: 5,
  author_id: author,
  client_id: `c-${id}`,
  body,
  created_at: created,
  edited_at: null,
});

const session = {
  draft: () => "rascunho",
  setDraft: () => {},
  send: () => {},
  retry: () => {},
  discard: () => {},
  edit: async () => null,
  remove: async () => null,
  loadOlder: async () => {},
  loadNewer: async () => {},
} as unknown as ChatSession;

const snap = (over: Partial<ChatSnapshot>): ChatSnapshot => ({
  channelId: 5,
  status: "ready",
  list: emptyList(5),
  loadingOlder: false,
  loadingNewer: false,
  ...over,
});

const render = (snapshot: ChatSnapshot, over: Partial<ChatViewProps> = {}) =>
  renderToStaticMarkup(
    <ChatView
      session={session}
      snapshot={snapshot}
      place="Sala principal"
      users={users}
      me={me}
      onSeen={() => {}}
      active
      variant="stage"
      {...over}
    />,
  );

const list = (over: Partial<ChatList>): ChatList => ({ ...emptyList(5), ...over });

describe("ChatView", () => {
  it("empty_loading_and_error_states", () => {
    const loading = render(snap({ status: "loading", list: null }));
    expect(loading).toContain(copy.chat.loading);
    expect(loading).not.toContain(copy.chat.empty);

    const failed = render(snap({ status: "error", list: null }));
    expect(failed).toContain(copy.chat.loadFailed);

    const empty = render(snap({}));
    expect(empty).toContain(copy.chat.empty);
    expect(empty).not.toContain(copy.chat.loading);

    // The composer stays, with the draft, in every state.
    for (const html of [loading, failed, empty]) {
      expect(html).toContain(`placeholder="${copy.chat.placeholder("Sala principal")}"`);
      expect(html).toContain(">rascunho</textarea>");
    }
  });

  it("draws day pills, the unread line and grouped messages", () => {
    const html = render(
      snap({
        list: list({
          messages: [
            msg(1, 2, "oi", today(20, 0)),
            msg(2, 2, "tudo bem?", today(20, 1)),
            msg(3, 1, "sim", today(20, 2)),
          ],
          unreadFrom: 3,
        }),
      }),
    );
    expect(html).toContain(`<span>${copy.chat.today}</span>`);
    expect(html).toContain(`<span>${copy.chat.newMessages}</span>`);
    expect(html.match(/class="chat-msg first/g)).toHaveLength(2);
    expect(html.match(/class="chat-msg/g)).toHaveLength(3);
    // My own message has Editar; ana's has no actions for a member.
    expect(html.match(new RegExp(`aria-label="${copy.chat.edit}"`, "g"))).toHaveLength(1);
  });

  it("an admin can delete others' messages", () => {
    const html = render(snap({ list: list({ messages: [msg(1, 2, "oi", today(20, 0))] }) }), {
      me: { ...me, is_admin: true },
    });
    expect(html).toContain(`aria-label="${copy.chat.delete}"`);
    expect(html).not.toContain(`aria-label="${copy.chat.edit}"`);
  });

  it("the panel variant is marked for its spacing", () => {
    expect(render(snap({}), { variant: "panel" })).toContain('class="chat-view panel"');
    expect(render(snap({}))).toContain('class="chat-view stage"');
  });
});

describe("scrolling", () => {
  const m = (scrollTop: number, scrollHeight = 2000, clientHeight = 500) => ({ scrollTop, scrollHeight, clientHeight });

  it("at the bottom within a few pixels", () => {
    expect(isAtBottom(m(1500))).toBe(true);
    expect(isAtBottom(m(1490.5))).toBe(true);
    expect(isAtBottom(m(1400))).toBe(false);
    expect(isAtBottom(m(0, 300, 500))).toBe(true);
  });

  it("opens at the unread line, else at the end", () => {
    expect(initialScrollTop({ unreadTop: null, scrollHeight: 2000, clientHeight: 500 })).toBe(1500);
    expect(initialScrollTop({ unreadTop: 800, scrollHeight: 2000, clientHeight: 500 })).toBe(760);
    // Few new messages: the line cannot reach the top; the end shows.
    expect(initialScrollTop({ unreadTop: 1900, scrollHeight: 2000, clientHeight: 500 })).toBe(1500);
    expect(initialScrollTop({ unreadTop: 10, scrollHeight: 2000, clientHeight: 500 })).toBe(0);
    expect(initialScrollTop({ unreadTop: null, scrollHeight: 300, clientHeight: 500 })).toBe(0);
  });

  it("loads older near the top and newer near the end, once at a time", () => {
    const l = list({ hasOlder: true, hasNewer: true });
    const idle = { loadingOlder: false, loadingNewer: false };
    expect(edgeLoads(m(100), l, idle)).toEqual({ older: true, newer: false });
    expect(edgeLoads(m(1400), l, idle)).toEqual({ older: false, newer: true });
    expect(edgeLoads(m(800), l, idle)).toEqual({ older: false, newer: false });
    expect(edgeLoads(m(100), l, { ...idle, loadingOlder: true })).toEqual({ older: false, newer: false });
    expect(edgeLoads(m(1400), list({}), idle)).toEqual({ older: false, newer: false });
  });

  it("keeps the first visible row in place", () => {
    const rows = [
      { key: "a", top: -300, bottom: -100 },
      { key: "b", top: -100, bottom: 20 },
      { key: "c", top: 20, bottom: 60 },
    ];
    expect(pickAnchor(rows)).toEqual({ key: "b", offset: -100 });
    expect(pickAnchor([])).toBeNull();
    // A page of 1200 px went in above: the row moved down by 1200, so does the scroll.
    expect(restoredScrollTop(150, -100, 1100)).toBe(1350);
  });

  it("reports the newest loaded id only while active and at the end", () => {
    const l = list({ messages: [msg(1, 2, "a", 0), msg(9, 2, "b", 0)] });
    expect(seenId(l, true, true)).toBe(9);
    expect(seenId(l, false, true)).toBeNull();
    expect(seenId(l, true, false)).toBeNull();
    expect(seenId(list({}), true, true)).toBeNull();
  });
});
