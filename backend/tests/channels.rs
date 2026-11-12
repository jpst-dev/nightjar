mod common;

use common::TestApp;
use serde_json::{Value, json};

const PW: &str = "correct-horse-battery";

async fn register_admin(app: &TestApp) -> String {
    let (status, body) = app.register("admin1", PW, None).await;
    assert_eq!(status, 201, "{body}");
    body["token"].as_str().unwrap().to_string()
}

async fn register_member(app: &TestApp, admin: &str) -> String {
    let invite: Value = app
        .client
        .post(app.url("/api/invites"))
        .bearer_auth(admin)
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
    body["token"].as_str().unwrap().to_string()
}

async fn create(app: &TestApp, token: &str, kind: &str, name: &str) -> reqwest::Response {
    app.client
        .post(app.url("/api/channels"))
        .bearer_auth(token)
        .json(&json!({ "kind": kind, "name": name }))
        .send()
        .await
        .unwrap()
}

async fn rename(app: &TestApp, token: &str, id: i64, name: &str) -> reqwest::Response {
    app.client
        .patch(app.url(&format!("/api/channels/{id}")))
        .bearer_auth(token)
        .json(&json!({ "name": name }))
        .send()
        .await
        .unwrap()
}

async fn delete(app: &TestApp, token: &str, id: i64) -> reqwest::Response {
    app.client
        .delete(app.url(&format!("/api/channels/{id}")))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
}

async fn list(app: &TestApp, token: &str) -> Vec<Value> {
    let res = app.get_authed("/api/channels", token).await;
    assert_eq!(res.status(), 200);
    res.json().await.unwrap()
}

#[tokio::test]
async fn admin_crud() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;

    let res = create(&app, &admin, "voice", "Geral").await;
    assert_eq!(res.status(), 201);
    let ch: Value = res.json().await.unwrap();
    assert_eq!(ch["kind"], "voice");
    assert_eq!(ch["name"], "Geral");
    assert_eq!(ch["position"], 1);
    let id = ch["id"].as_i64().unwrap();

    let second: Value = create(&app, &admin, "text", "  Papo  ")
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(second["position"], 2);
    assert_eq!(second["name"], "Papo");

    let res = rename(&app, &admin, id, "Jogos").await;
    assert_eq!(res.status(), 200);
    let renamed: Value = res.json().await.unwrap();
    assert_eq!(renamed["name"], "Jogos");
    assert_eq!(renamed["position"], 1);

    let channels = list(&app, &admin).await;
    let names: Vec<&str> = channels
        .iter()
        .map(|c| c["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Jogos", "Papo"]);

    assert_eq!(delete(&app, &admin, id).await.status(), 204);
    assert_eq!(
        delete(&app, &admin, second["id"].as_i64().unwrap())
            .await
            .status(),
        204
    );
    assert!(list(&app, &admin).await.is_empty());
}

#[tokio::test]
async fn member_cannot_mutate() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let member = register_member(&app, &admin).await;
    let ch: Value = create(&app, &admin, "voice", "Geral")
        .await
        .json()
        .await
        .unwrap();
    let id = ch["id"].as_i64().unwrap();

    assert_eq!(create(&app, &member, "voice", "X").await.status(), 403);
    assert_eq!(rename(&app, &member, id, "X").await.status(), 403);
    assert_eq!(delete(&app, &member, id).await.status(), 403);
    assert_eq!(list(&app, &member).await.len(), 1);
}

#[tokio::test]
async fn name_rules() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let too_long = "a".repeat(41);
    let too_long_multibyte = "ç".repeat(41);
    for bad in [
        "   ",
        too_long.as_str(),
        "a\u{0007}",
        "",
        "a\nb",
        too_long_multibyte.as_str(),
    ] {
        let res = create(&app, &admin, "voice", bad).await;
        assert_eq!(res.status(), 400, "{bad:?}");
        let body: Value = res.json().await.unwrap();
        assert_eq!(body["code"], "invalid_name");
    }
    let ok = "a".repeat(40);
    assert_eq!(create(&app, &admin, "voice", &ok).await.status(), 201);
    let ok_multibyte = "ç".repeat(40);
    assert_eq!(
        create(&app, &admin, "voice", &ok_multibyte).await.status(),
        201
    );

    let ch: Value = create(&app, &admin, "voice", "Geral")
        .await
        .json()
        .await
        .unwrap();
    let res = rename(&app, &admin, ch["id"].as_i64().unwrap(), " ").await;
    assert_eq!(res.status(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["code"], "invalid_name");
}

#[tokio::test]
async fn delete_voice_deletes_room() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let ch: Value = create(&app, &admin, "voice", "Geral")
        .await
        .json()
        .await
        .unwrap();
    let id = ch["id"].as_i64().unwrap();
    assert_eq!(delete(&app, &admin, id).await.status(), 204);
    assert_eq!(app.media.deleted_rooms(), vec![format!("voice-{id}")]);
}

#[tokio::test]
async fn delete_text_does_not_touch_media() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let ch: Value = create(&app, &admin, "text", "Papo")
        .await
        .json()
        .await
        .unwrap();
    assert_eq!(
        delete(&app, &admin, ch["id"].as_i64().unwrap())
            .await
            .status(),
        204
    );
    assert!(app.media.deleted_rooms().is_empty());
}

#[tokio::test]
async fn unknown_channel_404() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    assert_eq!(rename(&app, &admin, 999, "X").await.status(), 404);
    assert_eq!(delete(&app, &admin, 999).await.status(), 404);

    let res = app
        .client
        .delete(app.url("/api/channels/abc"))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 404);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body["code"], "not_found");
}

#[tokio::test]
async fn channel_ids_not_reused() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let first: Value = create(&app, &admin, "voice", "A")
        .await
        .json()
        .await
        .unwrap();
    let first_id = first["id"].as_i64().unwrap();
    assert_eq!(delete(&app, &admin, first_id).await.status(), 204);
    let second: Value = create(&app, &admin, "voice", "B")
        .await
        .json()
        .await
        .unwrap();
    assert!(second["id"].as_i64().unwrap() > first_id);
}

#[tokio::test]
async fn list_is_ordered_by_position() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    // Alphabetical and id order both put A first.
    let a: Value = create(&app, &admin, "voice", "A")
        .await
        .json()
        .await
        .unwrap();
    let b: Value = create(&app, &admin, "voice", "B")
        .await
        .json()
        .await
        .unwrap();
    sqlx::query("UPDATE channels SET position = 0 WHERE id = ?")
        .bind(b["id"].as_i64().unwrap())
        .execute(&app.pool)
        .await
        .unwrap();
    let ids: Vec<i64> = list(&app, &admin)
        .await
        .iter()
        .map(|c| c["id"].as_i64().unwrap())
        .collect();
    assert_eq!(ids, [b["id"].as_i64().unwrap(), a["id"].as_i64().unwrap()]);
}

#[tokio::test]
async fn non_numeric_id_patch_is_404() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let res = app
        .client
        .patch(app.url("/api/channels/abc"))
        .bearer_auth(&admin)
        .json(&json!({ "name": "X" }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 404);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body, json!({ "code": "not_found" }));
}

async fn user_id(app: &TestApp, username: &str) -> i64 {
    sqlx::query_scalar("SELECT id FROM users WHERE username = ?")
        .bind(username)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

#[tokio::test]
async fn creating_a_channel_saves_read_position_zero_for_active_users() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    register_member(&app, &admin).await;
    sqlx::query(
        "INSERT INTO users (username, password_hash, is_admin, created_at, disabled_at)
         VALUES ('caio', 'x', 0, 1, 1)",
    )
    .execute(&app.pool)
    .await
    .unwrap();
    let (admin_id, bia_id) = (user_id(&app, "admin1").await, user_id(&app, "bia").await);

    let res = create(&app, &admin, "voice", "Geral").await;
    assert_eq!(res.status(), 201);
    let id = res.json::<Value>().await.unwrap()["id"].as_i64().unwrap();

    let rows: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT user_id, last_read_message_id FROM channel_reads WHERE channel_id = ? ORDER BY user_id",
    )
    .bind(id)
    .fetch_all(&app.pool)
    .await
    .unwrap();
    assert_eq!(rows, [(admin_id, 0), (bia_id, 0)]);
}

#[tokio::test]
async fn deleting_a_channel_deletes_its_messages_and_reads() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let admin_id = user_id(&app, "admin1").await;
    let id = create(&app, &admin, "text", "Papo")
        .await
        .json::<Value>()
        .await
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    sqlx::query(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at)
         VALUES (?, ?, 'c1', 'oi', 1)",
    )
    .bind(id)
    .bind(admin_id)
    .execute(&app.pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT OR IGNORE INTO channel_reads (user_id, channel_id, last_read_message_id)
         VALUES (?, ?, 1)",
    )
    .bind(admin_id)
    .bind(id)
    .execute(&app.pool)
    .await
    .unwrap();
    let counts = || async {
        let messages: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM messages WHERE channel_id = ?")
                .bind(id)
                .fetch_one(&app.pool)
                .await
                .unwrap();
        let reads: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM channel_reads WHERE channel_id = ?")
                .bind(id)
                .fetch_one(&app.pool)
                .await
                .unwrap();
        (messages, reads)
    };
    // Non-zero before, so the check after the delete cannot pass vacuously.
    assert_eq!(counts().await, (1, 1));

    assert_eq!(delete(&app, &admin, id).await.status(), 204);

    assert_eq!(counts().await, (0, 0));
}

/// Uploads a small PNG and sends it as an image message in `channel`; returns the
/// upload's name.
async fn send_image(app: &TestApp, token: &str, channel: i64, client_id: &str) -> String {
    let mut png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];
    png.extend_from_slice(&[0, 0, 0, 13]);
    png.extend_from_slice(b"IHDR");
    png.extend_from_slice(&10u32.to_be_bytes());
    png.extend_from_slice(&10u32.to_be_bytes());
    png.resize(100, 7);
    let res = app
        .client
        .post(app.url("/api/uploads?width=10&height=10"))
        .bearer_auth(token)
        .header("content-type", "image/png")
        .body(png)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 201);
    let name = res.json::<Value>().await.unwrap()["name"]
        .as_str()
        .unwrap()
        .to_string();
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/messages")))
        .bearer_auth(token)
        .json(&json!({ "client_id": client_id, "body": "", "image": name }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 201, "{}", res.text().await.unwrap());
    name
}

#[tokio::test]
async fn deleting_a_channel_removes_its_uploads_and_files() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let channel_id = |res: Value| res["id"].as_i64().unwrap();
    let gone = channel_id(
        create(&app, &admin, "voice", "Geral")
            .await
            .json()
            .await
            .unwrap(),
    );
    let kept = channel_id(
        create(&app, &admin, "text", "Papo")
            .await
            .json()
            .await
            .unwrap(),
    );
    let doomed = [
        send_image(&app, &admin, gone, "a1").await,
        send_image(&app, &admin, gone, "a2").await,
    ];
    let survivor = send_image(&app, &admin, kept, "b1").await;
    let dir = app.state.config.uploads.dir.clone();
    let rows = |name: String| {
        let pool = app.pool.clone();
        async move {
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM uploads WHERE name = ?")
                .bind(name)
                .fetch_one(&pool)
                .await
                .unwrap()
        }
    };
    // Present before, so the checks after the delete cannot pass vacuously.
    for name in &doomed {
        assert_eq!(rows(name.clone()).await, 1);
        assert!(dir.join(name).exists());
    }

    assert_eq!(delete(&app, &admin, gone).await.status(), 204);

    for name in &doomed {
        assert_eq!(rows(name.clone()).await, 0, "{name}");
        assert!(!dir.join(name).exists(), "{name}: removed before the reply");
    }
    assert_eq!(rows(survivor.clone()).await, 1);
    assert!(dir.join(&survivor).exists());
}
