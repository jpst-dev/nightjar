// Where the people column sits (spec "Online presence", app part). Pure: Shell keeps the saved choice
// (`Settings.peopleOpen`) and the while-watching choice in state and renders the layout.
import type { ChatLayout } from "./chat-place";

/**
 * `beside`: a third column of the shell, next to the stage. `split`: inside the call's split, beside the video
 * (or over its right side when the video would keep under 560 px). `none`: not shown.
 */
export type PeopleView = "beside" | "split" | "none";

/**
 * Full screen shows nothing. While watching a share the column starts closed whatever the saved choice and is
 * shown only when opened for this share (`watchOpen`); otherwise the saved choice rules.
 */
export function peopleView(v: { saved: boolean; watching: boolean; watchOpen: boolean; fullscreen: boolean }): PeopleView {
  if (v.fullscreen) return "none";
  if (v.watching) return v.watchOpen ? "split" : "none";
  return v.saved ? "beside" : "none";
}

/**
 * Whether the column beside the stage has only the stage head above it: no chat on screen (a chat brings its band,
 * and maybe a title row with an X). Below 1096 px the overlaid column then starts right under the head (user,
 * 2026-11-13); with a chat it keeps clearing the band and that row.
 */
export function peopleUnderHead(v: { beside: boolean; chatShown: boolean }): boolean {
  return v.beside && !v.chatShown;
}

/**
 * A click on the toggle. Watching: only the share's own choice flips (the saved choice never changes), and opening
 * asks Shell to close the chat panel as its X would. Not watching: the saved choice flips.
 */
export function peopleToggle(v: { saved: boolean; watching: boolean; watchOpen: boolean }): {
  saved: boolean;
  watchOpen: boolean;
  closeChatPanel: boolean;
} {
  if (v.watching) {
    const watchOpen = !v.watchOpen;
    return { saved: v.saved, watchOpen, closeChatPanel: watchOpen };
  }
  return { saved: !v.saved, watchOpen: v.watchOpen, closeChatPanel: false };
}

/**
 * The while-watching choice after a render: closed when watching just started, and closed when a chat opens in the
 * side panel (only one of the two at a time); otherwise unchanged.
 */
export function watchOpenAfter(v: {
  wasWatching: boolean;
  watching: boolean;
  watchOpen: boolean;
  chatLayout: ChatLayout;
}): boolean {
  if (v.watching && !v.wasWatching) return false;
  if (v.chatLayout === "panel") return false;
  return v.watchOpen;
}
