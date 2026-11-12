mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{PW, TestApp, create_channel, register_admin};
use serde_json::{Value, json};
use wsh::{ws_hello, ws_next};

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

async fn post_msg(
    app: &TestApp,
    token: &str,
    channel: i64,
    client_id: &str,
    body: &str,
) -> (u16, Value) {
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/messages")))
        .bearer_auth(token)
        .json(&json!({ "client_id": client_id, "body": body }))
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

async fn patch_msg(app: &TestApp, token: &str, id: i64, body: &str) -> (u16, Value) {
    let res = app
        .client
        .patch(app.url(&format!("/api/messages/{id}")))
        .bearer_auth(token)
        .json(&json!({ "body": body }))
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

async fn history(app: &TestApp, token: &str, channel: i64) -> Value {
    let res = app
        .get_authed(&format!("/api/channels/{channel}/messages"), token)
        .await;
    res.json().await.unwrap()
}

async fn connected(app: &TestApp, token: &str) -> wsh::WsStream {
    let (ws, hello) = ws_hello(app, token, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }), "{hello:?}");
    ws
}

async fn mention_rows(app: &TestApp) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM message_mentions")
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn send_stores_mentions() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, member_id) = register_member(&app, &admin, "member").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws = connected(&app, &admin).await;

    let (status, body) = post_msg(&app, &admin, room, "c-1", "oi @member @todos").await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["mentions"], json!([member_id]));
    assert_eq!(body["mentions_everyone"], json!(true));

    let page = history(&app, &admin, room).await;
    assert_eq!(page["messages"][0]["mentions"], json!([member_id]));
    assert_eq!(page["messages"][0]["mentions_everyone"], json!(true));

    match ws_next(&mut ws).await {
        ServerMessage::MessageCreated { message } => {
            assert_eq!(serde_json::to_value(&message).unwrap(), body);
        }
        other => panic!("expected message_created, got {other:?}"),
    }
}

#[tokio::test]
async fn disabled_user_is_not_mentioned() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, member_id) = register_member(&app, &admin, "member").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    sqlx::query("UPDATE users SET disabled_at = 1 WHERE id = ?")
        .bind(member_id)
        .execute(&app.pool)
        .await
        .unwrap();

    let (status, body) = post_msg(&app, &admin, room, "c-1", "@member oi").await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["mentions"], json!([]));
    assert_eq!(body["mentions_everyone"], json!(false));
    assert_eq!(mention_rows(&app).await, 0);
}

#[tokio::test]
async fn edit_replaces_mentions() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (_, member_id) = register_member(&app, &admin, "member").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let (_, sent) = post_msg(&app, &admin, room, "c-1", "@member @todos").await;
    assert_eq!(sent["mentions"], json!([member_id]));
    let id = sent["id"].as_i64().unwrap();
    let mut ws = connected(&app, &admin).await;

    let (status, body) = patch_msg(&app, &admin, id, "agora @admin1").await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(body["mentions"], json!([admin_id]));
    assert_eq!(body["mentions_everyone"], json!(false));
    match ws_next(&mut ws).await {
        ServerMessage::MessageUpdated { message } => {
            assert_eq!(serde_json::to_value(&message).unwrap(), body);
        }
        other => panic!("expected message_updated, got {other:?}"),
    }
    let page = history(&app, &admin, room).await;
    assert_eq!(page["messages"][0]["mentions"], json!([admin_id]));
    assert_eq!(page["messages"][0]["mentions_everyone"], json!(false));

    let (_, body) = patch_msg(&app, &admin, id, "sem ninguem").await;
    assert_eq!(body["mentions"], json!([]));
    assert_eq!(mention_rows(&app).await, 0);
}

#[tokio::test]
async fn idempotent_retry_keeps_mentions() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (_, member_id) = register_member(&app, &admin, "member").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let (first_status, first) = post_msg(&app, &admin, room, "c-1", "@member @todos").await;
    assert_eq!(first_status, 201);
    let (status, again) = post_msg(&app, &admin, room, "c-1", "@member @todos").await;
    assert_eq!(status, 200);
    assert_eq!(again, first);
    assert_eq!(again["mentions"], json!([member_id]));
    assert_eq!(again["mentions_everyone"], json!(true));
}

#[tokio::test]
async fn deleting_a_message_or_channel_removes_mention_rows() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    register_member(&app, &admin, "member").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;

    let (_, first) = post_msg(&app, &admin, room, "c-1", "@member").await;
    assert_eq!(mention_rows(&app).await, 1);
    let res = app
        .client
        .delete(app.url(&format!("/api/messages/{}", first["id"])))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    assert_eq!(mention_rows(&app).await, 0);

    post_msg(&app, &admin, room, "c-2", "@member").await;
    assert_eq!(mention_rows(&app).await, 1);
    let res = app
        .client
        .delete(app.url(&format!("/api/channels/{room}")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    assert_eq!(mention_rows(&app).await, 0);
}
