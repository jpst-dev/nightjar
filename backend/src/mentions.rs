//! `@username` and `@todos` mentions: the pure finder and its storage.

use sqlx::SqliteConnection;

use crate::error::ApiError;

/// What a message body mentions: the active users' ids (sorted, each once) and `@todos`.
#[derive(Debug, PartialEq, Eq, Default)]
pub struct Found {
    pub user_ids: Vec<i64>,
    pub everyone: bool,
}

/// A character that, right before an `@`, means it is not the start of a mention.
fn blocks_start(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.' | '-' | '/' | '@')
}

fn is_name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')
}

/// Finds the mentions in `body` against `active` (each active user's id and username).
///
/// A mention starts at an `@` at the start of the text or after a character that is not
/// a letter or digit, `_`, `.`, `-`, `/` or `@`. The name is the run of `[A-Za-z0-9_.-]`
/// after it, compared without case with the usernames and `todos`. When nothing
/// matches and the run ends in `.`, `-` or `_`, that character is dropped and the run is
/// compared again, one character at a time.
pub fn find_mentions(body: &str, active: &[(i64, String)]) -> Found {
    let mut found = Found::default();
    let mut prev: Option<char> = None;
    for (i, c) in body.char_indices() {
        let starts = c == '@' && prev.is_none_or(|p| !blocks_start(p));
        prev = Some(c);
        if !starts {
            continue;
        }
        let rest = &body[i + 1..];
        let end = rest.find(|c| !is_name_char(c)).unwrap_or(rest.len());
        let mut run = &rest[..end];
        while !run.is_empty() {
            if run.eq_ignore_ascii_case("todos") {
                found.everyone = true;
                break;
            }
            if let Some((id, _)) = active.iter().find(|(_, n)| n.eq_ignore_ascii_case(run)) {
                found.user_ids.push(*id);
                break;
            }
            match run.strip_suffix(['.', '-', '_']) {
                Some(shorter) => run = shorter,
                None => break,
            }
        }
    }
    found.user_ids.sort_unstable();
    found.user_ids.dedup();
    found
}

/// Every active (not disabled) user's id and username.
pub async fn active_users(conn: &mut SqliteConnection) -> Result<Vec<(i64, String)>, ApiError> {
    sqlx::query_as("SELECT id, username FROM users WHERE disabled_at IS NULL")
        .fetch_all(&mut *conn)
        .await
        .map_err(ApiError::internal)
}

/// Replaces the message's stored mentions and its `mentions_everyone` flag.
pub async fn store(
    conn: &mut SqliteConnection,
    message_id: i64,
    found: &Found,
) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM message_mentions WHERE message_id = ?")
        .bind(message_id)
        .execute(&mut *conn)
        .await
        .map_err(ApiError::internal)?;
    for user_id in &found.user_ids {
        sqlx::query("INSERT INTO message_mentions (message_id, user_id) VALUES (?, ?)")
            .bind(message_id)
            .bind(user_id)
            .execute(&mut *conn)
            .await
            .map_err(ApiError::internal)?;
    }
    sqlx::query("UPDATE messages SET mentions_everyone = ? WHERE id = ?")
        .bind(found.everyone)
        .bind(message_id)
        .execute(&mut *conn)
        .await
        .map_err(ApiError::internal)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn active() -> Vec<(i64, String)> {
        vec![(1, "jp".into()), (2, "jp.silva".into()), (3, "Bia".into())]
    }

    fn check(body: &str, ids: &[i64], everyone: bool) {
        let found = find_mentions(body, &active());
        assert_eq!(found.user_ids, ids, "ids for {body:?}");
        assert_eq!(found.everyone, everyone, "everyone for {body:?}");
    }

    #[test]
    fn find_mentions_case_table() {
        check("@jp oi", &[1], false);
        check("oi @JP,", &[1], false);
        check("@jp.", &[1], false);
        check("@jp-", &[1], false);
        check("oi @jp...", &[1], false);
        check("@jp._-", &[1], false);
        check("@jp.silva", &[2], false);
        check("@jpx", &[], false);
        check("joao@jp.com", &[], false);
        check("ação@jp", &[], false);
        check("é@jp", &[], false);
        check("https://x.com/@jp", &[], false);
        check("@@jp", &[], false);
        check("(@jp)", &[1], false);
        check("\"\n@bia", &[3], false);
        check("@jp @JP @bia", &[1, 3], false);
        check("@bia @jp", &[1, 3], false);
        check("@todos", &[], true);
        check("@Todos!", &[], true);
        check("@todosx", &[], false);
        check("@", &[], false);
        check("@ jp", &[], false);
    }

    #[test]
    fn a_disabled_user_is_not_in_the_active_list() {
        let found = find_mentions("@jp", &[(3, "Bia".into())]);
        assert_eq!(found, Found::default());
    }
}
