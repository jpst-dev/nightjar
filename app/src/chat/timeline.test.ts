import { describe, expect, it } from "vitest";
import type { Message, MessagePage, ServerMessage } from "@api/index";
import {
  addPending,
  applyEvent,
  confirm,
  dayLabel,
  discardPending,
  emptyList,
  failPending,
  replaceWith,
  retryPending,
  rows,
  setProgress,
  setUploaded,
  timeLabel,
  withPage,
  type ChatList,
  type Pending,
  type Row,
} from "./timeline";

const ME = 1;
const OTHER = 2;
const CHANNEL = 10;

/** Unix seconds for a local date and time (months 1–12). */
function at(year: number, month: number, day: number, hour = 12, minute = 0, second = 0): number {
  return Math.floor(new Date(year, month - 1, day, hour, minute, second).getTime() / 1000);
}

const T0 = at(2026, 11, 11, 21, 0);
const NOW = new Date(2026, 10, 11, 22, 0);

function msg(id: number, over: Partial<Message> = {}): Message {
  return {
    id,
    channel_id: CHANNEL,
    author_id: OTHER,
    client_id: `c-${id}`,
    body: `m${id}`,
    created_at: T0 + id,
    edited_at: null,
    mentions: [],
    mentions_everyone: false,
    ...over,
  };
}

function page(messages: Message[], has_more = false): MessagePage {
  return { messages, has_more };
}

function pending(clientId: string, over: Partial<Pending> = {}): Pending {
  return { clientId, body: clientId, state: "sending", createdAt: T0 + 1000, ...over };
}

function loaded(messages: Message[], over: Partial<ChatList> = {}): ChatList {
  return { ...withPage(emptyList(CHANNEL), page(messages), "initial"), ...over };
}

const ids = (list: ChatList) => list.messages.map((m) => m.id);
const clientIds = (list: ChatList) => list.pending.map((p) => p.clientId);

/** A compact view of rows: `day:<label>`, `unread`, `m<id>` / `p<clientId>`, with `*` on a group's first row. */
function shape(r: Row[]): string[] {
  return r.map((row) => {
    switch (row.kind) {
      case "day":
        return `day:${row.label}`;
      case "unread":
        return "unread";
      case "message":
        return `${row.first ? "*" : ""}m${row.message.id}`;
      case "pending":
        return `${row.first ? "*" : ""}p${row.pending.clientId}`;
    }
  });
}

describe("timeline", () => {
  it("duplicates_are_dropped_by_id", () => {
    const list = withPage(emptyList(CHANNEL), page([msg(1), msg(2), msg(2), msg(3)]), "initial");
    expect(ids(list)).toEqual([1, 2, 3]);
    const created = applyEvent(list, { type: "message_created", message: msg(3) }, ME);
    expect(ids(created)).toEqual([1, 2, 3]);
    const newer = withPage(created, page([msg(3), msg(4)]), "newer");
    expect(ids(newer)).toEqual([1, 2, 3, 4]);
  });

  it("confirm_by_post_then_event_is_a_no_op", () => {
    const mine = msg(5, { author_id: ME, client_id: "abc" });
    let list = addPending(loaded([msg(1)]), pending("abc"));
    list = confirm(list, mine);
    expect(ids(list)).toEqual([1, 5]);
    expect(list.pending).toEqual([]);
    const after = applyEvent(list, { type: "message_created", message: mine }, ME);
    expect(after).toEqual(list);
  });

  it("confirm_by_event_then_post_is_a_no_op", () => {
    const mine = msg(5, { author_id: ME, client_id: "abc" });
    let list = addPending(loaded([msg(1)]), pending("abc"));
    list = applyEvent(list, { type: "message_created", message: mine }, ME);
    expect(ids(list)).toEqual([1, 5]);
    expect(list.pending).toEqual([]);
    expect(confirm(list, mine)).toEqual(list);
  });

  it("confirm_keeps_a_preview_that_arrived_first", () => {
    const withCard = msg(5, {
      author_id: ME,
      client_id: "abc",
      preview: { url: "https://a.com", site: "a.com", title: "T", description: null, image: null },
    });
    let list = addPending(loaded([msg(1)]), pending("abc"));
    list = applyEvent(list, { type: "message_created", message: msg(5, { author_id: ME, client_id: "abc" }) }, ME);
    list = addPending(list, pending("abc"));
    list = applyEvent(list, { type: "message_updated", message: withCard }, ME);
    list = confirm(list, msg(5, { author_id: ME, client_id: "abc", preview: null }));
    expect(list.pending).toEqual([]);
    expect(list.messages[1]).toEqual(withCard);
  });

  it("event_with_my_client_id_confirms_the_pending", () => {
    let list = addPending(loaded([msg(1)]), pending("abc"));
    list = addPending(list, pending("def"));
    // Someone else's message with the same client_id does not confirm mine.
    const theirs = applyEvent(list, { type: "message_created", message: msg(4, { client_id: "abc" }) }, ME);
    expect(clientIds(theirs)).toEqual(["abc", "def"]);
    const mine = applyEvent(theirs, { type: "message_created", message: msg(5, { author_id: ME, client_id: "abc" }) }, ME);
    expect(clientIds(mine)).toEqual(["def"]);
    expect(ids(mine)).toEqual([1, 4, 5]);
  });

  it("failed_then_retry_keeps_the_same_client_id", () => {
    let list = addPending(loaded([]), pending("abc"));
    list = failPending(list, "abc", "timeout");
    expect(list.pending).toEqual([pending("abc", { state: "failed", error: "timeout" })]);
    list = retryPending(list, "abc");
    expect(list.pending).toHaveLength(1);
    expect(list.pending[0]?.clientId).toBe("abc");
    expect(list.pending[0]?.state).toBe("sending");
    expect(list.pending[0]?.error).toBeUndefined();
  });

  it("progress_and_uploaded_change_only_that_image", () => {
    const image = { localUrl: "blob:1", width: 40, height: 30, progress: 0 };
    let list = addPending(loaded([]), pending("img", { state: "uploading", image }));
    list = addPending(list, pending("txt"));
    list = setProgress(list, "img", 0.5);
    expect(list.pending[0]).toEqual(pending("img", { state: "uploading", image: { ...image, progress: 0.5 } }));
    // A text send, an unknown id, or the same progress: the same list.
    expect(setProgress(list, "txt", 0.7)).toBe(list);
    expect(setProgress(list, "nope", 0.7)).toBe(list);
    expect(setProgress(list, "img", 0.5)).toBe(list);
    // Whole percents: a tick within the same percent is the same list.
    expect(setProgress(list, "img", 0.504)).toBe(list);
    expect(setProgress(list, "img", 0.4249).pending[0]!.image!.progress).toBe(0.42);

    list = setUploaded(list, "img", "a".repeat(32));
    expect(list.pending[0]).toEqual(
      pending("img", { state: "sending", image: { ...image, progress: 1, name: "a".repeat(32) } }),
    );
    // Uploaded: progress no longer changes it.
    expect(setProgress(list, "img", 0.2)).toBe(list);
    expect(setUploaded(list, "txt", "b".repeat(32))).toBe(list);
    expect(list.pending[1]).toEqual(pending("txt"));
  });

  it("retry_of_an_image_not_uploaded_goes_back_to_uploading", () => {
    const image = { localUrl: "blob:1", width: 40, height: 30, progress: 0.6 };
    let list = addPending(loaded([]), pending("up", { state: "failed", image }));
    list = addPending(list, pending("named", { state: "failed", image: { ...image, progress: 1, name: "n" } }));
    list = retryPending(list, "up");
    expect(list.pending[0]).toEqual(pending("up", { state: "uploading", image: { ...image, progress: 0 } }));
    // An uploaded image only posts again (D7).
    list = retryPending(list, "named");
    expect(list.pending[1]).toEqual(pending("named", { state: "sending", image: { ...image, progress: 1, name: "n" } }));
  });

  it("discard_removes_only_that_pending", () => {
    let list = addPending(loaded([msg(1)]), pending("a"));
    list = addPending(list, pending("b"));
    list = addPending(list, pending("c"));
    list = discardPending(list, "b");
    expect(clientIds(list)).toEqual(["a", "c"]);
    expect(ids(list)).toEqual([1]);
  });

  it("updated_and_deleted_ignore_unloaded_ids", () => {
    const list = loaded([msg(1), msg(2)]);
    const edited = msg(2, { body: "editado", edited_at: T0 + 50 });
    const updated = applyEvent(list, { type: "message_updated", message: edited }, ME);
    expect(updated.messages[1]).toEqual(edited);
    const unloadedUpdate = applyEvent(list, { type: "message_updated", message: msg(9) }, ME);
    expect(unloadedUpdate).toEqual(list);
    const deleted = applyEvent(
      list,
      { type: "message_deleted", channel_id: CHANNEL, message_id: 1, latest_message_id: 2 },
      ME,
    );
    expect(ids(deleted)).toEqual([2]);
    const unloadedDelete = applyEvent(
      list,
      { type: "message_deleted", channel_id: CHANNEL, message_id: 9, latest_message_id: 2 },
      ME,
    );
    expect(unloadedDelete).toEqual(list);
  });

  it("events_for_another_channel_are_ignored", () => {
    const list = addPending(loaded([msg(1), msg(2)]), pending("abc"));
    const events: ServerMessage[] = [
      { type: "message_created", message: msg(3, { channel_id: 99 }) },
      { type: "message_created", message: msg(4, { channel_id: 99, author_id: ME, client_id: "abc" }) },
      { type: "message_updated", message: msg(1, { channel_id: 99, body: "x" }) },
      { type: "message_deleted", channel_id: 99, message_id: 2, latest_message_id: 4 },
      { type: "voice_joined", channel_id: CHANNEL, user_id: OTHER },
    ];
    for (const e of events) expect(applyEvent(list, e, ME)).toEqual(list);
  });

  it("created_is_not_appended_while_newer_pages_are_missing", () => {
    let list = addPending(loaded([msg(1), msg(2)], { hasNewer: true }), pending("abc"));
    list = applyEvent(list, { type: "message_created", message: msg(7) }, ME);
    expect(ids(list)).toEqual([1, 2]);
    // My own message still confirms the pending, but is not appended either.
    list = applyEvent(list, { type: "message_created", message: msg(8, { author_id: ME, client_id: "abc" }) }, ME);
    expect(ids(list)).toEqual([1, 2]);
    expect(list.pending).toEqual([]);
    expect(list.hasNewer).toBe(true);
  });

  it("confirm_while_newer_pages_are_missing_drops_without_appending", () => {
    const list = addPending(loaded([msg(1), msg(2)], { hasNewer: true }), pending("abc"));
    const confirmed = confirm(list, msg(8, { author_id: ME, client_id: "abc" }));
    expect(ids(confirmed)).toEqual([1, 2]);
    expect(confirmed.pending).toEqual([]);
    expect(confirmed.hasNewer).toBe(true);
    // An already loaded copy is kept (the reply may be older than the events); only the pending is dropped.
    const reply = msg(2, { author_id: ME, client_id: "def", body: "x" });
    const kept = confirm(addPending(list, pending("def")), reply);
    expect(kept.messages[1]).toEqual(msg(2));
    expect(kept.pending).toEqual([pending("abc")]);
  });

  it("reload_replaces_confirmed_and_keeps_pending", () => {
    let list = addPending(loaded([msg(1), msg(2)], { unreadFrom: 2, hasOlder: false }), pending("abc"));
    list = replaceWith(list, page([msg(5), msg(6), msg(6)], true), false);
    expect(ids(list)).toEqual([5, 6]);
    expect(clientIds(list)).toEqual(["abc"]);
    expect(list.hasOlder).toBe(true);
    expect(list.hasNewer).toBe(false);
    expect(list.unreadFrom).toBe(2);
    expect(replaceWith(list, page([msg(5)]), true).hasNewer).toBe(true);
  });

  it("a_page_with_my_client_id_drops_the_pending", () => {
    const base = addPending(addPending(loaded([msg(1)]), pending("abc")), pending("def"));
    const mine = msg(5, { author_id: ME, client_id: "abc" });
    for (const dir of ["initial", "older", "newer"] as const) {
      const list = withPage(base, page([mine]), dir);
      expect(clientIds(list)).toEqual(["def"]);
      expect(list.messages.map((m) => m.id)).toContain(5);
    }
    // A page without my client ids leaves the pending as it is.
    expect(withPage(base, page([msg(2)]), "newer").pending).toBe(base.pending);
  });

  it("a_reload_with_my_client_id_drops_the_pending", () => {
    const base = addPending(addPending(loaded([msg(1)]), pending("abc")), pending("def"));
    const list = replaceWith(base, page([msg(4), msg(5, { author_id: ME, client_id: "def" })]), false);
    expect(ids(list)).toEqual([4, 5]);
    expect(clientIds(list)).toEqual(["abc"]);
  });

  it("older_page_prepends_and_newer_page_appends", () => {
    let list = withPage(emptyList(CHANNEL), page([msg(5), msg(6)], true), "initial");
    expect(list).toEqual({
      channelId: CHANNEL,
      messages: [msg(5), msg(6)],
      pending: [],
      hasOlder: true,
      hasNewer: false,
      unreadFrom: null,
    });
    list = { ...list, hasNewer: true, unreadFrom: 6 };
    list = withPage(list, page([msg(3), msg(4)], false), "older");
    expect(ids(list)).toEqual([3, 4, 5, 6]);
    expect(list.hasOlder).toBe(false);
    expect(list.hasNewer).toBe(true);
    list = withPage(list, page([msg(7), msg(8)], true), "newer");
    expect(ids(list)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(list.hasNewer).toBe(true);
    expect(list.hasOlder).toBe(false);
    list = withPage(list, page([msg(9)], false), "newer");
    expect(ids(list)).toEqual([3, 4, 5, 6, 7, 8, 9]);
    expect(list.hasNewer).toBe(false);
    expect(list.unreadFrom).toBe(6);
  });

  it("groups_within_five_minutes_by_the_same_author", () => {
    const list = loaded([
      msg(1, { author_id: OTHER, created_at: T0 }),
      msg(2, { author_id: OTHER, created_at: T0 + 300 }),
      msg(3, { author_id: OTHER, created_at: T0 + 601 }),
      msg(4, { author_id: ME, created_at: T0 + 602 }),
      msg(5, { author_id: OTHER, created_at: T0 + 603 }),
      msg(6, { author_id: ME, created_at: T0 + 604 }),
    ]);
    const withMine = addPending(addPending(list, pending("a", { createdAt: T0 + 700 })), pending("b", { createdAt: T0 + 1100 }));
    expect(shape(rows(withMine, ME, NOW))).toEqual(["day:Hoje", "*m1", "m2", "*m3", "*m4", "*m5", "*m6", "pa", "*pb"]);
    // A pending after someone else's message starts its own group.
    const afterOther = addPending(loaded([msg(1, { created_at: T0 })]), pending("a", { createdAt: T0 + 10 }));
    expect(shape(rows(afterOther, ME, NOW))).toEqual(["day:Hoje", "*m1", "*pa"]);
  });

  it("a_new_day_breaks_the_group_and_adds_a_day_row", () => {
    const list = loaded([
      msg(1, { created_at: at(2026, 11, 10, 23, 58) }),
      msg(2, { created_at: at(2026, 11, 11, 0, 1) }),
      msg(3, { created_at: at(2026, 11, 11, 0, 2) }),
    ]);
    const withMine = addPending(list, pending("a", { createdAt: at(2026, 11, 11, 0, 3) }));
    const r = rows(withMine, ME, NOW);
    expect(shape(r)).toEqual(["day:Ontem", "*m1", "day:Hoje", "*m2", "m3", "*pa"]);
    expect(new Set(r.map((row) => row.key)).size).toBe(r.length);
  });

  it("the_unread_line_sits_before_unreadFrom_and_breaks_the_group", () => {
    const list = loaded(
      [
        msg(1, { created_at: T0 }),
        msg(2, { created_at: T0 + 10 }),
        msg(3, { created_at: T0 + 20 }),
        msg(4, { created_at: T0 + 30 }),
      ],
      { unreadFrom: 3 },
    );
    expect(shape(rows(list, ME, NOW))).toEqual(["day:Hoje", "*m1", "m2", "unread", "*m3", "m4"]);
    expect(shape(rows({ ...list, unreadFrom: null }, ME, NOW))).toEqual(["day:Hoje", "*m1", "m2", "m3", "m4"]);
    const r = rows(list, ME, NOW);
    expect(new Set(r.map((row) => row.key)).size).toBe(r.length);
  });

  it("the_unread_line_comes_before_the_day_row_it_shares", () => {
    const list = loaded(
      [
        msg(1, { created_at: at(2026, 11, 10, 23, 59) }),
        msg(2, { created_at: at(2026, 11, 11, 0, 1) }),
        msg(3, { created_at: at(2026, 11, 11, 0, 2) }),
      ],
      { unreadFrom: 2 },
    );
    expect(shape(rows(list, ME, NOW))).toEqual(["day:Ontem", "*m1", "unread", "day:Hoje", "*m2", "m3"]);
  });

  it("the_unread_line_falls_back_to_the_next_message_when_unreadFrom_was_deleted", () => {
    let list = loaded(
      [msg(1, { created_at: T0 }), msg(2, { created_at: T0 + 10 }), msg(3, { created_at: T0 + 20 })],
      { unreadFrom: 2 },
    );
    list = applyEvent(list, { type: "message_deleted", channel_id: CHANNEL, message_id: 2, latest_message_id: 3 }, ME);
    expect(list.unreadFrom).toBe(2);
    expect(shape(rows(list, ME, NOW))).toEqual(["day:Hoje", "*m1", "unread", "*m3"]);
  });

  it("day_labels_today_yesterday_date_and_other_year", () => {
    expect(dayLabel(new Date(2026, 10, 11, 0, 0), NOW)).toBe("Hoje");
    expect(dayLabel(new Date(2026, 10, 10, 23, 59), NOW)).toBe("Ontem");
    expect(dayLabel(new Date(2026, 10, 9, 12, 0), NOW)).toBe("9 de novembro");
    expect(dayLabel(new Date(2026, 0, 1, 12, 0), NOW)).toBe("1 de janeiro");
    expect(dayLabel(new Date(2025, 10, 12, 12, 0), NOW)).toBe("12 de novembro de 2025");
    // Yesterday across a year boundary.
    expect(dayLabel(new Date(2025, 11, 31, 20, 0), new Date(2026, 0, 1, 8, 0))).toBe("Ontem");
    expect(dayLabel(new Date(2025, 11, 30, 20, 0), new Date(2026, 0, 1, 8, 0))).toBe("30 de dezembro de 2025");
    expect(timeLabel(new Date(2026, 10, 11, 21, 5))).toBe("21:05");
    expect(timeLabel(new Date(2026, 10, 11, 0, 0))).toBe("00:00");
  });
});
