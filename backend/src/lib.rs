pub mod api;
pub mod auth;
pub mod backup;
pub mod channels;
pub mod config;
pub mod db;
pub mod error;
pub mod extract;
pub mod invites;
pub mod media;
pub mod mentions;
pub mod messages;
pub mod moderation;
pub mod mutes;
pub mod online;
pub mod presence;
pub mod preview;
pub mod profile;
pub mod profile_images;
pub mod reconcile;
pub mod state;
pub mod status;
pub mod uploads;
pub mod users;
pub mod viewers;
pub mod webhook;
pub mod ws;

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::http::{HeaderName, HeaderValue, Method, StatusCode, header};
use axum::routing::{delete, get, patch, post, put};
use tower_http::cors::{AllowOrigin, CorsLayer};

use crate::error::ApiError;
use crate::state::AppState;

/// Current unix time in seconds; used everywhere timestamps are stored.
pub fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Installs `ring` as the process-wide rustls crypto provider, once; a later call, or a
/// provider already installed, is a no-op.
///
/// It exists because reqwest's `rustls-no-provider` feature (link previews, plan 4e D1)
/// unifies onto every reqwest in the build, `livekit-api`'s included: from then on every
/// `reqwest::Client` build panics unless a provider is installed first. `LiveKitMedia::new`,
/// `main`, the preview fetcher and the test harnesses call this before building a client.
pub fn install_crypto_provider() {
    // Err means a provider is already installed: that is fine.
    let _ = rustls::crypto::ring::default_provider().install_default();
}

pub fn build_app(state: AppState) -> Router {
    let origins: Vec<HeaderValue> = state
        .config
        .server
        .allowed_origins
        .iter()
        .map(|o| {
            o.parse()
                .expect("allowed_origins validated in Config::validate")
        })
        .collect();
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::PUT,
            Method::DELETE,
        ])
        .allow_headers([header::AUTHORIZATION, header::CONTENT_TYPE] as [HeaderName; 2]);

    Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/api/setup", get(auth::setup))
        .route("/api/auth/register", post(auth::register))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/me", get(auth::me))
        .route("/api/me/password", post(auth::change_password))
        .route("/api/users", get(auth::list_users))
        .route("/api/users/{id}/disable", post(users::disable))
        .route("/api/users/{id}/enable", post(users::enable))
        .route(
            "/api/users/{id}/reset-password",
            post(users::reset_password_by_admin),
        )
        .route(
            "/api/users/{id}/voice-moderation",
            post(moderation::voice_moderation),
        )
        .route("/api/users/{id}/voice-move", post(moderation::voice_move))
        .route(
            "/api/users/{id}/voice-disconnect",
            post(moderation::voice_disconnect),
        )
        .route("/api/invites", get(invites::list).post(invites::create))
        .route("/api/invites/{code}", delete(invites::revoke))
        .route(
            "/api/channels",
            get(channels::list_handler).post(channels::create),
        )
        .route(
            "/api/channels/{id}",
            patch(channels::rename).delete(channels::remove),
        )
        .route(
            "/api/channels/{id}/voice-token",
            post(channels::voice_token),
        )
        .route(
            "/api/channels/{id}/messages",
            get(messages::history).post(messages::create),
        )
        .route("/api/channels/{id}/read", post(messages::read))
        .route("/api/channels/{id}/mute", post(mutes::set))
        .route("/api/me/status", post(status::set))
        .route("/api/me/profile", patch(profile::update_me))
        // The image routes stream the body like `/api/uploads` (see below).
        .route(
            "/api/me/avatar",
            put(profile::put_avatar)
                .delete(profile::delete_avatar)
                .layer(DefaultBodyLimit::disable()),
        )
        .route("/api/server", patch(profile::update_server))
        .route(
            "/api/server/icon",
            put(profile::put_server_icon)
                .delete(profile::delete_server_icon)
                .layer(DefaultBodyLimit::disable()),
        )
        .route(
            "/api/users/{id}/avatar",
            delete(profile::admin_clear_avatar),
        )
        .route(
            "/api/users/{id}/display-name",
            delete(profile::admin_clear_display_name),
        )
        .route(
            "/api/messages/{id}",
            patch(messages::update).delete(messages::remove),
        )
        // `uploads::create` streams the body to disk and counts the bytes against
        // `uploads.max_bytes` itself. It reads `req.into_body()`, which axum's 2 MB
        // default does not limit either way (`FromRequest for Request` is `Ok(req)`);
        // the layer documents the intent and guards a future switch to a limited body
        // extractor. Every other route keeps the default.
        .route(
            "/api/uploads",
            post(uploads::create).layer(DefaultBodyLimit::disable()),
        )
        .route("/files/{name}", get(uploads::serve))
        .route("/ws", get(ws::ws_handler))
        .route("/livekit/webhook", post(webhook::livekit_webhook))
        .fallback(|| async { ApiError::not_found() })
        .method_not_allowed_fallback(|| async {
            ApiError::new(StatusCode::METHOD_NOT_ALLOWED, "method_not_allowed")
        })
        .layer(cors)
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_crypto_provider_twice_is_fine() {
        install_crypto_provider();
        install_crypto_provider();
        assert!(rustls::crypto::CryptoProvider::get_default().is_some());
    }
}
