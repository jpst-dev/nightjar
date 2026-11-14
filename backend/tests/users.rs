mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{PW, TestApp, create_voice, joined, participant, register_admin, webhook};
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

async fn disable(app: &TestApp, id: i64) {
    sqlx::query("UPDATE users SET disabled_at = 1 WHERE id = ?")
        .bind(id)
        .execute(&app.pool)
        .await
        .unwrap();
}

#[tokio::test]
async fn disabled_user_cannot_log_in() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    disable(&app, bob).await;

    let (status, body) = app.login("bob", PW).await;
    assert_eq!(status, 403);
    assert_eq!(body, json!({ "code": "account_disabled" }));

    let (status, body) = app.login("bob", "wrong-password").await;
    assert_eq!(status, 401);
    assert_eq!(body, json!({ "code": "invalid_credentials" }));
}

#[tokio::test]
async fn disabled_user_session_is_rejected() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    assert_eq!(app.get_authed("/api/me", &bob_token).await.status(), 200);
    disable(&app, bob).await;
    assert_eq!(app.get_authed("/api/me", &bob_token).await.status(), 401);
}

#[tokio::test]
async fn users_list_includes_disabled_flag() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    disable(&app, bob).await;

    let users: Vec<Value> = app
        .get_authed("/api/users", &admin)
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(users.len(), 2);
    let flag = |id: i64| users.iter().find(|u| u["id"] == id).unwrap()["disabled"].clone();
    assert_eq!(flag(admin_id), json!(false));
    assert_eq!(flag(bob), json!(true));
}

#[tokio::test]
async fn hello_ok_users_carry_disabled_flag() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    disable(&app, bob).await;

    let (_ws, hello) = ws_hello(&app, &admin, 1).await;
    let ServerMessage::HelloOk { users, .. } = hello else {
        panic!("expected hello_ok, got {hello:?}");
    };
    let flags: Vec<(i64, bool)> = users.iter().map(|u| (u.id, u.disabled)).collect();
    assert_eq!(flags, vec![(admin_id, false), (bob, true)]);
}

async fn post_user(app: &TestApp, token: &str, id: i64, action: &str) -> reqwest::Response {
    app.client
        .post(app.url(&format!("/api/users/{id}/{action}")))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
}

/// Admin connects a websocket and consumes hello_ok.
async fn admin_ws(app: &TestApp, admin: &str) -> wsh::WsStream {
    let (ws, hello) = ws_hello(app, admin, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }), "{hello:?}");
    ws
}

#[tokio::test]
async fn admin_disables_member() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let mut ws = admin_ws(&app, &admin).await;

    let res = post_user(&app, &admin, bob, "disable").await;
    assert_eq!(res.status(), 204);

    let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE user_id = ?")
        .bind(bob)
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(sessions, 0);
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{ch}/voice-token")))
        .bearer_auth(&bob_token)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 401);
    match ws_next(&mut ws).await {
        ServerMessage::UserDisabled { user_id } => assert_eq!(user_id, bob),
        other => panic!("expected user_disabled, got {other:?}"),
    }
}

#[tokio::test]
async fn user_disabled_event_wire_format() {
    let v = serde_json::to_value(ServerMessage::UserDisabled { user_id: 7 }).unwrap();
    assert_eq!(v, json!({ "type": "user_disabled", "user_id": 7 }));
}

#[tokio::test]
async fn disable_kicks_from_livekit() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let (_, carol) = register_member(&app, &admin, "carol").await;
    let ch = create_voice(&app, &admin).await;
    let res = webhook(&app, "valid", joined(&format!("voice-{ch}"), bob, "PA_b")).await;
    assert_eq!(res.status(), 200);

    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    assert_eq!(
        app.media.removed(),
        vec![(format!("voice-{ch}"), bob.to_string())]
    );

    // A member in no channel: no LiveKit call.
    assert_eq!(
        post_user(&app, &admin, carol, "disable").await.status(),
        204
    );
    assert_eq!(app.media.removed().len(), 1);
}

#[tokio::test]
async fn admin_cannot_be_disabled() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let res = post_user(&app, &admin, admin_id, "disable").await;
    assert_eq!(res.status(), 409);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "cannot_disable_admin" })
    );

    sqlx::query("INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('adm2', 'x', 1, 0)")
        .execute(&app.pool)
        .await
        .unwrap();
    let other: i64 = sqlx::query_scalar("SELECT id FROM users WHERE username = 'adm2'")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    let res = post_user(&app, &admin, other, "disable").await;
    assert_eq!(res.status(), 409);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "cannot_disable_admin" })
    );
}

#[tokio::test]
async fn member_cannot_disable() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    for (id, action) in [(admin_id, "disable"), (bob, "disable"), (bob, "enable")] {
        let res = post_user(&app, &bob_token, id, action).await;
        assert_eq!(res.status(), 403);
        assert_eq!(
            res.json::<Value>().await.unwrap(),
            json!({ "code": "forbidden" })
        );
    }
}

#[tokio::test]
async fn unknown_user_is_404() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    for action in ["disable", "enable"] {
        let res = post_user(&app, &admin, 999, action).await;
        assert_eq!(res.status(), 404);
        assert_eq!(
            res.json::<Value>().await.unwrap(),
            json!({ "code": "not_found" })
        );
    }
}

#[tokio::test]
async fn disable_twice_is_idempotent() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    webhook(&app, "valid", joined(&format!("voice-{ch}"), bob, "PA_b")).await;
    let mut ws = admin_ws(&app, &admin).await;

    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    assert!(matches!(
        ws_next(&mut ws).await,
        ServerMessage::UserDisabled { .. }
    ));
    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    assert!(
        ws_try_next(&mut ws, Duration::from_millis(300))
            .await
            .is_none()
    );
    assert_eq!(app.media.removed().len(), 1);
}

#[tokio::test]
async fn enable_broadcasts_user_joined() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    let mut ws = admin_ws(&app, &admin).await;

    assert_eq!(post_user(&app, &admin, bob, "enable").await.status(), 204);
    match ws_next(&mut ws).await {
        ServerMessage::UserJoined { user } => {
            assert_eq!(
                (user.id, user.username.as_str(), user.disabled),
                (bob, "bob", false)
            );
        }
        other => panic!("expected user_joined, got {other:?}"),
    }
    let (status, _) = app.login("bob", PW).await;
    assert_eq!(status, 200);

    // Enabling an enabled user: 204, no event.
    assert_eq!(post_user(&app, &admin, bob, "enable").await.status(), 204);
    assert!(
        ws_try_next(&mut ws, Duration::from_millis(300))
            .await
            .is_none()
    );
}

#[tokio::test]
async fn disabled_user_ws_is_closed_4001() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    let (mut bob_ws, hello) = ws_hello(&app, &bob_token, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }));
    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    assert_eq!(wsh::ws_expect_close(&mut bob_ws).await, 4001);
}

#[tokio::test]
async fn failed_kick_is_retried_by_reconcile() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    app.media
        .set_room(&room, vec![participant(bob, "PA_b", false)]);
    app.reconcile().await.unwrap();

    app.media.set_fail_remove(true);
    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    assert!(app.media.removed().is_empty());

    app.media.set_fail_remove(false);
    app.reconcile().await.unwrap();
    assert_eq!(app.media.removed(), vec![(room, bob.to_string())]);
}

#[tokio::test]
async fn reconcile_kicks_disabled_participant_that_joined_late() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    let (_, carol) = register_member(&app, &admin, "carol").await;
    let ch = create_voice(&app, &admin).await;
    let room = format!("voice-{ch}");
    assert_eq!(post_user(&app, &admin, bob, "disable").await.status(), 204);
    assert!(app.media.removed().is_empty());

    app.media.set_room(
        &room,
        vec![
            participant(admin_id, "PA_a", false),
            participant(bob, "PA_b", false),
            participant(carol, "PA_c", false),
        ],
    );
    app.reconcile().await.unwrap();
    assert_eq!(app.media.removed(), vec![(room, bob.to_string())]);
}

async fn change_password(
    app: &TestApp,
    token: &str,
    current: &str,
    new: &str,
) -> (reqwest::StatusCode, Value) {
    let res = app
        .client
        .post(app.url("/api/me/password"))
        .bearer_auth(token)
        .json(&json!({ "current_password": current, "new_password": new }))
        .send()
        .await
        .unwrap();
    (res.status(), res.json().await.unwrap_or_default())
}

#[tokio::test]
async fn change_password_keeps_current_session_only() {
    let app = TestApp::spawn().await;
    let (a, _) = register_admin(&app).await;
    let (status, body) = app.login("admin1", PW).await;
    assert_eq!(status, 200, "{body}");
    let b = body["token"].as_str().unwrap().to_string();

    let (status, _) = change_password(&app, &a, PW, "brand-new-password").await;
    assert_eq!(status, 204);

    assert_eq!(app.get_authed("/api/me", &a).await.status(), 200);
    assert_eq!(app.get_authed("/api/me", &b).await.status(), 401);
    assert_eq!(app.login("admin1", "brand-new-password").await.0, 200);
    assert_eq!(app.login("admin1", PW).await.0, 401);
}

#[tokio::test]
async fn change_password_wrong_current_is_401() {
    let app = TestApp::spawn().await;
    let (a, _) = register_admin(&app).await;
    let (status, body) = change_password(&app, &a, "not-the-password", "brand-new-password").await;
    assert_eq!(status, 401);
    assert_eq!(body, json!({ "code": "invalid_credentials" }));
    assert_eq!(app.login("admin1", PW).await.0, 200);
}

#[tokio::test]
async fn change_password_short_new_is_400() {
    let app = TestApp::spawn().await;
    let (a, _) = register_admin(&app).await;
    let (status, body) = change_password(&app, &a, PW, "short").await;
    assert_eq!(status, 400);
    assert_eq!(body, json!({ "code": "invalid_password" }));
    assert_eq!(app.login("admin1", PW).await.0, 200);
}

async fn hash_of(app: &TestApp, id: i64) -> String {
    sqlx::query_scalar("SELECT password_hash FROM users WHERE id = ?")
        .bind(id)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn reset_password_replaces_hash_and_deletes_sessions() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    let session_count = |user: i64| {
        let pool = app.pool.clone();
        async move {
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM sessions WHERE user_id = ?")
                .bind(user)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    assert!(
        session_count(bob).await > 0,
        "bob has a session before the reset"
    );
    assert_eq!(app.get_authed("/api/me", &bob_token).await.status(), 200);

    let temp = backend::users::reset_password(&app.pool, "bob")
        .await
        .unwrap();
    assert_eq!(temp.len(), 16);
    assert!(temp.chars().all(|c| c.is_ascii_alphanumeric()), "{temp}");

    assert_eq!(session_count(bob).await, 0);
    assert_eq!(app.get_authed("/api/me", &bob_token).await.status(), 401);
    // Another user's session survives.
    assert_eq!(app.get_authed("/api/me", &admin).await.status(), 200);
    let (status, _) = app.login("bob", PW).await;
    assert_eq!(status, 401);
    let (status, body) = app.login("bob", &temp).await;
    assert_eq!(status, 200, "{body}");
}

#[tokio::test]
async fn reset_password_unknown_user_errors() {
    let app = TestApp::spawn().await;
    let err = backend::users::reset_password(&app.pool, "nobody")
        .await
        .unwrap_err();
    assert_eq!(err.to_string(), "user not found");
}

#[tokio::test]
async fn reset_password_works_for_disabled_user() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, bob) = register_member(&app, &admin, "bob").await;
    disable(&app, bob).await;
    let before = hash_of(&app, bob).await;

    let temp = backend::users::reset_password(&app.pool, "bob")
        .await
        .unwrap();
    assert_eq!(temp.len(), 16);
    assert_ne!(hash_of(&app, bob).await, before);
    let disabled_at: Option<i64> = sqlx::query_scalar("SELECT disabled_at FROM users WHERE id = ?")
        .bind(bob)
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert!(disabled_at.is_some());
}

#[tokio::test]
async fn new_user_has_no_moderation_flags() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, _) = register_member(&app, &admin, "bob").await;

    let me: Value = app
        .get_authed("/api/me", &bob_token)
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(me["server_muted"], json!(false));
    assert_eq!(me["server_deafened"], json!(false));

    let users: Vec<Value> = app
        .get_authed("/api/users", &admin)
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(users.len(), 2);
    for u in &users {
        assert_eq!(u["server_muted"], json!(false), "{u}");
        assert_eq!(u["server_deafened"], json!(false), "{u}");
    }
}

async fn sessions_of(app: &TestApp, id: i64) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE user_id = ?")
        .bind(id)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn admin_resets_member_password() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    assert!(sessions_of(&app, bob).await > 0);

    let res = post_user(&app, &admin, bob, "reset-password").await;
    assert_eq!(res.status(), 200);
    assert_eq!(
        res.headers()
            .get("cache-control")
            .unwrap()
            .to_str()
            .unwrap(),
        "no-store"
    );
    let body: Value = res.json().await.unwrap();
    let temp = body["temporary_password"].as_str().unwrap().to_string();
    assert_eq!(body.as_object().unwrap().len(), 1, "{body}");
    assert_eq!(temp.len(), 16);
    assert!(temp.chars().all(|c| c.is_ascii_alphanumeric()), "{temp}");

    assert_eq!(sessions_of(&app, bob).await, 0);
    assert_eq!(app.get_authed("/api/me", &bob_token).await.status(), 401);
    // The admin's own session survives.
    assert_eq!(app.get_authed("/api/me", &admin).await.status(), 200);
    let (status, _) = app.login("bob", PW).await;
    assert_eq!(status, 401);
    let (status, body) = app.login("bob", &temp).await;
    assert_eq!(status, 200, "{body}");
}

#[tokio::test]
async fn reset_password_route_refusals() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (bob_token, bob) = register_member(&app, &admin, "bob").await;
    let (_, cid) = register_member(&app, &admin, "cid").await;
    disable(&app, cid).await;
    let hashes = [
        hash_of(&app, admin_id).await,
        hash_of(&app, bob).await,
        hash_of(&app, cid).await,
    ];

    // A member is not an admin.
    let res = post_user(&app, &bob_token, admin_id, "reset-password").await;
    assert_eq!(res.status(), 403);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "forbidden" })
    );
    // No session.
    let res = app
        .client
        .post(app.url(&format!("/api/users/{bob}/reset-password")))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 401);
    // Unknown and non-numeric ids.
    for path in [
        "/api/users/9999/reset-password",
        "/api/users/abc/reset-password",
    ] {
        let res = app
            .client
            .post(app.url(path))
            .bearer_auth(&admin)
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 404, "{path}");
        assert_eq!(
            res.json::<Value>().await.unwrap(),
            json!({ "code": "not_found" })
        );
    }
    // An admin (here: myself) is never reset from the app.
    let res = post_user(&app, &admin, admin_id, "reset-password").await;
    assert_eq!(res.status(), 409);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "cannot_reset_admin" })
    );
    // A disabled person: reactivate first.
    let res = post_user(&app, &admin, cid, "reset-password").await;
    assert_eq!(res.status(), 409);
    assert_eq!(
        res.json::<Value>().await.unwrap(),
        json!({ "code": "user_disabled" })
    );

    assert_eq!(
        [
            hash_of(&app, admin_id).await,
            hash_of(&app, bob).await,
            hash_of(&app, cid).await,
        ],
        hashes
    );
    assert_eq!(app.get_authed("/api/me", &admin).await.status(), 200);
    assert_eq!(app.get_authed("/api/me", &bob_token).await.status(), 200);
}
