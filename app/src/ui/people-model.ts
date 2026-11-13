import type { PresenceState } from "@api/index";

/** What a mark or a menu can show: a person's state, or my own chosen "invisible". */
export type ShownState = PresenceState | "invisible";
