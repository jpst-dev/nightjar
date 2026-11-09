import { describe, expect, it } from "vitest";
import { copy } from "./copy";
import { decideStartup, validateAuthForm, versionScreenText } from "./boot";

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
      clearSession: true,
    });
  });
});

describe("versionScreenText", () => {
  it("app_outdated_when_app_above_server_max", () => {
    expect(versionScreenText(1, 0, 0)).toBe(copy.update.appOutdated);
    expect(versionScreenText(1, 1, 0)).toBe(copy.update.appOutdated);
    expect(versionScreenText(2, 1, 1)).toBe(copy.update.appOutdated);
  });
  it("server_outdated_when_app_below_server_min", () => {
    expect(versionScreenText(1, 2, 3)).toBe(copy.update.serverOutdated);
  });
  it("unknown_range_0_0_uses_app_text", () => {
    expect(versionScreenText(0, 0, 0)).toBe(copy.update.appOutdated);
    expect(versionScreenText(1, 0, 0)).toBe(copy.update.appOutdated);
  });
});

describe("validateAuthForm", () => {
  const ok = { username: "ana", password: "12345678", invite: "abc", needsFirstUser: false };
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
});
