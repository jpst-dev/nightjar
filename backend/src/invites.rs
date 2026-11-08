use axum::http::StatusCode;
use sqlx::SqliteConnection;

use crate::error::ApiError;

/// Consumes one use of `code`; fails with `403 invite_invalid` if it is unknown,
/// revoked, expired or used up. Runs inside the caller's transaction.
pub async fn redeem(tx: &mut SqliteConnection, code: &str, now: i64) -> Result<(), ApiError> {
    let result = sqlx::query(
        "UPDATE invites SET uses = uses + 1
         WHERE code = ? AND revoked = 0 AND expires_at > ? AND uses < max_uses",
    )
    .bind(code)
    .bind(now)
    .execute(tx)
    .await
    .map_err(ApiError::internal)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "invite_invalid"));
    }
    Ok(())
}
