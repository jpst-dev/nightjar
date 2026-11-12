mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{TestApp, create_channel, register_admin};
use serde_json::{Value, json};
use wsh::{ws_hello, ws_next};

const PREVIEW_IMG: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ATTACH_IMG: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async fn post_msg(app: &TestApp, token: &str, channel: i64, client_id: &str) -> Value {
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/messages")))
        .bearer_auth(token)
        .json(&json!({ "client_id": client_id, "body": "see https://example.com" }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), 201);
    res.json().await.unwrap()
}

async fn history(app: &TestApp, token: &str, channel: i64) -> Value {
    app.get_authed(&format!("/api/channels/{channel}/messages"), token)
        .await
        .json()
        .await
        .unwrap()
}

async fn insert_upload(app: &TestApp, name: &str, purpose: &str, message_id: Option<i64>, w: i64) {
    sqlx::query(
        "INSERT INTO uploads (name, uploader_id, message_id, purpose, content_type, size, width, height, created_at)
         VALUES (?, 1, ?, ?, 'image/png', 10, ?, 20, 1)",
    )
    .bind(name)
    .bind(message_id)
    .bind(purpose)
    .bind(w)
    .execute(&app.pool)
    .await
    .unwrap();
}

async fn insert_preview(app: &TestApp, message_id: i64, image: Option<&str>) {
    sqlx::query(
        "INSERT INTO link_previews (message_id, url, site, title, description, image_name, fetched_at)
         VALUES (?, 'https://example.com', 'Example', 'A title', 'A description', ?, 1)",
    )
    .bind(message_id)
    .bind(image)
    .execute(&app.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn preview_is_null_without_a_row() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let ch = create_channel(&app, &token, "text", "Geral").await;
    let (mut ws, _) = ws_hello(&app, &token, 1).await;
    let sent = post_msg(&app, &token, ch, "c1").await;
    assert!(sent["preview"].is_null(), "{sent}");
    match ws_next(&mut ws).await {
        ServerMessage::MessageCreated { message } => assert!(message.preview.is_none()),
        other => panic!("{other:?}"),
    }
    let page = history(&app, &token, ch).await;
    assert!(page["messages"][0]["preview"].is_null(), "{page}");
}

#[tokio::test]
async fn preview_row_is_read_back() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let ch = create_channel(&app, &token, "text", "Geral").await;
    let id = post_msg(&app, &token, ch, "c1").await["id"]
        .as_i64()
        .unwrap();
    insert_upload(&app, PREVIEW_IMG, "preview", None, 10).await;
    insert_preview(&app, id, Some(PREVIEW_IMG)).await;
    let page = history(&app, &token, ch).await;
    let preview = &page["messages"][0]["preview"];
    assert_eq!(preview["url"], "https://example.com");
    assert_eq!(preview["site"], "Example");
    assert_eq!(preview["title"], "A title");
    assert_eq!(preview["description"], "A description");
    assert_eq!(preview["image"]["url"], format!("/files/{PREVIEW_IMG}"));
    assert_eq!(preview["image"]["width"], 10);
    assert_eq!(preview["image"]["height"], 20);
    assert_eq!(preview["image"]["content_type"], "image/png");
    assert!(page["messages"][0]["image"].is_null());
}

#[tokio::test]
async fn preview_without_an_image_is_read_back() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let ch = create_channel(&app, &token, "text", "Geral").await;
    let id = post_msg(&app, &token, ch, "c1").await["id"]
        .as_i64()
        .unwrap();
    insert_preview(&app, id, None).await;
    let page = history(&app, &token, ch).await;
    let preview = &page["messages"][0]["preview"];
    assert_eq!(preview["url"], "https://example.com");
    assert!(preview["image"].is_null(), "{preview}");
}

#[tokio::test]
async fn attachment_and_preview_together() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let ch = create_channel(&app, &token, "text", "Geral").await;
    let id = post_msg(&app, &token, ch, "c1").await["id"]
        .as_i64()
        .unwrap();
    insert_upload(&app, ATTACH_IMG, "attachment", Some(id), 30).await;
    insert_upload(&app, PREVIEW_IMG, "preview", None, 10).await;
    insert_preview(&app, id, Some(PREVIEW_IMG)).await;
    let page = history(&app, &token, ch).await;
    let msg = &page["messages"][0];
    assert_eq!(msg["image"]["url"], format!("/files/{ATTACH_IMG}"));
    assert_eq!(msg["image"]["width"], 30);
    assert_eq!(
        msg["preview"]["image"]["url"],
        format!("/files/{PREVIEW_IMG}")
    );
    assert_eq!(msg["preview"]["image"]["width"], 10);
}
