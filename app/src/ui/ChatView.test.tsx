import type { Message, User } from "@api/index";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ChatSession, ChatSnapshot, SendImagesResult } from "../chat/session";
import { emptyList, type ChatList } from "../chat/timeline";
import { copy } from "../copy";
import {
  ChatView,
  allowFileDrag,
  atEndOf,
  createImageSends,
  createRowCallbacks,
  draftForImages,
  dropImages,
  dropMode,
  edgeLoads,
  editCloseFocus,
  focusAfterClose,
  mayRestoreFocus,
  initialScrollTop,
  insideEditBox,
  nextBlocked,
  isAtBottom,
  pickAnchor,
  restoredScrollTop,
  rovingKey,
  seenId,
  tabStopKey,
  type ChatViewProps,
  type DragLike,
  type ImageSendView,
} from "./ChatView";

const me: User = { id: 1, username: "jp", is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null };
const ana: User = { id: 2, username: "ana", is_admin: false, server_muted: false, server_deafened: false, disabled: false, display_name: null, avatar: null };
const users = new Map([
  [1, me],
  [2, ana],
]);

const NOW = new Date(2026, 10, 11, 22, 0);
const today = (h: number, m: number) => new Date(2026, 10, 11, h, m).getTime() / 1000;
const msg = (id: number, author: number, body: string, created: number): Message => ({
  id,
  channel_id: 5,
  author_id: author,
  client_id: `c-${id}`,
  body,
  created_at: created,
  edited_at: null,
  mentions: [],
  mentions_everyone: false,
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
  retryOpen: async () => {},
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
      deleteBody={copy.chat.confirmDelete.body}
      users={users}
      me={me}
      inCall={() => false}
      onSeen={() => {}}
      active
      variant="stage"
      serverUrl="https://srv"
      windowHidden={false}
      now={() => NOW}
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
    // "Tentar de novo" runs the open again.
    expect(failed).toContain(`<button type="button" class="chat-textbtn">${copy.chat.retry}</button>`);
    expect(loading).not.toContain(copy.chat.retry);

    const empty = render(snap({}));
    expect(empty).toContain(copy.chat.empty);
    expect(empty).not.toContain(copy.chat.retry);
    expect(empty).not.toContain(copy.chat.loading);

    // The composer stays, with the draft, in every state.
    for (const html of [loading, failed, empty]) {
      expect(html).toContain(`placeholder="${copy.chat.placeholder("Sala principal")}"`);
      expect(html).toContain(">rascunho</textarea>");
    }
  });

  it("placeholder_has_the_hash_in_a_text_channel", () => {
    // Shell passes chatHeading(...).place: "#geral" for a text channel.
    const html = render(snap({}), { place: "#geral" });
    expect(html).toContain('placeholder="Mensagem em #geral"');
    expect(render(snap({}))).toContain('placeholder="Mensagem em Sala principal"');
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

  it("day labels come from the given clock", () => {
    const snapshot = snap({ list: list({ messages: [msg(1, 2, "oi", today(20, 0))] }) });
    expect(render(snapshot)).toContain(`<span>${copy.chat.today}</span>`);
    const nextMorning = () => new Date(2026, 10, 12, 9, 0);
    expect(render(snapshot, { now: nextMorning })).toContain(`<span>${copy.chat.yesterday}</span>`);
  });

  it("an admin can delete others' messages", () => {
    const html = render(snap({ list: list({ messages: [msg(1, 2, "oi", today(20, 0))] }) }), {
      me: { ...me, is_admin: true },
    });
    expect(html).toContain(`aria-label="${copy.chat.delete}"`);
    expect(html).not.toContain(`aria-label="${copy.chat.edit}"`);
  });

  it("one tab stop in the list: the newest row; the others, with their links and buttons, are not tabbable", () => {
    const html = render(
      snap({
        list: list({
          messages: [
            msg(1, 2, "olha www.example.com", today(20, 0)),
            msg(2, 2, "tudo bem?", today(20, 1)),
            msg(3, 1, "sim", today(20, 2)),
          ],
          pending: [{ clientId: "c-9", body: "x", state: "failed", createdAt: today(20, 3) }],
          unreadFrom: 2,
        }),
      }),
    );
    const tags = html.match(/<div class="chat-msg[^"]*"[^>]*>/g)!;
    expect(tags).toHaveLength(4);
    expect(tags.filter((t) => t.includes('tabindex="0"'))).toEqual([expect.stringContaining('data-key="p:c-9"')]);
    expect(tags.filter((t) => t.includes('tabindex="-1"'))).toHaveLength(3);
    // The day pill and the unread line are never focusable.
    expect(html).toMatch(/class="chat-day" data-key="[^"]*">/);
    expect(html).toMatch(/class="chat-new" data-key="[^"]*" role="separator">/);
    // A link in a row that is not the stop is reached through its row, not by Tab.
    expect(html).toContain('<a class="chat-link" href="https://www.example.com" rel="noreferrer" tabindex="-1">');
  });

  it("images_are_not_drawn_while_the_window_is_hidden", () => {
    const image = { url: "/files/abc", width: 800, height: 450, content_type: "image/png" };
    const snapshot = snap({
      list: list({
        messages: [{ ...msg(1, 2, "achei o print!", today(21, 20)), image }],
        pending: [
          {
            clientId: "c-9",
            body: "",
            state: "uploading",
            createdAt: today(21, 22),
            image: { localUrl: "blob:x/1", width: 300, height: 200, progress: 0.62 },
          },
        ],
      }),
    });
    const hidden = render(snapshot, { windowHidden: true });
    expect(hidden).not.toContain("<img");
    // Both boxes keep their size while hidden.
    expect(hidden).toContain('style="width:400px;aspect-ratio:400 / 225"');
    expect(hidden).toContain('style="width:300px;aspect-ratio:300 / 200"');
    // The window shows again: both are drawn.
    const shown = render(snapshot, { windowHidden: false });
    expect(shown.match(/<img /g)).toHaveLength(2);
    expect(shown).toContain('src="https://srv/files/abc"');
    expect(shown).toContain('src="blob:x/1"');
  });

  it("the panel variant is marked for its spacing", () => {
    expect(render(snap({}), { variant: "panel" })).toContain('class="chat-view panel"');
    expect(render(snap({}))).toContain('class="chat-view stage"');
  });
});

describe("images from the chat", () => {
  const file = (name: string, type: string) => new File(["x"], name, { type });
  function drag(types: string[], files: File[] = []) {
    const log: string[] = [];
    const e: DragLike = {
      dataTransfer: { types, files, dropEffect: "none" },
      preventDefault: () => log.push("prevented"),
    };
    return { e, log };
  }

  it("drop_on_the_chat_sends_images", () => {
    // Dragging files over the chat allows the drop, as a copy.
    expect(dropMode({ ready: true, dialogOpen: false, inEditBox: false })).toBe("send");
    const over = drag(["Files"]);
    allowFileDrag(over.e, "send");
    expect(over.log).toEqual(["prevented"]);
    expect(over.e.dataTransfer!.dropEffect).toBe("copy");
    // Dragged text (or a link): the drop is not taken; the field handles a text drop itself.
    const text = drag(["text/plain", "text/html"]);
    allowFileDrag(text.e, "send");
    expect(text.log).toEqual([]);
    expect(text.e.dataTransfer!.dropEffect).toBe("none");

    const sent: File[][] = [];
    const png = file("a.png", "image/png");
    const webp = file("b.webp", "image/webp");
    const dropped = drag(["Files"], [png, webp]);
    dropImages(dropped.e, "send", (f) => sent.push(f));
    expect(sent).toEqual([[png, webp]]);
    expect(dropped.log).toEqual(["prevented"]);

    const droppedText = drag(["text/plain"]);
    dropImages(droppedText.e, "send", (f) => sent.push(f));
    expect(droppedText.log).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it("no_drop_behind_the_delete_dialog_or_on_an_edit_field", () => {
    expect(dropMode({ ready: true, dialogOpen: true, inEditBox: false })).toBe("blocked");
    expect(dropMode({ ready: true, dialogOpen: false, inEditBox: true })).toBe("blocked");
    expect(dropMode({ ready: false, dialogOpen: true, inEditBox: false })).toBe("blocked");
    // No copy cursor, and the webview does not open the file either.
    const over = drag(["Files"]);
    allowFileDrag(over.e, "blocked");
    expect(over.log).toEqual(["prevented"]);
    expect(over.e.dataTransfer!.dropEffect).toBe("none");
    const sent: File[][] = [];
    const dropped = drag(["Files"], [file("a.png", "image/png")]);
    dropImages(dropped.e, "blocked", (f) => sent.push(f));
    expect(dropped.log).toEqual(["prevented"]);
    expect(sent).toEqual([]);

    // The edit field is found from the drop target up.
    const inEdit = { closest: (s: string) => (s === ".chat-editbox" ? {} : null) };
    const elsewhere = { closest: () => null };
    expect(insideEditBox(inEdit as unknown as EventTarget)).toBe(true);
    expect(insideEditBox(elsewhere as unknown as EventTarget)).toBe(false);
    expect(insideEditBox(null)).toBe(false);
    expect(insideEditBox({} as EventTarget)).toBe(false);
  });

  it("not_ready_chat_shows_no_copy_cursor_and_a_notice", () => {
    expect(dropMode({ ready: false, dialogOpen: false, inEditBox: false })).toBe("not-ready");
    const over = drag(["Files"]);
    allowFileDrag(over.e, "not-ready");
    expect(over.log).toEqual(["prevented"]);
    expect(over.e.dataTransfer!.dropEffect).toBe("none");
    // A drop that still arrives (the chat stopped being ready mid-drag) goes to the sender, which says why.
    const sent: File[][] = [];
    const dropped = drag(["Files"], [file("a.png", "image/png")]);
    dropImages(dropped.e, "not-ready", (f) => sent.push(f));
    expect(sent).toHaveLength(1);
  });
});

describe("image sends from the composer and the drop", () => {
  const png = new File(["x"], "a.png", { type: "image/png" });

  /** A view whose sends resolve only when the test says (the session is still measuring). */
  function fakeView(over: Partial<{ ready: boolean; draft: string }> = {}) {
    const state = { ready: over.ready ?? true, draft: over.draft ?? "olha isso", notice: null as string | null };
    const texts: string[] = [];
    const answers: ((r: SendImagesResult) => void)[] = [];
    const log: string[] = [];
    const view: ImageSendView = {
      ready: () => state.ready,
      draft: () => state.draft,
      send: (_files, text) => {
        texts.push(text);
        return new Promise((resolve) => answers.push(resolve));
      },
      clearDraft: () => {
        log.push("clear");
        state.draft = "";
      },
      notice: (text) => {
        state.notice = text;
      },
      following: (on) => log.push(on ? "follow" : "unfollow"),
    };
    return { state, texts, answers, log, sends: createImageSends(() => view) };
  }

  it("two_quick_image_sends_carry_the_draft_once", async () => {
    const v = fakeView();
    const first = v.sends([png]);
    const second = v.sends([png]);
    expect(v.texts).toEqual(["olha isso", ""]);
    v.answers[1]!({ refusal: null, sent: 1 });
    await second;
    // The second send does not clear the draft: its text is the first one's.
    expect(v.state.draft).toBe("olha isso");
    v.answers[0]!({ refusal: null, sent: 1 });
    await first;
    expect(v.state.draft).toBe("");
    expect(v.log.filter((l) => l === "clear")).toHaveLength(1);
  });

  it("a send that sent nothing leaves the draft for the next one", async () => {
    const v = fakeView();
    const first = v.sends([png]);
    v.answers[0]!({ refusal: copy.errors.byCode.unsupported_media_type!, sent: 0 });
    await first;
    expect(v.state.draft).toBe("olha isso");
    expect(v.state.notice).toBe(copy.errors.byCode.unsupported_media_type);
    expect(v.log).toEqual(["follow", "unfollow"]);
    const again = v.sends([png]);
    expect(v.texts).toEqual(["olha isso", "olha isso"]);
    v.answers[1]!({ refusal: null, sent: 1 });
    await again;
    expect(v.state.draft).toBe("");
  });

  it("a draft typed while measuring stays", async () => {
    const v = fakeView();
    const first = v.sends([png]);
    v.state.draft = "olha isso e mais";
    v.answers[0]!({ refusal: null, sent: 1 });
    await first;
    expect(v.state.draft).toBe("olha isso e mais");
  });

  it("not ready: nothing is sent and the composer says why", async () => {
    const v = fakeView({ ready: false });
    await v.sends([png]);
    expect(v.texts).toEqual([]);
    expect(v.state.notice).toBe(copy.chat.image.notReady);
    expect(v.state.draft).toBe("olha isso");
  });

  it("the draft goes with the first image unless it is over the limit", () => {
    expect(draftForImages("  olha isso  ")).toBe("olha isso");
    expect(draftForImages(" \n\t ")).toBe("");
    expect(draftForImages("x".repeat(4000))).toBe("x".repeat(4000));
    // Over the limit: the images go without it and the draft stays.
    expect(draftForImages("x".repeat(4001))).toBeNull();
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

  it("a failed page blocks its edge until the list leaves the edge zone", () => {
    const l = list({ hasOlder: true, hasNewer: true });
    const none = { older: false, newer: false };
    const at = (loadingOlder: boolean, loadingNewer = false, which = l) => ({
      list: which,
      loadingOlder,
      loadingNewer,
    });
    const olderBlocked = { older: true, newer: false };
    const newerBlocked = { older: false, newer: true };
    // Older: the flag went true→false with the same list: failed, and still at the top → blocked.
    expect(nextBlocked(none, at(true), at(false), m(100))).toEqual({ older: true, newer: false });
    // A success changes the list: nothing is blocked.
    expect(nextBlocked(none, at(true), at(false, false, list({ hasOlder: true })), m(100))).toEqual(none);
    // Still loading, or no load at all: nothing changes.
    expect(nextBlocked(none, at(false), at(true), m(100))).toEqual(none);
    expect(nextBlocked(none, at(false), at(false), m(100))).toEqual(none);
    // Newer, the same rule at the bottom.
    expect(nextBlocked(none, at(false, true), at(false, false), m(1400))).toEqual({ older: false, newer: true });
    // Blocked: kept while inside the zone, re-armed outside it.
    expect(nextBlocked(olderBlocked, at(false), at(false), m(150))).toEqual(olderBlocked);
    expect(nextBlocked(olderBlocked, at(false), at(false), m(600))).toEqual(none);
    expect(nextBlocked(newerBlocked, at(false), at(false), m(1450))).toEqual(newerBlocked);
    expect(nextBlocked(newerBlocked, at(false), at(false), m(900))).toEqual(none);
    // A blocked edge asks for nothing.
    const idle = { loadingOlder: false, loadingNewer: false };
    expect(edgeLoads(m(100), l, idle, olderBlocked)).toEqual(none);
    expect(edgeLoads(m(1400), l, idle, newerBlocked)).toEqual(none);
  });

  it("failure at the top does not re-request until the user leaves and comes back", () => {
    const l = list({ hasOlder: true });
    let blocked = { older: false, newer: false };
    let prev = { list: l, loadingOlder: false, loadingNewer: false };
    let requests = 0;
    /** One settle: the block rule, then the loads it asks for (a request sets the loading flag). */
    const settle = (scrollTop: number, loadingOlder = prev.loadingOlder) => {
      const next = { list: l, loadingOlder, loadingNewer: false };
      blocked = nextBlocked(blocked, prev, next, m(scrollTop));
      prev = next;
      if (edgeLoads(m(scrollTop), l, next, blocked).older) {
        requests++;
        prev = { ...next, loadingOlder: true };
      }
    };
    settle(100); // at the top: asks
    expect(requests).toBe(1);
    settle(100, false); // the page failed
    settle(100); // the row above went away, the size changed
    settle(120); // scrolling inside the zone
    expect(requests).toBe(1);
    settle(700); // left the zone
    expect(requests).toBe(1);
    settle(150); // came back
    expect(requests).toBe(2);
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

  it("focus goes back to the row; after a delete to the next row, else the previous, else the composer", () => {
    const keys = ["m:1", "m:2", "m:3", "p:c-9"];
    expect(focusAfterClose("m:2", keys, false)).toEqual({ kind: "row", key: "m:2" });
    expect(focusAfterClose("m:2", keys, true)).toEqual({ kind: "row", key: "m:3" });
    expect(focusAfterClose("m:3", keys, true)).toEqual({ kind: "row", key: "p:c-9" });
    expect(focusAfterClose("p:c-9", keys, true)).toEqual({ kind: "row", key: "m:3" });
    expect(focusAfterClose("m:1", ["m:1"], true)).toEqual({ kind: "composer" });
    expect(focusAfterClose("m:7", keys, true)).toEqual({ kind: "composer" });
    expect(focusAfterClose("m:7", keys, false)).toEqual({ kind: "composer" });
  });

  it("closing an editor that is already closed sets no focus target", () => {
    const keys = ["m:1", "m:2"];
    expect(editCloseFocus(2, 2, keys)).toEqual({ kind: "row", key: "m:2" });
    // Esc closed it while the save was in flight; the save's answer comes later and must not aim the focus.
    expect(editCloseFocus(null, 2, keys)).toBeNull();
    expect(editCloseFocus(1, 2, keys)).toBeNull();
  });

  it("the tab stop is the last focused row while it is listed, else the newest", () => {
    const keys = ["m:1", "m:2", "p:c-9"];
    expect(tabStopKey(keys, null)).toBe("p:c-9");
    expect(tabStopKey(keys, "m:1")).toBe("m:1");
    // Deleted, or gone in a reload: back to the newest.
    expect(tabStopKey(keys, "m:7")).toBe("p:c-9");
    expect(tabStopKey([], "m:1")).toBeNull();
  });

  it("arrows move between rows and Home/End to the loaded ends; nothing past an end or for other keys", () => {
    const keys = ["m:1", "m:2", "m:3"];
    expect(rovingKey(keys, "m:2", "ArrowUp")).toBe("m:1");
    expect(rovingKey(keys, "m:2", "ArrowDown")).toBe("m:3");
    expect(rovingKey(keys, "m:2", "Home")).toBe("m:1");
    expect(rovingKey(keys, "m:2", "End")).toBe("m:3");
    // Already at an end: Home/End keep the row; an arrow past it does nothing special.
    expect(rovingKey(keys, "m:1", "Home")).toBe("m:1");
    expect(rovingKey(keys, "m:3", "End")).toBe("m:3");
    expect(rovingKey(keys, "m:1", "ArrowUp")).toBeNull();
    expect(rovingKey(keys, "m:3", "ArrowDown")).toBeNull();
    expect(rovingKey(keys, "m:2", "Enter")).toBeNull();
    expect(rovingKey(keys, "m:2", "PageUp")).toBeNull();
    expect(rovingKey(keys, "m:9", "ArrowDown")).toBeNull();
  });

  it("a pending focus target moves the focus only from nowhere or from inside the chat", () => {
    expect(mayRestoreFocus("none")).toBe(true);
    expect(mayRestoreFocus("chat")).toBe(true);
    expect(mayRestoreFocus("composer")).toBe(false);
    expect(mayRestoreFocus("elsewhere")).toBe(false);
  });

  it("row callbacks stay the same per row and call the latest handlers", () => {
    const calls: unknown[][] = [];
    const handlers = (tag: string) => ({
      edit: (id: number) => calls.push([tag, "edit", id]),
      saveEdit: async (id: number, text: string) => {
        calls.push([tag, "save", id, text]);
        return null;
      },
      endEdit: (id: number) => calls.push([tag, "end", id]),
      openDelete: (id: number) => calls.push([tag, "delete", id]),
      retry: (clientId: string) => calls.push([tag, "retry", clientId]),
      discard: (clientId: string) => calls.push([tag, "discard", clientId]),
      cancel: (clientId: string) => calls.push([tag, "cancel", clientId]),
      openImage: (id: number) => calls.push([tag, "open", id]),
    });
    let current = handlers("first");
    const cache = createRowCallbacks(() => current);
    const m = { kind: "message", message: msg(7, 2, "oi", 0), first: true, key: "m:7" } as const;
    const p = {
      kind: "pending",
      pending: { clientId: "c9", body: "x", state: "failed", createdAt: 0 },
      first: false,
      key: "p:c9",
    } as const;
    const forM = cache.get(m);
    const forP = cache.get(p);
    // A new row object with the same key (the list changed elsewhere): the same callbacks.
    expect(cache.get({ ...m, first: false })).toBe(forM);
    expect(cache.get(p)).toBe(forP);
    expect(forM).not.toBe(forP);

    current = handlers("latest");
    forM.onEdit();
    void forM.onEditSave("novo");
    forM.onEditCancel();
    forM.onDelete();
    forM.onOpenImage();
    forP.onRetry();
    forP.onDiscard();
    forP.onCancel();
    expect(calls).toEqual([
      ["latest", "edit", 7],
      ["latest", "save", 7, "novo"],
      ["latest", "end", 7],
      ["latest", "delete", 7],
      ["latest", "open", 7],
      ["latest", "retry", "c9"],
      ["latest", "discard", "c9"],
      ["latest", "cancel", "c9"],
    ]);
    // A message row has no retry, discard or cancel; a pending row has no edit, delete or viewer.
    forM.onRetry();
    forM.onDiscard();
    forM.onCancel();
    forP.onEdit();
    forP.onDelete();
    forP.onOpenImage();
    expect(calls).toHaveLength(8);

    // Rows no longer listed are forgotten.
    cache.keep(["m:7"]);
    expect(cache.get(m)).toBe(forM);
    expect(cache.get(p)).not.toBe(forP);
  });

  it("reports the newest loaded id only while active and at the end", () => {
    const l = list({ messages: [msg(1, 2, "a", 0), msg(9, 2, "b", 0)] });
    expect(seenId(l, true, true)).toBe(9);
    expect(seenId(l, false, true)).toBeNull();
    expect(seenId(l, true, false)).toBeNull();
    expect(seenId(list({}), true, true)).toBeNull();
  });

  it("at_end_needs_the_bottom_and_no_newer_page", () => {
    expect(atEndOf(true, list({ hasNewer: false }))).toBe(true);
    expect(atEndOf(true, list({ hasNewer: true }))).toBe(false);
    expect(atEndOf(false, list({ hasNewer: false }))).toBe(false);
    expect(atEndOf(false, list({ hasNewer: true }))).toBe(false);
  });
});
