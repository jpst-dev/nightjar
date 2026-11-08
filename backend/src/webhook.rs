use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use tracing::{debug, warn};

use crate::error::ApiError;
use crate::state::AppState;

/// `POST /livekit/webhook`. The body is signed, so it is read raw as text.
pub async fn livekit_webhook(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: String,
) -> Result<StatusCode, ApiError> {
    let auth = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();
    // LiveKit sends the raw JWT; a `Bearer ` prefix is tolerated.
    let auth = auth.strip_prefix("Bearer ").unwrap_or(auth);
    let event = state.media.verify_webhook(&body, auth).map_err(|e| {
        warn!("rejected livekit webhook: {e:#}");
        ApiError::new(StatusCode::UNAUTHORIZED, "invalid_signature")
    })?;
    // Only room name, user id, participant sid and the share flag: nothing sensitive.
    debug!(?event, "accepted livekit webhook");
    state.update_presence(|p| p.apply(&event));
    Ok(StatusCode::OK)
}
