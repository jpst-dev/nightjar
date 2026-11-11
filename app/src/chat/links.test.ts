import { describe, expect, it } from "vitest";
import { splitLinks, type Piece } from "./links";

const text = (t: string): Piece => ({ kind: "text", text: t });
const link = (t: string, href = t): Piece => ({ kind: "link", text: t, href });

describe("splitLinks", () => {
  it("plain_text_has_no_links", () => {
    expect(splitLinks("olá, tudo bem?")).toEqual([text("olá, tudo bem?")]);
    expect(splitLinks("")).toEqual([]);
    expect(splitLinks("http:// sozinho e www. sozinho")).toEqual([text("http:// sozinho e www. sozinho")]);
    expect(splitLinks("www.. e http://. e awww.example.com")).toEqual([text("www.. e http://. e awww.example.com")]);
  });

  it("finds_http_and_https", () => {
    expect(splitLinks("veja http://example.com/a?b=c#d e https://x.org")).toEqual([
      text("veja "),
      link("http://example.com/a?b=c#d"),
      text(" e "),
      link("https://x.org"),
    ]);
    expect(splitLinks("https://example.com")).toEqual([link("https://example.com")]);
  });

  it("www_becomes_https", () => {
    expect(splitLinks("abre www.example.com/x agora")).toEqual([
      text("abre "),
      link("www.example.com/x", "https://www.example.com/x"),
      text(" agora"),
    ]);
  });

  it("trailing_punctuation_is_not_part_of_the_link", () => {
    expect(splitLinks("olha https://example.com/a.")).toEqual([
      text("olha "),
      link("https://example.com/a"),
      text("."),
    ]);
    expect(splitLinks("https://example.com/a?!...")).toEqual([link("https://example.com/a"), text("?!...")]);
    expect(splitLinks("(veja https://example.com/a)")).toEqual([
      text("(veja "),
      link("https://example.com/a"),
      text(")"),
    ]);
    expect(splitLinks("'https://example.com/a',")).toEqual([text("'"), link("https://example.com/a"), text("',")]);
    expect(splitLinks("<https://example.com/a>")).toEqual([text("<"), link("https://example.com/a"), text(">")]);
    expect(splitLinks('"https://example.com/a"')).toEqual([text('"'), link("https://example.com/a"), text('"')]);
  });

  it("balanced_parentheses_stay_in_the_link", () => {
    expect(splitLinks("https://pt.wikipedia.org/wiki/Teste_(software)")).toEqual([
      link("https://pt.wikipedia.org/wiki/Teste_(software)"),
    ]);
    expect(splitLinks("(https://pt.wikipedia.org/wiki/Teste_(software))")).toEqual([
      text("("),
      link("https://pt.wikipedia.org/wiki/Teste_(software)"),
      text(")"),
    ]);
  });

  it("uppercase_scheme_is_a_link", () => {
    expect(splitLinks("HTTPS://EXAMPLE.COM e Http://x.org")).toEqual([
      link("HTTPS://EXAMPLE.COM"),
      text(" e "),
      link("Http://x.org"),
    ]);
    expect(splitLinks("WWW.example.com")).toEqual([link("WWW.example.com", "https://WWW.example.com")]);
  });

  it("javascript_and_file_stay_text", () => {
    for (const s of ["javascript:alert(1)", "file:///c:/Windows", "ftp://example.com", "mailto:a@b.com"]) {
      expect(splitLinks(s)).toEqual([text(s)]);
    }
  });

  it("pieces_join_back_to_the_input", () => {
    for (const s of [
      "",
      "texto",
      "a https://x.org/(a)b). www.y.com, fim",
      "((https://a.b/c_(d)))!?",
      "https://a.b\nwww.c.d\thttp://e.f",
      "javascript:alert(1) https://ok.com",
    ]) {
      expect(
        splitLinks(s)
          .map((p) => p.text)
          .join(""),
      ).toBe(s);
    }
  });
});
