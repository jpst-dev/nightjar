//! Chat messages of a channel: history, send, edit and delete.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use sqlx::SqliteConnection;

use crate::api::{
    CreateMessageRequest, Message, MessageImage, MessagePage, ReadRequest, ServerMessage,
    UpdateMessageRequest,
};
use crate::auth::session::AuthUser;
use crate::channels;
use crate::error::ApiError;
use crate::extract::{ApiJson, ApiQuery};
use crate::mentions;
use crate::now;
use crate::state::AppState;
use crate::uploads;

const MAX_BODY_CHARS: usize = 4000;
const MAX_CLIENT_ID_CHARS: usize = 64;
const DEFAULT_PAGE: i64 = 50;
const MAX_PAGE: i64 = 100;

/// A message and its attachment's name, width, height and type (all NULL without one).
type MessageRow = (
    i64,
    i64,
    i64,
    String,
    String,
    i64,
    Option<i64>,
    Option<String>,
    Option<i64>,
    Option<i64>,
    Option<String>,
    bool,
    Option<String>,
);

/// The `SELECT … FROM` of a [`MessageRow`], as a literal for `concat!`.
macro_rules! select_message {
    () => {
        "SELECT m.id, m.channel_id, m.author_id, m.client_id, m.body, m.created_at, m.edited_at,
                u.name, u.width, u.height, u.content_type, m.mentions_everyone,
                (SELECT group_concat(mm.user_id) FROM message_mentions mm
                 WHERE mm.message_id = m.id)
         FROM messages m
         LEFT JOIN uploads u ON u.message_id = m.id AND u.purpose = 'attachment'"
    };
}

fn message_from_row(
    (
        id,
        channel_id,
        author_id,
        client_id,
        body,
        created_at,
        edited_at,
        name,
        width,
        height,
        content_type,
        mentions_everyone,
        mentions,
    ): MessageRow,
) -> Message {
    let image = match (name, width, height, content_type) {
        (Some(name), Some(width), Some(height), Some(content_type)) => Some(MessageImage {
            url: format!("/files/{name}"),
            width,
            height,
            content_type,
        }),
        _ => None,
    };
    let mut mentions: Vec<i64> = mentions
        .map(|ids| ids.split(',').filter_map(|id| id.parse().ok()).collect())
        .unwrap_or_default();
    mentions.sort_unstable();
    Message {
        id,
        channel_id,
        author_id,
        client_id,
        body,
        created_at,
        edited_at,
        image,
        mentions,
        mentions_everyone,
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
    mentions::store(&mut tx, id, &mentions::find_mentions(body, &active)).await?;
    // Sending moves the author's read position: one's own messages never count as unread.
    let moved = advance_read(&mut tx, user.id, channel_id, id).await?;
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
    let moved = advance_read(&mut tx, user.id, channel_id, req.message_id).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    if let Some(last_read_message_id) = moved {
        state.hub.send(ServerMessage::ReadUpdated {
            channel_id,
            last_read_message_id,
            user_id: user.id,
        });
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
    let found: Option<(i64, bool)> = sqlx::query_as(
        "SELECT m.author_id, EXISTS(SELECT 1 FROM uploads u
                                    WHERE u.message_id = m.id AND u.purpose = 'attachment')
         FROM messages m WHERE m.id = ?",
    )
    .bind(id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    let (author_id, has_image) = found.ok_or_else(ApiError::not_found)?;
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
    let active = mentions::active_users(&mut tx).await?;
    mentions::store(&mut tx, id, &mentions::find_mentions(body, &active)).await?;
    let row = fetch_row(&mut tx, id).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    let message = message_from_row(row);
    state.hub.send(ServerMessage::MessageUpdated {
        message: message.clone(),
    });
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
    tx.commit().await.map_err(ApiError::internal)?;
    uploads::remove_files_async(&state.config.uploads.dir, names).await;
    state.hub.send(ServerMessage::MessageDeleted {
        channel_id,
        message_id: id,
        latest_message_id,
    });
    Ok(StatusCode::NO_CONTENT)
}
