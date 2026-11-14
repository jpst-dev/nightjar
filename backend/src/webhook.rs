use axum::extract::State;
use axum::http::{HeaderMap, StatusCode, header};
use tracing::{debug, warn};

use crate::media::WebhookEvent;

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
    // A mute set between the token and the join is applied now.
    if let WebhookEvent::ParticipantJoined { room, identity, .. } = &event
        && let Ok(user) = identity.parse::<i64>()
        && user.to_string() == *identity
    {
        match crate::moderation::blocked_users(&state.pool).await {
            Ok(blocked) => {
                if let Some(&perm) = blocked.get(&user)
                    && let Err(e) = state.media.set_permission(room, identity, perm).await
                {
                    warn!("webhook: set permission for user {user} in {room} failed: {e:#}");
                }
            }
            Err(e) => warn!("webhook: reading voice flags failed: {e:#}"),
        }
    }
    Ok(StatusCode::OK)
}
