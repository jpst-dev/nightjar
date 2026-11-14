import { describe, expect, it } from "vitest";
import { peopleToggle, peopleUnderHead, peopleView, watchOpenAfter } from "./people-place";

describe("peopleUnderHead", () => {
  it("only_beside_the_stage_with_no_chat_on_screen", () => {
    // The stage head is then the only row above the column; a chat brings its band (and maybe a title row with an X).
    expect(peopleUnderHead({ beside: true, chatShown: false })).toBe(true);
    expect(peopleUnderHead({ beside: true, chatShown: true })).toBe(false);
    expect(peopleUnderHead({ beside: false, chatShown: false })).toBe(false);
    expect(peopleUnderHead({ beside: false, chatShown: true })).toBe(false);
  });
});

describe("peopleView", () => {
  const base = { saved: true, watching: false, watchOpen: false, fullscreen: false };

  it("follows_the_saved_choice_beside_the_stage_when_not_watching", () => {
    expect(peopleView(base)).toBe("beside");
    expect(peopleView({ ...base, saved: false })).toBe("none");
  });

  it("full_screen_hides_it_whatever_else", () => {
    expect(peopleView({ ...base, fullscreen: true })).toBe("none");
    expect(peopleView({ ...base, watching: true, watchOpen: true, fullscreen: true })).toBe("none");
  });

  it("watching_starts_closed_whatever_the_saved_choice", () => {
    expect(peopleView({ ...base, watching: true, saved: true })).toBe("none");
    expect(peopleView({ ...base, watching: true, saved: false })).toBe("none");
  });

  it("watching_and_opened_puts_it_in_the_split", () => {
    expect(peopleView({ ...base, watching: true, watchOpen: true, saved: false })).toBe("split");
  });

  it("the_saved_choice_returns_when_watching_ends", () => {
    expect(peopleView({ ...base, watching: true, watchOpen: true, saved: true })).toBe("split");
    expect(peopleView({ ...base, watching: false, watchOpen: true, saved: true })).toBe("beside");
    expect(peopleView({ ...base, watching: false, watchOpen: true, saved: false })).toBe("none");
  });
});

describe("peopleToggle", () => {
  it("not_watching_flips_the_saved_choice", () => {
    expect(peopleToggle({ saved: true, watching: false, watchOpen: false })).toEqual({
      saved: false,
      watchOpen: false,
      closeChatPanel: false,
    });
    expect(peopleToggle({ saved: false, watching: false, watchOpen: false })).toEqual({
      saved: true,
      watchOpen: false,
      closeChatPanel: false,
    });
  });

  it("toggle_while_watching_never_changes_saved", () => {
    for (const saved of [true, false]) {
      expect(peopleToggle({ saved, watching: true, watchOpen: false }).saved).toBe(saved);
      expect(peopleToggle({ saved, watching: true, watchOpen: true }).saved).toBe(saved);
    }
  });

  it("opening_while_watching_asks_to_close_the_chat_panel", () => {
    expect(peopleToggle({ saved: false, watching: true, watchOpen: false })).toEqual({
      saved: false,
      watchOpen: true,
      closeChatPanel: true,
    });
  });

  it("closing_while_watching_leaves_the_chat_alone", () => {
    expect(peopleToggle({ saved: true, watching: true, watchOpen: true })).toEqual({
      saved: true,
      watchOpen: false,
      closeChatPanel: false,
    });
  });
});

describe("watchOpenAfter", () => {
  const base = { wasWatching: true, watching: true, watchOpen: true, chatLayout: "none" as const };

  it("a_share_just_watched_starts_closed", () => {
    expect(watchOpenAfter({ ...base, wasWatching: false, watchOpen: true })).toBe(false);
  });

  it("a_chat_opened_in_the_panel_closes_the_column", () => {
    expect(watchOpenAfter({ ...base, chatLayout: "panel" })).toBe(false);
  });

  it("otherwise_keeps_the_value", () => {
    expect(watchOpenAfter(base)).toBe(true);
    expect(watchOpenAfter({ ...base, watchOpen: false })).toBe(false);
    expect(watchOpenAfter({ ...base, chatLayout: "stage-under-band" })).toBe(true);
  });
});
