//! Admin voice moderation: server mute / deafen (enforced by the media server).

use std::collections::HashMap;
use std::time::Duration;

use axum::extract::{Path, State};
use axum::http::StatusCode;
use sqlx::SqlitePool;
use tracing::{info, warn};

use crate::api::{ChannelKind, ServerMessage, VoiceModerationRequest, VoiceMoveRequest};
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
        "SELECT id, server_muted, server_deafened FROM users WHERE server_muted = 1 OR server_deafened = 1",
    )
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(id, muted, deafened)| (id, voice_permission(muted, deafened)))
        .collect())
}

/// The permission one user must have, from their stored flags (`FULL` for an unknown id).
pub(crate) async fn user_permission(
    pool: &SqlitePool,
    user_id: i64,
) -> anyhow::Result<VoicePermission> {
    let row: Option<(bool, bool)> =
        sqlx::query_as("SELECT server_muted, server_deafened FROM users WHERE id = ?")
            .bind(user_id)
            .fetch_optional(pool)
            .await?;
    Ok(row.map_or(VoicePermission::FULL, |(muted, deafened)| {
        voice_permission(muted, deafened)
    }))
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

/// Rooms where presence currently has `user_id`.
fn rooms_of(state: &AppState, user_id: i64) -> Vec<i64> {
    state.read_presence(|p| {
        p.snapshot()
            .into_iter()
            .filter(|c| c.participants.iter().any(|u| u.user_id == user_id))
            .map(|c| c.channel_id)
            .collect()
    })
}

/// Asks a person in a call to join another voice room. The app does the move; if the
/// person is still in the old room after `livekit.move_timeout_ms`, they are removed.
pub async fn voice_move(
    State(state): State<AppState>,
    Moderator(by): Moderator,
    Path(id): Path<String>,
    ApiJson(req): ApiJson<VoiceMoveRequest>,
) -> Result<StatusCode, ApiError> {
    let id: i64 = id.parse().map_err(|_| ApiError::not_found())?;
    crate::profile::load_user(&state.pool, id)
        .await
        .map_err(ApiError::internal)?
        .filter(|u| !u.disabled)
        .ok_or_else(ApiError::not_found)?;
    let channel = crate::channels::get(&state.pool, req.channel_id)
        .await?
        .ok_or_else(ApiError::not_found)?;
    if channel.kind != ChannelKind::Voice {
        return Err(ApiError::bad_request("not_voice_channel"));
    }
    let rooms = rooms_of(&state, id);
    if rooms.is_empty() {
        return Err(ApiError::conflict("not_in_voice"));
    }
    if rooms.contains(&channel.id) {
        return Err(ApiError::conflict("already_there"));
    }
    let target = channel.id;
    // The session in each old room at request time: a rejoin (moved back, or a later
    // move obeyed and undone) has a new sid, and is never removed by this timer.
    let sessions: Vec<(i64, String)> = state.read_presence(|p| {
        rooms
            .iter()
            .filter_map(|&r| p.sid_of(r, id).map(|sid| (r, sid.to_string())))
            .collect()
    });
    state.hub.send(ServerMessage::VoiceMove {
        channel_id: target,
        user_id: id,
    });
    info!("voice move: user {id} to channel {target} by {}", by.id);

    let timeout = Duration::from_millis(state.config.livekit.move_timeout_ms);
    tokio::spawn(async move {
        tokio::time::sleep(timeout).await;
        let (arrived, stayed): (bool, Vec<i64>) = state.read_presence(|p| {
            let stayed = sessions
                .iter()
                .filter(|(r, sid)| p.sid_of(*r, id) == Some(sid.as_str()))
                .map(|(r, _)| *r)
                .collect();
            (p.sid_of(target, id).is_some(), stayed)
        });
        if arrived {
            return;
        }
        for old in stayed {
            let room = room_name(old);
            match state.media.remove_participant(&room, &id.to_string()).await {
                Ok(()) => info!("voice move fallback: removed user {id} from {room}"),
                Err(e) => {
                    warn!("voice move fallback: removing user {id} from {room} failed: {e:#}")
                }
            }
        }
    });
    Ok(StatusCode::ACCEPTED)
}

/// Removes a person from every voice room they are in.
pub async fn voice_disconnect(
    State(state): State<AppState>,
    Moderator(by): Moderator,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id: i64 = id.parse().map_err(|_| ApiError::not_found())?;
    let rooms = rooms_of(&state, id);
    if rooms.is_empty() {
        return Err(ApiError::conflict("not_in_voice"));
    }
    for channel_id in rooms {
        let room = room_name(channel_id);
        if let Err(e) = state.media.remove_participant(&room, &id.to_string()).await {
            warn!("voice disconnect: removing user {id} from {room} failed: {e:#}");
        }
    }
    info!("voice disconnect: user {id} by {}", by.id);
    Ok(StatusCode::NO_CONTENT)
}
