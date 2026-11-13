mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{PW, TestApp, WAIT, register_admin};
use serde_json::{Value, json};
use wsh::{ws_hello, ws_try_next};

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

async fn patch_profile(app: &TestApp, token: &str, body: Value) -> reqwest::Response {
    app.client
        .patch(app.url("/api/me/profile"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap()
}

async fn me(app: &TestApp, token: &str) -> Value {
    app.get_authed("/api/me", token).await.json().await.unwrap()
}

async fn listed(app: &TestApp, token: &str, id: i64) -> Value {
    let users: Vec<Value> = app
        .get_authed("/api/users", token)
        .await
        .json()
        .await
        .unwrap();
    users.into_iter().find(|u| u["id"] == id).unwrap()
}

/// Skips other events until a `UserUpdated`.
async fn next_user_updated(ws: &mut wsh::WsStream) -> backend::api::User {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next(ws, left).await {
            Some(ServerMessage::UserUpdated { user }) => return user,
            Some(_) => continue,
            None => panic!("no user_updated within the timeout"),
        }
    }
}

#[tokio::test]
async fn patch_profile_sets_and_clears_display_name() {
    let app = TestApp::spawn().await;
    let (token, id) = register_admin(&app).await;

    let res = patch_profile(&app, &token, json!({ "display_name": "  João  " })).await;
    assert_eq!(res.status(), 204);
    assert_eq!(me(&app, &token).await["display_name"], "João");
    assert_eq!(listed(&app, &token, id).await["display_name"], "João");

    let res = patch_profile(&app, &token, json!({ "display_name": null })).await;
    assert_eq!(res.status(), 204);
    assert_eq!(me(&app, &token).await["display_name"], Value::Null);
    assert_eq!(listed(&app, &token, id).await["display_name"], Value::Null);
}

#[tokio::test]
async fn patch_profile_refuses_bad_names() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    for name in ["\u{200B}".to_string(), "x".repeat(33)] {
        let res = patch_profile(&app, &token, json!({ "display_name": name })).await;
        assert_eq!(res.status(), 400);
        let body: Value = res.json().await.unwrap();
        assert_eq!(body["code"], "invalid_display_name");
    }
}

#[tokio::test]
async fn patch_profile_broadcasts_user_updated() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (member, member_id) = register_member(&app, &admin, "bia").await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;

    let res = patch_profile(&app, &member, json!({ "display_name": "Bia" })).await;
    assert_eq!(res.status(), 204);
    let user = next_user_updated(&mut ws).await;
    assert_eq!(user.id, member_id);
    assert_eq!(user.username, "bia");
    assert_eq!(user.display_name.as_deref(), Some("Bia"));
    assert_eq!(user.avatar, None);
}

#[tokio::test]
async fn admin_removes_display_name() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (member, member_id) = register_member(&app, &admin, "bia").await;
    patch_profile(&app, &member, json!({ "display_name": "Bia" })).await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;

    let url = app.url(&format!("/api/users/{member_id}/display-name"));
    let res = app
        .client
        .delete(&url)
        .bearer_auth(&member)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 403);
    assert_eq!(listed(&app, &admin, member_id).await["display_name"], "Bia");

    let res = app
        .client
        .delete(&url)
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    let user = next_user_updated(&mut ws).await;
    assert_eq!((user.id, user.display_name), (member_id, None));
    assert_eq!(
        listed(&app, &admin, member_id).await["display_name"],
        Value::Null
    );

    let res = app
        .client
        .delete(app.url("/api/users/9999/display-name"))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 404);
}

#[tokio::test]
async fn hello_ok_users_carry_profile_fields() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    patch_profile(&app, &admin, json!({ "display_name": "Chefe" })).await;
    let (_ws, hello) = ws_hello(&app, &admin, 1).await;
    let ServerMessage::HelloOk { users, .. } = hello else {
        panic!("expected hello_ok, got {hello:?}");
    };
    let me = users.iter().find(|u| u.id == admin_id).unwrap();
    assert_eq!(me.display_name.as_deref(), Some("Chefe"));
    assert_eq!(me.avatar, None);
}

/// A WebP (VP8X) of 256 x 256, padded to `len` bytes.
fn webp_256(len: usize) -> Vec<u8> {
    let mut payload = vec![0u8; 4];
    payload.extend_from_slice(&255u32.to_le_bytes()[..3]);
    payload.extend_from_slice(&255u32.to_le_bytes()[..3]);
    payload.resize(len.saturating_sub(20), 7);
    let mut v = b"RIFF".to_vec();
    v.extend_from_slice(&(len as u32 - 8).to_le_bytes());
    v.extend_from_slice(b"WEBP");
    v.extend_from_slice(b"VP8X");
    v.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    v.extend_from_slice(&payload);
    v
}

async fn patch_server(app: &TestApp, token: &str, body: Value) -> reqwest::Response {
    app.client
        .patch(app.url("/api/server"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap()
}

async fn put_icon(app: &TestApp, token: &str, body: Vec<u8>) -> reqwest::Response {
    app.client
        .put(app.url("/api/server/icon"))
        .bearer_auth(token)
        .header("content-type", "application/octet-stream")
        .body(body)
        .send()
        .await
        .unwrap()
}

async fn delete_icon(app: &TestApp, token: &str) -> reqwest::Response {
    app.client
        .delete(app.url("/api/server/icon"))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
}

/// Skips other events until a `ServerUpdated`.
async fn next_server_updated(ws: &mut wsh::WsStream) -> backend::api::ServerIdentity {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next(ws, left).await {
            Some(ServerMessage::ServerUpdated { server }) => return server,
            Some(_) => continue,
            None => panic!("no server_updated within the timeout"),
        }
    }
}

async fn hello_server(app: &TestApp, token: &str) -> backend::api::ServerIdentity {
    let (_ws, hello) = ws_hello(app, token, 1).await;
    let ServerMessage::HelloOk { server, .. } = hello else {
        panic!("expected hello_ok, got {hello:?}");
    };
    server
}

fn files(app: &TestApp) -> Vec<String> {
    std::fs::read_dir(&app.state.config.uploads.dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect()
}

#[tokio::test]
async fn server_name_set_and_cleared_by_admin() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;

    let res = patch_server(&app, &admin, json!({ "name": "  Pátio  " })).await;
    assert_eq!(res.status(), 204);
    let server = next_server_updated(&mut ws).await;
    assert_eq!(server.name.as_deref(), Some("Pátio"));
    assert_eq!(
        hello_server(&app, &admin).await.name.as_deref(),
        Some("Pátio")
    );

    let res = patch_server(&app, &admin, json!({ "name": null })).await;
    assert_eq!(res.status(), 204);
    assert_eq!(next_server_updated(&mut ws).await.name, None);
    assert_eq!(hello_server(&app, &admin).await.name, None);
}

#[tokio::test]
async fn server_name_rules() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    for name in ["\u{202E}x".to_string(), "x".repeat(33)] {
        let res = patch_server(&app, &admin, json!({ "name": name })).await;
        assert_eq!(res.status(), 400);
        let body: Value = res.json().await.unwrap();
        assert_eq!(body["code"], "invalid_server_name");
    }
}

#[tokio::test]
async fn server_icon_put_and_delete() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;

    let res = put_icon(&app, &admin, webp_256(3000)).await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    let first = body["icon"].as_str().unwrap().to_string();
    assert_eq!(
        next_server_updated(&mut ws).await.icon.as_deref(),
        Some(first.as_str())
    );
    assert_eq!(files(&app), vec![first.clone()]);

    let res = put_icon(&app, &admin, webp_256(4000)).await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    let second = body["icon"].as_str().unwrap().to_string();
    assert_ne!(first, second);
    next_server_updated(&mut ws).await;
    assert_eq!(files(&app), vec![second.clone()]);
    assert_eq!(
        hello_server(&app, &admin).await.icon.as_deref(),
        Some(second.as_str())
    );

    assert_eq!(delete_icon(&app, &admin).await.status(), 204);
    assert_eq!(next_server_updated(&mut ws).await.icon, None);
    assert!(files(&app).is_empty());
    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM profile_images")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(rows, 0);
    // Idempotent.
    assert_eq!(delete_icon(&app, &admin).await.status(), 204);
}

#[tokio::test]
async fn server_routes_need_admin() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (member, _) = register_member(&app, &admin, "bia").await;
    assert_eq!(
        patch_server(&app, &member, json!({ "name": "x" }))
            .await
            .status(),
        403
    );
    assert_eq!(put_icon(&app, &member, webp_256(3000)).await.status(), 403);
    assert_eq!(delete_icon(&app, &member).await.status(), 403);
    assert!(files(&app).is_empty());
}
