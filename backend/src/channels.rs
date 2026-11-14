use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use sqlx::SqlitePool;
use tracing::warn;

use crate::api::{
    Channel, ChannelKind, ChannelLatest, ChannelRead, CreateChannelRequest, ServerMessage,
    UpdateChannelRequest, VoiceToken,
};
use crate::auth::session::{AdminUser, AuthUser};
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::media::{TokenRequest, room_name, voice_permission};
use crate::now;
use crate::state::AppState;
use crate::uploads;

const MAX_NAME_CHARS: usize = 40;

type ChannelRow = (i64, String, String, i64);

fn kind_str(kind: ChannelKind) -> &'static str {
    match kind {
        ChannelKind::Voice => "voice",
        ChannelKind::Text => "text",
    }
}

fn channel_from_row((id, kind, name, position): ChannelRow) -> Result<Channel, ApiError> {
    let kind = match kind.as_str() {
        "voice" => ChannelKind::Voice,
        "text" => ChannelKind::Text,
        other => {
            return Err(ApiError::internal(format!(
                "unknown channel kind {other:?}"
            )));
        }
    };
    Ok(Channel {
        id,
        kind,
        name,
        position,
    })
}

/// Trimmed name, 1-40 chars, no control characters.
fn validate_name(raw: &str) -> Result<&str, ApiError> {
    let name = raw.trim();
    let len = name.chars().count();
    if len == 0 || len > MAX_NAME_CHARS || name.chars().any(char::is_control) {
        return Err(ApiError::bad_request("invalid_name"));
    }
    Ok(name)
}

/// A non-numeric path id is just a channel (or message) that does not exist.
pub(crate) fn parse_id(raw: &str) -> Result<i64, ApiError> {
    raw.parse().map_err(|_| ApiError::not_found())
}

pub async fn list(pool: &SqlitePool) -> Result<Vec<Channel>, ApiError> {
    let rows: Vec<ChannelRow> =
        sqlx::query_as("SELECT id, kind, name, position FROM channels ORDER BY position, id")
            .fetch_all(pool)
            .await
            .map_err(ApiError::internal)?;
    rows.into_iter().map(channel_from_row).collect()
}

pub async fn get(pool: &SqlitePool, id: i64) -> Result<Option<Channel>, ApiError> {
    let row: Option<ChannelRow> =
        sqlx::query_as("SELECT id, kind, name, position FROM channels WHERE id = ?")
            .bind(id)
            .fetch_optional(pool)
            .await
            .map_err(ApiError::internal)?;
    row.map(channel_from_row).transpose()
}

/// Saves the user's missing read positions at each channel's newest message (0 when it has
/// none), so what was sent before the user had a position counts as read, and returns all
/// of the user's positions.
pub async fn read_positions(pool: &SqlitePool, user_id: i64) -> Result<Vec<ChannelRead>, ApiError> {
    // One statement, so reading the newest ids and inserting are atomic.
    sqlx::query(
        "INSERT OR IGNORE INTO channel_reads (user_id, channel_id, last_read_message_id)
         SELECT ?, c.id, COALESCE((SELECT MAX(m.id) FROM messages m WHERE m.channel_id = c.id), 0)
         FROM channels c",
    )
    .bind(user_id)
    .execute(pool)
    .await
    .map_err(ApiError::internal)?;
    let rows: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT channel_id, last_read_message_id FROM channel_reads WHERE user_id = ?
         ORDER BY channel_id",
    )
    .bind(user_id)
    .fetch_all(pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(rows
        .into_iter()
        .map(|(channel_id, last_read_message_id)| ChannelRead {
            channel_id,
            last_read_message_id,
        })
        .collect())
}

/// The newest message id of every channel that has messages.
pub async fn latest_messages(pool: &SqlitePool) -> Result<Vec<ChannelLatest>, ApiError> {
    let rows: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT channel_id, MAX(id) FROM messages GROUP BY channel_id ORDER BY channel_id",
    )
    .fetch_all(pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(rows
        .into_iter()
        .map(|(channel_id, message_id)| ChannelLatest {
            channel_id,
            message_id,
        })
        .collect())
}

pub async fn list_handler(
    State(state): State<AppState>,
    _user: AuthUser,
) -> Result<Json<Vec<Channel>>, ApiError> {
    Ok(Json(list(&state.pool).await?))
}

pub async fn create(
    State(state): State<AppState>,
    _admin: AdminUser,
    ApiJson(req): ApiJson<CreateChannelRequest>,
) -> Result<(StatusCode, Json<Channel>), ApiError> {
    let name = validate_name(&req.name)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    // One statement, so reading the max position and inserting are atomic.
    let row: ChannelRow = sqlx::query_as(
        "INSERT INTO channels (kind, name, position, created_at)
         SELECT ?, ?, COALESCE(MAX(position), 0) + 1, ? FROM channels
         RETURNING id, kind, name, position",
    )
    .bind(kind_str(req.kind))
    .bind(name)
    .bind(now())
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    let channel = channel_from_row(row)?;
    // A new channel starts read (position 0) for every active user.
    sqlx::query(
        "INSERT INTO channel_reads (user_id, channel_id, last_read_message_id)
         SELECT id, ?, 0 FROM users WHERE disabled_at IS NULL",
    )
    .bind(channel.id)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    tx.commit().await.map_err(ApiError::internal)?;
    state.hub.send(ServerMessage::ChannelCreated {
        channel: channel.clone(),
    });
    Ok((StatusCode::CREATED, Json(channel)))
}

pub async fn rename(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<UpdateChannelRequest>,
) -> Result<Json<Channel>, ApiError> {
    let id = parse_id(&id)?;
    let name = validate_name(&req.name)?;
    let row: Option<ChannelRow> = sqlx::query_as(
        "UPDATE channels SET name = ? WHERE id = ? RETURNING id, kind, name, position",
    )
    .bind(name)
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::internal)?;
    let channel = channel_from_row(row.ok_or_else(ApiError::not_found)?)?;
    state.hub.send(ServerMessage::ChannelUpdated {
        channel: channel.clone(),
    });
    Ok(Json(channel))
}

pub async fn remove(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id = parse_id(&id)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    // The uploads the cascade (channel → messages → uploads) removes; their files go
    // after the commit.
    let names: Vec<String> = sqlx::query_scalar(
        "SELECT u.name FROM uploads u JOIN messages m ON m.id = u.message_id
         WHERE m.channel_id = ?",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    let kind: Option<String> =
        sqlx::query_scalar("DELETE FROM channels WHERE id = ? RETURNING kind")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
    let kind = kind.ok_or_else(ApiError::not_found)?;
    tx.commit().await.map_err(ApiError::internal)?;
    uploads::remove_files_async(&state.config.uploads.dir, names).await;
    if kind == "voice" {
        // VoiceLeft/ScreenShareStopped go out before ChannelDeleted.
        state.update_presence(|p| p.remove_channel(id));
        // The channel is gone either way; a stale LiveKit room is only logged.
        if let Err(e) = state.media.delete_room(&room_name(id)).await {
            warn!("failed to delete media room for channel {id}: {e:#}");
        }
    }
    state
        .hub
        .send(ServerMessage::ChannelDeleted { channel_id: id });
    Ok(StatusCode::NO_CONTENT)
}

pub async fn voice_token(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
) -> Result<Json<VoiceToken>, ApiError> {
    let id = parse_id(&id)?;
    let channel = get(&state.pool, id)
        .await?
        .ok_or_else(ApiError::not_found)?;
    if channel.kind != ChannelKind::Voice {
        return Err(ApiError::bad_request("not_voice_channel"));
    }
    let room = room_name(id);
    let token = state
        .media
        .issue_token(&TokenRequest {
            identity: user.id.to_string(),
            name: user.username,
            room: room.clone(),
            permission: voice_permission(user.server_muted, user.server_deafened),
        })
        .map_err(ApiError::internal)?;
    Ok(Json(VoiceToken {
        url: state.media.public_url().to_string(),
        token,
        room,
    }))
}
