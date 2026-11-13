//! A user's chosen status, stored in `users.status` (the route comes later).

use sqlx::SqlitePool;
use tracing::warn;

use crate::api::UserStatus;
use crate::error::ApiError;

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
