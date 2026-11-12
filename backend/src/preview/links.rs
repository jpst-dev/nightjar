//! The first link of a message, by the same rule as the app (`app/src/chat/links.ts`,
//! `splitLinks`): the server previews exactly the link the app shows. Both sides share the
//! `first_link_case_table` rows; change one, change the other.

/// Longest `href`, in Unicode scalar values (the app's `MAX_HREF_CHARS`).
const MAX_HREF_CHARS: usize = 2048;
/// Punctuation that ends a sentence rather than a link.
const TRAILING: &[char] = &['.', ',', ';', ':', '!', '?', '\''];

/// A character that ends a candidate: the app's `[\s<>"`\\p{Cc}]`. JS `\s` is Rust's
/// `is_whitespace` plus U+FEFF (and minus U+0085, which `\p{Cc}` covers anyway).
fn ends_link(c: char) -> bool {
    c.is_whitespace()
        || c == '\u{feff}'
        || c.is_control()
        || matches!(c, '<' | '>' | '"' | '`' | '\\')
}

/// A letter or a digit (`[\p{L}\p{N}]`). `is_alphabetic` is the closest std has to `\p{L}`;
/// it also accepts a few combining marks, which no real link starts with.
fn is_letter_or_digit(c: char) -> bool {
    c.is_alphabetic() || c.is_numeric()
}

/// Length in chars of the prefix the candidate regex accepts at the start of `s`
/// (`https?://` or `www.`, case-insensitive). With the `iu` flags `ſ` matches `s`, so it is
/// accepted here too; the prefix check later refuses it, like the app does.
fn candidate_prefix_len(s: &[char]) -> Option<usize> {
    let lower = |c: char| c.to_ascii_lowercase();
    let starts =
        |lit: &str| s.len() >= lit.len() && lit.chars().zip(s).all(|(l, &c)| lower(c) == l);
    if starts("www.") {
        return Some(4);
    }
    if starts("http") {
        let mut n = 4;
        if matches!(s.get(n), Some('s' | 'S' | 'ſ')) {
            n += 1;
        }
        if s.len() >= n + 3 && s[n..n + 3] == [':', '/', '/'] {
            return Some(n + 3);
        }
    }
    None
}

/// Length in chars of the prefix `PREFIX` accepts: `https?://` or `www.`, ASCII case-insensitive.
fn prefix_len(s: &[char]) -> Option<usize> {
    let text: String = s.iter().take(8).collect::<String>().to_ascii_lowercase();
    if text.starts_with("https://") {
        Some(8)
    } else if text.starts_with("http://") {
        Some(7)
    } else if text.starts_with("www.") {
        Some(4)
    } else {
        None
    }
}

/// Leaves out trailing punctuation, and a trailing `)` unless the link opened more `(` than `)`.
fn trim_trailing(link: &[char]) -> &[char] {
    let mut end = link.len();
    while end > 0 {
        let last = link[end - 1];
        if TRAILING.contains(&last) {
            end -= 1;
        } else if last == ')' {
            let rest = &link[..end - 1];
            let open = rest.iter().filter(|&&c| c == '(').count();
            let close = rest.iter().filter(|&&c| c == ')').count();
            if open > close {
                break;
            }
            end -= 1;
        } else {
            break;
        }
    }
    &link[..end]
}

/// The `href` of the first link `splitLinks` makes in `body`, or `None`.
///
/// Candidates are scanned like the app's regex: a start not right after a letter, digit or `_`,
/// running to the first end-of-link character. A candidate that fails the checks is skipped, and
/// the scan resumes after its whole untrimmed text (the regex does not overlap matches).
pub fn first_link(body: &str) -> Option<String> {
    let chars: Vec<char> = body.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        let after_word = i > 0 && {
            let p = chars[i - 1];
            is_letter_or_digit(p) || p == '_'
        };
        let Some(plen) = (if after_word {
            None
        } else {
            candidate_prefix_len(&chars[i..])
        }) else {
            i += 1;
            continue;
        };
        let rest = chars[i + plen..]
            .iter()
            .take_while(|&&c| !ends_link(c))
            .count();
        if rest == 0 {
            i += 1;
            continue;
        }
        let end = i + plen + rest;
        let link = trim_trailing(&chars[i..end]);
        i = end;
        let Some(plen) = prefix_len(link) else {
            continue;
        };
        if !link.get(plen).copied().is_some_and(is_letter_or_digit) {
            continue;
        }
        let text: String = link.iter().collect();
        let href = if plen == 4 {
            format!("https://{text}")
        } else {
            text
        };
        let href = href.replace('\'', "%27");
        if href.chars().count() > MAX_HREF_CHARS {
            continue;
        }
        return Some(href);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Same rows as `first_link_case_table` in `app/src/chat/links.test.ts`.
    #[test]
    fn first_link_case_table() {
        let long_ok = format!("https://{}", "a".repeat(2040));
        let long_over = format!("https://{}", "a".repeat(2041));
        let rows: Vec<(String, Option<String>)> = vec![
            ("oi".into(), None),
            (
                "veja https://a.com/x.".into(),
                Some("https://a.com/x".into()),
            ),
            (
                "www.a.com, e http://b.com".into(),
                Some("https://www.a.com".into()),
            ),
            (
                "(https://pt.wikipedia.org/wiki/A_(b))".into(),
                Some("https://pt.wikipedia.org/wiki/A_(b)".into()),
            ),
            (
                "see https://a.example/x)".into(),
                Some("https://a.example/x".into()),
            ),
            ("HTTPS://A.com".into(), Some("HTTPS://A.com".into())),
            (
                "ftp://a.com https://b.com".into(),
                Some("https://b.com".into()),
            ),
            ("`https://a.com`".into(), Some("https://a.com".into())),
            (
                "https://a.com/it's".into(),
                Some("https://a.com/it%27s".into()),
            ),
            ("xhttps://a.com".into(), None),
            ("http://.".into(), None),
            ("www..".into(), None),
            (long_ok.clone(), Some(long_ok)),
            (long_over, None),
            ("https://a.com\u{85}b".into(), Some("https://a.com".into())),
            (
                "ação https://á.com/ç".into(),
                Some("https://á.com/ç".into()),
            ),
            // U+FEFF is JS `\s` but not Rust whitespace: both end the link.
            (
                "https://a.com\u{feff}b".into(),
                Some("https://a.com".into()),
            ),
            // Other JS `\s` members.
            (
                "https://a.com\u{2028}b".into(),
                Some("https://a.com".into()),
            ),
            ("https://a.com\u{a0}b".into(), Some("https://a.com".into())),
            // A link starts after a non-word char even inside a skipped-looking word.
            (
                "xhttps://www.a.com".into(),
                Some("https://www.a.com".into()),
            ),
            // A skipped candidate swallows everything up to its end (no overlapping candidate).
            ("http://./https://b.com".into(), None),
            (
                "http://. https://b.com".into(),
                Some("https://b.com".into()),
            ),
            // `ſ` matches `s` under JS `/iu`, then the prefix check refuses it; the candidate is consumed.
            ("httpſ://a.com/https://b.com".into(), None),
            // Too long first candidate: scan continues to the next one.
            (
                format!("https://{} https://b.com", "a".repeat(2041)),
                Some("https://b.com".into()),
            ),
        ];
        for (body, want) in rows {
            assert_eq!(first_link(&body), want, "body: {:.60}", body);
        }
    }
}
