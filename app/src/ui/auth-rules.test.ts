import { describe, expect, it } from "vitest";
import { copy } from "../copy";
import { passwordOk, registerHints, usernameProblem } from "./auth-rules";

describe("auth rules", () => {
  it("username with accent or space is flagged at once", () => {
    expect(usernameProblem("joão")).toBe("chars");
    expect(usernameProblem("joao silva")).toBe("chars");
    const h = registerHints({ username: "jo", password: "", repeat: "" }, { username: false, password: false, repeat: false });
    expect(h.username).toEqual({ text: copy.login.usernameHint, bad: false }); // length waits for the blur
    expect(
      registerHints({ username: "joã", password: "", repeat: "" }, { username: false, password: false, repeat: false }).username.bad,
    ).toBe(true);
  });
  it("username limits mirror the backend", () => {
    expect(usernameProblem("ab")).toBe("length");
    expect(usernameProblem("a".repeat(33))).toBe("length");
    expect(usernameProblem("a.b-c_9")).toBeNull();
    expect(usernameProblem("a".repeat(32))).toBeNull();
    for (const r of ["todos", "Admin", "SYSTEM"]) expect(usernameProblem(r)).toBe("reserved");
  });
  it("username is judged trimmed, password as typed", () => {
    expect(usernameProblem("  ana  ")).toBeNull();
    expect(passwordOk("1234567")).toBe(false);
    expect(passwordOk("12345678")).toBe(true);
    expect(passwordOk("x".repeat(129))).toBe(false);
    expect(passwordOk("ção".repeat(3))).toBe(true); // 9 code points
    const h = registerHints({ username: "ana", password: "12345678 ", repeat: "12345678" }, { username: true, password: true, repeat: true });
    expect(h.repeat).toEqual({ text: copy.login.passwordMismatch, bad: true });
  });
  it("blur shows length, reserved and password problems", () => {
    const t = { username: true, password: true, repeat: false };
    expect(registerHints({ username: "ab", password: "", repeat: "" }, t).username).toEqual({ text: copy.login.usernameHint, bad: true });
    expect(registerHints({ username: "admin", password: "", repeat: "" }, t).username).toEqual({
      text: copy.errors.byCode.reserved_username,
      bad: true,
    });
    expect(registerHints({ username: "ana", password: "1234567", repeat: "" }, t).password).toEqual({
      text: copy.errors.byCode.invalid_password,
      bad: true,
    });
    expect(registerHints({ username: "ana", password: "", repeat: "" }, t).password).toBeNull(); // empty: the submit says "Preencha"
  });
  it("repeat mismatch shows after its blur or once it is as long as the password", () => {
    const no = { username: false, password: false, repeat: false };
    expect(registerHints({ username: "", password: "12345678", repeat: "1234" }, no).repeat).toBeNull();
    expect(registerHints({ username: "", password: "12345678", repeat: "12345679" }, no).repeat?.bad).toBe(true);
    expect(registerHints({ username: "", password: "12345678", repeat: "1234" }, { ...no, repeat: true }).repeat?.bad).toBe(true);
    expect(registerHints({ username: "", password: "12345678", repeat: "12345678" }, { ...no, repeat: true }).repeat).toBeNull();
  });
});
