pub mod password;
pub mod rate_limit;
pub mod session;

use axum::Json;
use axum::extract::{ConnectInfo, FromRequest, Request, State};
use axum::http::{HeaderMap, StatusCode};
use std::net::SocketAddr;

use crate::api::{
    AuthResponse, ChangePasswordRequest, LoginRequest, RegisterRequest, ServerMessage, SetupStatus,
    User,
};
use crate::error::ApiError;
use crate::extract::ApiJson;
use crate::profile::{UserRow, user_from_row};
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
    // Cheap advisory pre-check so a register that will be refused costs no Argon2 hash.
    // The first user needs no invite. `redeem` in the transaction stays authoritative.
    let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    if users > 0 {
        let code = req
            .invite_code
            .as_deref()
            .map(invites::normalize_code)
            .filter(|c| !c.is_empty())
            .ok_or(ApiError::new(StatusCode::FORBIDDEN, "invite_required"))?;
        if !invites::is_usable(&state.pool, &code, now()).await? {
            state.limiter.record_failure(ip, None);
            return Err(ApiError::new(StatusCode::FORBIDDEN, "invite_invalid"));
        }
    }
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
                disabled: false,
                display_name: None,
                avatar: None,
                server_muted: false,
                server_deafened: false,
            },
            token,
        )
    };

    state
        .hub
        .send(ServerMessage::UserJoined { user: user.clone() });
    Ok((StatusCode::CREATED, Json(AuthResponse { token, user })))
}

#[derive(sqlx::FromRow)]
struct LoginRow {
    id: i64,
    username: String,
    is_admin: bool,
    disabled: bool,
    display_name: Option<String>,
    avatar: Option<String>,
    server_muted: bool,
    server_deafened: bool,
    password_hash: String,
}

/// Inserts a login's session only if the account still holds `verified_hash` (the hash Argon2
/// just checked, outside any lock) and is not disabled, read in the insert's own write transaction.
/// A reset, password change or disable that commits between the verify and here deletes the
/// sessions and changes the row, so it is either seen here or deletes this session after it.
/// `None` when the account changed meanwhile (spec `2026-11-14-login-race-design.md`).
async fn create_session_if_unchanged(
    pool: &sqlx::SqlitePool,
    user_id: i64,
    verified_hash: &str,
    ttl_days: i64,
) -> Result<Option<String>, ApiError> {
    let mut tx = pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let current: Option<(String, bool)> =
        sqlx::query_as("SELECT password_hash, disabled_at IS NOT NULL FROM users WHERE id = ?")
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
    // Dropping `tx` rolls back the (empty) transaction.
    match current {
        Some((hash, false)) if hash == verified_hash => {}
        _ => return Ok(None),
    }
    let token = session::create(&mut tx, user_id, ttl_days).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    Ok(Some(token))
}

/// Test seam for the races above: one SQL statement (`?` = the user's id) that `login` and
/// `change_password` run right after Argon2 verified, i.e. inside the window the re-checks close.
/// Thread-local, so it reaches only the server task of a current-thread `#[tokio::test]`.
#[cfg(test)]
pub(crate) mod race_probe {
    thread_local! {
        pub static AFTER_VERIFY: std::cell::Cell<Option<&'static str>> =
            const { std::cell::Cell::new(None) };
    }

    pub async fn run(pool: &sqlx::SqlitePool, user_id: i64) {
        if let Some(sql) = AFTER_VERIFY.with(|c| c.take()) {
            sqlx::query(sql).bind(user_id).execute(pool).await.unwrap();
        }
    }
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
    let row: Option<LoginRow> = sqlx::query_as(
        "SELECT id, username, is_admin, disabled_at IS NOT NULL AS disabled, display_name, avatar,
                server_muted, server_deafened, password_hash
         FROM users WHERE username = ?",
    )
    .bind(&req.username)
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::internal)?;
    let Some(row) = row else {
        password::verify_dummy(req.password).await;
        state.limiter.record_failure(ip, Some(&req.username));
        return Err(invalid());
    };
    let verified_hash = row.password_hash.clone();
    if !password::verify(req.password, row.password_hash).await? {
        state.limiter.record_failure(ip, Some(&req.username));
        return Err(invalid());
    }
    #[cfg(test)]
    race_probe::run(&state.pool, row.id).await;
    // Only after the password verified, so this does not reveal that the account exists.
    if row.disabled {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "account_disabled"));
    }

    if let Err(e) = session::prune_expired(&state.pool, now()).await {
        tracing::warn!("pruning expired sessions failed: {}", e.code);
    }
    let token = create_session_if_unchanged(
        &state.pool,
        row.id,
        &verified_hash,
        state.config.auth.session_ttl_days.into(),
    )
    .await?
    .ok_or_else(invalid)?;
    // Only once the session exists, so a refused login never clears the failure count.
    state.limiter.record_success(&req.username);
    Ok(Json(AuthResponse {
        token,
        user: User {
            id: row.id,
            username: row.username,
            is_admin: row.is_admin,
            disabled: false,
            display_name: row.display_name,
            avatar: row.avatar,
            server_muted: row.server_muted,
            server_deafened: row.server_deafened,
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

pub async fn change_password(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    headers: HeaderMap,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    ApiJson(req): ApiJson<ChangePasswordRequest>,
) -> Result<StatusCode, ApiError> {
    let ip = request_ip(&state, &headers, peer);
    // Before any hashing, so a locked-out client costs us nothing.
    state
        .limiter
        .check(ip, Some(&user.username))
        .map_err(ApiError::rate_limited)?;
    validate_password(&req.new_password)?;
    let current: String = sqlx::query_scalar("SELECT password_hash FROM users WHERE id = ?")
        .bind(user.id)
        .fetch_one(&state.pool)
        .await
        .map_err(ApiError::internal)?;
    let verified_hash = current.clone();
    if !password::verify(req.current_password, current).await? {
        state.limiter.record_failure(ip, Some(&user.username));
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
        ));
    }
    #[cfg(test)]
    race_probe::run(&state.pool, user.id).await;
    // Hash before taking the write lock so other writers don't queue behind Argon2.
    let new_hash = password::hash(req.new_password).await?;
    // AuthUser already proved the header holds a valid token.
    let token_hash = session::bearer_token(&headers)
        .map(session::hash_token)
        .ok_or_else(ApiError::unauthorized)?;
    replace_own_password_if_unchanged(&state.pool, user.id, &verified_hash, &new_hash, &token_hash)
        .await?;
    // Only once the change is written, so a refused change never clears the failure count.
    state.limiter.record_success(&user.username);
    Ok(StatusCode::NO_CONTENT)
}

/// The change-password write: replaces the hash and deletes the caller's other sessions, only if
/// the caller's session still exists (`401 unauthorized` otherwise) and the account still holds
/// `verified_hash` (`401 invalid_credentials` otherwise), read in the write's own transaction.
/// An admin reset or `--reset-password` that commits after the verify is never overwritten
/// (spec `2026-11-14-login-race-design.md`).
async fn replace_own_password_if_unchanged(
    pool: &sqlx::SqlitePool,
    user_id: i64,
    verified_hash: &str,
    new_hash: &str,
    token_hash: &[u8],
) -> Result<(), ApiError> {
    let mut tx = pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    // Dropping `tx` on a refusal rolls back the (empty) transaction.
    let session_live: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash = ? AND user_id = ?)",
    )
    .bind(token_hash)
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    if !session_live {
        return Err(ApiError::unauthorized());
    }
    let current: Option<String> =
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = ?")
            .bind(user_id)
            .fetch_optional(&mut *tx)
            .await
            .map_err(ApiError::internal)?;
    if current.as_deref() != Some(verified_hash) {
        return Err(ApiError::new(
            StatusCode::UNAUTHORIZED,
            "invalid_credentials",
        ));
    }
    sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
        .bind(new_hash)
        .bind(user_id)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    sqlx::query("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?")
        .bind(user_id)
        .bind(token_hash)
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    tx.commit().await.map_err(ApiError::internal)?;
    Ok(())
}

pub async fn me(AuthUser(user): AuthUser) -> Json<User> {
    Json(user)
}

pub async fn list_all(pool: &sqlx::SqlitePool) -> Result<Vec<User>, ApiError> {
    let rows: Vec<UserRow> = sqlx::query_as(
        "SELECT id, username, is_admin, disabled_at IS NOT NULL, display_name, avatar,
                server_muted, server_deafened
             FROM users ORDER BY id",
    )
    .fetch_all(pool)
    .await
    .map_err(ApiError::internal)?;
    Ok(rows.into_iter().map(user_from_row).collect())
}

pub async fn list_users(
    State(state): State<AppState>,
    _user: AuthUser,
) -> Result<Json<Vec<User>>, ApiError> {
    Ok(Json(list_all(&state.pool).await?))
}

#[cfg(test)]
mod tests {
    //! Lives in the lib (not `tests/`) because the Argon2 call counter is `cfg(test)` only.
    //! `#[tokio::test]` is a current-thread runtime, so the thread-local counter sees every
    //! hash done on behalf of this test's requests, and nothing from parallel tests.
    use std::net::SocketAddr;
    use std::sync::Arc;
    use std::time::Duration;

    use serde_json::{Value, json};

    use super::password::test_probe::HASH_CALLS;
    use crate::auth::rate_limit::Limiter;
    use crate::config::Config;
    use crate::media::fake::FakeMediaServer;
    use crate::state::AppState;

    const PW: &str = "correct-horse-battery";

    struct Harness {
        base: String,
        client: reqwest::Client,
        pool: sqlx::SqlitePool,
        _dir: tempfile::TempDir,
    }

    async fn spawn() -> Harness {
        crate::install_crypto_provider();
        let dir = tempfile::tempdir().unwrap();
        let text = include_str!("../../config.example.toml")
            .replace("api_secret = \"\"", "api_secret = \"test-secret\"");
        let mut config: Config = toml::from_str(&text).unwrap();
        config.server.data_dir = dir.path().to_path_buf();
        let pool = crate::db::open(&config.server.data_dir).await.unwrap();
        let limiter = Arc::new(Limiter::new(
            Duration::from_secs(config.auth.login_window_secs),
            config.auth.max_failures_per_ip,
            config.auth.max_failures_per_account,
        ));
        let media = Arc::new(FakeMediaServer::new(config.livekit.public_url.clone()));
        let hub = Arc::new(crate::ws::hub::Hub::new(config.server.ws_hub_capacity));
        let state = AppState {
            pool: pool.clone(),
            config: Arc::new(config),
            media,
            hub,
            registration_lock: Arc::new(tokio::sync::Mutex::new(())),
            limiter,
            presence: Default::default(),
            online: Default::default(),
            previews: Arc::new(
                crate::preview::Previewer::new(
                    crate::preview::guard::FetchPolicy::public(),
                    crate::preview::fetch::Limits::SPEC,
                )
                .unwrap(),
            ),
            viewers: Arc::new(std::sync::Mutex::new(crate::viewers::Viewers::new(
                std::time::Instant::now(),
            ))),
        };
        let app = crate::build_app(state);
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        });
        Harness {
            base: format!("http://{addr}"),
            client: reqwest::Client::new(),
            pool,
            _dir: dir,
        }
    }

    impl Harness {
        async fn register(&self, name: &str, code: Option<&str>) -> (u16, Value) {
            let res = self
                .client
                .post(format!("{}/api/auth/register", self.base))
                .json(&json!({ "username": name, "password": PW, "invite_code": code }))
                .send()
                .await
                .unwrap();
            (res.status().as_u16(), res.json().await.unwrap_or_default())
        }

        async fn invite(
            &self,
            code: &str,
            expires_at: i64,
            max_uses: i64,
            uses: i64,
            revoked: i64,
        ) {
            sqlx::query(
                "INSERT INTO invites (code, created_by, created_at, expires_at, max_uses, uses, revoked)
                 VALUES (?, 1, 0, ?, ?, ?, ?)",
            )
            .bind(code)
            .bind(expires_at)
            .bind(max_uses)
            .bind(uses)
            .bind(revoked)
            .execute(&self.pool)
            .await
            .unwrap();
        }
    }

    fn hashes() -> usize {
        HASH_CALLS.with(|c| c.get())
    }

    #[tokio::test]
    async fn register_without_invite_does_not_hash() {
        let h = spawn().await;
        assert_eq!(h.register("ana", None).await.0, 201);
        for code in [None, Some(""), Some("   ")] {
            let before = hashes();
            let (status, body) = h.register("bob", code).await;
            assert_eq!(
                (status, body["code"].as_str()),
                (403, Some("invite_required"))
            );
            assert_eq!(hashes(), before, "Argon2 ran for code {code:?}");
        }
    }

    #[tokio::test]
    async fn register_with_unusable_invite_does_not_hash() {
        let h = spawn().await;
        assert_eq!(h.register("ana", None).await.0, 201);
        let future = crate::now() + 3600;
        h.invite("REVOKED222", future, 5, 0, 1).await;
        h.invite("USEDUP2222", future, 1, 1, 0).await;
        h.invite("EXPIRED222", 1, 5, 0, 0).await;
        for code in ["NOSUCH2222", "REVOKED222", "USEDUP2222", "EXPIRED222"] {
            let before = hashes();
            let (status, body) = h.register("bob", Some(code)).await;
            assert_eq!(
                (status, body["code"].as_str()),
                (403, Some("invite_invalid"))
            );
            assert_eq!(hashes(), before, "Argon2 ran for code {code}");
        }
    }

    #[tokio::test]
    async fn register_with_usable_invite_hashes_once_and_normalizes() {
        let h = spawn().await;
        assert_eq!(h.register("ana", None).await.0, 201);
        h.invite("GOODCODE22", crate::now() + 3600, 1, 0, 0).await;
        let before = hashes();
        let (status, body) = h.register("bob", Some("  goodcode22 ")).await;
        assert_eq!(status, 201, "{body}");
        assert_eq!(hashes(), before + 1);
    }

    /// One user whose stored hash is `"hash-now"`; the login race tests call the session insert
    /// directly with the hash a login would have verified.
    async fn race_pool() -> (tempfile::TempDir, sqlx::SqlitePool, i64) {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::db::open(dir.path()).await.unwrap();
        let id: i64 = sqlx::query_scalar(
            "INSERT INTO users (username, password_hash, is_admin, created_at)
             VALUES ('ana', 'hash-now', 0, 0) RETURNING id",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        (dir, pool, id)
    }

    async fn session_rows(pool: &sqlx::SqlitePool) -> i64 {
        sqlx::query_scalar("SELECT COUNT(*) FROM sessions")
            .fetch_one(pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn session_insert_refuses_a_hash_changed_since_verify() {
        let (_dir, pool, id) = race_pool().await;
        // The login verified the old hash; a reset committed "hash-now" before the insert.
        let token = super::create_session_if_unchanged(&pool, id, "hash-before", 30)
            .await
            .unwrap();
        assert!(token.is_none(), "a stale hash got a session");
        assert_eq!(session_rows(&pool).await, 0);
    }

    #[tokio::test]
    async fn session_insert_refuses_a_user_disabled_since_verify() {
        let (_dir, pool, id) = race_pool().await;
        sqlx::query("UPDATE users SET disabled_at = 1 WHERE id = ?")
            .bind(id)
            .execute(&pool)
            .await
            .unwrap();
        let token = super::create_session_if_unchanged(&pool, id, "hash-now", 30)
            .await
            .unwrap();
        assert!(token.is_none(), "a disabled user got a session");
        assert_eq!(session_rows(&pool).await, 0);
    }

    #[tokio::test]
    async fn session_insert_accepts_the_verified_hash() {
        let (_dir, pool, id) = race_pool().await;
        let token = super::create_session_if_unchanged(&pool, id, "hash-now", 30)
            .await
            .unwrap()
            .expect("session");
        let user = super::session::lookup(&pool, &token)
            .await
            .unwrap()
            .expect("live session");
        assert_eq!(user.id, id);
    }

    async fn insert_session(pool: &sqlx::SqlitePool, user_id: i64, raw: &str) {
        sqlx::query(
            "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, 0, ?)",
        )
        .bind(super::session::hash_token(raw))
        .bind(user_id)
        .bind(crate::now() + 3600)
        .execute(pool)
        .await
        .unwrap();
    }

    async fn stored_hash(pool: &sqlx::SqlitePool, id: i64) -> String {
        sqlx::query_scalar("SELECT password_hash FROM users WHERE id = ?")
            .bind(id)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn password_change_refuses_a_hash_changed_since_verify() {
        let (_dir, pool, id) = race_pool().await;
        insert_session(&pool, id, "mine").await;
        insert_session(&pool, id, "other").await;
        let token_hash = super::session::hash_token("mine");
        // The change verified the old hash; an admin reset committed "hash-now" meanwhile.
        let err = super::replace_own_password_if_unchanged(
            &pool,
            id,
            "hash-before",
            "hash-new",
            &token_hash,
        )
        .await
        .expect_err("a stale hash was overwritten");
        assert_eq!(
            (err.status.as_u16(), err.code),
            (401, "invalid_credentials")
        );
        assert_eq!(stored_hash(&pool, id).await, "hash-now");
        assert_eq!(session_rows(&pool).await, 2);
    }

    #[tokio::test]
    async fn password_change_refuses_a_deleted_session() {
        let (_dir, pool, id) = race_pool().await;
        insert_session(&pool, id, "other").await;
        let token_hash = super::session::hash_token("mine");
        let err = super::replace_own_password_if_unchanged(
            &pool,
            id,
            "hash-now",
            "hash-new",
            &token_hash,
        )
        .await
        .expect_err("a change without a live session went through");
        assert_eq!((err.status.as_u16(), err.code), (401, "unauthorized"));
        assert_eq!(stored_hash(&pool, id).await, "hash-now");
        assert_eq!(session_rows(&pool).await, 1);
    }

    #[tokio::test]
    async fn password_change_with_the_verified_hash_replaces_it() {
        let (_dir, pool, id) = race_pool().await;
        insert_session(&pool, id, "mine").await;
        insert_session(&pool, id, "other").await;
        let token_hash = super::session::hash_token("mine");
        super::replace_own_password_if_unchanged(&pool, id, "hash-now", "hash-new", &token_hash)
            .await
            .unwrap();
        assert_eq!(stored_hash(&pool, id).await, "hash-new");
        assert!(
            super::session::lookup(&pool, "mine")
                .await
                .unwrap()
                .is_some()
        );
        assert!(
            super::session::lookup(&pool, "other")
                .await
                .unwrap()
                .is_none()
        );
    }

    // Wiring: over HTTP, with the account changed between Argon2's verify and the write
    // (`race_probe`). A handler that skips its re-check fails these.

    impl Harness {
        async fn post(&self, path: &str, token: Option<&str>, body: Value) -> (u16, Value) {
            let mut req = self.client.post(format!("{}{path}", self.base)).json(&body);
            if let Some(t) = token {
                req = req.bearer_auth(t);
            }
            let res = req.send().await.unwrap();
            (res.status().as_u16(), res.json().await.unwrap_or_default())
        }
    }

    fn after_verify(sql: &'static str) {
        super::race_probe::AFTER_VERIFY.with(|c| c.set(Some(sql)));
    }

    #[tokio::test]
    async fn login_refuses_when_the_hash_changes_after_verify() {
        let h = spawn().await;
        assert_eq!(h.register("ana", None).await.0, 201);
        let before = session_rows(&h.pool).await;
        after_verify("UPDATE users SET password_hash = 'reset-meanwhile' WHERE id = ?");
        let (status, body) = h
            .post(
                "/api/auth/login",
                None,
                json!({ "username": "ana", "password": PW }),
            )
            .await;
        assert_eq!(
            (status, body["code"].as_str()),
            (401, Some("invalid_credentials"))
        );
        assert_eq!(session_rows(&h.pool).await, before, "a session was created");
    }

    #[tokio::test]
    async fn login_refuses_when_disabled_after_verify() {
        let h = spawn().await;
        assert_eq!(h.register("ana", None).await.0, 201);
        let before = session_rows(&h.pool).await;
        after_verify("UPDATE users SET disabled_at = 1 WHERE id = ?");
        let (status, body) = h
            .post(
                "/api/auth/login",
                None,
                json!({ "username": "ana", "password": PW }),
            )
            .await;
        assert_eq!(
            (status, body["code"].as_str()),
            (401, Some("invalid_credentials"))
        );
        assert_eq!(session_rows(&h.pool).await, before, "a session was created");
    }

    #[tokio::test]
    async fn password_change_refuses_when_reset_after_verify() {
        let h = spawn().await;
        let (_, body) = h.register("ana", None).await;
        let token = body["token"].as_str().unwrap().to_string();
        after_verify("UPDATE users SET password_hash = 'reset-meanwhile' WHERE id = ?");
        let (status, body) = h
            .post(
                "/api/me/password",
                Some(&token),
                json!({ "current_password": PW, "new_password": "brand-new-password" }),
            )
            .await;
        assert_eq!(
            (status, body["code"].as_str()),
            (401, Some("invalid_credentials"))
        );
        let hash: String = sqlx::query_scalar("SELECT password_hash FROM users")
            .fetch_one(&h.pool)
            .await
            .unwrap();
        assert_eq!(hash, "reset-meanwhile", "the reset was overwritten");
    }

    #[tokio::test]
    async fn password_change_refuses_when_the_session_goes_after_verify() {
        let h = spawn().await;
        let (_, body) = h.register("ana", None).await;
        let token = body["token"].as_str().unwrap().to_string();
        after_verify("DELETE FROM sessions WHERE user_id = ?");
        let (status, body) = h
            .post(
                "/api/me/password",
                Some(&token),
                json!({ "current_password": PW, "new_password": "brand-new-password" }),
            )
            .await;
        assert_eq!((status, body["code"].as_str()), (401, Some("unauthorized")));
        let (status, _) = h
            .post(
                "/api/auth/login",
                None,
                json!({ "username": "ana", "password": PW }),
            )
            .await;
        assert_eq!(status, 200, "the old password no longer works");
    }
}
