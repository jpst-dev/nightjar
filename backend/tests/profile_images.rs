mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{PW, TestApp, WAIT, register_admin};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use wsh::{ws_hello, ws_try_next};

const PNG_SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// `len` bytes starting with the PNG signature and an IHDR of `width` x `height`.
fn png(len: usize, width: u32, height: u32) -> Vec<u8> {
    let mut v = PNG_SIG.to_vec();
    v.extend_from_slice(&[0, 0, 0, 13]);
    v.extend_from_slice(b"IHDR");
    v.extend_from_slice(&width.to_be_bytes());
    v.extend_from_slice(&height.to_be_bytes());
    let header = v.len();
    v.extend((0..len.saturating_sub(header)).map(|i| (i % 251) as u8));
    v.truncate(len);
    v
}

/// A GIF with a 256 x 256 screen and one image descriptor.
fn gif_256() -> Vec<u8> {
    let mut v = b"GIF89a".to_vec();
    v.extend_from_slice(&256u16.to_le_bytes());
    v.extend_from_slice(&256u16.to_le_bytes());
    v.extend_from_slice(&[0, 0, 0]);
    v.push(0x2C);
    for n in [0u16, 0, 256, 256] {
        v.extend_from_slice(&n.to_le_bytes());
    }
    v.extend_from_slice(&[0, 2, 2, 0x44, 0x01, 0, 0x3B]);
    v
}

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

async fn put_avatar(app: &TestApp, token: &str, body: Vec<u8>) -> reqwest::Response {
    app.client
        .put(app.url("/api/me/avatar"))
        .bearer_auth(token)
        .header("content-type", "application/octet-stream")
        .body(body)
        .send()
        .await
        .unwrap()
}

async fn put_ok(app: &TestApp, token: &str) -> String {
    let res = put_avatar(app, token, png(3000, 256, 256)).await;
    assert_eq!(res.status(), 200);
    let user: Value = res.json().await.unwrap();
    user["avatar"].as_str().unwrap().to_string()
}

async fn delete(app: &TestApp, token: &str, path: &str) -> reqwest::Response {
    app.client
        .delete(app.url(path))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
}

async fn get_file(app: &TestApp, name: &str) -> reqwest::Response {
    app.client
        .get(app.url(&format!("/files/{name}")))
        .send()
        .await
        .unwrap()
}

/// Sends `request` over a raw TCP connection and reads until the server closes it; returns
/// the status and the JSON body. The request should carry `Connection: close`.
async fn raw_http(app: &TestApp, request: &[u8]) -> (u16, Value) {
    let mut stream = TcpStream::connect(app.addr).await.unwrap();
    stream.write_all(request).await.unwrap();
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        match tokio::time::timeout(WAIT, stream.read(&mut chunk))
            .await
            .expect("the server answers and closes in time")
            .unwrap()
        {
            0 => break,
            n => buf.extend_from_slice(&chunk[..n]),
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let status: u16 = text
        .split(' ')
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| panic!("no status line in {text:?}"));
    let body = text
        .split_once("\r\n\r\n")
        .map(|(_, b)| serde_json::from_str(b).unwrap_or_default())
        .unwrap_or_default();
    (status, body)
}

fn dir_entries(app: &TestApp) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(&app.state.config.uploads.dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

async fn image_rows(app: &TestApp) -> Vec<String> {
    sqlx::query_scalar("SELECT name FROM profile_images ORDER BY name")
        .fetch_all(&app.pool)
        .await
        .unwrap()
}

async fn avatar_of(app: &TestApp, id: i64) -> Option<String> {
    sqlx::query_scalar("SELECT avatar FROM users WHERE id = ?")
        .bind(id)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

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
async fn put_avatar_sets_it_and_broadcasts() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (member, member_id) = register_member(&app, &admin, "bia").await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;

    let name = put_ok(&app, &member).await;
    assert!(backend::uploads::valid_name(&name), "{name}");
    let res = get_file(&app, &name).await;
    assert_eq!(res.status(), 200);
    assert_eq!(res.headers()["content-type"], "image/png");
    let user = next_user_updated(&mut ws).await;
    assert_eq!(user.id, member_id);
    assert_eq!(user.avatar.as_deref(), Some(name.as_str()));
    assert_eq!(dir_entries(&app), vec![name.clone()]);
    assert_eq!(image_rows(&app).await, vec![name]);
}

#[tokio::test]
async fn profile_image_refuses_gif_wrong_size_and_too_big() {
    let app = TestApp::spawn().await;
    let (token, id) = register_admin(&app).await;
    let cases: [(Vec<u8>, u16, &str); 4] = [
        (gif_256(), 415, "unsupported_media_type"),
        (png(3000, 255, 256), 400, "invalid_image_size"),
        (png(3000, 4000, 4000), 400, "invalid_image_size"),
        (
            b"not an image at all".to_vec(),
            415,
            "unsupported_media_type",
        ),
    ];
    for (body, status, code) in cases {
        let res = put_avatar(&app, &token, body).await;
        assert_eq!(res.status().as_u16(), status, "{code}");
        let json: Value = res.json().await.unwrap();
        assert_eq!(json["code"], code);
        assert!(image_rows(&app).await.is_empty(), "{code}");
        assert!(dir_entries(&app).is_empty(), "{code}");
        assert_eq!(avatar_of(&app, id).await, None, "{code}");
    }
    // A body over 262 144 bytes is refused from its Content-Length, before any byte is read.
    // Raw, and without a body: a server that closes with unread bytes makes Windows reset
    // the connection and the client never sees the answer.
    let head = format!(
        "PUT /api/me/avatar HTTP/1.1\r\n\
         Host: {}\r\n\
         Authorization: Bearer {token}\r\n\
         Content-Length: 262145\r\n\
         Connection: close\r\n\r\n",
        app.addr
    );
    let (status, body) = raw_http(&app, head.as_bytes()).await;
    assert_eq!(
        (status, body["code"].as_str()),
        (413, Some("upload_too_large"))
    );
    assert!(image_rows(&app).await.is_empty());
    assert!(dir_entries(&app).is_empty());
    // Exactly at the limit is fine.
    let res = put_avatar(&app, &token, png(262_144, 256, 256)).await;
    assert_eq!(res.status(), 200);
}

#[tokio::test]
async fn replacing_avatar_drops_the_old_one() {
    let app = TestApp::spawn().await;
    let (token, id) = register_admin(&app).await;
    let old = put_ok(&app, &token).await;
    let new = put_ok(&app, &token).await;
    assert_ne!(old, new);
    assert_eq!(image_rows(&app).await, vec![new.clone()]);
    assert_eq!(dir_entries(&app), vec![new.clone()]);
    assert_eq!(get_file(&app, &old).await.status(), 404);
    assert_eq!(get_file(&app, &new).await.status(), 200);
    assert_eq!(avatar_of(&app, id).await.as_deref(), Some(new.as_str()));
}

#[tokio::test]
async fn delete_avatar_clears_it() {
    let app = TestApp::spawn().await;
    let (token, id) = register_admin(&app).await;
    let name = put_ok(&app, &token).await;
    let res = delete(&app, &token, "/api/me/avatar").await;
    assert_eq!(res.status(), 204);
    assert_eq!(avatar_of(&app, id).await, None);
    assert!(image_rows(&app).await.is_empty());
    assert!(dir_entries(&app).is_empty());
    assert_eq!(get_file(&app, &name).await.status(), 404);
    // Idempotent.
    assert_eq!(delete(&app, &token, "/api/me/avatar").await.status(), 204);
}

#[tokio::test]
async fn admin_removes_avatar() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (member, member_id) = register_member(&app, &admin, "bia").await;
    put_ok(&app, &member).await;
    let (mut ws, _) = ws_hello(&app, &admin, 1).await;
    let path = format!("/api/users/{member_id}/avatar");

    assert_eq!(delete(&app, &member, &path).await.status(), 403);
    assert!(avatar_of(&app, member_id).await.is_some());

    assert_eq!(delete(&app, &admin, &path).await.status(), 204);
    let user = next_user_updated(&mut ws).await;
    assert_eq!((user.id, user.avatar), (member_id, None));
    assert_eq!(avatar_of(&app, member_id).await, None);
    assert!(image_rows(&app).await.is_empty());
    assert!(dir_entries(&app).is_empty());
    assert_eq!(
        delete(&app, &admin, "/api/users/9999/avatar")
            .await
            .status(),
        404
    );
}

#[tokio::test]
async fn sweep_keeps_profile_images_and_drops_replaced_ones() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let old = put_ok(&app, &token).await;
    let current = put_ok(&app, &token).await;
    // A file with no row in either table.
    let orphan = backend::uploads::new_name().unwrap();
    std::fs::write(app.state.config.uploads.dir.join(&orphan), b"x").unwrap();
    // A replaced one whose file somehow stayed behind.
    std::fs::write(app.state.config.uploads.dir.join(&old), b"x").unwrap();

    let later = backend::now() + 2 * 3600;
    let stats = backend::uploads::sweep(&app.pool, &app.state.config.uploads.dir, later)
        .await
        .unwrap();

    assert_eq!(stats.orphans, 2);
    assert_eq!(dir_entries(&app), vec![current.clone()]);
    assert_eq!(image_rows(&app).await, vec![current.clone()]);
    assert_eq!(get_file(&app, &current).await.status(), 200);
}

#[tokio::test]
async fn sweep_drops_unreferenced_profile_images() {
    let app = TestApp::spawn().await;
    let (token, admin_id) = register_admin(&app).await;
    let current_avatar = put_ok(&app, &token).await;
    let icon = app
        .client
        .put(app.url("/api/server/icon"))
        .bearer_auth(&token)
        .header("content-type", "application/octet-stream")
        .body(png(3000, 256, 256))
        .send()
        .await
        .unwrap();
    assert_eq!(icon.status(), 200);
    let icon: Value = icon.json().await.unwrap();
    let icon = icon["icon"].as_str().unwrap().to_string();

    // Two stored images nothing points at (a request dropped before its swap committed).
    let old = backend::uploads::new_name().unwrap();
    let young = backend::uploads::new_name().unwrap();
    let now = backend::now();
    for (name, created) in [(&old, now - 2 * 3600), (&young, now - 10 * 60)] {
        sqlx::query(
            "INSERT INTO profile_images
             (name, uploader_id, content_type, size, width, height, created_at)
             VALUES (?, ?, 'image/png', 1, 256, 256, ?)",
        )
        .bind(name)
        .bind(admin_id)
        .bind(created)
        .execute(&app.pool)
        .await
        .unwrap();
        std::fs::write(app.state.config.uploads.dir.join(name), b"x").unwrap();
    }
    // The stored images are old enough to be swept if they were unreferenced.
    sqlx::query("UPDATE profile_images SET created_at = ? WHERE name IN (?, ?)")
        .bind(now - 3 * 3600)
        .bind(&current_avatar)
        .bind(&icon)
        .execute(&app.pool)
        .await
        .unwrap();

    let stats = backend::uploads::sweep(&app.pool, &app.state.config.uploads.dir, now)
        .await
        .unwrap();

    assert_eq!(stats.unreferenced, 1);
    assert_eq!(stats.orphans, 0);
    let mut kept = vec![current_avatar.clone(), icon.clone(), young.clone()];
    kept.sort();
    assert_eq!(image_rows(&app).await, kept);
    assert_eq!(dir_entries(&app), kept);
}
