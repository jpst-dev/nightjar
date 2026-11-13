//! Profiles: a display name (and, later, a photo) per user.

use axum::Json;
use axum::extract::{Path, Request, State};
use axum::http::StatusCode;
use sqlx::{Executor, Sqlite};

use crate::api::{ServerMessage, UpdateProfileRequest, User};
use crate::auth::session::{AdminUser, AuthUser};
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::profile_images;
use crate::state::AppState;

const MAX_NAME_CHARS: usize = 32;

/// Characters a display or server name may not contain: controls and the invisible or
/// bidirectional-formatting code points that make a name look blank or reorder its neighbours.
fn is_refused(c: char) -> bool {
    c.is_control()
        || matches!(
            c,
            '\u{200B}'..='\u{200F}'
                | '\u{202A}'..='\u{202E}'
                | '\u{2060}'..='\u{2064}'
                | '\u{2066}'..='\u{2069}'
                | '\u{FEFF}'
        )
}

/// A name as stored: trimmed, 1-32 Unicode scalar values, none of the refused characters.
/// `None`, empty and blank input all clear the name (`Ok(None)`); anything else invalid is a
/// `400` with `code` (`invalid_display_name`, `invalid_server_name`).
pub fn clean_name(raw: Option<&str>, code: &'static str) -> Result<Option<String>, ApiError> {
    let name = raw.map(str::trim).unwrap_or_default();
    if name.is_empty() {
        return Ok(None);
    }
    if name.chars().count() > MAX_NAME_CHARS || name.chars().any(is_refused) {
        return Err(ApiError::bad_request(code));
    }
    Ok(Some(name.to_string()))
}

/// One `users` row as clients see it: `id, username, is_admin, disabled, display_name, avatar`.
/// Every query that builds a `User` selects these six columns in this order.
pub type UserRow = (i64, String, bool, bool, Option<String>, Option<String>);

pub fn user_from_row((id, username, is_admin, disabled, display_name, avatar): UserRow) -> User {
    User {
        id,
        username,
        is_admin,
        disabled,
        display_name,
        avatar,
    }
}

/// User `id` with every column clients see, `None` when there is no such user.
pub async fn load_user<'e, E>(db: E, id: i64) -> Result<Option<User>, sqlx::Error>
where
    E: Executor<'e, Database = Sqlite>,
{
    let row: Option<UserRow> = sqlx::query_as(
        "SELECT id, username, is_admin, disabled_at IS NOT NULL, display_name, avatar
         FROM users WHERE id = ?",
    )
    .bind(id)
    .fetch_optional(db)
    .await?;
    Ok(row.map(user_from_row))
}

/// `PATCH /api/me/profile`: sets (or, with `null` or blank, clears) the caller's display name
/// and tells every connection with `user_updated`.
pub async fn update_me(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    ApiJson(req): ApiJson<UpdateProfileRequest>,
) -> Result<StatusCode, ApiError> {
    let name = clean_name(req.display_name.as_deref(), "invalid_display_name")?;
    sqlx::query("UPDATE users SET display_name = ? WHERE id = ?")
        .bind(name)
        .bind(me.id)
        .execute(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    broadcast(&state, me.id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// `DELETE /api/users/{id}/display-name` (admin): removes someone's display name, so they
/// show under their login again. Idempotent; 404 for an unknown user.
pub async fn admin_clear_display_name(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id: i64 = id.parse().map_err(|_| ApiError::not_found())?;
    let done = sqlx::query("UPDATE users SET display_name = NULL WHERE id = ?")
        .bind(id)
        .execute(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    if done.rows_affected() == 0 {
        return Err(ApiError::not_found());
    }
    broadcast(&state, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Points `users.avatar` of `id` at `new` (or clears it) and drops the image it had, in one
/// `BEGIN IMMEDIATE` transaction; the old file is removed after the commit. Returns the user
/// as stored now and whether the avatar changed. 404 for an unknown user.
async fn swap_avatar(
    state: &AppState,
    id: i64,
    new: Option<&str>,
) -> Result<(User, bool), ApiError> {
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let old: Option<Option<String>> = sqlx::query_scalar("SELECT avatar FROM users WHERE id = ?")
        .bind(id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    let old = old.ok_or_else(ApiError::not_found)?;
    sqlx::query("UPDATE users SET avatar = ? WHERE id = ?")
        .bind(new)
        .bind(id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    if let Some(old) = &old {
        profile_images::drop_image(&mut tx, old)
            .await
            .map_err(ApiError::internal)?;
    }
    let user = load_user(&mut *tx, id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(ApiError::not_found)?;
    tx.commit().await.map_err(ApiError::internal)?;
    if let Some(old) = &old {
        profile_images::remove_file_later(&state.config.uploads.dir, old);
    }
    Ok((user, old.is_some() || new.is_some()))
}

/// `PUT /api/me/avatar`: the raw image as the body (PNG, JPEG or WebP, 256 x 256, at most
/// 256 KiB). Replaces the caller's avatar, drops the old image and tells every connection.
pub async fn put_avatar(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
    req: Request,
) -> Result<Json<User>, ApiError> {
    let stored = profile_images::store(&state, me.id, req).await?;
    match swap_avatar(&state, me.id, Some(&stored.name)).await {
        Ok((user, _)) => {
            state
                .hub
                .send(ServerMessage::UserUpdated { user: user.clone() });
            Ok(Json(user))
        }
        Err(e) => {
            // The new image never became anyone's avatar: take it back.
            if let Ok(mut conn) = state.pool.acquire().await {
                let _ = profile_images::drop_image(&mut conn, &stored.name).await;
            }
            profile_images::remove_file_later(&state.config.uploads.dir, &stored.name);
            Err(e)
        }
    }
}

/// `DELETE /api/me/avatar`: clears the caller's avatar. Idempotent.
pub async fn delete_avatar(
    State(state): State<AppState>,
    AuthUser(me): AuthUser,
) -> Result<StatusCode, ApiError> {
    clear_avatar(&state, me.id).await
}

/// `DELETE /api/users/{id}/avatar` (admin): removes someone's avatar. Idempotent; 404 for an
/// unknown user.
pub async fn admin_clear_avatar(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let id: i64 = id.parse().map_err(|_| ApiError::not_found())?;
    clear_avatar(&state, id).await
}

async fn clear_avatar(state: &AppState, id: i64) -> Result<StatusCode, ApiError> {
    let (user, changed) = swap_avatar(state, id, None).await?;
    if changed {
        state.hub.send(ServerMessage::UserUpdated { user });
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Sends `user_updated` with the user as stored now.
async fn broadcast(state: &AppState, id: i64) -> Result<(), ApiError> {
    let user = load_user(&state.pool, id)
        .await
        .map_err(ApiError::internal)?
        .ok_or_else(ApiError::not_found)?;
    state.hub.send(ServerMessage::UserUpdated { user });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bad(raw: &str) {
        let err = clean_name(Some(raw), "invalid_display_name").unwrap_err();
        assert_eq!(err.status, axum::http::StatusCode::BAD_REQUEST, "{raw:?}");
        assert_eq!(err.code, "invalid_display_name", "{raw:?}");
    }

    #[test]
    fn display_name_trims_and_clears() {
        let c = |s| clean_name(s, "invalid_display_name").unwrap();
        assert_eq!(c(Some(" Carlos ")).as_deref(), Some("Carlos"));
        assert_eq!(c(Some("   ")), None);
        assert_eq!(c(Some("")), None);
        assert_eq!(c(None), None);
    }

    #[test]
    fn display_name_counts_scalar_values() {
        let ok = |s: String| clean_name(Some(&s), "invalid_display_name").is_ok();
        assert!(ok("é".repeat(32)));
        assert!(!ok("é".repeat(33)));
        assert!(ok("👍".repeat(32)));
        assert!(!ok("👍".repeat(33)));
    }

    #[test]
    fn display_name_refuses_invisible_and_bidi() {
        for raw in ["\u{200B}", "a\u{202E}b", "a\nb", "\u{FEFF}x", "a\u{2066}"] {
            bad(raw);
        }
    }

    #[test]
    fn display_name_keeps_accents_spaces_emoji() {
        let raw = "João Ninguém 🎮";
        assert_eq!(
            clean_name(Some(raw), "invalid_display_name")
                .unwrap()
                .as_deref(),
            Some(raw)
        );
    }
}
