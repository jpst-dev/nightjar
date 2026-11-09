import { afterEach, describe, expect, it, vi } from "vitest";
import { ShareLog } from "./log";

describe("ShareLog", () => {
  afterEach(() => vi.useRealTimers());

  it("log_keeps_last_200", () => {
    const log = new ShareLog();
    for (let i = 0; i < 250; i++) log.add(`line ${i}`);
    const lines = log.lines();
    expect(lines).toHaveLength(200);
    expect(lines[0]).toMatch(/ line 50$/);
    expect(lines[199]).toMatch(/ line 249$/);
  });

  it("prefixes_each_line_with_time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 9, 8, 7, 6, 5));
    const log = new ShareLog();
    log.add("hello");
    expect(log.lines()).toEqual(["08:07:06.005 hello"]);
  });
});
