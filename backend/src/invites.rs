use axum::Json;
use axum::extract::{Path, State};
use axum::http::StatusCode;
use rand::TryRng;
use rand::rngs::SysRng;
use sqlx::{SqliteConnection, SqlitePool};

use crate::api::{CreateInviteRequest, Invite};
use crate::auth::session::AdminUser;
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::now;
use crate::state::AppState;

/// 32 symbols (no 0/O/1/I), so `byte & 31` picks one uniformly.
const CODE_ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LEN: usize = 10;

/// Codes are typed by hand: ignore surrounding whitespace and letter case.
pub fn normalize_code(code: &str) -> String {
    code.trim().to_ascii_uppercase()
}

fn generate_code() -> Result<String, ApiError> {
    let mut bytes = [0u8; CODE_LEN];
    SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(ApiError::internal)?;
    Ok(bytes
        .iter()
        .map(|b| CODE_ALPHABET[(b & 31) as usize] as char)
        .collect())
}

pub async fn create(
    State(state): State<AppState>,
    AdminUser(admin): AdminUser,
    ApiJson(req): ApiJson<CreateInviteRequest>,
) -> Result<(StatusCode, Json<Invite>), ApiError> {
    let max_uses = req.max_uses.unwrap_or(1);
    let hours = req
        .expires_in_hours
        .unwrap_or_else(|| state.config.auth.invite_default_hours.into());
    if !(1..=50).contains(&max_uses) || !(1..=720).contains(&hours) {
        return Err(ApiError::bad_request("invalid_invite_params"));
    }
    let created_at = now();
    let invite = Invite {
        // A primary-key collision (32^10 codes) surfaces as a plain internal error.
        code: generate_code()?,
        created_at,
        expires_at: created_at + hours * 3600,
        max_uses,
        uses: 0,
    };
    sqlx::query(
        "INSERT INTO invites (code, created_by, created_at, expires_at, max_uses)
         VALUES (?, ?, ?, ?, ?)",
    )
    .bind(&invite.code)
    .bind(admin.id)
    .bind(invite.created_at)
    .bind(invite.expires_at)
    .bind(invite.max_uses)
    .execute(&state.pool)
    .await
    .map_err(ApiError::internal)?;
    Ok((StatusCode::CREATED, Json(invite)))
}

/// Usable invites only: not revoked, not expired, not used up.
pub async fn list(
    State(state): State<AppState>,
    _admin: AdminUser,
) -> Result<Json<Vec<Invite>>, ApiError> {
    let rows: Vec<(String, i64, i64, i64, i64)> = sqlx::query_as(
        "SELECT code, created_at, expires_at, max_uses, uses FROM invites
         WHERE revoked = 0 AND expires_at > ? AND uses < max_uses
         ORDER BY created_at, code",
    )
    .bind(now())
    .fetch_all(&state.pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(Json(
        rows.into_iter()
            .map(|(code, created_at, expires_at, max_uses, uses)| Invite {
                code,
                created_at,
                expires_at,
                max_uses,
                uses,
            })
            .collect(),
    ))
}

/// Idempotent: revoking an already revoked invite is still `204`.
pub async fn revoke(
    State(state): State<AppState>,
    _admin: AdminUser,
    Path(code): Path<String>,
) -> Result<StatusCode, ApiError> {
    let result = sqlx::query("UPDATE invites SET revoked = 1 WHERE code = ?")
        .bind(normalize_code(&code))
        .execute(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    if result.rows_affected() == 0 {
        return Err(ApiError::not_found());
    }
    Ok(StatusCode::NO_CONTENT)
}

/// The single definition of "this invite can still be used", shared by `redeem` (the
/// authoritative check) and `is_usable` (the cheap pre-check). Binds `now` once.
/// A macro so it can be spliced into `concat!`: sqlx wants a `'static` query string.
macro_rules! usable_predicate {
    () => {
        "revoked = 0 AND expires_at > ? AND uses < max_uses"
    };
}

/// Read-only pre-check outside any transaction: could `code` be redeemed right now?
/// Advisory only; `redeem` inside the transaction decides.
pub async fn is_usable(pool: &SqlitePool, code: &str, now: i64) -> Result<bool, ApiError> {
    let found: Option<i64> = sqlx::query_scalar(concat!(
        "SELECT 1 FROM invites WHERE code = ? AND ",
        usable_predicate!()
    ))
    .bind(code)
    .bind(now)
    .fetch_optional(pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(found.is_some())
}

/// Consumes one use of `code`; fails with `403 invite_invalid` if it is unknown,
/// revoked, expired or used up. Runs inside the caller's transaction.
pub async fn redeem(tx: &mut SqliteConnection, code: &str, now: i64) -> Result<(), ApiError> {
    let result = sqlx::query(concat!(
        "UPDATE invites SET uses = uses + 1 WHERE code = ? AND ",
        usable_predicate!()
    ))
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
