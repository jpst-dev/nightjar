mod common;
#[path = "common/ws.rs"]
mod wsh;

use backend::api::ServerMessage;
use common::{PW, TestApp, create_channel, create_voice, register_admin};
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

/// POST /api/channels/{channel}/messages; returns the status and the JSON body.
async fn post_msg(
    app: &TestApp,
    token: &str,
    channel: impl std::fmt::Display,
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

/// GET /api/channels/{channel}/messages{query}; returns the status and the JSON body.
async fn get_page(
    app: &TestApp,
    token: &str,
    channel: impl std::fmt::Display,
    query: &str,
) -> (u16, Value) {
    let res = app
        .get_authed(&format!("/api/channels/{channel}/messages{query}"), token)
        .await;
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

async fn patch_msg(
    app: &TestApp,
    token: &str,
    id: impl std::fmt::Display,
    body: &str,
) -> (u16, Value) {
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

async fn delete_msg(app: &TestApp, token: &str, id: impl std::fmt::Display) -> (u16, Value) {
    let res = app
        .client
        .delete(app.url(&format!("/api/messages/{id}")))
        .bearer_auth(token)
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

/// Connects a websocket and consumes hello_ok.
async fn connected(app: &TestApp, token: &str) -> wsh::WsStream {
    let (ws, hello) = ws_hello(app, token, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }), "{hello:?}");
    ws
}

fn ids(page: &Value) -> Vec<i64> {
    page["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["id"].as_i64().unwrap())
        .collect()
}

const QUIET: Duration = Duration::from_millis(300);

#[tokio::test]
async fn post_returns_201_and_broadcasts_message_created() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let mut ws = connected(&app, &admin).await;

    let before = backend::now();
    let (status, body) = post_msg(&app, &admin, room, "abc-123", "oi, tudo bem?").await;
    assert_eq!(status, 201, "{body}");
    assert!(body["id"].as_i64().unwrap() > 0);
    assert_eq!(body["channel_id"], json!(room));
    assert_eq!(body["author_id"], json!(admin_id));
    assert_eq!(body["client_id"], json!("abc-123"));
    assert_eq!(body["body"], json!("oi, tudo bem?"));
    assert!(body["created_at"].as_i64().unwrap() >= before);
    assert_eq!(body["edited_at"], Value::Null);

    match ws_next(&mut ws).await {
        ServerMessage::MessageCreated { message } => {
            assert_eq!(serde_json::to_value(&message).unwrap(), body);
        }
        other => panic!("expected message_created, got {other:?}"),
    }
}

#[tokio::test]
async fn post_trims_and_counts_unicode_scalars() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;

    let (status, body) = post_msg(&app, &admin, room, "c1", "  \n oi \t\n").await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["body"], json!("oi"));

    // 4000 emoji are 16000 bytes but 4000 scalar values; the padding is trimmed first.
    let max = "😀".repeat(4000);
    let (status, body) = post_msg(&app, &admin, room, "c2", &format!("  {max}\n")).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["body"], json!(max));

    let (status, body) = post_msg(&app, &admin, room, "c3", &format!("{max}😀")).await;
    assert_eq!(status, 400);
    assert_eq!(body, json!({ "code": "message_too_long" }));
}

#[tokio::test]
async fn whitespace_only_is_empty_message() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;

    for text in ["", "   ", " \n\t\r\n "] {
        let (status, body) = post_msg(&app, &admin, room, "c1", text).await;
        assert_eq!(status, 400, "{text:?}");
        assert_eq!(body, json!({ "code": "empty_message" }), "{text:?}");
    }
}

#[tokio::test]
async fn bad_client_id_is_refused() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;

    let too_long = "a".repeat(65);
    // Checked before the body: an empty body still gets invalid_client_id.
    for (client_id, text) in [
        ("", "oi"),
        (too_long.as_str(), "oi"),
        ("a_b", "oi"),
        ("a b", ""),
    ] {
        let (status, body) = post_msg(&app, &admin, room, client_id, text).await;
        assert_eq!(status, 400, "{client_id:?}");
        assert_eq!(
            body,
            json!({ "code": "invalid_client_id" }),
            "{client_id:?}"
        );
    }

    let longest = "A-9".repeat(21) + "z"; // 64 chars
    let (status, body) = post_msg(&app, &admin, room, &longest, "oi").await;
    assert_eq!(status, 201, "{body}");
}

#[tokio::test]
async fn same_client_id_returns_the_stored_message_without_an_event() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let mut ws = connected(&app, &admin).await;

    let (status, first) = post_msg(&app, &admin, room, "retry-1", "primeira").await;
    assert_eq!(status, 201, "{first}");
    assert!(matches!(
        ws_next(&mut ws).await,
        ServerMessage::MessageCreated { .. }
    ));

    let (status, again) = post_msg(&app, &admin, room, "retry-1", "outro texto").await;
    assert_eq!(status, 200, "{again}");
    assert_eq!(again, first);
    assert!(ws_try_next(&mut ws, QUIET).await.is_none());

    let (_, page) = get_page(&app, &admin, room, "").await;
    assert_eq!(ids(&page), vec![first["id"].as_i64().unwrap()]);
}

#[tokio::test]
async fn same_client_id_from_another_author_is_a_new_message() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, bob_id) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;

    let (status, mine) = post_msg(&app, &admin, room, "same-id", "do admin").await;
    assert_eq!(status, 201, "{mine}");
    let (status, theirs) = post_msg(&app, &bob, room, "same-id", "do bob").await;
    assert_eq!(status, 201, "{theirs}");
    assert_ne!(mine["id"], theirs["id"]);
    assert_eq!(theirs["author_id"], json!(bob_id));
    assert_eq!(theirs["body"], json!("do bob"));
}

#[tokio::test]
async fn unknown_channel_is_404() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;

    for channel in ["999", "abc"] {
        let (status, body) = get_page(&app, &admin, channel, "").await;
        assert_eq!(
            (status, body),
            (404, json!({ "code": "not_found" })),
            "{channel}"
        );
        let (status, body) = post_msg(&app, &admin, channel, "c1", "oi").await;
        assert_eq!(
            (status, body),
            (404, json!({ "code": "not_found" })),
            "{channel}"
        );
    }
}

#[tokio::test]
async fn history_pages_by_cursor() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let other = create_channel(&app, &admin, "voice", "Outra").await;

    let mut tx = app.pool.begin().await.unwrap();
    for i in 1..=120 {
        sqlx::query(
            "INSERT INTO messages (channel_id, author_id, client_id, body, created_at)
             VALUES (?, ?, ?, ?, 1)",
        )
        .bind(room)
        .bind(admin_id)
        .bind(format!("c{i}"))
        .bind(format!("mensagem {i}"))
        .execute(&mut *tx)
        .await
        .unwrap();
    }
    tx.commit().await.unwrap();
    // A newer message in another channel never shows up nor counts for has_more.
    let (status, _) = post_msg(&app, &admin, other, "elsewhere", "noutra sala").await;
    assert_eq!(status, 201);

    let range = |a: i64, b: i64| (a..=b).collect::<Vec<i64>>();
    for (query, want, has_more) in [
        ("", range(71, 120), true),
        ("?before=71", range(21, 70), true),
        ("?before=21", range(1, 20), false),
        ("?after=100", range(101, 120), false),
        ("?after=0&limit=2", range(1, 2), true),
        ("?limit=100", range(21, 120), true),
        ("?before=1", vec![], false),
    ] {
        let (status, page) = get_page(&app, &admin, room, query).await;
        assert_eq!(status, 200, "{query}: {page}");
        assert_eq!(ids(&page), want, "{query}");
        assert_eq!(page["has_more"], json!(has_more), "{query}");
    }

    let (_, page) = get_page(&app, &admin, room, "?after=119").await;
    let msg = &page["messages"][0];
    assert_eq!(msg["body"], json!("mensagem 120"));
    assert_eq!(msg["client_id"], json!("c120"));
    assert_eq!(msg["channel_id"], json!(room));
}

#[tokio::test]
async fn history_refuses_bad_queries() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;

    for query in [
        "?before=5&after=1",
        "?limit=0",
        "?limit=101",
        "?limit=-1",
        "?limit=x",
        "?before=x",
        "?after=1.5",
        "?before=",
    ] {
        let (status, body) = get_page(&app, &admin, room, query).await;
        assert_eq!(status, 400, "{query}");
        assert_eq!(body, json!({ "code": "invalid_query" }), "{query}");
    }
    let (status, _) = get_page(&app, &admin, room, "?limit=1").await;
    assert_eq!(status, 200);
}

#[tokio::test]
async fn edit_own_message_sets_edited_at_and_broadcasts() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let (_, msg) = post_msg(&app, &bob, room, "c1", "oi").await;
    let id = msg["id"].as_i64().unwrap();
    let mut ws = connected(&app, &admin).await;

    let before = backend::now();
    let (status, edited) = patch_msg(&app, &bob, id, "  olá de novo \n").await;
    assert_eq!(status, 200, "{edited}");
    assert_eq!(edited["id"], json!(id));
    assert_eq!(edited["body"], json!("olá de novo"));
    assert_eq!(edited["client_id"], json!("c1"));
    assert_eq!(edited["created_at"], msg["created_at"]);
    assert!(edited["edited_at"].as_i64().unwrap() >= before);

    match ws_next(&mut ws).await {
        ServerMessage::MessageUpdated { message } => {
            assert_eq!(serde_json::to_value(&message).unwrap(), edited);
        }
        other => panic!("expected message_updated, got {other:?}"),
    }
    let (_, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(page["messages"][0], edited);
}

#[tokio::test]
async fn edit_by_another_user_or_admin_is_403() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let (cris, _) = register_member(&app, &admin, "cris").await;
    let room = create_voice(&app, &admin).await;
    let (_, msg) = post_msg(&app, &bob, room, "c1", "oi").await;
    let id = msg["id"].as_i64().unwrap();
    let mut ws = connected(&app, &admin).await;

    for token in [&cris, &admin] {
        let (status, body) = patch_msg(&app, token, id, "mudado").await;
        assert_eq!((status, body), (403, json!({ "code": "forbidden" })));
    }
    assert!(ws_try_next(&mut ws, QUIET).await.is_none());
    let (_, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(page["messages"][0], msg);
}

#[tokio::test]
async fn edit_to_empty_is_refused() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let (_, msg) = post_msg(&app, &admin, room, "c1", "oi").await;
    let id = msg["id"].as_i64().unwrap();

    let (status, body) = patch_msg(&app, &admin, id, " \n ").await;
    assert_eq!((status, body), (400, json!({ "code": "empty_message" })));
    let (status, body) = patch_msg(&app, &admin, id, &"x".repeat(4001)).await;
    assert_eq!((status, body), (400, json!({ "code": "message_too_long" })));

    let (_, page) = get_page(&app, &admin, room, "").await;
    assert_eq!(page["messages"][0], msg);
}

#[tokio::test]
async fn delete_own_message_broadcasts_message_deleted() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let (_, msg) = post_msg(&app, &bob, room, "c1", "oi").await;
    let id = msg["id"].as_i64().unwrap();
    let mut ws = connected(&app, &admin).await;

    let (status, _) = delete_msg(&app, &bob, id).await;
    assert_eq!(status, 204);
    match ws_next(&mut ws).await {
        ServerMessage::MessageDeleted {
            channel_id,
            message_id,
        } => assert_eq!((channel_id, message_id), (room, id)),
        other => panic!("expected message_deleted, got {other:?}"),
    }
    let (_, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(ids(&page), Vec::<i64>::new());
}

#[tokio::test]
async fn admin_deletes_anyones_message() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let (_, msg) = post_msg(&app, &bob, room, "c1", "oi").await;
    let id = msg["id"].as_i64().unwrap();
    let mut ws = connected(&app, &bob).await;

    let (status, _) = delete_msg(&app, &admin, id).await;
    assert_eq!(status, 204);
    assert!(matches!(
        ws_next(&mut ws).await,
        ServerMessage::MessageDeleted { message_id, .. } if message_id == id
    ));
    let (_, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(ids(&page), Vec::<i64>::new());
}

#[tokio::test]
async fn member_cannot_delete_others_message() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    // Not even an admin's message.
    let (_, msg) = post_msg(&app, &admin, room, "c1", "oi").await;
    let id = msg["id"].as_i64().unwrap();
    let mut ws = connected(&app, &admin).await;

    let (status, body) = delete_msg(&app, &bob, id).await;
    assert_eq!((status, body), (403, json!({ "code": "forbidden" })));
    assert!(ws_try_next(&mut ws, QUIET).await.is_none());
    let (_, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(ids(&page), vec![id]);
}

#[tokio::test]
async fn edit_and_delete_unknown_message_are_404() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;

    for id in ["999", "abc"] {
        let (status, body) = patch_msg(&app, &admin, id, "oi").await;
        assert_eq!(
            (status, body),
            (404, json!({ "code": "not_found" })),
            "{id}"
        );
        let (status, body) = delete_msg(&app, &admin, id).await;
        assert_eq!(
            (status, body),
            (404, json!({ "code": "not_found" })),
            "{id}"
        );
    }
}

#[tokio::test]
async fn voice_room_messages_work_for_members_outside_the_call() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, bob_id) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    // Nobody is in the call.
    assert!(
        app.presence_snapshot()
            .iter()
            .all(|p| p.participants.is_empty())
    );

    let (status, msg) = post_msg(&app, &bob, room, "c1", "alguém aí?").await;
    assert_eq!(status, 201, "{msg}");
    assert_eq!(msg["author_id"], json!(bob_id));
    let (status, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(status, 200, "{page}");
    assert_eq!(page, json!({ "messages": [msg], "has_more": false }));
    let (status, page) = get_page(&app, &admin, room, "").await;
    assert_eq!(status, 200, "{page}");
    assert_eq!(ids(&page), vec![msg["id"].as_i64().unwrap()]);
}
