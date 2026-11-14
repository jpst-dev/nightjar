//! Every websocket connection re-checks its session (every 20 s): a password change,
//! `--reset-password` and logout close the affected connections with 4001.

mod common;
#[path = "common/ws.rs"]
mod wsh;

use std::time::Duration;

use backend::api::{API_VERSION_MAX, ServerMessage};
use common::{PW, TestApp, create_voice, register_admin};
use serde_json::{Value, json};
use tokio::time::Instant;
use wsh::{WsStream, ws_expect_close_within, ws_hello, ws_next};

/// The real check interval is 20 s; a little slack on top.
const CHECK_WAIT: Duration = Duration::from_secs(25);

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

/// Logs `name` in with `PW`; returns the token.
async fn login_token(app: &TestApp, name: &str) -> String {
    let (status, body) = app.login(name, PW).await;
    assert_eq!(status, 200, "{body}");
    body["token"].as_str().unwrap().to_string()
}

/// A connected, authenticated socket for `token`.
async fn connected(app: &TestApp, token: &str) -> WsStream {
    let (ws, reply) = ws_hello(app, token, API_VERSION_MAX).await;
    assert!(
        matches!(reply, ServerMessage::HelloOk { .. }),
        "expected hello_ok, got {reply:?}"
    );
    ws
}

#[tokio::test]
async fn ws_hello_renews_an_old_session() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;
    let hash = backend::auth::session::hash_token(&token);
    sqlx::query("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
        .bind(now + 10 * 86400)
        .bind(&hash)
        .execute(&app.pool)
        .await
        .unwrap();
    let _ws = connected(&app, &token).await;
    // Renewal runs in a background task: poll briefly.
    let mut renewed = false;
    for _ in 0..100 {
        let expires_at: i64 =
            sqlx::query_scalar("SELECT expires_at FROM sessions WHERE token_hash = ?")
                .bind(&hash)
                .fetch_one(&app.pool)
                .await
                .unwrap();
        if expires_at >= now + 180 * 86400 - 60 {
            renewed = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert!(renewed);
}

#[tokio::test]
async fn password_change_closes_other_sockets_keeps_current() {
    let app = TestApp::spawn().await;
    register_admin(&app).await;
    let a = login_token(&app, "admin1").await;
    let b = login_token(&app, "admin1").await;
    let mut ws_a = connected(&app, &a).await;
    let mut ws_b = connected(&app, &b).await;

    let res = app
        .client
        .post(app.url("/api/me/password"))
        .bearer_auth(&a)
        .json(&json!({ "current_password": PW, "new_password": "brand-new-password" }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    let changed_at = Instant::now();

    assert_eq!(ws_expect_close_within(&mut ws_b, CHECK_WAIT).await, 4001);

    // By now every connection has had a periodic check since the change.
    tokio::time::sleep_until(changed_at + Duration::from_secs(22)).await;
    let channel_id = create_voice(&app, &a).await;
    match ws_next(&mut ws_a).await {
        ServerMessage::ChannelCreated { channel } => assert_eq!(channel.id, channel_id),
        other => panic!("expected channel_created, got {other:?}"),
    }
}

#[tokio::test]
async fn reset_password_closes_all_sockets() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_register, _) = register_member(&app, &admin, "bob").await;
    let bob_login = login_token(&app, "bob").await;
    let mut ws_1 = connected(&app, &bob_register).await;
    let mut ws_2 = connected(&app, &bob_login).await;

    // The CLI's code path: it never reaches the running server's hub.
    backend::users::reset_password(&app.pool, "bob")
        .await
        .unwrap();

    let (close_1, close_2) = tokio::join!(
        ws_expect_close_within(&mut ws_1, CHECK_WAIT),
        ws_expect_close_within(&mut ws_2, CHECK_WAIT),
    );
    assert_eq!(close_1, 4001);
    assert_eq!(close_2, 4001);
}

#[tokio::test]
async fn admin_reset_route_closes_all_sockets() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_register, bob) = register_member(&app, &admin, "bob").await;
    let bob_login = login_token(&app, "bob").await;
    let mut ws_1 = connected(&app, &bob_register).await;
    let mut ws_2 = connected(&app, &bob_login).await;

    let res = app
        .client
        .post(app.url(&format!("/api/users/{bob}/reset-password")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 200);

    let (close_1, close_2) = tokio::join!(
        ws_expect_close_within(&mut ws_1, CHECK_WAIT),
        ws_expect_close_within(&mut ws_2, CHECK_WAIT),
    );
    assert_eq!(close_1, 4001);
    assert_eq!(close_2, 4001);
}

#[tokio::test]
async fn logout_closes_that_socket() {
    let app = TestApp::spawn().await;
    let (a, _) = register_admin(&app).await;
    let mut ws_a = connected(&app, &a).await;

    let res = app
        .client
        .post(app.url("/api/auth/logout"))
        .bearer_auth(&a)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);

    assert_eq!(ws_expect_close_within(&mut ws_a, CHECK_WAIT).await, 4001);
}
