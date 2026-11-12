//! `@username` and `@todos` mentions: the pure finder, its storage and the counts.

use sqlx::{SqliteConnection, SqlitePool};

use crate::api::{ChannelMentions, ServerMessage};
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

/// The message's stored mentions and its `mentions_everyone` flag.
pub async fn stored(conn: &mut SqliteConnection, message_id: i64) -> Result<Found, ApiError> {
    let user_ids: Vec<i64> = sqlx::query_scalar(
        "SELECT user_id FROM message_mentions WHERE message_id = ? ORDER BY user_id",
    )
    .bind(message_id)
    .fetch_all(&mut *conn)
    .await
    .map_err(ApiError::internal)?;
    let everyone: bool = sqlx::query_scalar("SELECT mentions_everyone FROM messages WHERE id = ?")
        .bind(message_id)
        .fetch_one(&mut *conn)
        .await
        .map_err(ApiError::internal)?;
    Ok(Found { user_ids, everyone })
}

/// The users whose mention count can change when a message goes from `before` to `after`
/// (`None`: the message does not exist on that side): the union of both sets, or every
/// active user when either side has `@todos`, minus the author. Sorted, each once.
pub fn affected(
    before: Option<&Found>,
    after: Option<&Found>,
    active: &[(i64, String)],
    author: i64,
) -> Vec<i64> {
    let sides = [before, after];
    let mut ids: Vec<i64> = if sides.iter().flatten().any(|f| f.everyone) {
        active.iter().map(|(id, _)| *id).collect()
    } else {
        sides
            .iter()
            .flatten()
            .flat_map(|f| f.user_ids.iter().copied())
            .collect()
    };
    ids.retain(|id| *id != author);
    ids.sort_unstable();
    ids.dedup();
    ids
}

/// The SQL condition of a message `m` that counts for user `?` (bound twice): written by
/// someone else and mentioning them directly or with `@todos`.
macro_rules! counts_for_user {
    () => {
        "m.author_id != ? AND (m.mentions_everyone = 1 OR EXISTS(
             SELECT 1 FROM message_mentions mm WHERE mm.message_id = m.id AND mm.user_id = ?))"
    };
}

/// `user_id`'s mention count in `channel_id`: the messages past their read position that
/// count for them. 0 without a saved position.
pub async fn count(
    conn: &mut SqliteConnection,
    user_id: i64,
    channel_id: i64,
) -> Result<i64, ApiError> {
    sqlx::query_scalar(concat!(
        "SELECT COUNT(*) FROM messages m
         JOIN channel_reads r ON r.channel_id = m.channel_id AND r.user_id = ?
         WHERE m.channel_id = ? AND m.id > r.last_read_message_id AND ",
        counts_for_user!()
    ))
    .bind(user_id)
    .bind(channel_id)
    .bind(user_id)
    .bind(user_id)
    .fetch_one(&mut *conn)
    .await
    .map_err(ApiError::internal)
}

/// `user_id`'s mention counts in every channel where it is above 0, by channel id.
pub async fn counts(pool: &SqlitePool, user_id: i64) -> Result<Vec<ChannelMentions>, ApiError> {
    let rows: Vec<(i64, i64)> = sqlx::query_as(concat!(
        "SELECT m.channel_id, COUNT(*) FROM messages m
         JOIN channel_reads r ON r.channel_id = m.channel_id AND r.user_id = ?
         WHERE m.id > r.last_read_message_id AND ",
        counts_for_user!(),
        " GROUP BY m.channel_id ORDER BY m.channel_id"
    ))
    .bind(user_id)
    .bind(user_id)
    .bind(user_id)
    .fetch_all(pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(rows
        .into_iter()
        .map(|(channel_id, count)| ChannelMentions { channel_id, count })
        .collect())
}

/// A `mention_count` event with the current count of each of `user_ids` in `channel_id`.
/// Read inside the writing transaction, sent after its commit.
pub async fn count_events(
    conn: &mut SqliteConnection,
    channel_id: i64,
    user_ids: &[i64],
) -> Result<Vec<ServerMessage>, ApiError> {
    let mut events = Vec::with_capacity(user_ids.len());
    for &user_id in user_ids {
        events.push(ServerMessage::MentionCount {
            channel_id,
            count: count(conn, user_id, channel_id).await?,
            user_id,
        });
    }
    Ok(events)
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

    fn found(user_ids: &[i64], everyone: bool) -> Found {
        Found {
            user_ids: user_ids.to_vec(),
            everyone,
        }
    }

    fn four() -> Vec<(i64, String)> {
        vec![
            (4, "d".into()),
            (1, "a".into()),
            (3, "c".into()),
            (2, "b".into()),
        ]
    }

    #[test]
    fn affected_is_the_union_sorted() {
        let before = found(&[3, 1], false);
        let after = found(&[2, 3], false);
        assert_eq!(affected(Some(&before), Some(&after), &four(), 9), [1, 2, 3]);
        assert_eq!(affected(None, Some(&after), &four(), 9), [2, 3]);
        assert_eq!(affected(Some(&before), None, &four(), 9), [1, 3]);
        assert_eq!(affected(None, None, &four(), 9), Vec::<i64>::new());
        assert_eq!(
            affected(
                Some(&found(&[], false)),
                Some(&found(&[], false)),
                &four(),
                9
            ),
            Vec::<i64>::new()
        );
    }

    #[test]
    fn affected_everyone_before_or_after_is_every_active_user() {
        let all = [1, 2, 3, 4];
        let direct = found(&[2], false);
        let everyone = found(&[], true);
        assert_eq!(affected(Some(&everyone), Some(&direct), &four(), 9), all);
        assert_eq!(affected(Some(&direct), Some(&everyone), &four(), 9), all);
        assert_eq!(affected(None, Some(&everyone), &four(), 9), all);
        assert_eq!(affected(Some(&everyone), None, &four(), 9), all);
    }

    #[test]
    fn affected_leaves_the_author_out() {
        let me_and_b = found(&[1, 2], false);
        assert_eq!(affected(None, Some(&me_and_b), &four(), 1), [2]);
        let everyone = found(&[], true);
        assert_eq!(
            affected(Some(&me_and_b), Some(&everyone), &four(), 3),
            [1, 2, 4]
        );
        assert_eq!(
            affected(Some(&found(&[1], false)), None, &four(), 1),
            Vec::<i64>::new()
        );
    }

    #[test]
    fn a_disabled_user_is_not_in_the_active_list() {
        let found = find_mentions("@jp", &[(3, "Bia".into())]);
        assert_eq!(found, Found::default());
    }
}
