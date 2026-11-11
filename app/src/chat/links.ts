// Link detection in message text. Only `http://`, `https://` and `www.` (opened as `https://`)
// become links; every other scheme stays text. Opening goes through Rust (`open-url.ts`), whose
// `check_url` accepts every `href` made here: a link ends at anything it refuses, a `'` inside a
// link is sent as `%27`, and a link whose `href` would be too long stays text.

export type Piece = { kind: "text"; text: string } | { kind: "link"; text: string; href: string };

/**
 * A link start (not inside a word) and everything up to whitespace, `<`, `>`, `"`, a backtick, a
 * backslash or a control character (`\p{Cc}` also covers U+0085, whitespace in Rust but not `\s`).
 */
const CANDIDATE = /(?<![\p{L}\p{N}_])(?:https?:\/\/|www\.)[^\s<>"`\\\p{Cc}]+/giu;
/** The prefix the candidate starts with. */
const PREFIX = /^(?:https?:\/\/|www\.)/i;
/** A host starts with a letter or a digit. */
const HOST_START = /^[\p{L}\p{N}]/u;
/** Punctuation that ends a sentence rather than a link. */
const TRAILING = ".,;:!?'";
/** Longest `href` `check_url` opens, in Unicode scalar values. */
const MAX_HREF_CHARS = 2048;

function count(s: string, c: string): number {
  return s.split(c).length - 1;
}

/** Leaves out trailing punctuation, and a trailing `)` unless the link opened more `(` than `)`. */
function trimTrailing(link: string): string {
  let end = link.length;
  for (;;) {
    const last = link[end - 1];
    if (last !== undefined && TRAILING.includes(last)) {
      end -= 1;
    } else if (last === ")") {
      const rest = link.slice(0, end - 1);
      if (count(rest, "(") > count(rest, ")")) break;
      end -= 1;
    } else {
      break;
    }
  }
  return link.slice(0, end);
}

/** Splits text into text and link pieces; the pieces' `text` joined back is the input. */
export function splitLinks(text: string): Piece[] {
  const pieces: Piece[] = [];
  const pushText = (t: string) => {
    if (t === "") return;
    const prev = pieces[pieces.length - 1];
    if (prev?.kind === "text") prev.text += t;
    else pieces.push({ kind: "text", text: t });
  };
  let at = 0;
  for (const m of text.matchAll(CANDIDATE)) {
    const start = m.index;
    const linkText = trimTrailing(m[0]);
    const prefix = PREFIX.exec(linkText)?.[0];
    // Trimming can eat into the prefix (`www..`), or leave no host after it (`http://.`).
    if (prefix === undefined || !HOST_START.test(linkText.slice(prefix.length))) continue;
    const href = (/^www\./i.test(prefix) ? `https://${linkText}` : linkText).replaceAll("'", "%27");
    if ([...href].length > MAX_HREF_CHARS) continue;
    pushText(text.slice(at, start));
    pieces.push({ kind: "link", text: linkText, href });
    at = start + linkText.length;
  }
  pushText(text.slice(at));
  return pieces;
}
