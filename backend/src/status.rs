//! A user's chosen status, stored in `users.status`, set with `POST /api/me/status`.

use axum::extract::State;
use axum::http::StatusCode;
use sqlx::SqlitePool;
use tracing::warn;

use crate::api::{ServerMessage, SetStatusRequest, UserStatus};
use crate::auth::session::AuthUser;
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::state::AppState;

/// `POST /api/me/status`: idempotent and always answered with `status_updated` to the
/// user's own connections (keeps a second PC in sync), plus whatever presence change the
/// registry reports to everyone.
pub async fn set(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    ApiJson(req): ApiJson<SetStatusRequest>,
) -> Result<StatusCode, ApiError> {
    sqlx::query("UPDATE users SET status = ? WHERE id = ?")
        .bind(req.status.as_db())
        .bind(user.id)
        .execute(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    // `status_updated` goes out under the registry's lock, after the presence events of the
    // same change: two near-simultaneous POSTs (two PCs) reach the owner in registry order,
    // so the owner's bar ends on the status the registry kept.
    state.update_online(|o| {
        let mut events = o.set_status(user.id, req.status);
        events.push(ServerMessage::StatusUpdated {
            status: req.status,
            user_id: user.id,
        });
        events
    });
    Ok(StatusCode::NO_CONTENT)
}

/// The status stored for `user_id`. Text this build does not know (a newer schema) reads
/// as `Online` and is logged; a missing user is a 404.
pub async fn load(pool: &SqlitePool, user_id: i64) -> Result<UserStatus, ApiError> {
    let text: Option<String> = sqlx::query_scalar("SELECT status FROM users WHERE id = ?")
        .bind(user_id)
        .fetch_optional(pool)
        .await
        .map_err(ApiError::internal)?;
    let text = text.ok_or_else(ApiError::not_found)?;
    Ok(UserStatus::from_db(&text).unwrap_or_else(|| {
        warn!("unknown user status {text:?} for user {user_id}, treating it as online");
        UserStatus::Online
    }))
}
