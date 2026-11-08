use super::{MediaServer, ParticipantInfo, TokenRequest, WebhookEvent};

/// Minimal in-memory media server for tests and until LiveKit is wired.
#[doc(hidden)]
pub struct FakeMediaServer {
    public_url: String,
}

impl FakeMediaServer {
    pub fn new(public_url: impl Into<String>) -> Self {
        Self {
            public_url: public_url.into(),
        }
    }
}

impl Default for FakeMediaServer {
    fn default() -> Self {
        Self::new("wss://fake.test")
    }
}

#[async_trait::async_trait]
impl MediaServer for FakeMediaServer {
    fn public_url(&self) -> &str {
        &self.public_url
    }

    fn issue_token(&self, req: &TokenRequest) -> anyhow::Result<String> {
        Ok(format!("fake.{}.{}", req.identity, req.room))
    }

    async fn list_rooms(&self) -> anyhow::Result<Vec<String>> {
        Ok(Vec::new())
    }

    async fn list_participants(&self, _room: &str) -> anyhow::Result<Vec<ParticipantInfo>> {
        Ok(Vec::new())
    }

    async fn delete_room(&self, _room: &str) -> anyhow::Result<()> {
        Ok(())
    }

    fn verify_webhook(&self, _body: &str, _auth_header: &str) -> anyhow::Result<WebhookEvent> {
        anyhow::bail!("fake media server does not verify webhooks")
    }
}
