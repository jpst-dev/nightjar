//! Admin voice moderation: server mute / deafen (enforced by the media server).

use std::collections::HashMap;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use sqlx::SqlitePool;
use tracing::{info, warn};

use crate::api::{ServerMessage, VoiceModerationRequest};
use crate::auth::session::Moderator;
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::media::{VoicePermission, room_name, voice_permission};
use crate::state::AppState;

/// Sets `perm` for `user_id` in every room where presence has them. The rooms are
/// collected before any await; a failed call is logged and never fails the request
/// (the reconcile and the next join apply the stored flags).
pub(crate) async fn apply_permission(state: &AppState, user_id: i64, perm: VoicePermission) {
    let rooms: Vec<String> = state.read_presence(|p| {
        p.snapshot()
            .into_iter()
            .filter(|c| c.participants.iter().any(|u| u.user_id == user_id))
            .map(|c| room_name(c.channel_id))
            .collect()
    });
    for room in rooms {
        if let Err(e) = state
            .media
            .set_permission(&room, &user_id.to_string(), perm)
            .await
        {
            warn!("voice moderation: set permission for user {user_id} in {room} failed: {e:#}");
        }
    }
}

/// The permission every user with a server flag set must have (others are not listed).
pub(crate) async fn blocked_users(
    pool: &SqlitePool,
) -> anyhow::Result<HashMap<i64, VoicePermission>> {
    let rows: Vec<(i64, bool, bool)> = sqlx::query_as(
        "SELECT id, server_muted, server_deafened FROM users          WHERE server_muted = 1 OR server_deafened = 1",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, muted, deafened)| (id, voice_permission(muted, deafened)))
        .collect())
}

/// Sets or clears the server mute / deafen of a user. Only the given fields change.
pub async fn voice_moderation(
    State(state): State<AppState>,
    Moderator(by): Moderator,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<VoiceModerationRequest>,
) -> Result<StatusCode, ApiError> {
    if req.server_muted.is_none() && req.server_deafened.is_none() {
        return Err(ApiError::bad_request("invalid_body"));
    }
    let id: i64 = id.parse().map_err(|_| ApiError::not_found())?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let user = crate::profile::load_user(&mut *tx, id)
        .await
        .map_err(ApiError::internal)?
        .filter(|u| !u.disabled)
        .ok_or_else(ApiError::not_found)?;
    let muted = req.server_muted.unwrap_or(user.server_muted);
    let deafened = req.server_deafened.unwrap_or(user.server_deafened);
    if muted == user.server_muted && deafened == user.server_deafened {
        return Ok(StatusCode::NO_CONTENT);
    }
    sqlx::query("UPDATE users SET server_muted = ?, server_deafened = ? WHERE id = ?")
        .bind(muted)
        .bind(deafened)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    tx.commit().await.map_err(ApiError::internal)?;

    let mut user = user;
    user.server_muted = muted;
    user.server_deafened = deafened;
    state.hub.send(ServerMessage::UserUpdated { user });
    info!(
        "voice moderation: user {id} server_muted={muted} server_deafened={deafened} by {}",
        by.id
    );
    apply_permission(&state, id, voice_permission(muted, deafened)).await;
    Ok(StatusCode::NO_CONTENT)
}
