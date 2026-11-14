mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use backend::media::VoicePermission;
use common::{PW, TestApp, create_voice, joined, participant_with, register_admin, webhook};
use serde_json::{Value, json};
use std::time::Duration;
use wsh::{ws_hello, ws_next, ws_try_next};

/// Admin invites and `name` registers; returns (token, user id).
async fn register_member(app: &TestApp, admin_token: &str, name: &str) -> (String, i64) {
    let invite: Value = app
        .client
        .post(app.url("/api/invites"))
        .bearer_auth(admin_token)
        .json(&json!({}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let code = invite["code"].as_str().unwrap().to_string();
    let (status, body) = app.register(name, PW, Some(&code)).await;
    assert_eq!(status, 201, "{body}");
    (
        body["token"].as_str().unwrap().to_string(),
        body["user"]["id"].as_i64().unwrap(),
    )
}

async fn moderate(app: &TestApp, token: &str, id: i64, body: Value) -> reqwest::Response {
    app.client
        .post(app.url(&format!("/api/users/{id}/voice-moderation")))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap()
}

async fn user_flags(app: &TestApp, token: &str, id: i64) -> (bool, bool) {
    let users: Value = app
        .client
        .get(app.url("/api/users"))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let u = users
        .as_array()
        .unwrap()
        .iter()
        .find(|u| u["id"] == id)
        .unwrap();
    (
        u["server_muted"].as_bool().unwrap(),
        u["server_deafened"].as_bool().unwrap(),
    )
}

#[tokio::test]
async fn member_cannot_moderate() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, _) = register_member(&app, &admin, "bob").await;
    let (_, carol) = register_member(&app, &admin, "carol").await;
    let res = moderate(&app, &bob_token, carol, json!({ "server_muted": true })).await;
    assert_eq!(res.status(), 403);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "forbidden" })
    );
}

#[tokio::test]
async fn empty_body_is_invalid() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let res = moderate(&app, &admin, bob, json!({})).await;
    assert_eq!(res.status(), 400);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "invalid_body" })
    );
}

#[tokio::test]
async fn unknown_or_disabled_user_is_not_found() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    sqlx::query("UPDATE users SET disabled_at = 1 WHERE id = ?")
        .bind(bob)
        .execute(&app.pool)
        .await
        .unwrap();
    for id in [bob, 9999] {
        let res = moderate(&app, &admin, id, json!({ "server_muted": true })).await;
        assert_eq!(res.status(), 404);
        assert_eq!(
            res.json::<Value>().await.unwrap(),
            json!({ "code": "not_found" })
        );
    }
}

#[tokio::test]
async fn mute_sets_flag_and_broadcasts() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let (mut ws, hello) = ws_hello(&app, &admin, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }));

    let res = moderate(&app, &admin, bob, json!({ "server_muted": true })).await;
    assert_eq!(res.status(), 204);
    assert_eq!(user_flags(&app, &admin, bob).await, (true, false));
    match ws_next(&mut ws).await {
        ServerMessage::UserUpdated { user } => {
            assert_eq!(user.id, bob);
            assert!(user.server_muted);
            assert!(!user.server_deafened);
        }
        other => panic!("expected user_updated, got {other:?}"),
    }
}

#[tokio::test]
async fn mute_is_idempotent_and_silent() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;

    let body = json!({ "server_muted": true });
    assert_eq!(
        moderate(&app, &admin, bob, body.clone()).await.status(),
        204
    );
    assert!(matches!(
        ws_next(&mut ws).await,
        ServerMessage::UserUpdated { .. }
    ));
    assert_eq!(moderate(&app, &admin, bob, body).await.status(), 204);
    assert!(
        ws_try_next(&mut ws, Duration::from_millis(300))
            .await
            .is_none()
    );
}

#[tokio::test]
async fn mute_updates_live_participant() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    webhook(&app, "valid", joined(&room, bob, "PA_b")).await;

    let res = moderate(&app, &admin, bob, json!({ "server_muted": true })).await;
    assert_eq!(res.status(), 204);
    assert_eq!(
        app.media.permission_updates(),
        vec![(
            room,
            bob.to_string(),
            VoicePermission {
                mic: false,
                receive: true
            }
        )]
    );
}

#[tokio::test]
async fn undeafen_keeps_server_mute() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{ch}"), bob, "PA_b")).await;

    let both = json!({ "server_muted": true, "server_deafened": true });
    assert_eq!(moderate(&app, &admin, bob, both).await.status(), 204);
    let undeafen = json!({ "server_deafened": false });
    assert_eq!(moderate(&app, &admin, bob, undeafen).await.status(), 204);
    assert_eq!(user_flags(&app, &admin, bob).await, (true, false));
    let last = app.media.permission_updates().pop().unwrap();
    assert_eq!(
        last.2,
        VoicePermission {
            mic: false,
            receive: true
        }
    );
}

#[tokio::test]
async fn failed_permission_update_still_succeeds() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{ch}"), bob, "PA_b")).await;
    app.media.set_fail_permission(true);

    let res = moderate(&app, &admin, bob, json!({ "server_muted": true })).await;
    assert_eq!(res.status(), 204);
    assert_eq!(user_flags(&app, &admin, bob).await, (true, false));
}

#[tokio::test]
async fn admin_can_moderate_self_and_other_admin() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    sqlx::query("UPDATE users SET is_admin = 1 WHERE id = ?")
        .bind(bob)
        .execute(&app.pool)
        .await
        .unwrap();
    for id in [admin_id, bob] {
        let res = moderate(&app, &admin, id, json!({ "server_muted": true })).await;
        assert_eq!(res.status(), 204);
    }
}

const MUTED: VoicePermission = VoicePermission {
    mic: false,
    receive: true,
};

#[tokio::test]
async fn mute_between_token_and_join_is_applied_on_join() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");

    let res = moderate(&app, &admin, bob, json!({ "server_muted": true })).await;
    assert_eq!(res.status(), 204);
    assert!(app.media.permission_updates().is_empty());

    webhook(&app, "valid", joined(&room, bob, "PA_b")).await;
    assert_eq!(
        app.media.permission_updates(),
        vec![(room, bob.to_string(), MUTED)]
    );
}

#[tokio::test]
async fn join_of_unblocked_user_sends_no_update() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{ch}"), bob, "PA_b")).await;
    assert!(app.media.permission_updates().is_empty());
}

#[tokio::test]
async fn reconcile_corrects_permission() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    sqlx::query("UPDATE users SET server_muted = 1 WHERE id = ?")
        .bind(bob)
        .execute(&app.pool)
        .await
        .unwrap();
    app.media.set_room(
        &room,
        vec![participant_with(bob, "PA_b", false, VoicePermission::FULL)],
    );

    app.reconcile().await.unwrap();
    assert_eq!(
        app.media.permission_updates(),
        vec![(room.clone(), bob.to_string(), MUTED)]
    );

    app.reconcile().await.unwrap();
    assert_eq!(app.media.permission_updates().len(), 1);
}

#[tokio::test]
async fn reconcile_restores_full_permission_when_flag_cleared() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    app.media
        .set_room(&room, vec![participant_with(bob, "PA_b", false, MUTED)]);

    app.reconcile().await.unwrap();
    assert_eq!(
        app.media.permission_updates(),
        vec![(room, bob.to_string(), VoicePermission::FULL)]
    );
}

async fn post_move(app: &TestApp, token: &str, id: i64, channel_id: i64) -> reqwest::Response {
    app.client
        .post(app.url(&format!("/api/users/{id}/voice-move")))
        .bearer_auth(token)
        .json(&json!({ "channel_id": channel_id }))
        .send()
        .await
        .unwrap()
}

async fn post_disconnect(app: &TestApp, token: &str, id: i64) -> reqwest::Response {
    app.client
        .post(app.url(&format!("/api/users/{id}/voice-disconnect")))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
}

async fn assert_code(res: reqwest::Response, status: u16, code: &str) {
    assert_eq!(res.status(), status);
    assert_eq!(res.json::<Value>().await.unwrap(), json!({ "code": code }));
}

#[tokio::test]
async fn move_validates() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    let text = common::create_channel(&app, &admin, "text", "geral").await;

    assert_code(
        post_move(&app, &admin, bob, text).await,
        400,
        "not_voice_channel",
    )
    .await;
    assert_code(post_move(&app, &admin, bob, 9999).await, 404, "not_found").await;
    assert_code(post_move(&app, &admin, 9999, b).await, 404, "not_found").await;
    assert_code(post_move(&app, &admin, bob, b).await, 409, "not_in_voice").await;

    webhook(&app, "valid", joined(&format!("voice-{a}"), bob, "PA_b")).await;
    assert_code(post_move(&app, &admin, bob, a).await, 409, "already_there").await;
}

#[tokio::test]
async fn move_sends_voice_move_only_to_the_person() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    let (carol_token, _) = register_member(&app, &admin, "carol").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{a}"), bob, "PA_b")).await;
    let (mut bob_ws, _) = ws_hello(&app, &bob_token, 1).await;
    let (mut carol_ws, _) = ws_hello(&app, &carol_token, 1).await;

    assert_eq!(post_move(&app, &admin, bob, b).await.status(), 202);
    match ws_next(&mut bob_ws).await {
        ServerMessage::VoiceMove { channel_id, .. } => assert_eq!(channel_id, b),
        other => panic!("expected voice_move, got {other:?}"),
    }
    assert!(
        ws_try_next(&mut carol_ws, Duration::from_millis(300))
            .await
            .is_none()
    );
}

#[tokio::test]
async fn move_fallback_removes_after_timeout() {
    let app = TestApp::spawn_with(|c| c.livekit.move_timeout_ms = 200).await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{a}"), bob, "PA_b")).await;

    assert_eq!(post_move(&app, &admin, bob, b).await.status(), 202);
    assert!(app.media.removed().is_empty());
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while app.media.removed().is_empty() && std::time::Instant::now() < deadline {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(
        app.media.removed(),
        vec![(format!("voice-{a}"), bob.to_string())]
    );
}

#[tokio::test]
async fn move_fallback_skips_when_arrived() {
    let app = TestApp::spawn_with(|c| c.livekit.move_timeout_ms = 200).await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{a}"), bob, "PA_b")).await;

    assert_eq!(post_move(&app, &admin, bob, b).await.status(), 202);
    webhook(&app, "valid", joined(&format!("voice-{b}"), bob, "PA_b2")).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(app.media.removed().is_empty());
}

#[tokio::test]
async fn disconnect_removes_from_every_room() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    let a = create_voice(&app, &admin).await;

    assert_code(
        post_disconnect(&app, &admin, bob).await,
        409,
        "not_in_voice",
    )
    .await;
    webhook(&app, "valid", joined(&format!("voice-{a}"), bob, "PA_b")).await;
    assert_eq!(post_disconnect(&app, &bob_token, bob).await.status(), 403);
    assert_eq!(post_disconnect(&app, &admin, bob).await.status(), 204);
    assert_eq!(
        app.media.removed(),
        vec![(format!("voice-{a}"), bob.to_string())]
    );
}

fn left(room: &str, user: i64, sid: &str) -> Value {
    json!({ "event": "participant_left", "room": room, "identity": user.to_string(), "sid": sid })
}

#[tokio::test]
async fn member_cannot_move() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, _) = register_member(&app, &admin, "bob").await;
    let (_, carol) = register_member(&app, &admin, "carol").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{a}"), carol, "PA_c")).await;
    assert_code(
        post_move(&app, &bob_token, carol, b).await,
        403,
        "forbidden",
    )
    .await;
}

#[tokio::test]
async fn move_fallback_spares_a_person_moved_back() {
    let app = TestApp::spawn_with(|c| c.livekit.move_timeout_ms = 300).await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    let (room_a, room_b) = (format!("voice-{a}"), format!("voice-{b}"));
    webhook(&app, "valid", joined(&room_a, bob, "PA_b1")).await;

    assert_eq!(post_move(&app, &admin, bob, b).await.status(), 202);
    // Bob obeys, then is back in A with a new session before the timeout.
    webhook(&app, "valid", joined(&room_b, bob, "PA_b2")).await;
    webhook(&app, "valid", left(&room_a, bob, "PA_b1")).await;
    webhook(&app, "valid", joined(&room_a, bob, "PA_b3")).await;
    webhook(&app, "valid", left(&room_b, bob, "PA_b2")).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(app.media.removed().is_empty(), "{:?}", app.media.removed());
}

#[tokio::test]
async fn move_fallback_spares_a_person_who_obeyed_a_later_move() {
    let app = TestApp::spawn_with(|c| c.livekit.move_timeout_ms = 300).await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let a = create_voice(&app, &admin).await;
    let b = create_voice(&app, &admin).await;
    let c = create_voice(&app, &admin).await;
    let (room_a, room_c) = (format!("voice-{a}"), format!("voice-{c}"));
    webhook(&app, "valid", joined(&room_a, bob, "PA_b1")).await;

    assert_eq!(post_move(&app, &admin, bob, b).await.status(), 202);
    assert_eq!(post_move(&app, &admin, bob, c).await.status(), 202);
    webhook(&app, "valid", joined(&room_c, bob, "PA_b2")).await;
    webhook(&app, "valid", left(&room_a, bob, "PA_b1")).await;
    tokio::time::sleep(Duration::from_millis(700)).await;
    assert!(app.media.removed().is_empty(), "{:?}", app.media.removed());
}

#[tokio::test]
async fn reconcile_does_not_undo_a_mute_made_during_its_fetch() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    webhook(&app, "valid", joined(&room, bob, "PA_b")).await;
    app.media.set_room(
        &room,
        vec![participant_with(bob, "PA_b", false, VoicePermission::FULL)],
    );
    let pause = app.media.pause_list_participants();

    let state = app.state.clone();
    let run = tokio::spawn(async move { backend::reconcile::run_once(&state).await });
    tokio::time::timeout(Duration::from_secs(5), pause.started.notified())
        .await
        .expect("list_participants never started");
    let res = moderate(&app, &admin, bob, json!({ "server_muted": true })).await;
    assert_eq!(res.status(), 204);
    pause.release();
    tokio::time::timeout(Duration::from_secs(5), run)
        .await
        .expect("run_once hung")
        .unwrap()
        .unwrap();

    let updates = app.media.permission_updates();
    assert_eq!(
        updates.last(),
        Some(&(room, bob.to_string(), MUTED)),
        "{updates:?}"
    );
    assert!(
        updates.iter().all(|u| u.2 != VoicePermission::FULL),
        "{updates:?}"
    );
}
