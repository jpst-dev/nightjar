mod common;

use backend::media::{TokenRequest, VoicePermission};
use common::TestApp;
use serde_json::{Value, json};

const PW: &str = "correct-horse-battery";

async fn register_admin(app: &TestApp) -> (String, i64) {
    let (status, body) = app.register("admin1", PW, None).await;
    assert_eq!(status, 201, "{body}");
    (
        body["token"].as_str().unwrap().to_string(),
        body["user"]["id"].as_i64().unwrap(),
    )
}

async fn create_channel(app: &TestApp, token: &str, kind: &str) -> i64 {
    let ch: Value = app
        .client
        .post(app.url("/api/channels"))
        .bearer_auth(token)
        .json(&json!({ "kind": kind, "name": "Geral" }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    ch["id"].as_i64().unwrap()
}

async fn voice_token(app: &TestApp, token: Option<&str>, id: i64) -> reqwest::Response {
    let mut req = app
        .client
        .post(app.url(&format!("/api/channels/{id}/voice-token")));
    if let Some(t) = token {
        req = req.bearer_auth(t);
    }
    req.send().await.unwrap()
}

#[tokio::test]
async fn member_gets_token_for_voice_channel() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let id = create_channel(&app, &admin, "voice").await;

    let res = voice_token(&app, Some(&admin), id).await;
    assert_eq!(res.status(), 200);
    let body: Value = res.json().await.unwrap();
    let room = format!("voice-{id}");
    assert_eq!(body["room"], room);
    assert_eq!(body["url"], app.media_public_url());
    assert_eq!(body["token"], format!("fake.{admin_id}.{room}"));
    assert_eq!(
        app.media.issued_tokens(),
        vec![TokenRequest {
            identity: admin_id.to_string(),
            name: "admin1".to_string(),
            room,
            permission: VoicePermission::FULL,
        }]
    );
}

#[tokio::test]
async fn text_channel_token_rejected() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let id = create_channel(&app, &admin, "text").await;
    let res = voice_token(&app, Some(&admin), id).await;
    assert_eq!(res.status(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["code"], "not_voice_channel");
    assert!(app.media.issued_tokens().is_empty());
}

#[tokio::test]
async fn token_requires_auth() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let id = create_channel(&app, &admin, "voice").await;
    assert_eq!(voice_token(&app, None, id).await.status(), 401);
}

#[tokio::test]
async fn missing_channel_404() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let res = voice_token(&app, Some(&admin), 999).await;
    assert_eq!(res.status(), 404);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["code"], "not_found");
}

#[tokio::test]
async fn non_numeric_id_is_404() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let res = app
        .client
        .post(app.url("/api/channels/abc/voice-token"))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 404);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body, json!({ "code": "not_found" }));
}

#[tokio::test]
async fn regular_member_gets_token() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let id = create_channel(&app, &admin, "voice").await;
    let invite: Value = app
        .client
        .post(app.url("/api/invites"))
        .bearer_auth(&admin)
        .json(&json!({}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let (status, body) = app
        .register("bia", PW, Some(invite["code"].as_str().unwrap()))
        .await;
    assert_eq!(status, 201, "{body}");
    let member_id = body["user"]["id"].as_i64().unwrap();
    let (status, login) = app.login("bia", PW).await;
    assert_eq!(status, 200, "{login}");
    let member = login["token"].as_str().unwrap();

    let res = voice_token(&app, Some(member), id).await;
    assert_eq!(res.status(), 200);
    assert_eq!(
        app.media.issued_tokens(),
        vec![TokenRequest {
            identity: member_id.to_string(),
            name: "bia".to_string(),
            room: format!("voice-{id}"),
            permission: VoicePermission::FULL,
        }]
    );
}

#[tokio::test]
async fn token_carries_server_block() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let id = create_channel(&app, &admin, "voice").await;

    sqlx::query("UPDATE users SET server_muted = 1 WHERE id = ?")
        .bind(admin_id)
        .execute(&app.pool)
        .await
        .unwrap();
    assert_eq!(voice_token(&app, Some(&admin), id).await.status(), 200);
    assert_eq!(
        app.media.issued_tokens().last().unwrap().permission,
        VoicePermission {
            mic: false,
            receive: true
        }
    );

    sqlx::query("UPDATE users SET server_muted = 0, server_deafened = 1 WHERE id = ?")
        .bind(admin_id)
        .execute(&app.pool)
        .await
        .unwrap();
    assert_eq!(voice_token(&app, Some(&admin), id).await.status(), 200);
    assert_eq!(
        app.media.issued_tokens().last().unwrap().permission,
        VoicePermission {
            mic: false,
            receive: false
        }
    );
}
