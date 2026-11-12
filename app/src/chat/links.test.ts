import { describe, expect, it } from "vitest";
import { splitLinks, type Piece } from "./links";

const text = (t: string): Piece => ({ kind: "text", text: t });
const link = (t: string, href = t): Piece => ({ kind: "link", text: t, href });

/**
 * Test-only mirror of `check_url` in `app/src-tauri/src/open_url.rs`: http/https (any case),
 * something after the scheme, at most 2048 scalar values, and no whitespace (Rust's set, which
 * includes U+0085), quote, backtick, angle bracket, backslash or control character.
 */
function passesCheckUrl(url: string): boolean {
  if ([...url].length > 2048) return false;
  const scheme = /^https?:\/\//i.exec(url)?.[0];
  if (scheme === undefined || url.length === scheme.length) return false;
  return !/[\s\u0085"'`<>\\\p{Cc}]/u.test(url);
}

describe("splitLinks", () => {
  // Same rows as `first_link_case_table` in `backend/src/preview/links.rs`: the server previews
  // the first link the app shows. Change one table, change the other.
  it("first_link_case_table", () => {
    const rows: [string, string | null][] = [
      ["oi", null],
      ["veja https://a.com/x.", "https://a.com/x"],
      ["www.a.com, e http://b.com", "https://www.a.com"],
      ["(https://pt.wikipedia.org/wiki/A_(b))", "https://pt.wikipedia.org/wiki/A_(b)"],
      ["see https://a.example/x)", "https://a.example/x"],
      ["HTTPS://A.com", "HTTPS://A.com"],
      ["ftp://a.com https://b.com", "https://b.com"],
      ["`https://a.com`", "https://a.com"],
      ["https://a.com/it's", "https://a.com/it%27s"],
      ["xhttps://a.com", null],
      ["http://.", null],
      ["www..", null],
      ["https://" + "a".repeat(2040), "https://" + "a".repeat(2040)],
      ["https://" + "a".repeat(2041), null],
      ["https://a.com\u0085b", "https://a.com"],
      ["ação https://á.com/ç", "https://á.com/ç"],
      // U+FEFF is JS `\s` but not Rust whitespace: both end the link.
      ["https://a.com﻿b", "https://a.com"],
      ["https://a.com b", "https://a.com"],
      ["https://a.com b", "https://a.com"],
      ["xhttps://www.a.com", "https://www.a.com"],
      // A skipped candidate swallows everything up to its end (no overlapping candidate).
      ["http://./https://b.com", null],
      ["http://. https://b.com", "https://b.com"],
      // `ſ` matches `s` under `/iu`, then the prefix check refuses it; the candidate is consumed.
      ["httpſ://a.com/https://b.com", null],
      ["https://" + "a".repeat(2041) + " https://b.com", "https://b.com"],
    ];
    for (const [body, want] of rows) {
      const first = splitLinks(body).find((p) => p.kind === "link");
      expect(first?.kind === "link" ? first.href : null, body.slice(0, 60)).toBe(want);
    }
  });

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

  it("backtick_wrapped_url_excludes_the_backtick", () => {
    expect(splitLinks("veja `https://x.org` aqui")).toEqual([text("veja `"), link("https://x.org"), text("` aqui")]);
    expect(splitLinks("`www.x.org/a`")).toEqual([text("`"), link("www.x.org/a", "https://www.x.org/a"), text("`")]);
  });

  it("backslash_and_control_chars_end_the_link", () => {
    expect(splitLinks("veja https://a.b\\c")).toEqual([text("veja "), link("https://a.b"), text("\\c")]);
    expect(splitLinks("https://a.b/\u0001c")).toEqual([link("https://a.b/"), text("\u0001c")]);
    expect(splitLinks("x https://a.b\u0085c")).toEqual([text("x "), link("https://a.b"), text("\u0085c")]);
    expect(splitLinks("https://a.b/x\u007fy")).toEqual([link("https://a.b/x"), text("\u007fy")]);
    expect(splitLinks("https://a.b/x\u0000y")).toEqual([link("https://a.b/x"), text("\u0000y")]);
  });

  it("apostrophe_is_percent_encoded_in_href", () => {
    expect(splitLinks("https://en.wikipedia.org/wiki/Hitchhiker's_Guide")).toEqual([
      link("https://en.wikipedia.org/wiki/Hitchhiker's_Guide", "https://en.wikipedia.org/wiki/Hitchhiker%27s_Guide"),
    ]);
    expect(splitLinks("www.x.com/it's'")).toEqual([link("www.x.com/it's", "https://www.x.com/it%27s"), text("'")]);
  });

  it("too_long_href_stays_text", () => {
    const base = "https://example.com/";
    const ok = base + "a".repeat(2048 - base.length);
    expect(splitLinks(ok)).toEqual([link(ok)]);
    expect(splitLinks(`${ok}a`)).toEqual([text(`${ok}a`)]);
    // `www.` gains `https://` (8 more) in the href.
    const www = "www." + "a".repeat(2036);
    expect(splitLinks(www)).toEqual([link(www, `https://${www}`)]);
    expect(splitLinks(`${www}a`)).toEqual([text(`${www}a`)]);
    // Each `'` becomes `%27` (2 more) in the href.
    const quoted = "https://example.com/'" + "a".repeat(2046 - 21);
    expect(splitLinks(quoted)).toEqual([link(quoted, quoted.replace("'", "%27"))]);
    expect(splitLinks(`${quoted}a`)).toEqual([text(`${quoted}a`)]);
    // Counted in Unicode scalar values, not UTF-16 units.
    const astral = "https://a.b/" + "😀".repeat(2036);
    expect(splitLinks(astral)).toEqual([link(astral)]);
    expect(splitLinks(`${astral}😀`)).toEqual([text(`${astral}😀`)]);
  });

  it("every_href_passes_the_rust_rules", () => {
    const tricky = [
      "`https://x.org`",
      "https://en.wikipedia.org/wiki/Hitchhiker's_Guide",
      "www.x.com/it's'",
      "veja https://a.b\\c\\d",
      "https://a.b/\u0001c https://a.b\u0085c https://a.b/x\u007fy https://a.b\u0000",
      "https://a.b/\u2028c https://a.b/\u00a0c https://a.b/\u3000c https://a.b/\ufeffc",
      "<https://a.b/c>\"https://d.e/f\"'https://g.h/i'",
      "((https://a.b/c_(d)))!? HTTPS://A.B www.C.D",
      "https://" + "a".repeat(2040),
      "https://" + "a".repeat(2041),
      "www." + "b".repeat(2036) + " www." + "b".repeat(2037),
      "https://a.b/" + "'".repeat(1020) + "c",
      "javascript:alert(1) file:///c:/ ftp://x mailto:a@b",
    ];
    for (const input of tricky) {
      const pieces = splitLinks(input);
      expect(pieces.map((p) => p.text).join("")).toBe(input);
      for (const p of pieces) {
        if (p.kind === "link") expect(passesCheckUrl(p.href), JSON.stringify(p.href)).toBe(true);
      }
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
