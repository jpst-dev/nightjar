import { describe, expect, it } from "vitest";
import { copy } from "./copy";
import { accountErrorField, accountFormError, appIsOutdated, decideStartup, validateAuthForm, versionScreenText } from "./boot";

const session = { serverUrl: "https://x.ts.net", token: "t", userId: 3 };

describe("decideStartup", () => {
  it("goes_to_main_when_session_exists", () => {
    expect(decideStartup(session, false)).toEqual({ screen: "main", session });
  });
  it("goes_to_login_without_session", () => {
    expect(decideStartup(null, false)).toEqual({ screen: "login", notice: null });
  });
  it("unauthorized_clears_session_and_shows_message", () => {
    expect(decideStartup(session, true)).toEqual({
      screen: "login",
      notice: copy.errors.unauthorized,
    });
  });
});

describe("versionScreenText", () => {
  it("server_outdated_when_app_above_server_max", () => {
    expect(versionScreenText(2, 1, 1)).toBe(copy.update.serverOutdated);
  });
  it("app_outdated_when_app_below_server_min", () => {
    expect(versionScreenText(1, 2, 3)).toBe(copy.update.appOutdated);
  });
  it("unknown_range_0_0_uses_app_text", () => {
    expect(versionScreenText(0, 0, 0)).toBe(copy.update.appOutdated);
    expect(versionScreenText(1, 0, 0)).toBe(copy.update.appOutdated);
  });
});

describe("appIsOutdated", () => {
  it("true_when_app_below_min_or_range_unknown", () => {
    expect(appIsOutdated(1, 2, 3)).toBe(true);
    expect(appIsOutdated(1, 0, 0)).toBe(true);
  });
  it("false_when_app_is_ahead_of_the_server", () => {
    expect(appIsOutdated(3, 1, 2)).toBe(false);
  });
  it("matches_versionScreenText", () => {
    for (const [a, min, max] of [[1, 2, 3], [1, 0, 0], [3, 1, 2], [2, 1, 1]] as const) {
      expect(versionScreenText(a, min, max) === copy.update.appOutdated).toBe(appIsOutdated(a, min, max));
    }
  });
});

describe("validateAuthForm", () => {
  const ok = { username: "ana", password: "12345678", repeat: "12345678", invite: "abc", needsFirstUser: false };
  it("login_needs_username_and_password", () => {
    expect(validateAuthForm("login", { ...ok, username: " " })).toBe(copy.login.missingFields);
    expect(validateAuthForm("login", { ...ok, password: "" })).toBe(copy.login.missingFields);
    expect(validateAuthForm("login", { ...ok, invite: "" })).toBeNull();
  });
  it("register_requires_invite_unless_first_user", () => {
    expect(validateAuthForm("register", { ...ok, invite: " " })).toBe(copy.errors.byCode.invite_required);
    expect(validateAuthForm("register", { ...ok, invite: "", needsFirstUser: true })).toBeNull();
    expect(validateAuthForm("register", ok)).toBeNull();
  });
  it("register_checks_rules_in_order", () => {
    expect(validateAuthForm("register", { ...ok, username: "joão" })).toBe(copy.errors.byCode.invalid_username);
    expect(validateAuthForm("register", { ...ok, username: "admin" })).toBe(copy.errors.byCode.reserved_username);
    expect(validateAuthForm("register", { ...ok, password: "1234567", repeat: "1234567" })).toBe(
      copy.errors.byCode.invalid_password,
    );
    expect(validateAuthForm("register", { ...ok, repeat: "x" })).toBe(copy.login.passwordMismatch);
    expect(validateAuthForm("register", { ...ok, repeat: "x", invite: "" })).toBe(copy.login.passwordMismatch);
    expect(validateAuthForm("login", { ...ok, username: "joão", repeat: "" })).toBeNull();
  });
  it("register_empty_repeat_asks_for_it", () => {
    expect(validateAuthForm("register", { ...ok, repeat: "" })).toBe(copy.login.repeatMissing);
    expect(copy.login.repeatMissing).toBe("Repita a senha.");
  });
});

describe("accountFormError", () => {
  const ok = { username: "ana", password: "12345678", repeat: "12345678" };
  it("judges_the_account_without_the_server", () => {
    expect(accountFormError("register", { ...ok, username: "joão" })).toBe(copy.errors.byCode.invalid_username);
    expect(accountFormError("register", { ...ok, repeat: "x" })).toBe(copy.login.passwordMismatch);
    expect(accountFormError("register", { ...ok, username: "" })).toBe(copy.login.missingFields);
    expect(accountFormError("register", ok)).toBeNull();
    expect(accountFormError("login", { ...ok, username: "joão", repeat: "" })).toBeNull();
  });
  it("an_empty_repeat_sends_the_focus_to_it", () => {
    expect(accountErrorField(copy.login.repeatMissing)).toBe("repeat");
    expect(accountErrorField(copy.login.passwordMismatch)).toBeNull();
    expect(accountErrorField(copy.login.missingFields)).toBeNull();
  });
  it("matches_validateAuthForm_apart_from_the_invite", () => {
    const cases = [ok, { ...ok, username: "ab" }, { ...ok, password: "1234567", repeat: "1234567" }, { ...ok, repeat: "" }];
    for (const c of cases) {
      expect(accountFormError("register", c)).toBe(validateAuthForm("register", { ...c, invite: "", needsFirstUser: true }));
    }
  });
});
