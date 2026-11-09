mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{PW, TestApp, register_admin};
use serde_json::{Value, json};
use wsh::ws_hello;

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
