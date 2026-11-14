use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};

use tokio::sync::Notify;

use super::{MediaServer, ParticipantInfo, TokenRequest, VoicePermission, WebhookEvent};

/// Handle for a paused `list_participants` call (see
/// [`FakeMediaServer::pause_list_participants`]).
#[doc(hidden)]
#[derive(Clone)]
pub struct ListPause {
    /// Notified when the paused call has started and is waiting for `release`.
    pub started: Arc<Notify>,
    release: Arc<Notify>,
}

impl ListPause {
    /// Lets the paused `list_participants` call return.
    pub fn release(&self) {
        self.release.notify_one();
    }
}

#[derive(Default)]
struct Inner {
    rooms: HashMap<String, Vec<ParticipantInfo>>,
    fail_list: bool,
    fail_delete: bool,
    fail_remove: bool,
    fail_permission: bool,
    pause: Option<ListPause>,
    deleted_rooms: Vec<String>,
    removed: Vec<(String, String)>,
    issued_tokens: Vec<TokenRequest>,
    permission_updates: Vec<(String, String, VoicePermission)>,
}

/// In-memory media server for tests (the product uses `LiveKitMedia`).
#[doc(hidden)]
pub struct FakeMediaServer {
    public_url: String,
    inner: Mutex<Inner>,
}

impl FakeMediaServer {
    pub fn new(public_url: impl Into<String>) -> Self {
        Self {
            public_url: public_url.into(),
            inner: Mutex::new(Inner::default()),
        }
    }

    // Guards are never held across an await.
    fn inner(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn set_room(&self, room: &str, participants: Vec<ParticipantInfo>) {
        self.inner().rooms.insert(room.to_string(), participants);
    }

    /// Makes `list_rooms` and `list_participants` return `Err`.
    pub fn set_fail_list(&self, fail: bool) {
        self.inner().fail_list = fail;
    }

    /// Makes `delete_room` return `Err` (the room stays active).
    pub fn set_fail_delete(&self, fail: bool) {
        self.inner().fail_delete = fail;
    }

    /// Makes `remove_participant` return `Err` (nothing is recorded).
    pub fn set_fail_remove(&self, fail: bool) {
        self.inner().fail_remove = fail;
    }

    /// Makes `set_permission` return `Err` (nothing is recorded).
    pub fn set_fail_permission(&self, fail: bool) {
        self.inner().fail_permission = fail;
    }

    /// The next `list_participants` call signals `started`, then waits for `release()`.
    pub fn pause_list_participants(&self) -> ListPause {
        let pause = ListPause {
            started: Arc::new(Notify::new()),
            release: Arc::new(Notify::new()),
        };
        self.inner().pause = Some(pause.clone());
        pause
    }

    pub fn deleted_rooms(&self) -> Vec<String> {
        self.inner().deleted_rooms.clone()
    }

    /// `(room, identity)` of every `remove_participant` call, in order.
    pub fn removed(&self) -> Vec<(String, String)> {
        self.inner().removed.clone()
    }

    /// `(room, identity, permission)` of every `set_permission` call, in order.
    pub fn permission_updates(&self) -> Vec<(String, String, VoicePermission)> {
        self.inner().permission_updates.clone()
    }

    pub fn issued_tokens(&self) -> Vec<TokenRequest> {
        self.inner().issued_tokens.clone()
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
        self.inner().issued_tokens.push(req.clone());
        Ok(format!("fake.{}.{}", req.identity, req.room))
    }

    async fn list_rooms(&self) -> anyhow::Result<Vec<String>> {
        let inner = self.inner();
        if inner.fail_list {
            anyhow::bail!("fake list failure");
        }
        let mut rooms: Vec<String> = inner.rooms.keys().cloned().collect();
        rooms.sort();
        Ok(rooms)
    }

    async fn list_participants(&self, room: &str) -> anyhow::Result<Vec<ParticipantInfo>> {
        let pause = self.inner().pause.take();
        if let Some(pause) = pause {
            pause.started.notify_one();
            pause.release.notified().await;
        }
        let inner = self.inner();
        if inner.fail_list {
            anyhow::bail!("fake list failure");
        }
        Ok(inner.rooms.get(room).cloned().unwrap_or_default())
    }

    async fn delete_room(&self, room: &str) -> anyhow::Result<()> {
        let mut inner = self.inner();
        if inner.fail_delete {
            anyhow::bail!("fake delete failure");
        }
        inner.deleted_rooms.push(room.to_string());
        inner.rooms.remove(room);
        Ok(())
    }

    async fn remove_participant(&self, room: &str, identity: &str) -> anyhow::Result<()> {
        let mut inner = self.inner();
        if inner.fail_remove {
            anyhow::bail!("fake remove failure");
        }
        inner.removed.push((room.to_string(), identity.to_string()));
        Ok(())
    }

    async fn set_permission(
        &self,
        room: &str,
        identity: &str,
        perm: VoicePermission,
    ) -> anyhow::Result<()> {
        let mut inner = self.inner();
        if inner.fail_permission {
            anyhow::bail!("fake permission failure");
        }
        inner
            .permission_updates
            .push((room.to_string(), identity.to_string(), perm));
        if let Some(p) = inner
            .rooms
            .get_mut(room)
            .and_then(|ps| ps.iter_mut().find(|p| p.identity == identity))
        {
            p.permission = perm;
        }
        Ok(())
    }

    /// Accepts `auth_header == "valid"` and a tiny JSON body:
    /// `{"event", "room", "identity", "sid", "screen_share"}` (all but `event` optional).
    fn verify_webhook(&self, body: &str, auth_header: &str) -> anyhow::Result<WebhookEvent> {
        anyhow::ensure!(auth_header == "valid", "invalid webhook authorization");
        let v: serde_json::Value = serde_json::from_str(body)?;
        let text = |key: &str| v[key].as_str().unwrap_or_default().to_string();
        let (room, identity, sid) = (text("room"), text("identity"), text("sid"));
        let screen_share = v["screen_share"].as_bool().unwrap_or(false);
        Ok(match v["event"].as_str() {
            Some("participant_joined") => WebhookEvent::ParticipantJoined {
                room,
                identity,
                sid,
            },
            Some("participant_left") => WebhookEvent::ParticipantLeft {
                room,
                identity,
                sid,
            },
            Some("track_published") => WebhookEvent::TrackPublished {
                room,
                identity,
                sid,
                screen_share,
            },
            Some("track_unpublished") => WebhookEvent::TrackUnpublished {
                room,
                identity,
                sid,
                screen_share,
            },
            Some("room_finished") => WebhookEvent::RoomFinished { room },
            _ => WebhookEvent::Other,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn pause_blocks_until_release() {
        let fake = Arc::new(FakeMediaServer::default());
        fake.set_room("voice-1", vec![]);
        let pause = fake.pause_list_participants();
        let f = fake.clone();
        let call = tokio::spawn(async move { f.list_participants("voice-1").await });
        pause.started.notified().await;
        tokio::task::yield_now().await;
        assert!(!call.is_finished());
        pause.release();
        assert!(call.await.unwrap().unwrap().is_empty());
    }

    #[test]
    fn webhook_parsing() {
        let fake = FakeMediaServer::default();
        let body = r#"{"event":"track_published","room":"voice-1","identity":"2","sid":"PA_x","screen_share":true}"#;
        assert_eq!(
            fake.verify_webhook(body, "valid").unwrap(),
            WebhookEvent::TrackPublished {
                room: "voice-1".into(),
                identity: "2".into(),
                sid: "PA_x".into(),
                screen_share: true
            }
        );
        assert!(fake.verify_webhook(body, "bad").is_err());
    }
}
