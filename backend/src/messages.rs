//! Chat messages of a channel: history, send, edit and delete.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use sqlx::SqliteConnection;

use crate::api::{
    CreateMessageRequest, Message, MessageImage, MessagePage, MessagePreview, ReadRequest,
    ServerMessage, UpdateMessageRequest,
};
use crate::auth::session::AuthUser;
use crate::channels;
use crate::error::ApiError;
use crate::extract::{ApiJson, ApiQuery};
use crate::mentions;
use crate::now;
use crate::preview::{self, links::first_link};
use crate::state::AppState;
use crate::uploads;

const MAX_BODY_CHARS: usize = 4000;
const MAX_CLIENT_ID_CHARS: usize = 64;
const DEFAULT_PAGE: i64 = 50;
const MAX_PAGE: i64 = 100;

/// A message, its attachment's name, width, height and type, and its link preview with
/// the preview image's name, width, height and type (each NULL without one).
#[derive(sqlx::FromRow)]
struct MessageRow {
    id: i64,
    channel_id: i64,
    author_id: i64,
    client_id: String,
    body: String,
    created_at: i64,
    edited_at: Option<i64>,
    name: Option<String>,
    width: Option<i64>,
    height: Option<i64>,
    content_type: Option<String>,
    mentions_everyone: bool,
    mentions: Option<String>,
    preview_url: Option<String>,
    preview_site: Option<String>,
    preview_title: Option<String>,
    preview_description: Option<String>,
    preview_image_name: Option<String>,
    preview_image_width: Option<i64>,
    preview_image_height: Option<i64>,
    preview_image_content_type: Option<String>,
}

/// The `SELECT … FROM` of a [`MessageRow`], as a literal for `concat!`.
macro_rules! select_message {
    () => {
        "SELECT m.id, m.channel_id, m.author_id, m.client_id, m.body, m.created_at, m.edited_at,
                u.name AS name, u.width AS width, u.height AS height,
                u.content_type AS content_type, m.mentions_everyone,
                (SELECT group_concat(mm.user_id) FROM message_mentions mm
                 WHERE mm.message_id = m.id) AS mentions,
                lp.url AS preview_url, lp.site AS preview_site, lp.title AS preview_title,
                lp.description AS preview_description, pu.name AS preview_image_name,
                pu.width AS preview_image_width, pu.height AS preview_image_height,
                pu.content_type AS preview_image_content_type
         FROM messages m
         LEFT JOIN uploads u ON u.message_id = m.id AND u.purpose = 'attachment'
         LEFT JOIN link_previews lp ON lp.message_id = m.id
         LEFT JOIN uploads pu ON pu.name = lp.image_name"
    };
}

/// `/files/{name}` image, when all four columns are there.
fn image_from(
    name: Option<String>,
    width: Option<i64>,
    height: Option<i64>,
    content_type: Option<String>,
) -> Option<MessageImage> {
    match (name, width, height, content_type) {
        (Some(name), Some(width), Some(height), Some(content_type)) => Some(MessageImage {
            url: format!("/files/{name}"),
            width,
            height,
            content_type,
        }),
        _ => None,
    }
}

fn message_from_row(row: MessageRow) -> Message {
    let image = image_from(row.name, row.width, row.height, row.content_type);
    let preview = row.preview_url.map(|url| MessagePreview {
        url,
        site: row.preview_site,
        title: row.preview_title,
        description: row.preview_description,
        image: image_from(
            row.preview_image_name,
            row.preview_image_width,
            row.preview_image_height,
            row.preview_image_content_type,
        ),
    });
    let mut mentions: Vec<i64> = row
        .mentions
        .map(|ids| ids.split(',').filter_map(|id| id.parse().ok()).collect())
        .unwrap_or_default();
    mentions.sort_unstable();
    Message {
        id: row.id,
        channel_id: row.channel_id,
        author_id: row.author_id,
        client_id: row.client_id,
        body: row.body,
        created_at: row.created_at,
        edited_at: row.edited_at,
        image,
        preview,
        mentions,
        mentions_everyone: row.mentions_everyone,
    }
}

/// The message `id` with its attachment.
async fn fetch_row(conn: &mut SqliteConnection, id: i64) -> Result<MessageRow, ApiError> {
    sqlx::query_as(concat!(select_message!(), " WHERE m.id = ?"))
        .bind(id)
        .fetch_one(&mut *conn)
        .await
        .map_err(ApiError::internal)
}

/// The message `id` as the API shows it, attachment and preview included.
pub(crate) async fn load(conn: &mut SqliteConnection, id: i64) -> Result<Message, ApiError> {
    fetch_row(conn, id).await.map(message_from_row)
}

/// 1-64 chars of `[A-Za-z0-9-]`.
fn validate_client_id(raw: &str) -> Result<&str, ApiError> {
    let ok = (1..=MAX_CLIENT_ID_CHARS).contains(&raw.len())
        && raw.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-');
    if !ok {
        return Err(ApiError::bad_request("invalid_client_id"));
    }
    Ok(raw)
}

/// Trimmed text, 1-4000 Unicode scalar values; empty only with an image.
fn validate_body(raw: &str, has_image: bool) -> Result<&str, ApiError> {
    let body = raw.trim();
    let len = body.chars().count();
    if len == 0 && !has_image {
        return Err(ApiError::bad_request("empty_message"));
    }
    if len > MAX_BODY_CHARS {
        return Err(ApiError::bad_request("message_too_long"));
    }
    Ok(body)
}

#[derive(Deserialize, Debug)]
pub struct HistoryQuery {
    before: Option<i64>,
    after: Option<i64>,
    limit: Option<i64>,
}

pub async fn history(
    State(state): State<AppState>,
    _user: AuthUser,
    Path(id): Path<String>,
    ApiQuery(query): ApiQuery<HistoryQuery>,
) -> Result<Json<MessagePage>, ApiError> {
    // The query extractor runs before this handler, so a bad query wins over a 404.
    let id = channels::parse_id(&id)?;
    let limit = query.limit.unwrap_or(DEFAULT_PAGE);
    if !(1..=MAX_PAGE).contains(&limit) || (query.before.is_some() && query.after.is_some()) {
        return Err(ApiError::bad_request("invalid_query"));
    }
    channels::get(&state.pool, id)
        .await?
        .ok_or_else(ApiError::not_found)?;

    // One extra row tells whether more exist past the page.
    let (sql, cursor, newest_first) = match query.after {
        Some(after) => (
            concat!(
                select_message!(),
                " WHERE m.channel_id = ? AND m.id > ? ORDER BY m.id ASC LIMIT ?"
            ),
            after,
            false,
        ),
        None => (
            concat!(
                select_message!(),
                " WHERE m.channel_id = ? AND m.id < ? ORDER BY m.id DESC LIMIT ?"
            ),
            query.before.unwrap_or(i64::MAX),
            true,
        ),
    };
    let mut rows: Vec<MessageRow> = sqlx::query_as(sql)
        .bind(id)
        .bind(cursor)
        .bind(limit + 1)
        .fetch_all(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    let has_more = rows.len() as i64 > limit;
    rows.truncate(limit as usize);
    if newest_first {
        rows.reverse();
    }
    Ok(Json(MessagePage {
        messages: rows.into_iter().map(message_from_row).collect(),
        has_more,
    }))
}

pub async fn create(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<CreateMessageRequest>,
) -> Result<(StatusCode, Json<Message>), ApiError> {
    let channel_id = channels::parse_id(&id)?;
    let client_id = validate_client_id(&req.client_id)?;
    let body = validate_body(&req.body, req.image.is_some())?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM channels WHERE id = ?)")
        .bind(channel_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    if !exists {
        return Err(ApiError::not_found());
    }
    // A retry of a send that already went through: the stored message, no new event.
    // By (author_id, client_id) only, the spec's UNIQUE rule: a repeat sent to another
    // channel returns the original message. Its image is not looked at either.
    let stored: Option<MessageRow> = sqlx::query_as(concat!(
        select_message!(),
        " WHERE m.author_id = ? AND m.client_id = ?"
    ))
    .bind(user.id)
    .bind(client_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    if let Some(row) = stored {
        return Ok((StatusCode::OK, Json(message_from_row(row))));
    }
    // The image must be one of the sender's own attachment uploads, not yet attached
    // (an unknown, swept, foreign, used or preview name is all the same refusal).
    if let Some(name) = &req.image {
        let usable = uploads::valid_name(name)
            && sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS(SELECT 1 FROM uploads WHERE name = ? AND uploader_id = ?
                 AND message_id IS NULL AND purpose = 'attachment')",
            )
            .bind(name)
            .bind(user.id)
            .fetch_one(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
        if !usable {
            return Err(ApiError::bad_request("invalid_image"));
        }
    }
    let id: i64 = sqlx::query_scalar(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at)
         VALUES (?, ?, ?, ?, ?)
         RETURNING id",
    )
    .bind(channel_id)
    .bind(user.id)
    .bind(client_id)
    .bind(body)
    .bind(now())
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    if let Some(name) = &req.image {
        sqlx::query("UPDATE uploads SET message_id = ? WHERE name = ?")
            .bind(id)
            .bind(name)
            .execute(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
    }
    let active = mentions::active_users(&mut tx).await?;
    let found = mentions::find_mentions(body, &active);
    mentions::store(&mut tx, id, &found).await?;
    // Sending moves the author's read position: one's own messages never count as unread.
    // That can lower the author's count of mentions they had not read yet.
    let (moved, author_count) = advance_read_counted(&mut tx, user.id, channel_id, id).await?;
    let mentioned = mentions::affected(None, Some(&found), &active, user.id);
    let mut counts = mentions::count_events(&mut tx, channel_id, &mentioned).await?;
    counts.extend(author_count);
    let row = fetch_row(&mut tx, id).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    let message = message_from_row(row);
    state.hub.send(ServerMessage::MessageCreated {
        message: message.clone(),
    });
    if let Some(last_read_message_id) = moved {
        state.hub.send(ServerMessage::ReadUpdated {
            channel_id,
            last_read_message_id,
            user_id: user.id,
        });
    }
    for event in counts {
        state.hub.send(event);
    }
    // After the commit and the events; never for an idempotent repeat (returned above).
    if let Some(url) = first_link(body) {
        preview::spawn(state, id, url);
    }
    Ok((StatusCode::CREATED, Json(message)))
}

/// Moves `user_id`'s read position in `channel_id` forward to `message_id`, clamped to
/// the channel's newest message (0 when it has none; a negative id is 0). Returns the new
/// position only if it moved.
async fn advance_read(
    conn: &mut SqliteConnection,
    user_id: i64,
    channel_id: i64,
    message_id: i64,
) -> Result<Option<i64>, ApiError> {
    let newest: i64 =
        sqlx::query_scalar("SELECT COALESCE(MAX(id), 0) FROM messages WHERE channel_id = ?")
            .bind(channel_id)
            .fetch_one(&mut *conn)
            .await
            .map_err(ApiError::internal)?;
    let target = message_id.clamp(0, newest);
    let before: Option<i64> = sqlx::query_scalar(
        "SELECT last_read_message_id FROM channel_reads WHERE user_id = ? AND channel_id = ?",
    )
    .bind(user_id)
    .bind(channel_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(ApiError::internal)?;
    let after: i64 = sqlx::query_scalar(
        "INSERT INTO channel_reads (user_id, channel_id, last_read_message_id) VALUES (?, ?, ?)
         ON CONFLICT (user_id, channel_id) DO UPDATE
         SET last_read_message_id = MAX(last_read_message_id, excluded.last_read_message_id)
         RETURNING last_read_message_id",
    )
    .bind(user_id)
    .bind(channel_id)
    .bind(target)
    .fetch_one(&mut *conn)
    .await
    .map_err(ApiError::internal)?;
    Ok((after > before.unwrap_or(0)).then_some(after))
}

/// [`advance_read`], plus the user's `mention_count` event when the move changed their
/// count (a move past messages that do not mention them leaves it alone).
async fn advance_read_counted(
    conn: &mut SqliteConnection,
    user_id: i64,
    channel_id: i64,
    message_id: i64,
) -> Result<(Option<i64>, Option<ServerMessage>), ApiError> {
    let before = mentions::count(conn, user_id, channel_id).await?;
    let Some(moved) = advance_read(conn, user_id, channel_id, message_id).await? else {
        return Ok((None, None));
    };
    let count = mentions::count(conn, user_id, channel_id).await?;
    let event = (count != before).then_some(ServerMessage::MentionCount {
        channel_id,
        count,
        user_id,
    });
    Ok((Some(moved), event))
}

pub async fn read(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<ReadRequest>,
) -> Result<StatusCode, ApiError> {
    let channel_id = channels::parse_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM channels WHERE id = ?)")
        .bind(channel_id)
        .fetch_one(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    if !exists {
        return Err(ApiError::not_found());
    }
    let (moved, count) = advance_read_counted(&mut tx, user.id, channel_id, req.message_id).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    if let Some(last_read_message_id) = moved {
        state.hub.send(ServerMessage::ReadUpdated {
            channel_id,
            last_read_message_id,
            user_id: user.id,
        });
    }
    if let Some(event) = count {
        state.hub.send(event);
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn update(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<UpdateMessageRequest>,
) -> Result<Json<Message>, ApiError> {
    let id = channels::parse_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let found: Option<(i64, i64, bool, String)> = sqlx::query_as(
        "SELECT m.channel_id, m.author_id, EXISTS(SELECT 1 FROM uploads u
                                    WHERE u.message_id = m.id AND u.purpose = 'attachment'),
                m.body
         FROM messages m WHERE m.id = ?",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    let (channel_id, author_id, has_image, old_body) = found.ok_or_else(ApiError::not_found)?;
    // Only the author edits; an admin can delete but never edit.
    if author_id != user.id {
        return Err(ApiError::forbidden());
    }
    let body = validate_body(&req.body, has_image)?;
    sqlx::query("UPDATE messages SET body = ?, edited_at = ? WHERE id = ?")
        .bind(body)
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    let before = mentions::stored(&mut tx, id).await?;
    let active = mentions::active_users(&mut tx).await?;
    let after = mentions::find_mentions(body, &active);
    mentions::store(&mut tx, id, &after).await?;
    let affected = mentions::affected(Some(&before), Some(&after), &active, author_id);
    let counts = mentions::count_events(&mut tx, channel_id, &affected).await?;
    // D11: an edit that keeps the first link keeps the preview; one that changes or removes it
    // drops the preview here, and a new link is fetched after the commit.
    let new_link = first_link(body);
    let link_changed = first_link(&old_body) != new_link;
    let cleared = if link_changed {
        preview::clear(&mut tx, id).await?
    } else {
        Vec::new()
    };
    let row = fetch_row(&mut tx, id).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    let message = message_from_row(row);
    // Never a `message_created`: an edit does not notify.
    state.hub.send(ServerMessage::MessageUpdated {
        message: message.clone(),
    });
    for event in counts {
        state.hub.send(event);
    }
    if let Some(url) = new_link.filter(|_| link_changed) {
        preview::spawn(state.clone(), id, url);
    }
    uploads::remove_files_async(&state.config.uploads.dir, cleared).await;
    Ok(Json(message))
}

pub async fn remove(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = channels::parse_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let row: Option<(i64, i64)> =
        sqlx::query_as("SELECT channel_id, author_id FROM messages WHERE id = ?")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
    let (channel_id, author_id) = row.ok_or_else(ApiError::not_found)?;
    if author_id != user.id && !user.is_admin {
        return Err(ApiError::forbidden());
    }
    // The rows the cascade removes with the message; their files go after the commit.
    let names: Vec<String> = sqlx::query_scalar("SELECT name FROM uploads WHERE message_id = ?")
        .bind(id)
        .fetch_all(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    // The mentions the cascade removes with the message: their users' counts drop.
    let before = mentions::stored(&mut tx, id).await?;
    let active = mentions::active_users(&mut tx).await?;
    sqlx::query("DELETE FROM messages WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    let latest_message_id: i64 =
        sqlx::query_scalar("SELECT COALESCE(MAX(id), 0) FROM messages WHERE channel_id = ?")
            .bind(channel_id)
            .fetch_one(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
    let affected = mentions::affected(Some(&before), None, &active, author_id);
    let counts = mentions::count_events(&mut tx, channel_id, &affected).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    // The events go out before the files are removed, so a count from a later write
    // cannot overtake this delete's counts. The reply still waits for the files.
    state.hub.send(ServerMessage::MessageDeleted {
        channel_id,
        message_id: id,
        latest_message_id,
    });
    for event in counts {
        state.hub.send(event);
    }
    uploads::remove_files_async(&state.config.uploads.dir, names).await;
    Ok(StatusCode::NO_CONTENT)
}
