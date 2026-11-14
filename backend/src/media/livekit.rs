//! LiveKit implementation of [`MediaServer`]. The only file that imports `livekit_api`.
//!
//! livekit API names (verified against livekit-api 0.10.1 / livekit-token 0.4.0 sources):
//! - `livekit_api::access_token` = re-export of `livekit_token`:
//!   `AccessToken::with_api_key(key, secret)`, `.with_identity(&str)`, `.with_name(&str)`,
//!   `.with_ttl(Duration)`, `.with_grants(VideoGrants)`, `.with_sha256(&str)`, `.to_jwt()`;
//!   `VideoGrants { room_join: bool, room: String, can_publish/can_subscribe/can_publish_data:
//!   Option<bool>, can_publish_sources: Vec<String>, .. }` (sources are plain strings);
//!   `TokenVerifier::with_api_key(key, secret).verify(jwt) -> Claims { sub, name, video, exp,
//!   nbf, sha256, .. }`.
//! - `livekit_api::webhooks::WebhookReceiver::new(TokenVerifier).receive(&str body, &str auth)
//!   -> Result<proto::WebhookEvent, WebhookError>`.
//! - `livekit_api::services::room::RoomClient::with_api_key(host, key, secret)`:
//!   `list_rooms(Vec<String>) -> ServiceResult<Vec<proto::Room>>`,
//!   `list_participants(&str) -> ServiceResult<Vec<proto::ParticipantInfo>>`,
//!   `delete_room(&str) -> ServiceResult<()>`.
//! - `livekit_api` does not re-export the proto types and `livekit-protocol` is not a direct
//!   dependency, so proto values are used through type inference only (never named).
//!   `proto::TrackInfo::source()` returns `TrackSource`; `as_str_name()` of the screen share
//!   video source is `"SCREEN_SHARE"` (`"SCREEN_SHARE_AUDIO"` is the audio one).

use std::time::Duration;

use anyhow::Context;
use livekit_api::access_token::{AccessToken, TokenVerifier, VideoGrants};
use livekit_api::services::room::{RoomClient, UpdateParticipantOptions};
use livekit_api::webhooks::{WebhookError, WebhookReceiver};
use tracing::warn;

use super::{MediaServer, ParticipantInfo, TokenRequest, VoicePermission, WebhookEvent};
use crate::config::LiveKitConfig;

// `TrackSource` values of `livekit_models.proto` (livekit-protocol is not a direct dependency).
const SOURCE_MICROPHONE: i32 = 2;
const SOURCE_SCREEN_SHARE: i32 = 3;
const SOURCE_SCREEN_SHARE_AUDIO: i32 = 4;

/// Token source names a participant with `perm` may publish. Screen share video is always
/// allowed; the microphone and the share audio need `mic`.
fn publish_sources(perm: VoicePermission) -> Vec<&'static str> {
    if perm.mic {
        vec!["microphone", "screen_share", "screen_share_audio"]
    } else {
        vec!["screen_share"]
    }
}

/// Same as [`publish_sources`], as proto `TrackSource` values.
fn publish_source_ids(perm: VoicePermission) -> Vec<i32> {
    if perm.mic {
        vec![
            SOURCE_MICROPHONE,
            SOURCE_SCREEN_SHARE,
            SOURCE_SCREEN_SHARE_AUDIO,
        ]
    } else {
        vec![SOURCE_SCREEN_SHARE]
    }
}

/// Inverse of the above. An empty list means every source is allowed (LiveKit semantics).
fn permission_from_sources(can_subscribe: bool, sources: &[i32]) -> VoicePermission {
    VoicePermission {
        mic: sources.is_empty() || sources.contains(&SOURCE_MICROPHONE),
        receive: can_subscribe,
    }
}

/// True for a proto `TrackInfo` whose source is the screen share video track.
macro_rules! is_screen_share {
    ($track:expr) => {
        $track.source().as_str_name() == "SCREEN_SHARE"
    };
}

pub struct LiveKitMedia {
    public_url: String,
    api_key: String,
    api_secret: String,
    token_ttl: Duration,
    rooms: RoomClient,
    receiver: WebhookReceiver,
}

impl LiveKitMedia {
    /// Does not connect anywhere; fails only on invalid config.
    pub fn new(cfg: &LiveKitConfig) -> anyhow::Result<Self> {
        // `RoomClient` builds a `reqwest::Client`, which needs the provider.
        crate::install_crypto_provider();
        anyhow::ensure!(!cfg.api_key.is_empty(), "livekit.api_key is empty");
        anyhow::ensure!(!cfg.api_secret.is_empty(), "livekit.api_secret is empty");
        anyhow::ensure!(!cfg.api_url.is_empty(), "livekit.api_url is empty");
        anyhow::ensure!(cfg.token_ttl_secs > 0, "livekit.token_ttl_secs must be > 0");
        Ok(Self {
            public_url: cfg.public_url.clone(),
            api_key: cfg.api_key.clone(),
            api_secret: cfg.api_secret.clone(),
            token_ttl: Duration::from_secs(cfg.token_ttl_secs),
            rooms: RoomClient::with_api_key(&cfg.api_url, &cfg.api_key, &cfg.api_secret),
            receiver: WebhookReceiver::new(TokenVerifier::with_api_key(
                &cfg.api_key,
                &cfg.api_secret,
            )),
        })
    }
}

#[async_trait::async_trait]
impl MediaServer for LiveKitMedia {
    fn public_url(&self) -> &str {
        &self.public_url
    }

    fn issue_token(&self, req: &TokenRequest) -> anyhow::Result<String> {
        let grants = VideoGrants {
            room_join: true,
            room: req.room.clone(),
            can_subscribe: Some(req.permission.receive),
            can_publish: Some(true),
            can_publish_data: Some(false),
            can_publish_sources: publish_sources(req.permission)
                .into_iter()
                .map(str::to_string)
                .collect(),
            ..Default::default()
        };
        AccessToken::with_api_key(&self.api_key, &self.api_secret)
            .with_identity(&req.identity)
            .with_name(&req.name)
            .with_ttl(self.token_ttl)
            .with_grants(grants)
            .to_jwt()
            .context("issuing livekit token")
    }

    async fn list_rooms(&self) -> anyhow::Result<Vec<String>> {
        let rooms = self
            .rooms
            .list_rooms(Vec::new())
            .await
            .context("livekit list_rooms")?;
        Ok(rooms.into_iter().map(|r| r.name).collect())
    }

    async fn list_participants(&self, room: &str) -> anyhow::Result<Vec<ParticipantInfo>> {
        let participants = self
            .rooms
            .list_participants(room)
            .await
            .context("livekit list_participants")?;
        Ok(participants
            .into_iter()
            .map(|p| ParticipantInfo {
                screen_sharing: p.tracks.iter().any(|t| is_screen_share!(t)),
                permission: p.permission.as_ref().map_or(VoicePermission::FULL, |perm| {
                    permission_from_sources(perm.can_subscribe, &perm.can_publish_sources)
                }),
                identity: p.identity,
                sid: p.sid,
            })
            .collect())
    }

    async fn delete_room(&self, room: &str) -> anyhow::Result<()> {
        self.rooms
            .delete_room(room)
            .await
            .context("livekit delete_room")
    }

    async fn remove_participant(&self, room: &str, identity: &str) -> anyhow::Result<()> {
        self.rooms
            .remove_participant(room, identity)
            .await
            .context("livekit remove_participant")
    }

    async fn set_permission(
        &self,
        room: &str,
        identity: &str,
        perm: VoicePermission,
    ) -> anyhow::Result<()> {
        // The proto type is never named here: it is inferred from the options field.
        let mut options = UpdateParticipantOptions {
            permission: Some(Default::default()),
            ..Default::default()
        };
        if let Some(p) = options.permission.as_mut() {
            p.can_subscribe = perm.receive;
            p.can_publish = true;
            p.can_publish_data = false;
            p.can_publish_sources = publish_source_ids(perm);
        }
        self.rooms
            .update_participant(room, identity, options)
            .await
            .map(|_| ())
            .context("livekit update_participant")
    }

    fn verify_webhook(&self, body: &str, auth_header: &str) -> anyhow::Result<WebhookEvent> {
        match self.receiver.receive(body, auth_header) {
            Ok(ev) => {
                let who = ev
                    .participant
                    .as_ref()
                    .map(|p| (p.identity.clone(), p.sid.clone()));
                let screen_share = ev.track.as_ref().is_some_and(|t| is_screen_share!(t));
                let room = ev
                    .room
                    .as_ref()
                    .map(|r| r.name.as_str())
                    .unwrap_or_default();
                Ok(map_fields(&ev.event, room, who, screen_share))
            }
            // `InvalidData` comes only from the final `serde_json::from_str(body)` in
            // `WebhookReceiver::receive`, after the signature and sha256 checks passed.
            // It happens when LiveKit (newer than our protocol crate) sends an enum value
            // we do not know, so decode the same body leniently.
            Err(WebhookError::InvalidData(err)) => {
                let ev = lenient_event(body).context("webhook body")?;
                warn!(
                    event = %ev.0,
                    error = %err,
                    "webhook decoded leniently (protocol version skew?)"
                );
                Ok(map_fields(&ev.0, &ev.1, ev.2, ev.3))
            }
            Err(e) => Err(anyhow::Error::new(e).context("webhook verification")),
        }
    }
}

/// Single place with the event mapping rules. `who` = (identity, sid) of the participant.
fn map_fields(
    event: &str,
    room: &str,
    who: Option<(String, String)>,
    screen_share: bool,
) -> WebhookEvent {
    let room = room.to_string();
    match (event, who) {
        ("participant_joined", Some((identity, sid))) => WebhookEvent::ParticipantJoined {
            room,
            identity,
            sid,
        },
        ("participant_left" | "participant_connection_aborted", Some((identity, sid))) => {
            WebhookEvent::ParticipantLeft {
                room,
                identity,
                sid,
            }
        }
        ("track_published", Some((identity, sid))) => WebhookEvent::TrackPublished {
            room,
            identity,
            sid,
            screen_share,
        },
        ("track_unpublished", Some((identity, sid))) => WebhookEvent::TrackUnpublished {
            room,
            identity,
            sid,
            screen_share,
        },
        ("room_finished", _) => WebhookEvent::RoomFinished { room },
        _ => WebhookEvent::Other,
    }
}

/// (event, room name, participant (identity, sid), screen share) from an already
/// signature-verified body, reading only the fields we use.
type Lenient = (String, String, Option<(String, String)>, bool);

fn lenient_event(body: &str) -> anyhow::Result<Lenient> {
    let v: serde_json::Value = serde_json::from_str(body)?;
    let event = v
        .get("event")
        .and_then(|e| e.as_str())
        .context("missing event")?
        .to_string();
    let text = |path: &[&str]| -> Option<String> {
        let mut cur = &v;
        for key in path {
            cur = cur.get(*key)?;
        }
        cur.as_str().map(str::to_string)
    };
    let room = text(&["room", "name"]).unwrap_or_default();
    let who = text(&["participant", "identity"]).zip(text(&["participant", "sid"]));
    // protojson uses the enum name; a number is accepted too (SCREEN_SHARE = 3).
    let screen_share = match v.get("track").and_then(|t| t.get("source")) {
        Some(serde_json::Value::String(s)) => s == "SCREEN_SHARE",
        Some(serde_json::Value::Number(n)) => n.as_i64() == Some(3),
        _ => false,
    };
    Ok((event, room, who, screen_share))
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    const KEY: &str = "devkey";
    const SECRET: &str = "test-secret-with-enough-length-0123456789";

    fn cfg(secret: &str) -> LiveKitConfig {
        LiveKitConfig {
            public_url: "wss://lk.test".into(),
            api_url: "http://127.0.0.1:1".into(),
            api_key: KEY.into(),
            api_secret: secret.into(),
            token_ttl_secs: 600,
            reconcile_interval_secs: 30,
            move_timeout_ms: 10_000,
        }
    }

    fn media() -> LiveKitMedia {
        LiveKitMedia::new(&cfg(SECRET)).expect("valid config")
    }

    fn b64(bytes: &[u8]) -> String {
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for chunk in bytes.chunks(3) {
            let n = chunk
                .iter()
                .enumerate()
                .fold(0u32, |acc, (i, b)| acc | (u32::from(*b) << (16 - 8 * i)));
            for i in 0..4 {
                if i <= chunk.len() {
                    out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
                } else {
                    out.push('=');
                }
            }
        }
        out
    }

    /// Authorization header as LiveKit builds it: JWT whose `sha256` claim is base64(sha256(body)).
    fn sign(secret: &str, body: &str) -> String {
        let hash = b64(&Sha256::digest(body.as_bytes()));
        AccessToken::with_api_key(KEY, secret)
            .with_sha256(&hash)
            .to_jwt()
            .expect("jwt")
    }

    fn verify(body: &str) -> anyhow::Result<WebhookEvent> {
        media().verify_webhook(body, &sign(SECRET, body))
    }

    #[test]
    fn token_grants() {
        let token = media()
            .issue_token(&TokenRequest {
                identity: "42".into(),
                name: "alice".into(),
                room: "voice-7".into(),
                permission: VoicePermission::FULL,
            })
            .expect("token");
        let c = TokenVerifier::with_api_key(KEY, SECRET)
            .verify(&token)
            .expect("verify");
        assert_eq!(c.sub, "42");
        assert_eq!(c.name, "alice");
        assert_eq!(c.video.room, "voice-7");
        assert!(c.video.room_join);
        assert_eq!(c.video.can_subscribe, Some(true));
        assert_eq!(c.video.can_publish, Some(true));
        assert_eq!(c.video.can_publish_data, Some(false));
        assert_eq!(
            c.video.can_publish_sources,
            ["microphone", "screen_share", "screen_share_audio"]
        );
        assert_eq!(c.exp - c.nbf, 600);
    }

    #[test]
    fn token_grants_for_server_block() {
        let grants = |permission| {
            let token = media()
                .issue_token(&TokenRequest {
                    identity: "42".into(),
                    name: "alice".into(),
                    room: "voice-7".into(),
                    permission,
                })
                .expect("token");
            TokenVerifier::with_api_key(KEY, SECRET)
                .verify(&token)
                .expect("verify")
                .video
        };
        let muted = grants(VoicePermission {
            mic: false,
            receive: true,
        });
        assert_eq!(muted.can_subscribe, Some(true));
        assert_eq!(muted.can_publish_sources, ["screen_share"]);
        let deaf = grants(VoicePermission {
            mic: false,
            receive: false,
        });
        assert_eq!(deaf.can_subscribe, Some(false));
    }

    #[test]
    fn publish_sources_drop_mic_and_share_audio() {
        let no_mic = VoicePermission {
            mic: false,
            receive: true,
        };
        assert_eq!(
            publish_sources(VoicePermission::FULL),
            ["microphone", "screen_share", "screen_share_audio"]
        );
        assert_eq!(publish_sources(no_mic), ["screen_share"]);
        assert_eq!(publish_source_ids(VoicePermission::FULL), [2, 3, 4]);
        assert_eq!(publish_source_ids(no_mic), [3]);
    }

    #[test]
    fn permission_from_sources_reads_mic() {
        let p = |mic, receive| VoicePermission { mic, receive };
        assert_eq!(
            permission_from_sources(true, &[2, 3, 4]),
            VoicePermission::FULL
        );
        assert_eq!(permission_from_sources(true, &[3]), p(false, true));
        assert_eq!(permission_from_sources(false, &[3]), p(false, false));
        assert_eq!(permission_from_sources(true, &[]), VoicePermission::FULL);
    }

    #[test]
    fn new_rejects_invalid_config() {
        assert!(LiveKitMedia::new(&cfg("")).is_err());
        let mut c = cfg(SECRET);
        c.token_ttl_secs = 0;
        assert!(LiveKitMedia::new(&c).is_err());
    }

    #[test]
    fn webhook_rejects_bad_signature() {
        let body = r#"{"event":"participant_joined"}"#;
        let m = media();
        assert!(
            m.verify_webhook(body, &sign("another-secret-0123456789abcdef", body))
                .is_err()
        );
        // valid signature, but over a different body
        assert!(m.verify_webhook(body, &sign(SECRET, "{}")).is_err());
        assert!(m.verify_webhook(body, "garbage").is_err());
    }

    fn event(kind: &str, track_source: Option<&str>) -> String {
        let track = track_source
            .map(|s| format!(r#","track":{{"sid":"TR_1","source":"{s}"}}"#))
            .unwrap_or_default();
        format!(
            r#"{{"event":"{kind}","room":{{"name":"voice-7"}},"participant":{{"sid":"PA_abc","identity":"42"}}{track}}}"#
        )
    }

    #[test]
    fn webhook_accepts_signed_body() {
        assert_eq!(
            verify(&event("participant_joined", None)).expect("ok"),
            WebhookEvent::ParticipantJoined {
                room: "voice-7".into(),
                identity: "42".into(),
                sid: "PA_abc".into()
            }
        );
    }

    #[test]
    fn webhook_event_mapping() {
        let left = WebhookEvent::ParticipantLeft {
            room: "voice-7".into(),
            identity: "42".into(),
            sid: "PA_abc".into(),
        };
        assert_eq!(verify(&event("participant_left", None)).expect("ok"), left);
        assert_eq!(
            verify(&event("participant_connection_aborted", None)).expect("ok"),
            left
        );
        let published = |screen_share| WebhookEvent::TrackPublished {
            room: "voice-7".into(),
            identity: "42".into(),
            sid: "PA_abc".into(),
            screen_share,
        };
        assert_eq!(
            verify(&event("track_published", Some("SCREEN_SHARE"))).expect("ok"),
            published(true)
        );
        assert_eq!(
            verify(&event("track_published", Some("SCREEN_SHARE_AUDIO"))).expect("ok"),
            published(false)
        );
        assert_eq!(
            verify(&event("track_published", Some("MICROPHONE"))).expect("ok"),
            published(false)
        );
        assert_eq!(
            verify(&event("track_unpublished", Some("SCREEN_SHARE"))).expect("ok"),
            WebhookEvent::TrackUnpublished {
                room: "voice-7".into(),
                identity: "42".into(),
                sid: "PA_abc".into(),
                screen_share: true
            }
        );
        assert_eq!(
            verify(r#"{"event":"room_finished","room":{"name":"voice-7"}}"#).expect("ok"),
            WebhookEvent::RoomFinished {
                room: "voice-7".into()
            }
        );
        assert_eq!(
            verify(&event("room_started", None)).expect("ok"),
            WebhookEvent::Other
        );
    }

    fn skewed(kind: &str, track: &str) -> String {
        format!(
            r#"{{"event":"{kind}","room":{{"name":"voice-7"}},"participant":{{"sid":"PA_abc","identity":"42","kind":"SOME_FUTURE_KIND"}}{track}}}"#
        )
    }

    #[test]
    fn webhook_with_unknown_enum_is_mapped_leniently() {
        let body = skewed("participant_joined", "");
        // The strict 0.8.2 parse really rejects it, after the signature check passed.
        let strict = media().receiver.receive(&body, &sign(SECRET, &body));
        assert!(matches!(strict, Err(WebhookError::InvalidData(_))));
        assert_eq!(
            verify(&body).expect("lenient"),
            WebhookEvent::ParticipantJoined {
                room: "voice-7".into(),
                identity: "42".into(),
                sid: "PA_abc".into()
            }
        );
        let body = skewed(
            "track_published",
            r#","track":{"sid":"TR_1","source":"SCREEN_SHARE"}"#,
        );
        assert_eq!(
            verify(&body).expect("lenient"),
            WebhookEvent::TrackPublished {
                room: "voice-7".into(),
                identity: "42".into(),
                sid: "PA_abc".into(),
                screen_share: true
            }
        );
        let body = skewed("track_published", r#","track":{"source":2}"#);
        assert!(matches!(
            verify(&body).expect("lenient"),
            WebhookEvent::TrackPublished {
                screen_share: false,
                ..
            }
        ));
    }

    #[test]
    fn webhook_unknown_enum_with_bad_signature_rejected() {
        let body = skewed("participant_joined", "");
        let bad = sign("another-secret-0123456789abcdef", &body);
        assert!(media().verify_webhook(&body, &bad).is_err());
    }
}
