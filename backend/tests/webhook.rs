mod common;

use std::time::Duration;

use backend::media::ParticipantInfo;
use common::TestApp;
use serde_json::{Value, json};
use tokio::time::timeout;

const PW: &str = "correct-horse-battery";
const WAIT: Duration = Duration::from_secs(5);

async fn register_admin(app: &TestApp) -> (String, i64) {
    let (status, body) = app.register("admin1", PW, None).await;
    assert_eq!(status, 201, "{body}");
    (
        body["token"].as_str().unwrap().to_string(),
        body["user"]["id"].as_i64().unwrap(),
    )
}

async fn create_voice(app: &TestApp, token: &str) -> i64 {
    let ch: Value = app
        .client
        .post(app.url("/api/channels"))
        .bearer_auth(token)
        .json(&json!({ "kind": "voice", "name": "Geral" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    ch["id"].as_i64().unwrap()
}

async fn webhook(app: &TestApp, auth: &str, body: Value) -> reqwest::Response {
    app.client
        .post(app.url("/livekit/webhook"))
        .header("authorization", auth)
        .body(body.to_string())
        .send()
        .await
        .unwrap()
}

fn joined(room: &str, user: i64, sid: &str) -> Value {
    json!({ "event": "participant_joined", "room": room, "identity": user.to_string(), "sid": sid })
}

fn participant(user: i64, sid: &str, sharing: bool) -> ParticipantInfo {
    ParticipantInfo {
        identity: user.to_string(),
        sid: sid.to_string(),
        screen_sharing: sharing,
    }
}

/// Flattened snapshot: (channel, user, sharing).
fn flat(app: &TestApp) -> Vec<(i64, i64, bool)> {
    app.presence_snapshot()
        .into_iter()
        .flat_map(|c| {
            c.participants
                .into_iter()
                .map(move |u| (c.channel_id, u.user_id, u.screen_sharing))
        })
        .collect()
}

#[tokio::test]
async fn bad_signature_401() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    let body = joined(&format!("voice-{ch}"), uid, "PA_a");
    let res = webhook(&app, "forged", body).await;
    assert_eq!(res.status(), 401);
    let json: Value = res.json().await.unwrap();
    assert_eq!(json["code"], "invalid_signature");
    assert!(flat(&app).is_empty());
}

#[tokio::test]
async fn joined_webhook_updates_snapshot() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    let res = webhook(&app, "valid", joined(&format!("voice-{ch}"), uid, "PA_a")).await;
    assert_eq!(res.status(), 200);
    assert_eq!(flat(&app), vec![(ch, uid, false)]);
    // The optional "Bearer " prefix is stripped.
    let res = webhook(
        &app,
        "Bearer valid",
        json!({ "event": "track_published", "room": format!("voice-{ch}"),
                "identity": uid.to_string(), "sid": "PA_a", "screen_share": true }),
    )
    .await;
    assert_eq!(res.status(), 200);
    assert_eq!(flat(&app), vec![(ch, uid, true)]);
}

#[tokio::test]
async fn reconcile_with_fake_rooms() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    app.media
        .set_room(&room, vec![participant(uid, "PA_a", true)]);
    app.reconcile().await.unwrap();
    assert_eq!(flat(&app), vec![(ch, uid, true)]);
    app.media.set_room(&room, vec![]);
    app.reconcile().await.unwrap();
    assert!(flat(&app).is_empty());
}

#[tokio::test]
async fn reconcile_keeps_state_on_list_error() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{ch}"), uid, "PA_a")).await;
    app.media.set_fail_list(true);
    app.reconcile().await.unwrap();
    assert_eq!(flat(&app), vec![(ch, uid, false)]);
}

#[tokio::test]
async fn reconcile_skips_channel_changed_during_fetch() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    app.media.set_room(&room, vec![]);
    let pause = app.media.pause_list_participants();

    let state = app.state.clone();
    let run = tokio::spawn(async move { backend::reconcile::run_once(&state).await });
    timeout(WAIT, pause.started.notified())
        .await
        .expect("list_participants never started");

    let res = webhook(&app, "valid", joined(&room, uid, "PA_a")).await;
    assert_eq!(res.status(), 200);
    pause.release();
    timeout(WAIT, run)
        .await
        .expect("run_once hung")
        .unwrap()
        .unwrap();
    assert_eq!(flat(&app), vec![(ch, uid, false)]);

    // Without the race, LiveKit (which lists nobody) is the truth.
    app.reconcile().await.unwrap();
    assert!(flat(&app).is_empty());
}

#[tokio::test]
async fn reconcile_deletes_orphan_rooms() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    app.media
        .set_room(&room, vec![participant(uid, "PA_a", false)]);
    app.media.set_room("voice-999", vec![]);
    app.media.set_room("other-room", vec![]);

    app.reconcile().await.unwrap();
    assert_eq!(app.media.deleted_rooms(), vec!["voice-999".to_string()]);
    assert_eq!(flat(&app), vec![(ch, uid, false)]);

    // A failing delete neither fails run_once nor blocks the other rooms.
    app.media.set_room("voice-998", vec![]);
    app.media.set_fail_delete(true);
    app.media
        .set_room(&room, vec![participant(uid, "PA_a", true)]);
    app.reconcile().await.unwrap();
    assert_eq!(flat(&app), vec![(ch, uid, true)]);
}

#[tokio::test]
async fn deleting_channel_clears_its_presence() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let ch = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{ch}"), uid, "PA_a")).await;
    assert_eq!(flat(&app), vec![(ch, uid, false)]);
    let res = app
        .client
        .delete(app.url(&format!("/api/channels/{ch}")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    assert!(flat(&app).is_empty());
}

#[tokio::test]
async fn missing_authorization_header_401() {
    let app = TestApp::spawn().await;
    let res = app
        .client
        .post(app.url("/livekit/webhook"))
        .body(joined("voice-1", 1, "PA_a").to_string())
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 401);
    let json: Value = res.json().await.unwrap();
    assert_eq!(json["code"], "invalid_signature");
}

// The hub is a no-op until Task 8; the VoiceLeft assertion for this case is added there.
#[tokio::test]
async fn reconcile_clears_presence_of_deleted_channel() {
    let app = TestApp::spawn().await;
    let (_admin, uid) = register_admin(&app).await;
    // No channel 42 exists in the DB.
    let res = webhook(&app, "valid", joined("voice-42", uid, "PA_a")).await;
    assert_eq!(res.status(), 200);
    assert_eq!(flat(&app), vec![(42, uid, false)]);
    app.reconcile().await.unwrap();
    assert!(flat(&app).is_empty());
}

#[tokio::test]
async fn reconcile_skips_deleted_channel_changed_during_fetch() {
    let app = TestApp::spawn().await;
    let (admin, uid) = register_admin(&app).await;
    let real = create_voice(&app, &admin).await;
    app.media.set_room(&format!("voice-{real}"), vec![]);
    webhook(&app, "valid", joined("voice-42", uid, "PA_a")).await;
    let pause = app.media.pause_list_participants();

    let state = app.state.clone();
    let run = tokio::spawn(async move { backend::reconcile::run_once(&state).await });
    timeout(WAIT, pause.started.notified())
        .await
        .expect("list_participants never started");

    // Bumps the ghost channel's generation while the fetch is in flight.
    let res = webhook(&app, "valid", joined("voice-42", uid + 1, "PA_b")).await;
    assert_eq!(res.status(), 200);
    pause.release();
    timeout(WAIT, run)
        .await
        .expect("run_once hung")
        .unwrap()
        .unwrap();
    assert_eq!(flat(&app), vec![(42, uid, false), (42, uid + 1, false)]);

    app.reconcile().await.unwrap();
    assert!(flat(&app).is_empty());
}
