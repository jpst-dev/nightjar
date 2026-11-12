//! A small scanner for the head of a page: title and `<meta>` tags, no HTML crate. What it reads is
//! shown as React text, so a scanner mistake shows odd text, never markup.

use std::collections::HashMap;

/// Most bytes read from a page.
const MAX_BYTES: usize = 1024 * 1024;
/// Limits in Unicode scalar values, a final `…` counted inside.
pub(super) const MAX_SITE: usize = 100;
const MAX_TITLE: usize = 200;
const MAX_DESCRIPTION: usize = 300;

/// What a preview card needs from a page. `image` is the raw attribute, resolved by the caller.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PageMeta {
    pub site: Option<String>,
    pub title: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
}

/// The `charset=` parameter of a `Content-Type` value (name in any case, value unquoted).
pub fn charset_of(content_type: &str) -> Option<&str> {
    content_type.split(';').skip(1).find_map(|param| {
        let (name, value) = param.split_once('=')?;
        if !name.trim().eq_ignore_ascii_case("charset") {
            return None;
        }
        let value = value.trim().trim_matches(['"', '\'']).trim();
        (!value.is_empty()).then_some(value)
    })
}

/// Reads the title and meta tags of `html` (the first 1 MB). `header_charset` is the value from the
/// `Content-Type` header; when it is `None`, the document's own declaration is used.
pub fn extract(html: &[u8], header_charset: Option<&str>) -> PageMeta {
    let html = &html[..html.len().min(MAX_BYTES)];
    let mut found = scan(&String::from_utf8_lossy(html));
    let charset = header_charset
        .map(str::to_owned)
        .or_else(|| found.charset.clone());
    if charset.is_some_and(|c| is_latin1(&c)) {
        found = scan(&decode_windows_1252(html));
    }

    let meta = |keys: &[&str]| keys.iter().find_map(|k| found.metas.get(*k).cloned());
    let pick = |value: Option<String>, limit: usize| value.and_then(|v| clean(&v, limit));
    PageMeta {
        site: pick(meta(&["og:site_name"]), MAX_SITE),
        title: pick(
            meta(&["og:title", "twitter:title"]).or(found.title.clone()),
            MAX_TITLE,
        ),
        description: pick(
            meta(&["og:description", "twitter:description", "description"]),
            MAX_DESCRIPTION,
        ),
        image: meta(&["og:image", "twitter:image"]).and_then(|v| {
            // Attribute values are entity-decoded by browsers; no other change beyond the trim.
            let v = decode_entities(&v);
            let v = v.trim();
            (!v.is_empty()).then(|| v.to_owned())
        }),
    }
}

fn is_latin1(charset: &str) -> bool {
    ["iso-8859-1", "latin1", "windows-1252"]
        .iter()
        .any(|n| charset.trim().eq_ignore_ascii_case(n))
}

/// windows-1252 for 0x80–0x9F; the five undefined bytes map to their C1 controls.
const CP1252_HIGH: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}',
    '\u{90}', '‘', '’', '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

fn decode_windows_1252(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&b| match b {
            0x80..=0x9f => CP1252_HIGH[usize::from(b - 0x80)],
            _ => char::from(b),
        })
        .collect()
}

/// Raw (entities not yet decoded) values found in the head.
#[derive(Default)]
struct Scan {
    title: Option<String>,
    /// First value per key: `og:*`/`twitter:*` from `property` or `name`, `description` from `name`.
    metas: HashMap<String, String>,
    charset: Option<String>,
}

fn find_ci(hay: &[u8], from: usize, needle: &[u8]) -> Option<usize> {
    hay.get(from..)?
        .windows(needle.len())
        .position(|w| w.eq_ignore_ascii_case(needle))
        .map(|p| p + from)
}

/// Parses attributes from `i` up to the closing `>`. `None` when the input ends inside the tag.
/// Names are lowercased; values are raw.
fn attributes(b: &[u8], mut i: usize) -> Option<(Vec<(String, String)>, usize)> {
    let mut attrs = Vec::new();
    loop {
        while i < b.len() && (b[i].is_ascii_whitespace() || b[i] == b'/') {
            i += 1;
        }
        match b.get(i)? {
            b'>' => return Some((attrs, i + 1)),
            b'=' => {
                i += 1;
                continue;
            }
            _ => {}
        }
        let start = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && !matches!(b[i], b'=' | b'>' | b'/') {
            i += 1;
        }
        let name = String::from_utf8_lossy(&b[start..i]).to_ascii_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        if b.get(i) != Some(&b'=') {
            attrs.push((name, String::new()));
            continue;
        }
        i += 1;
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let value = match *b.get(i)? {
            q @ (b'"' | b'\'') => {
                let end = b[i + 1..].iter().position(|&c| c == q)? + i + 1;
                let v = &b[i + 1..end];
                i = end + 1;
                v
            }
            _ => {
                let start = i;
                while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'>' {
                    i += 1;
                }
                let mut v = &b[start..i];
                if b.get(i) == Some(&b'>') && v.ends_with(b"/") {
                    v = &v[..v.len() - 1];
                }
                v
            }
        };
        attrs.push((name, String::from_utf8_lossy(value).into_owned()));
    }
}

fn scan(text: &str) -> Scan {
    // Slices below start and end at ASCII bytes, which are never inside a multi-byte character.
    let b = text.as_bytes();
    let mut out = Scan::default();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'<' {
            i += 1;
            continue;
        }
        if b[i..].starts_with(b"<!--") {
            match find_ci(b, i + 4, b"-->") {
                Some(end) => i = end + 3,
                None => break,
            }
            continue;
        }
        let closing = b.get(i + 1) == Some(&b'/');
        let name_start = i + 1 + usize::from(closing);
        if !b.get(name_start).is_some_and(u8::is_ascii_alphabetic) {
            // `<!doctype>`, `<?xml?>`, a stray `<`.
            i += 1;
            continue;
        }
        let mut j = name_start;
        while j < b.len() && !b[j].is_ascii_whitespace() && !matches!(b[j], b'>' | b'/') {
            j += 1;
        }
        let name = text[name_start..j].to_ascii_lowercase();
        if closing {
            if name == "head" {
                break;
            }
            i = b[j..]
                .iter()
                .position(|&c| c == b'>')
                .map_or(b.len(), |p| j + p + 1);
            continue;
        }
        match name.as_str() {
            "body" => break,
            "script" | "style" => {
                let close = format!("</{name}");
                match find_ci(b, j, close.as_bytes()) {
                    Some(end) => i = end + close.len(),
                    None => break,
                }
            }
            "title" => {
                let Some(open_end) = b[j..].iter().position(|&c| c == b'>').map(|p| j + p + 1)
                else {
                    break;
                };
                let Some(end) = find_ci(b, open_end, b"</title") else {
                    break;
                };
                out.title
                    .get_or_insert_with(|| text[open_end..end].to_owned());
                i = end + 7;
            }
            "meta" => {
                let Some((attrs, next)) = attributes(b, j) else {
                    break;
                };
                read_meta(&attrs, &mut out);
                i = next;
            }
            _ => match attributes(b, j) {
                Some((_, next)) => i = next,
                None => break,
            },
        }
    }
    out
}

fn read_meta(attrs: &[(String, String)], out: &mut Scan) {
    let get = |n: &str| attrs.iter().find(|(k, _)| k == n).map(|(_, v)| v.as_str());
    if let Some(cs) = get("charset") {
        out.charset.get_or_insert_with(|| cs.trim().to_owned());
    }
    if get("http-equiv").is_some_and(|v| v.trim().eq_ignore_ascii_case("content-type"))
        && let Some(cs) = get("content").and_then(charset_of)
    {
        out.charset.get_or_insert_with(|| cs.to_owned());
    }
    let Some(content) = get("content") else {
        return;
    };
    for attr in ["property", "name"] {
        let Some(key) = get(attr).map(|v| v.trim().to_ascii_lowercase()) else {
            continue;
        };
        let wanted = key.starts_with("og:")
            || key.starts_with("twitter:")
            || (key == "description" && attr == "name");
        if wanted {
            out.metas.entry(key).or_insert_with(|| content.to_owned());
        }
    }
}

fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(p) = rest.find('&') {
        out.push_str(&rest[..p]);
        rest = &rest[p..];
        let decoded = rest[1..]
            .char_indices()
            .take(10)
            .find(|&(_, c)| c == ';')
            .and_then(|(semi, _)| entity(&rest[1..1 + semi]).map(|c| (c, semi + 2)));
        match decoded {
            Some((c, len)) => {
                out.push(c);
                rest = &rest[len..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn entity(name: &str) -> Option<char> {
    match name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        "nbsp" => Some('\u{a0}'),
        _ => {
            let digits = name.strip_prefix('#')?;
            let code = match digits.strip_prefix(['x', 'X']) {
                Some(hex) => u32::from_str_radix(hex, 16).ok()?,
                None => digits.parse().ok()?,
            };
            char::from_u32(code).filter(|&c| c != '\0')
        }
    }
}

/// Decodes entities, collapses whitespace, drops control characters and cuts to `limit` scalar
/// values with a final `…` counted inside. `None` when nothing is left.
pub(super) fn clean(raw: &str, limit: usize) -> Option<String> {
    let mut text = String::new();
    let mut gap = false;
    for c in decode_entities(raw).chars() {
        if c.is_whitespace() {
            gap = !text.is_empty();
        } else if !c.is_control() {
            if gap {
                text.push(' ');
                gap = false;
            }
            text.push(c);
        }
    }
    if text.is_empty() {
        return None;
    }
    if text.chars().count() > limit {
        let cut: String = text.chars().take(limit - 1).collect();
        text = format!("{}…", cut.trim_end());
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ex(html: &str) -> PageMeta {
        extract(html.as_bytes(), None)
    }

    #[test]
    fn extract_og_tags() {
        let m = ex(r#"<html><head>
            <meta property="og:title" content="T">
            <meta property="og:description" content="D">
            <meta property="og:site_name" content="S">
            <meta property="og:image" content="/i.png">
            </head>"#);
        assert_eq!(m.title.as_deref(), Some("T"));
        assert_eq!(m.description.as_deref(), Some("D"));
        assert_eq!(m.site.as_deref(), Some("S"));
        assert_eq!(m.image.as_deref(), Some("/i.png"));
    }

    #[test]
    fn extract_fallbacks() {
        let m = ex(r#"<title>Tag</title><meta name="description" content="Plain">"#);
        assert_eq!(m.title.as_deref(), Some("Tag"));
        assert_eq!(m.description.as_deref(), Some("Plain"));
        let m = ex(
            r#"<title>Tag</title><meta name="description" content="Plain">
            <meta name="twitter:title" content="TW"><meta name="twitter:description" content="TWD">
            <meta name="twitter:image" content="tw.png">"#,
        );
        assert_eq!(m.title.as_deref(), Some("TW"));
        assert_eq!(m.description.as_deref(), Some("TWD"));
        assert_eq!(m.image.as_deref(), Some("tw.png"));
        let m = ex(
            r#"<meta name="twitter:title" content="TW"><meta name="og:title" content="OG">
            <meta property="og:image" content="og.png"><meta name="twitter:image" content="tw.png">"#,
        );
        assert_eq!(m.title.as_deref(), Some("OG"));
        assert_eq!(m.image.as_deref(), Some("og.png"));
    }

    #[test]
    fn extract_attribute_forms() {
        let m = ex(r#"<meta content="A" property="og:title">
            <meta property='og:description' content='B'/>
            <meta property=og:site_name content=C>
            <META PROPERTY="OG:IMAGE" CONTENT="d.png" />"#);
        assert_eq!(m.title.as_deref(), Some("A"));
        assert_eq!(m.description.as_deref(), Some("B"));
        assert_eq!(m.site.as_deref(), Some("C"));
        assert_eq!(m.image.as_deref(), Some("d.png"));
    }

    #[test]
    fn extract_entities() {
        let m = ex(
            r#"<meta property="og:title" content="a &amp;lt; &#233; &#xE9; &copy;&nbsp;b &quot;&#39;&apos;">"#,
        );
        assert_eq!(m.title.as_deref(), Some("a &lt; é é &copy; b \"''"));
        let m = ex(r#"<meta property="og:title" content="x &#xD800; &#0; &#1114112; &">"#);
        assert_eq!(m.title.as_deref(), Some("x &#xD800; &#0; &#1114112; &"));
    }

    #[test]
    fn extract_image_entities() {
        let m = ex(r#"<meta property="og:image" content="https://a.com/i.png?w=1&amp;h=2">"#);
        assert_eq!(m.image.as_deref(), Some("https://a.com/i.png?w=1&h=2"));
    }

    #[test]
    fn extract_whitespace_and_controls() {
        let m = ex("<meta property=\"og:title\" content=\"  a\n\tb \u{7} \">");
        assert_eq!(m.title.as_deref(), Some("a b"));
        let m = ex("<meta property=\"og:title\" content=\"a\u{7}b\">");
        assert_eq!(m.title.as_deref(), Some("ab"));
    }

    #[test]
    fn extract_limits() {
        let long = "é".repeat(5000);
        let m = ex(&format!(
            r#"<meta property="og:title" content="{long}"><meta property="og:description" content="{long}">
            <meta property="og:site_name" content="{long}">"#
        ));
        for (v, n) in [(m.title, 200), (m.description, 300), (m.site, 100)] {
            let v = v.unwrap();
            assert_eq!(v.chars().count(), n);
            assert!(v.ends_with('…'));
        }
        let exact = "x".repeat(200);
        let m = ex(&format!(r#"<meta property="og:title" content="{exact}">"#));
        assert_eq!(m.title.unwrap(), exact);
    }

    #[test]
    fn extract_skips_script_style_comments() {
        let m = ex(r#"<!-- <meta property="og:title" content="c"> -->
            <script>var s = '<meta property="og:title" content="s">';</script>
            <style>/* <meta property="og:title" content="y"> */</style>
            <meta property="og:title" content="real">"#);
        assert_eq!(m.title.as_deref(), Some("real"));
    }

    #[test]
    fn extract_stops_at_body() {
        let m = ex(r#"<meta property="og:site_name" content="S"><body>
            <meta property="og:title" content="late">"#);
        assert_eq!(m.site.as_deref(), Some("S"));
        assert_eq!(m.title, None);
        let m = ex(r#"</head><meta property="og:title" content="late">"#);
        assert_eq!(m.title, None);
    }

    #[test]
    fn extract_latin1() {
        let m = extract(b"<title>T\xEDtulo</title>", Some("ISO-8859-1"));
        assert_eq!(m.title.as_deref(), Some("Título"));
        let m = extract(
            b"<meta charset=\"windows-1252\"><title>\x93x\x94</title>",
            None,
        );
        assert_eq!(m.title.as_deref(), Some("“x”"));
        let m = extract(
            b"<meta http-equiv=\"Content-Type\" content=\"text/html; charset=latin1\"><title>\xE9</title>",
            None,
        );
        assert_eq!(m.title.as_deref(), Some("é"));
        let m = extract("<title>Título</title>".as_bytes(), None);
        assert_eq!(m.title.as_deref(), Some("Título"));
        // The header wins over the document.
        let m = extract(
            b"<meta charset=\"latin1\"><title>\xC3\xA9</title>",
            Some("utf-8"),
        );
        assert_eq!(m.title.as_deref(), Some("é"));
        // Invalid UTF-8 is replaced.
        let m = extract(b"<title>a\xFFb</title>", None);
        assert_eq!(m.title.as_deref(), Some("a\u{fffd}b"));
    }

    #[test]
    fn charset_of_reads_the_parameter() {
        assert_eq!(charset_of("text/html; charset=UTF-8"), Some("UTF-8"));
        assert_eq!(
            charset_of("text/html;Charset=\"iso-8859-1\" "),
            Some("iso-8859-1")
        );
        assert_eq!(charset_of("text/html"), None);
        assert_eq!(charset_of("text/html; charset="), None);
    }

    #[test]
    fn extract_empty() {
        let m = ex("<html><head></head></html>");
        assert_eq!(m, PageMeta::default());
        assert_eq!(ex(r#"<meta property="og:image" content="  ">"#).image, None);
    }

    #[test]
    fn extract_truncated_input() {
        let full = r#"<meta property="og:site_name" content="S"><meta property="og:title" content="Long title">"#;
        for cut in 0..full.len() {
            let m = extract(&full.as_bytes()[..cut], None);
            assert!(m.title.is_none(), "cut at {cut}");
        }
        let m = extract(&full.as_bytes()[..full.len() - 10], None);
        assert_eq!(m.site.as_deref(), Some("S"));
        assert_eq!(ex("<title>Half").title, None);
        let m = ex("<!-- open <meta property=\"og:title\" content=\"x\"");
        assert_eq!(m.title, None);
        // Cut inside a multi-byte character.
        let m = extract(
            b"<meta property=\"og:site_name\" content=\"S\"><title>\xC3",
            None,
        );
        assert_eq!(m.site.as_deref(), Some("S"));
    }
}
