pub mod fake;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParticipantInfo {
    pub identity: String,
    pub sid: String,
    pub screen_sharing: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenRequest {
    pub identity: String,
    pub name: String,
    pub room: String,
}

/// Our own webhook event type, not the LiveKit proto.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WebhookEvent {
    // `sid` = LiveKit participant sid ("PA_..."): one per connection.
    ParticipantJoined {
        room: String,
        identity: String,
        sid: String,
    },
    ParticipantLeft {
        room: String,
        identity: String,
        sid: String,
    },
    TrackPublished {
        room: String,
        identity: String,
        sid: String,
        screen_share: bool,
    },
    TrackUnpublished {
        room: String,
        identity: String,
        sid: String,
        screen_share: bool,
    },
    RoomFinished {
        room: String,
    },
    Other,
}

#[async_trait::async_trait]
pub trait MediaServer: Send + Sync {
    fn public_url(&self) -> &str;
    fn issue_token(&self, req: &TokenRequest) -> anyhow::Result<String>;
    /// Active room names.
    async fn list_rooms(&self) -> anyhow::Result<Vec<String>>;
    async fn list_participants(&self, room: &str) -> anyhow::Result<Vec<ParticipantInfo>>;
    async fn delete_room(&self, room: &str) -> anyhow::Result<()>;
    fn verify_webhook(&self, body: &str, auth_header: &str) -> anyhow::Result<WebhookEvent>;
}
