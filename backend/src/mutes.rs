//! Per-user channel mute: one row per user and channel, set with `POST …/mute`.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use sqlx::SqlitePool;

use crate::api::{ServerMessage, SetMuteRequest};
use crate::auth::session::AuthUser;
use crate::channels;
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::state::AppState;

/// `POST /api/channels/{id}/mute`: idempotent. When the state changed, `mute_updated` goes
/// to the user's own connections.
pub async fn set(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<SetMuteRequest>,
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
    let sql = if req.muted {
        "INSERT OR IGNORE INTO channel_mutes (user_id, channel_id) VALUES (?, ?)"
    } else {
        "DELETE FROM channel_mutes WHERE user_id = ? AND channel_id = ?"
    };
    let changed = sqlx::query(sql)
        .bind(user.id)
        .bind(channel_id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?
        .rows_affected()
        > 0;
    tx.commit().await.map_err(ApiError::internal)?;
    if changed {
        state.hub.send(ServerMessage::MuteUpdated {
            channel_id,
            muted: req.muted,
            user_id: user.id,
        });
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The ids of the channels `user_id` muted, ascending.
pub async fn muted(pool: &SqlitePool, user_id: i64) -> Result<Vec<i64>, ApiError> {
    sqlx::query_scalar("SELECT channel_id FROM channel_mutes WHERE user_id = ? ORDER BY channel_id")
        .bind(user_id)
        .fetch_all(pool)
        .await
        .map_err(ApiError::internal)
}
