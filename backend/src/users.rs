use axum::extract::{Path, State};
use axum::http::StatusCode;
use rand::TryRng;
use rand::rngs::SysRng;
use sqlx::SqlitePool;
use tracing::warn;

use crate::api::{ServerMessage, User};
use crate::auth::password;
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
        // A failed kick is only logged: the next reconcile retries it.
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

const TEMP_PASSWORD_LEN: usize = 16;
const TEMP_PASSWORD_ALPHABET: &[u8] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/// 16 chars from `[A-Za-z0-9]` via the OS RNG. Bytes >= 248 (4 * 62) are rejected so
/// every character is equally likely.
fn generate_temp_password() -> anyhow::Result<String> {
    let limit = (256 / TEMP_PASSWORD_ALPHABET.len() * TEMP_PASSWORD_ALPHABET.len()) as u8;
    let mut out = String::with_capacity(TEMP_PASSWORD_LEN);
    let mut buf = [0u8; 32];
    while out.len() < TEMP_PASSWORD_LEN {
        SysRng.try_fill_bytes(&mut buf)?;
        for &b in buf.iter().filter(|&&b| b < limit) {
            if out.len() < TEMP_PASSWORD_LEN {
                out.push(TEMP_PASSWORD_ALPHABET[b as usize % TEMP_PASSWORD_ALPHABET.len()] as char);
            }
        }
    }
    Ok(out)
}

/// CLI `--reset-password`: sets a new random temporary password, deletes the user's
/// sessions and returns the password. Works for disabled users (they stay disabled).
pub async fn reset_password(pool: &SqlitePool, username: &str) -> anyhow::Result<String> {
    let temp = generate_temp_password()?;
    // Hash before taking the write lock so other writers don't queue behind Argon2.
    let new_hash = password::hash(temp.clone())
        .await
        .map_err(|e| anyhow::anyhow!("hashing failed: {e:?}"))?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let id: Option<i64> = sqlx::query_scalar("SELECT id FROM users WHERE username = ?")
        .bind(username)
        .fetch_optional(&mut *tx)
        .await?;
    let id = id.ok_or_else(|| anyhow::anyhow!("user not found"))?;
    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(&new_hash)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(temp)
}
