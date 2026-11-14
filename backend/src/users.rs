use axum::Json;
use axum::extract::{Path, State};
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;
use rand::TryRng;
use rand::rngs::SysRng;
use sqlx::SqlitePool;
use tracing::{info, warn};

use crate::api::{ResetPasswordResponse, ServerMessage, User};
use crate::auth::password;
use crate::auth::session::AdminUser;
use crate::error::ApiError;
use crate::media::room_name;
use crate::now;
use crate::state::AppState;

fn parse_id(raw: &str) -> Result<i64, ApiError> {
    raw.parse().map_err(|_| ApiError::not_found())
}

/// User `id` as clients see it (`disabled` read from `disabled_at`), 404 when missing.
async fn find(tx: &mut sqlx::SqliteConnection, id: i64) -> Result<User, ApiError> {
    crate::profile::load_user(tx, id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(ApiError::not_found)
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
    let user = find(&mut tx, id).await?;
    if user.is_admin {
        return Err(ApiError::conflict("cannot_disable_admin"));
    }
    if user.disabled {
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
    let user = find(&mut tx, id).await?;
    if !user.disabled {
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
            disabled: false,
            ..user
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

/// Hashes a fresh temporary password before any write lock is taken, so other writers
/// don't queue behind Argon2. Returns (password, hash).
async fn new_temp_password() -> anyhow::Result<(String, String)> {
    let temp = generate_temp_password()?;
    let hash = password::hash(temp.clone())
        .await
        .map_err(|e| anyhow::anyhow!("hashing failed: {e:?}"))?;
    Ok((temp, hash))
}

/// The write step shared by the CLI and the admin route: replaces the hash and deletes
/// every session of `id` (the WebSocket session check then closes its sockets with 4001).
async fn replace_password(
    tx: &mut sqlx::SqliteConnection,
    id: i64,
    hash: &str,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(hash)
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    Ok(())
}

/// CLI `--reset-password`: sets a new random temporary password, deletes the user's
/// sessions and returns the password. Works for disabled users (they stay disabled).
pub async fn reset_password(pool: &SqlitePool, username: &str) -> anyhow::Result<String> {
    let (temp, new_hash) = new_temp_password().await?;
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let id: Option<i64> = sqlx::query_scalar("SELECT id FROM users WHERE username = ?")
        .bind(username)
        .fetch_optional(&mut *tx)
        .await?;
    let id = id.ok_or_else(|| anyhow::anyhow!("user not found"))?;
    replace_password(&mut tx, id, &new_hash).await?;
    tx.commit().await?;
    Ok(temp)
}

/// `POST /api/users/{id}/reset-password` (admin): the same reset as the CLI, answered once
/// with the temporary password (`no-store`). An admin is never reset from the app (the CLI
/// covers a forgotten admin password) and a disabled person must be reactivated first.
/// The password is never logged.
pub async fn reset_password_by_admin(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    Path(id): Path<String>,
) -> Result<impl IntoResponse, ApiError> {
    let id = parse_id(&id)?;
    let (temp, new_hash) = new_temp_password().await.map_err(ApiError::internal)?;
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let user = find(&mut tx, id).await?;
    if user.is_admin {
        return Err(ApiError::conflict("cannot_reset_admin"));
    }
    if user.disabled {
        return Err(ApiError::conflict("user_disabled"));
    }
    replace_password(&mut tx, id, &new_hash)
        .await
        .map_err(ApiError::internal)?;
    tx.commit().await.map_err(ApiError::internal)?;
    info!("password reset by admin {} for user {id}", admin.id);
    Ok((
        [(header::CACHE_CONTROL, "no-store")],
        Json(ResetPasswordResponse {
            temporary_password: temp,
        }),
    ))
}
