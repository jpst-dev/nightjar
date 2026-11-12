mod common;
#[path = "common/pages.rs"]
mod pages;
#[path = "common/ws.rs"]
mod wsh;

use std::collections::BTreeSet;
use std::time::{Duration, SystemTime};

use backend::api::{Message, ServerMessage};
use common::{TestApp, create_channel, register_admin};
use pages::Pages;
use serde_json::{Value, json};
use wsh::{WsStream, ws_hello, ws_next, ws_try_next};

const PREVIEW_IMG: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ATTACH_IMG: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

async fn post_msg(app: &TestApp, token: &str, channel: i64, client_id: &str) -> Value {
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/messages")))
        .bearer_auth(token)
        // A loopback port nothing listens on: the preview fetch these sends start fails
        // without leaving the machine, and stores nothing.
        .json(&json!({ "client_id": client_id, "body": "see http://127.0.0.1:1/" }))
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

// ---- The previewer (Task 6): spawn, store, reuse, edit, delete ----

struct Setup {
    app: TestApp,
    token: String,
    ch: i64,
    ws: WsStream,
    pages: Pages,
}

async fn setup() -> Setup {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let ch = create_channel(&app, &token, "text", "Geral").await;
    let (ws, hello) = ws_hello(&app, &token, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }), "{hello:?}");
    let pages = Pages::start().await;
    Setup {
        app,
        token,
        ch,
        ws,
        pages,
    }
}

async fn send(s: &Setup, client_id: &str, body: &str) -> (u16, Value) {
    let res = s
        .app
        .client
        .post(s.app.url(&format!("/api/channels/{}/messages", s.ch)))
        .bearer_auth(&s.token)
        .json(&json!({ "client_id": client_id, "body": body }))
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

/// Sends `body` (201) and returns the message id.
async fn send_id(s: &Setup, client_id: &str, body: &str) -> i64 {
    let (status, sent) = send(s, client_id, body).await;
    assert_eq!(status, 201, "{sent}");
    sent["id"].as_i64().unwrap()
}

async fn patch(s: &Setup, id: i64, body: &str) -> Value {
    let res = s
        .app
        .client
        .patch(s.app.url(&format!("/api/messages/{id}")))
        .bearer_auth(&s.token)
        .json(&json!({ "body": body }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), 200);
    res.json().await.unwrap()
}

async fn delete(s: &Setup, path: &str) -> u16 {
    s.app
        .client
        .delete(s.app.url(path))
        .bearer_auth(&s.token)
        .send()
        .await
        .unwrap()
        .status()
        .as_u16()
}

/// The next `message_updated`, skipping every other event.
async fn next_update(ws: &mut WsStream) -> Message {
    loop {
        if let ServerMessage::MessageUpdated { message } = ws_next(ws).await {
            return message;
        }
    }
}

/// Panics if a `message_updated` arrives within `wait`.
async fn no_update(ws: &mut WsStream, wait: Duration) {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next(ws, left).await {
            None => return,
            Some(ServerMessage::MessageUpdated { message }) => {
                panic!("unexpected message_updated: {message:?}")
            }
            Some(_) => {}
        }
    }
}

/// The preview's image name (from `/files/<name>`).
fn image_name(message: &Message) -> String {
    let url = &message
        .preview
        .as_ref()
        .unwrap()
        .image
        .as_ref()
        .unwrap()
        .url;
    url.strip_prefix("/files/").unwrap().to_owned()
}

/// (message id, url, image name, fetched_at) of every `link_previews` row.
async fn preview_rows(app: &TestApp) -> Vec<(i64, String, Option<String>, i64)> {
    sqlx::query_as(
        "SELECT message_id, url, image_name, fetched_at FROM link_previews ORDER BY message_id",
    )
    .fetch_all(&app.pool)
    .await
    .unwrap()
}

async fn upload_names(app: &TestApp) -> BTreeSet<String> {
    sqlx::query_scalar("SELECT name FROM uploads")
        .fetch_all(&app.pool)
        .await
        .unwrap()
        .into_iter()
        .collect()
}

/// Every entry of the uploads directory, `.part` files included.
fn files(app: &TestApp) -> BTreeSet<String> {
    std::fs::read_dir(&app.state.config.uploads.dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect()
}

fn file_path(app: &TestApp, name: &str) -> std::path::PathBuf {
    app.state.config.uploads.dir.join(name)
}

#[tokio::test]
async fn send_with_link_gets_preview() {
    let mut s = setup().await;
    let url = s.pages.url("/page");
    let (status, sent) = send(&s, "c1", &format!("veja {url}")).await;
    assert_eq!(status, 201, "{sent}");
    assert!(sent["preview"].is_null(), "{sent}");
    let id = sent["id"].as_i64().unwrap();
    match ws_next(&mut s.ws).await {
        ServerMessage::MessageCreated { message } => assert!(message.preview.is_none()),
        other => panic!("{other:?}"),
    }
    let updated = next_update(&mut s.ws).await;
    assert_eq!(updated.id, id);
    assert_eq!(updated.edited_at, None);
    let preview = updated.preview.clone().unwrap();
    assert_eq!(preview.url, url);
    assert_eq!(preview.title.as_deref(), Some(pages::TITLE));
    assert_eq!(preview.description.as_deref(), Some(pages::DESCRIPTION));
    assert_eq!(preview.site.as_deref(), Some(pages::SITE));
    let image = preview.image.clone().unwrap();
    assert!(image.url.starts_with("/files/"), "{}", image.url);
    assert_eq!((image.width, image.height), (2, 3));
    assert_eq!(image.content_type, "image/png");

    let res = s
        .app
        .client
        .get(s.app.url(&image.url))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), 200);
    assert_eq!(res.bytes().await.unwrap().to_vec(), pages::png(2, 3));

    let page = history(&s.app, &s.token, s.ch).await;
    let stored = &page["messages"][0];
    assert!(stored["edited_at"].is_null(), "{stored}");
    assert_eq!(
        stored["preview"],
        serde_json::to_value(&updated).unwrap()["preview"]
    );
}

#[tokio::test]
async fn no_link_no_fetch() {
    let mut s = setup().await;
    send_id(&s, "c1", "sem link aqui").await;
    no_update(&mut s.ws, Duration::from_secs(1)).await;
    s.app.state.previews.idle().await;
    assert_eq!(s.pages.total_hits(), 0);
}

#[tokio::test]
async fn page_without_meta_sends_no_update() {
    let mut s = setup().await;
    send_id(&s, "c1", &format!("veja {}", s.pages.url("/plain"))).await;
    no_update(&mut s.ws, Duration::from_secs(1)).await;
    s.app.state.previews.idle().await;
    assert_eq!(s.pages.hits("/plain"), 1);
    assert!(preview_rows(&s.app).await.is_empty());
}

#[tokio::test]
async fn unreachable_link_sends_no_update() {
    let mut s = setup().await;
    let closed = {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        listener.local_addr().unwrap().port()
    };
    send_id(&s, "c1", &format!("veja http://127.0.0.1:{closed}/page")).await;
    no_update(&mut s.ws, Duration::from_secs(1)).await;
    s.app.state.previews.idle().await;
    assert!(preview_rows(&s.app).await.is_empty());
    assert!(files(&s.app).is_empty());
}

#[tokio::test]
async fn bad_image_gives_a_card_without_thumbnail() {
    let mut s = setup().await;
    send_id(&s, "c1", &format!("veja {}", s.pages.url("/svg"))).await;
    let updated = next_update(&mut s.ws).await;
    let preview = updated.preview.unwrap();
    assert_eq!(preview.title.as_deref(), Some("Vetor"));
    assert!(preview.image.is_none());
    assert_eq!(s.pages.hits("/img.svg"), 1);
    s.app.state.previews.idle().await;
    assert!(files(&s.app).is_empty());
    assert!(upload_names(&s.app).await.is_empty());
}

#[tokio::test]
async fn reuse_within_24h() {
    let mut s = setup().await;
    let body = format!("veja {}", s.pages.url("/page"));
    let first = send_id(&s, "c1", &body).await;
    let first_name = image_name(&next_update(&mut s.ws).await);
    let second = send_id(&s, "c2", &body).await;
    let updated = next_update(&mut s.ws).await;
    assert_eq!(updated.id, second);
    let second_name = image_name(&updated);
    assert_eq!(s.pages.hits("/page"), 1);
    assert_eq!(s.pages.hits("/img.png"), 1);
    assert_ne!(first_name, second_name);
    assert_eq!(
        std::fs::read(file_path(&s.app, &first_name)).unwrap(),
        std::fs::read(file_path(&s.app, &second_name)).unwrap()
    );
    let rows = preview_rows(&s.app).await;
    assert_eq!(rows.len(), 2);
    assert_eq!((rows[0].0, rows[1].0), (first, second));
    assert_eq!(rows[0].3, rows[1].3, "fetched_at is the original fetch's");

    sqlx::query("UPDATE link_previews SET fetched_at = fetched_at - 25 * 3600")
        .execute(&s.app.pool)
        .await
        .unwrap();
    let third = send_id(&s, "c3", &body).await;
    let updated = next_update(&mut s.ws).await;
    assert_eq!(updated.id, third);
    assert!(updated.preview.is_some());
    assert_eq!(s.pages.hits("/page"), 2);
}

#[tokio::test]
async fn reused_image_has_a_fresh_mtime() {
    let mut s = setup().await;
    let body = format!("veja {}", s.pages.url("/page"));
    send_id(&s, "c1", &body).await;
    let first_name = image_name(&next_update(&mut s.ws).await);
    let two_hours_ago = SystemTime::now() - Duration::from_secs(2 * 3600);
    std::fs::File::options()
        .write(true)
        .open(file_path(&s.app, &first_name))
        .unwrap()
        .set_modified(two_hours_ago)
        .unwrap();

    send_id(&s, "c2", &body).await;
    let second_name = image_name(&next_update(&mut s.ws).await);
    assert_eq!(s.pages.hits("/page"), 1, "the second preview is a reuse");
    let modified = std::fs::metadata(file_path(&s.app, &second_name))
        .unwrap()
        .modified()
        .unwrap();
    let age = SystemTime::now()
        .duration_since(modified)
        .unwrap_or(Duration::ZERO);
    assert!(age < Duration::from_secs(60), "modified {age:?} ago");

    backend::uploads::sweep(&s.app.pool, &s.app.state.config.uploads.dir, backend::now())
        .await
        .unwrap();
    assert!(file_path(&s.app, &first_name).exists());
    assert!(file_path(&s.app, &second_name).exists());
}

#[tokio::test]
async fn edit_keeping_the_link_keeps_the_preview() {
    let mut s = setup().await;
    let url = s.pages.url("/page");
    let id = send_id(&s, "c1", &format!("veja {url}")).await;
    next_update(&mut s.ws).await;
    let reply = patch(&s, id, &format!("olha só {url}")).await;
    assert_eq!(reply["preview"]["title"], pages::TITLE, "{reply}");
    let edited = next_update(&mut s.ws).await;
    assert!(edited.edited_at.is_some());
    assert!(edited.preview.is_some());
    no_update(&mut s.ws, Duration::from_secs(1)).await;
    s.app.state.previews.idle().await;
    assert_eq!(s.pages.hits("/page"), 1);
    assert_eq!(preview_rows(&s.app).await.len(), 1);
}

#[tokio::test]
async fn edit_changing_the_link_clears_and_refetches() {
    let mut s = setup().await;
    let id = send_id(&s, "c1", &format!("veja {}", s.pages.url("/page"))).await;
    let old_name = image_name(&next_update(&mut s.ws).await);
    let new_url = s.pages.url("/page2");
    let reply = patch(&s, id, &format!("agora {new_url}")).await;
    assert!(reply["preview"].is_null(), "{reply}");
    assert!(!file_path(&s.app, &old_name).exists());
    assert!(!upload_names(&s.app).await.contains(&old_name));

    let edited = next_update(&mut s.ws).await;
    assert!(edited.preview.is_none());
    let refetched = next_update(&mut s.ws).await;
    assert_eq!(refetched.id, id);
    let preview = refetched.preview.unwrap();
    assert_eq!(preview.url, new_url);
    assert_eq!(preview.title.as_deref(), Some(pages::TITLE2));
    let image = preview.image.unwrap();
    assert_eq!((image.width, image.height), (4, 5));
}

#[tokio::test]
async fn edit_removing_the_link_clears() {
    let mut s = setup().await;
    let id = send_id(&s, "c1", &format!("veja {}", s.pages.url("/page"))).await;
    let old_name = image_name(&next_update(&mut s.ws).await);
    let hits = s.pages.total_hits();
    let reply = patch(&s, id, "sem link agora").await;
    assert!(reply["preview"].is_null(), "{reply}");
    assert!(next_update(&mut s.ws).await.preview.is_none());
    no_update(&mut s.ws, Duration::from_secs(1)).await;
    s.app.state.previews.idle().await;
    assert_eq!(s.pages.total_hits(), hits);
    assert!(!file_path(&s.app, &old_name).exists());
    assert!(preview_rows(&s.app).await.is_empty());
    assert!(upload_names(&s.app).await.is_empty());
}

#[tokio::test]
async fn edit_during_fetch_drops_the_old_result() {
    let mut s = setup().await;
    let id = send_id(&s, "c1", &format!("veja {}", s.pages.url("/wait/1"))).await;
    s.pages
        .until("the page request", |p| p.in_flight() == 1)
        .await;
    let new_url = s.pages.url("/page2");
    let reply = patch(&s, id, &format!("agora {new_url}")).await;
    assert!(reply["preview"].is_null(), "{reply}");
    s.pages.release();

    assert!(next_update(&mut s.ws).await.preview.is_none());
    let refetched = next_update(&mut s.ws).await;
    assert_eq!(refetched.preview.unwrap().url, new_url);
    // The first fetch went on to its image (so it wrote a file) before it was dropped.
    s.pages
        .until("the first image", |p| p.hits("/img.png") == 1)
        .await;
    s.app.state.previews.idle().await;
    no_update(&mut s.ws, Duration::from_millis(300)).await;

    let rows = preview_rows(&s.app).await;
    assert_eq!(rows.len(), 1);
    assert_eq!((rows[0].0, rows[0].1.as_str()), (id, new_url.as_str()));
    assert_eq!(files(&s.app), upload_names(&s.app).await);
}

#[tokio::test]
async fn delete_during_fetch_leaves_no_file() {
    let s = setup().await;
    let id = send_id(&s, "c1", &format!("veja {}", s.pages.url("/wait/1"))).await;
    s.pages
        .until("the page request", |p| p.in_flight() == 1)
        .await;
    assert_eq!(delete(&s, &format!("/api/messages/{id}")).await, 204);
    s.pages.release();
    s.pages
        .until("the image", |p| p.hits("/img.png") == 1)
        .await;
    s.app.state.previews.idle().await;
    assert!(preview_rows(&s.app).await.is_empty());
    assert!(upload_names(&s.app).await.is_empty());
    assert!(files(&s.app).is_empty(), "{:?}", files(&s.app));
}

#[tokio::test]
async fn deleting_message_or_channel_removes_preview_files() {
    let mut s = setup().await;
    let first = send_id(&s, "c1", &format!("veja {}", s.pages.url("/page"))).await;
    let first_name = image_name(&next_update(&mut s.ws).await);
    send_id(&s, "c2", &format!("veja {}", s.pages.url("/page2"))).await;
    let second_name = image_name(&next_update(&mut s.ws).await);
    assert!(file_path(&s.app, &first_name).exists());
    assert!(file_path(&s.app, &second_name).exists());

    assert_eq!(delete(&s, &format!("/api/messages/{first}")).await, 204);
    assert!(!file_path(&s.app, &first_name).exists());
    assert!(file_path(&s.app, &second_name).exists());

    assert_eq!(delete(&s, &format!("/api/channels/{}", s.ch)).await, 204);
    assert!(!file_path(&s.app, &second_name).exists());
    assert!(upload_names(&s.app).await.is_empty());
    assert!(preview_rows(&s.app).await.is_empty());
}

#[tokio::test]
async fn idempotent_retry_does_not_refetch() {
    let mut s = setup().await;
    let body = format!("veja {}", s.pages.url("/page"));
    send_id(&s, "c1", &body).await;
    next_update(&mut s.ws).await;
    let (status, _) = send(&s, "c1", &body).await;
    assert_eq!(status, 200);
    no_update(&mut s.ws, Duration::from_secs(1)).await;
    s.app.state.previews.idle().await;
    assert_eq!(s.pages.hits("/page"), 1);
}

#[tokio::test]
async fn four_fetches_at_a_time() {
    let s = setup().await;
    for n in 1..=6 {
        let body = format!("veja {}", s.pages.url(&format!("/wait/{n}")));
        send_id(&s, &format!("c{n}"), &body).await;
    }
    s.pages.until("four requests", |p| p.in_flight() == 4).await;
    // A fifth would come now if the limit were missing.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(s.pages.in_flight(), 4);
    s.pages.release();
    let waits = |p: &Pages| {
        (1..=6)
            .map(|n| p.hits(&format!("/wait/{n}")))
            .sum::<usize>()
    };
    s.pages.until("six requests", |p| waits(p) == 6).await;
    s.app.state.previews.idle().await;
    assert_eq!(s.pages.max_in_flight(), 4);
    assert_eq!(preview_rows(&s.app).await.len(), 6);
}
