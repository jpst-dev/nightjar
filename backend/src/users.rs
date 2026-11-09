use axum::extract::{Path, State};
use axum::http::StatusCode;
use tracing::warn;

use crate::api::{ServerMessage, User};
use crate::auth::session::AdminUser;
use crate::error::ApiError;
use crate::media::room_name;
use crate::now;
use crate::state::AppState;

fn parse_id(raw: &str) -> Result<i64, ApiError> {
    raw.parse().map_err(|_| ApiError::not_found())
}

/// `(username, is_admin, disabled)` of user `id`, 404 when missing.
async fn find(tx: &mut sqlx::SqliteConnection, id: i64) -> Result<(String, bool, bool), ApiError> {
    let row: Option<(String, bool, Option<i64>)> =
        sqlx::query_as("SELECT username, is_admin, disabled_at FROM users WHERE id = ?")
            .bind(id)
            .fetch_optional(tx)
            .await
            .map_err(ApiError::internal)?;
    let (username, is_admin, disabled_at) = row.ok_or_else(ApiError::not_found)?;
    Ok((username, is_admin, disabled_at.is_some()))
}

/// Disables the account: sessions are deleted, connected sockets are closed (via the
/// `user_disabled` event) and the user is kicked from any voice room. Idempotent.
pub async fn disable(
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
    let (_, is_admin, disabled) = find(&mut tx, id).await?;
    if is_admin {
        return Err(ApiError::conflict("cannot_disable_admin"));
    }
    if disabled {
        return Ok(StatusCode::NO_CONTENT);
    }
    sqlx::query("UPDATE users SET disabled_at = ? WHERE id = ?")
        .bind(now())
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    sqlx::query("DELETE FROM sessions WHERE user_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    tx.commit().await.map_err(ApiError::internal)?;

    state.hub.send(ServerMessage::UserDisabled { user_id: id });
    // Collect the rooms first: the presence lock is never held across an await.
    let rooms: Vec<String> = state.read_presence(|p| {
        p.snapshot()
            .into_iter()
            .filter(|c| c.participants.iter().any(|u| u.user_id == id))
            .map(|c| room_name(c.channel_id))
            .collect()
    });
    for room in rooms {
        // The voice token expires on its own, so a failed kick is only logged.
        if let Err(e) = state.media.remove_participant(&room, &id.to_string()).await {
            warn!("disable user {id}: removing from {room} failed: {e:#}");
        }
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Re-enables the account (the user logs in again). Idempotent.
pub async fn enable(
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
    let (username, is_admin, disabled) = find(&mut tx, id).await?;
    if !disabled {
        return Ok(StatusCode::NO_CONTENT);
    }
    sqlx::query("UPDATE users SET disabled_at = NULL WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    tx.commit().await.map_err(ApiError::internal)?;

    state.hub.send(ServerMessage::UserJoined {
        user: User {
            id,
            username,
            is_admin,
            disabled: false,
        },
    });
    Ok(StatusCode::NO_CONTENT)
}
