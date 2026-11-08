pub mod password;
pub mod rate_limit;
pub mod session;

use axum::Json;
use axum::extract::{ConnectInfo, FromRequest, Request, State};
use axum::http::{HeaderMap, StatusCode};
use std::net::SocketAddr;

use crate::api::{AuthResponse, LoginRequest, RegisterRequest, ServerMessage, SetupStatus, User};
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::state::AppState;
use crate::{invites, now};
use session::AuthUser;

const RESERVED_USERNAMES: [&str; 3] = ["todos", "admin", "system"];

fn validate_username(username: &str) -> Result<(), ApiError> {
    let ok = (3..=32).contains(&username.chars().count())
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'));
    if !ok {
        return Err(ApiError::bad_request("invalid_username"));
    }
    if RESERVED_USERNAMES.contains(&username.to_ascii_lowercase().as_str()) {
        return Err(ApiError::bad_request("reserved_username"));
    }
    Ok(())
}

fn validate_password(password: &str) -> Result<(), ApiError> {
    if (8..=128).contains(&password.chars().count()) {
        Ok(())
    } else {
        Err(ApiError::bad_request("invalid_password"))
    }
}

pub async fn setup(State(state): State<AppState>) -> Result<Json<SetupStatus>, ApiError> {
    let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    Ok(Json(SetupStatus {
        needs_first_user: users == 0,
    }))
}

fn request_ip(state: &AppState, headers: &HeaderMap, peer: SocketAddr) -> std::net::IpAddr {
    rate_limit::client_ip(headers, peer, state.config.server.trust_forwarded_for)
}

pub async fn register(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Result<(StatusCode, Json<AuthResponse>), ApiError> {
    // First thing, for every request: a blocked IP must not cost body parsing, validation or
    // an Argon2 hash. So the body is extracted by hand, after the check.
    let ip = request_ip(&state, request.headers(), peer);
    state
        .limiter
        .check(ip, None)
        .map_err(ApiError::rate_limited)?;
    let ApiJson(req) = ApiJson::<RegisterRequest>::from_request(request, &state).await?;
    validate_username(&req.username)?;
    validate_password(&req.password)?;
    // Hash before taking the lock so concurrent registrations don't queue behind Argon2.
    let password_hash = password::hash(req.password).await?;

    let (user, token) = {
        let _guard = state.registration_lock.lock().await;
        let mut tx = state
            .pool
            .begin_with("BEGIN IMMEDIATE")
            .await
            .map_err(ApiError::internal)?;
        let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
        let is_admin = users == 0;
        if !is_admin {
            let code = req
                .invite_code
                .as_deref()
                .map(invites::normalize_code)
                .filter(|c| !c.is_empty())
                .ok_or(ApiError::new(StatusCode::FORBIDDEN, "invite_required"))?;
            if let Err(e) = invites::redeem(&mut tx, &code, now()).await {
                // Guessing invite codes counts against the IP; the tx rolls back on drop.
                if e.code == "invite_invalid" {
                    state.limiter.record_failure(ip, None);
                }
                return Err(e);
            }
        }
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO users (username, password_hash, is_admin, created_at)
             VALUES (?, ?, ?, ?) RETURNING id",
        )
        .bind(&req.username)
        .bind(&password_hash)
        .bind(is_admin)
        .bind(now())
        .fetch_one(&mut *tx)
        .await
        .map_err(|e| {
            if e.as_database_error()
                .is_some_and(|d| d.is_unique_violation())
            {
                ApiError::conflict("username_taken")
            } else {
                ApiError::internal(e)
            }
        })?;
        // Same transaction: if the session cannot be created, no user is created either.
        let token = session::create(&mut tx, id, state.config.auth.session_ttl_days.into()).await?;
        tx.commit().await.map_err(ApiError::internal)?;
        (
            User {
                id,
                username: req.username,
                is_admin,
            },
            token,
        )
    };

    state
        .hub
        .send(ServerMessage::UserJoined { user: user.clone() });
    Ok((StatusCode::CREATED, Json(AuthResponse { token, user })))
}

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    ApiJson(req): ApiJson<LoginRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let invalid = || ApiError::new(StatusCode::UNAUTHORIZED, "invalid_credentials");
    let ip = request_ip(&state, &headers, peer);
    // Before any lookup or hashing, so a locked-out client costs us nothing.
    state
        .limiter
        .check(ip, Some(&req.username))
        .map_err(ApiError::rate_limited)?;
    // `users.username` is COLLATE NOCASE, so this comparison is case-insensitive.
    let row: Option<(i64, String, bool, String)> = sqlx::query_as(
        "SELECT id, username, is_admin, password_hash FROM users WHERE username = ?",
    )
    .bind(&req.username)
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::internal)?;
    let Some((id, username, is_admin, hash)) = row else {
        password::verify_dummy(req.password).await;
        state.limiter.record_failure(ip, Some(&req.username));
        return Err(invalid());
    };
    if !password::verify(req.password, hash).await? {
        state.limiter.record_failure(ip, Some(&req.username));
        return Err(invalid());
    }
    state.limiter.record_success(&req.username);

    if let Err(e) = session::prune_expired(&state.pool, now()).await {
        tracing::warn!("pruning expired sessions failed: {}", e.code);
    }
    let mut conn = state.pool.acquire().await.map_err(ApiError::internal)?;
    let token = session::create(&mut conn, id, state.config.auth.session_ttl_days.into()).await?;
    Ok(Json(AuthResponse {
        token,
        user: User {
            id,
            username,
            is_admin,
        },
    }))
}

pub async fn logout(
    State(state): State<AppState>,
    _user: AuthUser,
    headers: HeaderMap,
) -> Result<StatusCode, ApiError> {
    // AuthUser already proved the header holds a valid token.
    if let Some(token) = session::bearer_token(&headers) {
        session::delete(&state.pool, token).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

pub async fn me(AuthUser(user): AuthUser) -> Json<User> {
    Json(user)
}

pub async fn list_all(pool: &sqlx::SqlitePool) -> Result<Vec<User>, ApiError> {
    let rows: Vec<(i64, String, bool)> =
        sqlx::query_as("SELECT id, username, is_admin FROM users ORDER BY id")
            .fetch_all(pool)
            .await
            .map_err(ApiError::internal)?;
    Ok(rows
        .into_iter()
        .map(|(id, username, is_admin)| User {
            id,
            username,
            is_admin,
        })
        .collect())
}

pub async fn list_users(
    State(state): State<AppState>,
    _user: AuthUser,
) -> Result<Json<Vec<User>>, ApiError> {
    Ok(Json(list_all(&state.pool).await?))
}
