pub mod fake;
pub mod livekit;

/// What a participant may do in a voice room. `mic` covers the microphone and the share
/// audio; screen share video is always allowed. `receive` = subscribing to others' tracks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct VoicePermission {
    pub mic: bool,
    pub receive: bool,
}

impl VoicePermission {
    pub const FULL: VoicePermission = VoicePermission {
        mic: true,
        receive: true,
    };
}

/// Permission implied by the server mute / deafen flags (deafen implies no mic).
pub fn voice_permission(server_muted: bool, server_deafened: bool) -> VoicePermission {
    VoicePermission {
        mic: !(server_muted || server_deafened),
        receive: !server_deafened,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParticipantInfo {
    pub identity: String,
    pub sid: String,
    pub screen_sharing: bool,
    pub permission: VoicePermission,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TokenRequest {
    pub identity: String,
    pub name: String,
    pub room: String,
    pub permission: VoicePermission,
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
    /// Kicks `identity` out of `room`.
    async fn remove_participant(&self, room: &str, identity: &str) -> anyhow::Result<()>;
    /// Changes what `identity` may publish and subscribe to, live, without a reconnect.
    async fn set_permission(
        &self,
        room: &str,
        identity: &str,
        perm: VoicePermission,
    ) -> anyhow::Result<()>;
    fn verify_webhook(&self, body: &str, auth_header: &str) -> anyhow::Result<WebhookEvent>;
}

const ROOM_PREFIX: &str = "voice-";

/// LiveKit room of a voice channel.
pub fn room_name(channel_id: i64) -> String {
    format!("{ROOM_PREFIX}{channel_id}")
}

/// Inverse of [`room_name`]. Only canonical names map back: a positive decimal id
/// with no sign, no leading zeros (channel ids are AUTOINCREMENT, so start at 1).
pub fn channel_id_from_room(room: &str) -> Option<i64> {
    let digits = room.strip_prefix(ROOM_PREFIX)?;
    if digits.starts_with('0') || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_permission_table() {
        let p = |mic, receive| VoicePermission { mic, receive };
        assert_eq!(voice_permission(false, false), p(true, true));
        assert_eq!(voice_permission(true, false), p(false, true));
        assert_eq!(voice_permission(false, true), p(false, false));
        assert_eq!(voice_permission(true, true), p(false, false));
        assert_eq!(VoicePermission::FULL, p(true, true));
    }

    #[test]
    fn room_name_roundtrip() {
        assert_eq!(room_name(12), "voice-12");
        assert_eq!(channel_id_from_room("voice-12"), Some(12));
        assert_eq!(channel_id_from_room(&room_name(i64::MAX)), Some(i64::MAX));
        for bad in [
            "voice-x",
            "other-1",
            "voice-",
            "voice-01",
            "voice-+1",
            "voice--1",
            "voice-0",
            "voice-1 ",
            "voice-99999999999999999999",
            "",
        ] {
            assert_eq!(channel_id_from_room(bad), None, "{bad:?}");
        }
    }
}
