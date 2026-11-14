use axum::extract::FromRequestParts;
use axum::http::HeaderMap;
use axum::http::header::AUTHORIZATION;
use axum::http::request::Parts;
use rand::TryRng;
use rand::rngs::SysRng;
use sha2::{Digest, Sha256};
use sqlx::{SqliteConnection, SqlitePool};

use crate::api::User;
use crate::error::ApiError;
use crate::now;
use crate::profile::{UserRow, user_from_row};
use crate::state::AppState;

pub fn hash_token(raw: &str) -> Vec<u8> {
    Sha256::digest(raw.as_bytes()).to_vec()
}

/// Returns the raw token (32 random bytes, hex); only sha256(raw) is stored.
pub async fn create(
    conn: &mut SqliteConnection,
    user_id: i64,
    ttl_days: i64,
) -> Result<String, ApiError> {
    let mut bytes = [0u8; 32];
    SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(ApiError::internal)?;
    let raw = hex::encode(bytes);
    let created_at = now();
    sqlx::query(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    )
    .bind(hash_token(&raw))
    .bind(user_id)
    .bind(created_at)
    .bind(created_at + ttl_days * 86400)
    .execute(conn)
    .await
    .map_err(ApiError::internal)?;
    Ok(raw)
}

pub async fn lookup(pool: &SqlitePool, raw_token: &str) -> Result<Option<User>, ApiError> {
    let row: Option<UserRow> = sqlx::query_as(
        "SELECT u.id, u.username, u.is_admin, u.disabled_at IS NOT NULL, u.display_name, u.avatar,
                u.server_muted, u.server_deafened
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled_at IS NULL",
    )
    .bind(hash_token(raw_token))
    .bind(now())
    .fetch_optional(pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(row.map(user_from_row))
}

/// Whether the session stored as `token_hash` still authenticates: the same conditions
/// as `lookup` (not expired, user not disabled).
pub async fn is_live(pool: &SqlitePool, token_hash: &[u8]) -> Result<bool, ApiError> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled_at IS NULL)",
    )
    .bind(token_hash)
    .bind(now())
    .fetch_one(pool)
    .await
    .map_err(ApiError::internal)
}

/// A session is extended at most once per this many seconds.
pub const RENEW_AFTER_SECS: i64 = 86_400;

/// Slides the session's expiry to `now + ttl_days` when it is live, its user is not
/// disabled and it has already used up at least `RENEW_AFTER_SECS` of its lifetime.
/// True when the row was extended. The read-only check first keeps the common request
/// off SQLite's write lock; the `UPDATE` repeats every condition, so a race is harmless.
pub async fn renew(
    pool: &SqlitePool,
    token_hash: &[u8],
    ttl_days: u32,
    now: i64,
) -> Result<bool, sqlx::Error> {
    let new_expiry = now + i64::from(ttl_days) * 86_400;
    let due: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sessions
         WHERE token_hash = ? AND expires_at > ? AND expires_at < ? - ?)",
    )
    .bind(token_hash)
    .bind(now)
    .bind(new_expiry)
    .bind(RENEW_AFTER_SECS)
    .fetch_one(pool)
    .await?;
    if !due {
        return Ok(false);
    }
    let result = sqlx::query(
        "UPDATE sessions SET expires_at = ?
         WHERE token_hash = ? AND expires_at > ? AND expires_at < ? - ?
           AND user_id IN (SELECT id FROM users WHERE disabled_at IS NULL)",
    )
    .bind(new_expiry)
    .bind(token_hash)
    .bind(now)
    .bind(new_expiry)
    .bind(RENEW_AFTER_SECS)
    .execute(pool)
    .await?;
    Ok(result.rows_affected() > 0)
}

/// Best-effort [`renew`]: a failure is logged and never reaches the caller.
pub async fn renew_logged(pool: &SqlitePool, token_hash: &[u8], ttl_days: u32) {
    if let Err(e) = renew(pool, token_hash, ttl_days, now()).await {
        tracing::warn!("session renewal failed: {e}");
    }
}

/// Renews in a background task, so authentication never waits on SQLite's write lock.
pub fn renew_in_background(pool: &SqlitePool, token_hash: Vec<u8>, ttl_days: u32) {
    let pool = pool.clone();
    tokio::spawn(async move { renew_logged(&pool, &token_hash, ttl_days).await });
}

pub async fn delete(pool: &SqlitePool, raw_token: &str) -> Result<(), ApiError> {
    sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
        .bind(hash_token(raw_token))
        .execute(pool)
        .await
        .map_err(ApiError::internal)?;
    Ok(())
}

/// Deletes every user's expired sessions; returns the number of rows removed.
pub async fn prune_expired(pool: &SqlitePool, now: i64) -> Result<u64, ApiError> {
    let result = sqlx::query("DELETE FROM sessions WHERE expires_at <= ?")
        .bind(now)
        .execute(pool)
        .await
        .map_err(ApiError::internal)?;
    Ok(result.rows_affected())
}

/// The raw token of an `Authorization: Bearer <token>` header, if present and non-empty.
pub fn bearer_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

/// Any logged-in user (`Authorization: Bearer <token>`).
pub struct AuthUser(pub User);

/// A logged-in user with `is_admin`.
pub struct AdminUser(pub User);

/// Whether `user` may moderate voice (server mute/deafen, move, disconnect). The single
/// place that decides it; today only admins.
pub fn can_moderate(user: &User) -> bool {
    user.is_admin
}

/// A logged-in user for whom [`can_moderate`] holds.
pub struct Moderator(pub User);

impl FromRequestParts<AppState> for AuthUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let token = bearer_token(&parts.headers).ok_or_else(ApiError::unauthorized)?;
        let user = lookup(&state.pool, token)
            .await?
            .ok_or_else(ApiError::unauthorized)?;
        renew_in_background(
            &state.pool,
            hash_token(token),
            state.config.auth.session_ttl_days,
        );
        Ok(AuthUser(user))
    }
}

impl FromRequestParts<AppState> for AdminUser {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(user) = AuthUser::from_request_parts(parts, state).await?;
        if user.is_admin {
            Ok(AdminUser(user))
        } else {
            Err(ApiError::forbidden())
        }
    }
}

impl FromRequestParts<AppState> for Moderator {
    type Rejection = ApiError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &AppState,
    ) -> Result<Self, Self::Rejection> {
        let AuthUser(user) = AuthUser::from_request_parts(parts, state).await?;
        if can_moderate(&user) {
            Ok(Moderator(user))
        } else {
            Err(ApiError::forbidden())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{db, now};
    use sha2::{Digest, Sha256};

    async fn test_pool() -> (tempfile::TempDir, SqlitePool, i64) {
        let dir = tempfile::tempdir().unwrap();
        let pool = db::open(dir.path()).await.unwrap();
        let id = sqlx::query_scalar::<_, i64>(
            "INSERT INTO users (username, password_hash, is_admin, created_at) \
             VALUES ('alice', 'x', 0, ?) RETURNING id",
        )
        .bind(now())
        .fetch_one(&pool)
        .await
        .unwrap();
        (dir, pool, id)
    }

    async fn insert_session(pool: &SqlitePool, user_id: i64, raw: &str, expires_at: i64) {
        sqlx::query(
            "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        )
        .bind(Sha256::digest(raw.as_bytes()).to_vec())
        .bind(user_id)
        .bind(now())
        .bind(expires_at)
        .execute(pool)
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn session_roundtrip() {
        let (_dir, pool, uid) = test_pool().await;
        let token = create(&mut pool.acquire().await.unwrap(), uid, 30)
            .await
            .unwrap();
        let user = lookup(&pool, &token).await.unwrap().expect("user");
        assert_eq!(user.id, uid);
        assert_eq!(user.username, "alice");
        assert!(!user.is_admin);
        delete(&pool, &token).await.unwrap();
        assert!(lookup(&pool, &token).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn expired_session_is_rejected() {
        let (_dir, pool, uid) = test_pool().await;
        insert_session(&pool, uid, "expired-token", now() - 1).await;
        assert!(lookup(&pool, "expired-token").await.unwrap().is_none());
    }

    #[tokio::test]
    async fn token_is_stored_hashed() {
        let (_dir, pool, uid) = test_pool().await;
        let token = create(&mut pool.acquire().await.unwrap(), uid, 30)
            .await
            .unwrap();
        let raw_hits: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE token_hash = ?")
                .bind(token.as_bytes().to_vec())
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(raw_hits, 0);
        let hashed_hits: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE token_hash = ?")
                .bind(Sha256::digest(token.as_bytes()).to_vec())
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(hashed_hits, 1);
    }

    #[tokio::test]
    async fn prune_expired_deletes_only_expired() {
        let (_dir, pool, uid) = test_pool().await;
        insert_session(&pool, uid, "old", now() - 10).await;
        let valid = create(&mut pool.acquire().await.unwrap(), uid, 30)
            .await
            .unwrap();
        assert_eq!(prune_expired(&pool, now()).await.unwrap(), 1);
        assert!(lookup(&pool, &valid).await.unwrap().is_some());
    }

    async fn expiry(pool: &SqlitePool, raw: &str) -> i64 {
        sqlx::query_scalar("SELECT expires_at FROM sessions WHERE token_hash = ?")
            .bind(hash_token(raw))
            .fetch_one(pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn renew_extends_a_session_with_less_than_ttl_minus_one_day_left() {
        let (_d, pool, uid) = test_pool().await;
        let n = now();
        insert_session(&pool, uid, "t", n + 10 * 86400).await;
        assert!(renew(&pool, &hash_token("t"), 30, n).await.unwrap());
        assert_eq!(expiry(&pool, "t").await, n + 30 * 86400);
    }

    #[tokio::test]
    async fn renew_is_throttled_to_once_a_day() {
        let (_d, pool, uid) = test_pool().await;
        let n = now();
        let before = n + 30 * 86400 - 3600;
        insert_session(&pool, uid, "t", before).await;
        assert!(!renew(&pool, &hash_token("t"), 30, n).await.unwrap());
        assert_eq!(expiry(&pool, "t").await, before);
    }

    #[tokio::test]
    async fn renew_never_revives_an_expired_session() {
        let (_d, pool, uid) = test_pool().await;
        let n = now();
        insert_session(&pool, uid, "t", n - 1).await;
        assert!(!renew(&pool, &hash_token("t"), 30, n).await.unwrap());
        assert_eq!(expiry(&pool, "t").await, n - 1);
    }

    #[tokio::test]
    async fn renew_skips_a_disabled_user() {
        let (_d, pool, uid) = test_pool().await;
        let n = now();
        insert_session(&pool, uid, "t", n + 86400).await;
        sqlx::query("UPDATE users SET disabled_at = 1")
            .execute(&pool)
            .await
            .unwrap();
        assert!(!renew(&pool, &hash_token("t"), 30, n).await.unwrap());
        assert_eq!(expiry(&pool, "t").await, n + 86400);
    }

    #[tokio::test]
    async fn renew_unknown_token_is_false() {
        let (_d, pool, _uid) = test_pool().await;
        assert!(!renew(&pool, &hash_token("nope"), 30, now()).await.unwrap());
    }

    #[tokio::test]
    async fn renew_never_lowers_a_longer_expiry() {
        let (_d, pool, uid) = test_pool().await;
        let n = now();
        insert_session(&pool, uid, "t", n + 90 * 86400).await;
        assert!(!renew(&pool, &hash_token("t"), 30, n).await.unwrap());
        assert_eq!(expiry(&pool, "t").await, n + 90 * 86400);
    }

    #[tokio::test]
    async fn is_live_true_for_valid_session() {
        let (_dir, pool, uid) = test_pool().await;
        let token = create(&mut pool.acquire().await.unwrap(), uid, 30)
            .await
            .unwrap();
        assert!(is_live(&pool, &hash_token(&token)).await.unwrap());
    }

    #[tokio::test]
    async fn is_live_false_after_delete() {
        let (_dir, pool, uid) = test_pool().await;
        let token = create(&mut pool.acquire().await.unwrap(), uid, 30)
            .await
            .unwrap();
        delete(&pool, &token).await.unwrap();
        assert!(!is_live(&pool, &hash_token(&token)).await.unwrap());
    }

    #[tokio::test]
    async fn is_live_false_for_expired_or_disabled() {
        let (_dir, pool, uid) = test_pool().await;
        insert_session(&pool, uid, "expired", now() - 1).await;
        assert!(!is_live(&pool, &hash_token("expired")).await.unwrap());
        let token = create(&mut pool.acquire().await.unwrap(), uid, 30)
            .await
            .unwrap();
        sqlx::query("UPDATE users SET disabled_at = 1 WHERE id = ?")
            .bind(uid)
            .execute(&pool)
            .await
            .unwrap();
        assert!(!is_live(&pool, &hash_token(&token)).await.unwrap());
    }
}
