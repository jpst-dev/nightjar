import { describe, expect, it } from "vitest";
import { NOTICE_IDLE, noticeView, reduceNotice, type NoticeState } from "./notice";

const offer = { version: "0.3.0", tried: false };
const shown: NoticeState = { ...NOTICE_IDLE, offer };

describe("notice", () => {
  it("idle shows nothing", () => {
    expect(noticeView(NOTICE_IDLE)).toBeNull();
  });

  it("an offer shows ready", () => {
    const { state, install } = reduceNotice(NOTICE_IDLE, { type: "offer", offer });
    expect(install).toBe(false);
    expect(noticeView(state)).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: false });
  });

  it("a tried offer shows the download link", () => {
    const { state } = reduceNotice(NOTICE_IDLE, { type: "offer", offer: { ...offer, tried: true } });
    expect(noticeView(state)).toMatchObject({ kind: "ready", download: true });
  });

  it("Depois hides it", () => {
    const { state } = reduceNotice(shown, { type: "later" });
    expect(noticeView(state)).toBeNull();
  });

  it("a new offer after Depois shows again", () => {
    const later = reduceNotice(shown, { type: "later" }).state;
    const { state } = reduceNotice(later, { type: "offer", offer: { version: "0.3.1", tried: false } });
    expect(noticeView(state)).toMatchObject({ kind: "ready", text: "O Nightjar 0.3.1 está pronto." });
  });

  it("install out of a call asks for the install", () => {
    const r = reduceNotice(shown, { type: "install", inCall: false });
    expect(r.install).toBe(true);
  });

  it("install in a call asks first", () => {
    const r = reduceNotice(shown, { type: "install", inCall: true });
    expect(r.install).toBe(false);
    expect(noticeView(r.state)).toEqual({ kind: "confirm", text: "Você vai sair da chamada para atualizar." });
  });

  it("confirm asks for the install", () => {
    const asking = reduceNotice(shown, { type: "install", inCall: true }).state;
    const r = reduceNotice(asking, { type: "confirm" });
    expect(r.install).toBe(true);
    expect(r.state.confirming).toBe(false);
  });

  it("Depois on the question keeps the notice, no install", () => {
    const asking = reduceNotice(shown, { type: "install", inCall: true }).state;
    const r = reduceNotice(asking, { type: "later" });
    expect(r.install).toBe(false);
    expect(r.state.confirming).toBe(false);
    expect(noticeView(r.state)).toMatchObject({ kind: "ready" });
  });

  it("failed marks the offer as tried", () => {
    const r = reduceNotice(shown, { type: "failed" });
    expect(r.state.offer).toEqual({ version: "0.3.0", tried: true });
    expect(noticeView(r.state)).toMatchObject({ kind: "ready", download: true });
  });

  it("failed shows the notice again after Depois", () => {
    const later = reduceNotice(shown, { type: "later" }).state;
    const r = reduceNotice(later, { type: "failed" });
    expect(r.install).toBe(false);
    expect(noticeView(r.state)).toEqual({ kind: "ready", text: "O Nightjar 0.3.0 está pronto.", download: true });
  });

  it("confirm with no question does nothing", () => {
    expect(reduceNotice(shown, { type: "confirm" })).toEqual({ state: shown, install: false });
    expect(reduceNotice(NOTICE_IDLE, { type: "confirm" })).toEqual({ state: NOTICE_IDLE, install: false });
  });

  it("failed with no offer does nothing", () => {
    expect(reduceNotice(NOTICE_IDLE, { type: "failed" })).toEqual({ state: NOTICE_IDLE, install: false });
  });

  it("install with no offer does nothing", () => {
    expect(reduceNotice(NOTICE_IDLE, { type: "install", inCall: false })).toEqual({
      state: NOTICE_IDLE,
      install: false,
    });
    expect(reduceNotice(NOTICE_IDLE, { type: "install", inCall: true }).state).toEqual(NOTICE_IDLE);
  });
});
