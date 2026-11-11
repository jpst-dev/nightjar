//! Chat messages of a channel: history, send, edit and delete.

use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use serde::Deserialize;
use sqlx::SqliteConnection;

use crate::api::{
    CreateMessageRequest, Message, MessagePage, ReadRequest, ServerMessage, UpdateMessageRequest,
};
use crate::auth::session::AuthUser;
use crate::channels;
use crate::error::ApiError;
use crate::extract::{ApiJson, ApiQuery};
use crate::now;
use crate::state::AppState;

const MAX_BODY_CHARS: usize = 4000;
const MAX_CLIENT_ID_CHARS: usize = 64;
const DEFAULT_PAGE: i64 = 50;
const MAX_PAGE: i64 = 100;

type MessageRow = (i64, i64, i64, String, String, i64, Option<i64>);

fn message_from_row(
    (id, channel_id, author_id, client_id, body, created_at, edited_at): MessageRow,
) -> Message {
    Message {
        id,
        channel_id,
        author_id,
        client_id,
        body,
        created_at,
        edited_at,
    }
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

/// Trimmed text, 1-4000 Unicode scalar values.
fn validate_body(raw: &str) -> Result<&str, ApiError> {
    let body = raw.trim();
    let len = body.chars().count();
    if len == 0 {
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
            "SELECT id, channel_id, author_id, client_id, body, created_at, edited_at
             FROM messages WHERE channel_id = ? AND id > ? ORDER BY id ASC LIMIT ?",
            after,
            false,
        ),
        None => (
            "SELECT id, channel_id, author_id, client_id, body, created_at, edited_at
             FROM messages WHERE channel_id = ? AND id < ? ORDER BY id DESC LIMIT ?",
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
    let body = validate_body(&req.body)?;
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
    // channel returns the original message.
    let stored: Option<MessageRow> = sqlx::query_as(
        "SELECT id, channel_id, author_id, client_id, body, created_at, edited_at
         FROM messages WHERE author_id = ? AND client_id = ?",
    )
    .bind(user.id)
    .bind(client_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    if let Some(row) = stored {
        return Ok((StatusCode::OK, Json(message_from_row(row))));
    }
    let row: MessageRow = sqlx::query_as(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at)
         VALUES (?, ?, ?, ?, ?)
         RETURNING id, channel_id, author_id, client_id, body, created_at, edited_at",
    )
    .bind(channel_id)
    .bind(user.id)
    .bind(client_id)
    .bind(body)
    .bind(now())
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    // Sending moves the author's read position: one's own messages never count as unread.
    let moved = advance_read(&mut tx, user.id, channel_id, row.0).await?;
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
    let author_id: Option<i64> = sqlx::query_scalar("SELECT author_id FROM messages WHERE id = ?")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    // Only the author edits; an admin can delete but never edit.
    if author_id.ok_or_else(ApiError::not_found)? != user.id {
        return Err(ApiError::forbidden());
    }
    let body = validate_body(&req.body)?;
    let row: MessageRow = sqlx::query_as(
        "UPDATE messages SET body = ?, edited_at = ? WHERE id = ?
         RETURNING id, channel_id, author_id, client_id, body, created_at, edited_at",
    )
    .bind(body)
    .bind(now())
    .bind(id)
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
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
    state.hub.send(ServerMessage::MessageDeleted {
        channel_id,
        message_id: id,
        latest_message_id,
    });
    Ok(StatusCode::NO_CONTENT)
}
