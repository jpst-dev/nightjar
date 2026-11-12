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
    // The first send also moved the author's own read position.
    assert!(matches!(
        ws_next(&mut ws).await,
        ServerMessage::ReadUpdated { .. }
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
            ..
        } => assert_eq!((channel_id, message_id), (room, id)),
        other => panic!("expected message_deleted, got {other:?}"),
    }
    let (_, page) = get_page(&app, &bob, room, "").await;
    assert_eq!(ids(&page), Vec::<i64>::new());
}

#[tokio::test]
async fn message_deleted_carries_the_channels_new_latest_id() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let other = create_voice(&app, &admin).await;
    let (_, m1) = post_msg(&app, &admin, room, "c1", "um").await;
    let (_, m2) = post_msg(&app, &admin, room, "c2", "dois").await;
    let (_, m3) = post_msg(&app, &admin, room, "c3", "três").await;
    // A newer message in another channel never counts as this channel's latest.
    post_msg(&app, &admin, other, "c4", "outra sala").await;
    let [m1, m2, m3] = [m1, m2, m3].map(|m| m["id"].as_i64().unwrap());
    let mut ws = connected(&app, &admin).await;

    // An older message: the newest stays.
    let mut expect_deleted = async |id: i64, latest: i64| {
        let (status, _) = delete_msg(&app, &admin, id).await;
        assert_eq!(status, 204);
        match ws_next(&mut ws).await {
            ServerMessage::MessageDeleted {
                channel_id,
                message_id,
                latest_message_id,
            } => assert_eq!(
                (channel_id, message_id, latest_message_id),
                (room, id, latest)
            ),
            other => panic!("expected message_deleted, got {other:?}"),
        }
    };
    expect_deleted(m1, m3).await;
    // The newest: the previous one becomes the latest.
    expect_deleted(m3, m2).await;
    // The only one left: 0.
    expect_deleted(m2, 0).await;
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

/// POST /api/channels/{channel}/read with `{message_id}`; returns the status and the JSON body.
async fn post_read(
    app: &TestApp,
    token: &str,
    channel: impl std::fmt::Display,
    message_id: i64,
) -> (u16, Value) {
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/read")))
        .bearer_auth(token)
        .json(&json!({ "message_id": message_id }))
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

/// The stored read position of `user_id` in `channel` (None: no row).
async fn read_pos(app: &TestApp, user_id: i64, channel: i64) -> Option<i64> {
    sqlx::query_scalar(
        "SELECT last_read_message_id FROM channel_reads WHERE user_id = ? AND channel_id = ?",
    )
    .bind(user_id)
    .bind(channel)
    .fetch_optional(&app.pool)
    .await
    .unwrap()
}

/// `count` messages posted by `token` in `channel`; returns their ids.
async fn post_many(app: &TestApp, token: &str, channel: i64, count: usize) -> Vec<i64> {
    let mut ids = Vec::new();
    for i in 0..count {
        let (status, msg) = post_msg(app, token, channel, &format!("m{i}"), "oi").await;
        assert_eq!(status, 201, "{msg}");
        ids.push(msg["id"].as_i64().unwrap());
    }
    ids
}

fn assert_read_updated(msg: ServerMessage, channel: i64, last_read: i64) {
    match msg {
        ServerMessage::ReadUpdated {
            channel_id,
            last_read_message_id,
            ..
        } => assert_eq!((channel_id, last_read_message_id), (channel, last_read)),
        other => panic!("expected read_updated, got {other:?}"),
    }
}

#[tokio::test]
async fn read_moves_forward_only() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let m = post_many(&app, &bob, room, 3).await;
    assert_eq!(read_pos(&app, admin_id, room).await, Some(0));

    for (target, want) in [(m[1], m[1]), (m[0], m[1]), (0, m[1]), (m[2], m[2])] {
        let (status, body) = post_read(&app, &admin, room, target).await;
        assert_eq!(status, 204, "{target}: {body}");
        assert_eq!(read_pos(&app, admin_id, room).await, Some(want), "{target}");
    }
}

#[tokio::test]
async fn read_past_the_newest_is_clamped() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let empty = create_channel(&app, &admin, "voice", "Vazia").await;
    let other = create_channel(&app, &admin, "voice", "Outra").await;
    let m = post_many(&app, &bob, room, 2).await;
    // A newer message in another channel is not the room's newest.
    let (_, elsewhere) = post_msg(&app, &bob, other, "x", "oi").await;
    assert!(elsewhere["id"].as_i64().unwrap() > m[1]);

    let (status, _) = post_read(&app, &admin, room, i64::MAX).await;
    assert_eq!(status, 204);
    assert_eq!(read_pos(&app, admin_id, room).await, Some(m[1]));

    // No messages: clamped to 0; a negative id is 0 as well.
    for target in [5, -3] {
        let (status, _) = post_read(&app, &admin, empty, target).await;
        assert_eq!(status, 204, "{target}");
        assert_eq!(read_pos(&app, admin_id, empty).await, Some(0), "{target}");
    }
}

#[tokio::test]
async fn read_unknown_channel_is_404() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;

    for channel in ["999", "abc"] {
        let (status, body) = post_read(&app, &admin, channel, 1).await;
        assert_eq!(
            (status, body),
            (404, json!({ "code": "not_found" })),
            "{channel}"
        );
    }
    assert_eq!(read_pos(&app, admin_id, 999).await, None);

    // A bad body is refused like any other JSON route.
    let room = create_voice(&app, &admin).await;
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{room}/read")))
        .bearer_auth(&admin)
        .json(&json!({ "message_id": "x" }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status().as_u16(), 400);
    let body: Value = res.json().await.unwrap();
    assert_eq!(body, json!({ "code": "invalid_body" }));
}

#[tokio::test]
async fn sending_moves_the_authors_read_position() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (bob, bob_id) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let mut mine = connected(&app, &admin).await;
    let mut theirs = connected(&app, &bob).await;

    let (status, msg) = post_msg(&app, &admin, room, "c1", "oi").await;
    assert_eq!(status, 201, "{msg}");
    let id = msg["id"].as_i64().unwrap();
    assert_eq!(read_pos(&app, admin_id, room).await, Some(id));
    assert_eq!(read_pos(&app, bob_id, room).await, Some(0));

    // message_created first, then read_updated, only on the author's connections.
    assert!(matches!(
        ws_next(&mut mine).await,
        ServerMessage::MessageCreated { .. }
    ));
    assert_read_updated(ws_next(&mut mine).await, room, id);
    assert!(matches!(
        ws_next(&mut theirs).await,
        ServerMessage::MessageCreated { .. }
    ));
    assert!(ws_try_next(&mut theirs, QUIET).await.is_none());
}

#[tokio::test]
async fn read_updated_reaches_only_my_connections() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let m = post_many(&app, &bob, room, 1).await;
    let mut pc1 = connected(&app, &admin).await;
    let mut pc2 = connected(&app, &admin).await;
    let mut other = connected(&app, &bob).await;

    let (status, _) = post_read(&app, &admin, room, m[0]).await;
    assert_eq!(status, 204);
    assert_read_updated(ws_next(&mut pc1).await, room, m[0]);
    assert_read_updated(ws_next(&mut pc2).await, room, m[0]);
    assert!(ws_try_next(&mut other, QUIET).await.is_none());
}

#[tokio::test]
async fn read_that_does_not_move_sends_no_event() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;
    let m = post_many(&app, &bob, room, 2).await;
    let mut ws = connected(&app, &admin).await;

    let (status, _) = post_read(&app, &admin, room, m[1]).await;
    assert_eq!(status, 204);
    assert_read_updated(ws_next(&mut ws).await, room, m[1]);

    for target in [m[1], m[0], 0, i64::MAX] {
        let (status, _) = post_read(&app, &admin, room, target).await;
        assert_eq!(status, 204, "{target}");
    }
    assert!(ws_try_next(&mut ws, QUIET).await.is_none());
}

// ---- Images (plan 4b) ----

const PNG_SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// Uploads a 100-byte PNG as `token` (640 × 480); returns its name.
async fn upload_png(app: &TestApp, token: &str) -> String {
    let mut bytes = PNG_SIG.to_vec();
    bytes.extend_from_slice(&[0, 0, 0, 13]);
    bytes.extend_from_slice(b"IHDR");
    bytes.extend_from_slice(&640u32.to_be_bytes());
    bytes.extend_from_slice(&480u32.to_be_bytes());
    bytes.resize(100, 7);
    let res = app
        .client
        .post(app.url("/api/uploads?width=640&height=480"))
        .bearer_auth(token)
        .header("content-type", "image/png")
        .body(bytes)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 201);
    let body: Value = res.json().await.unwrap();
    body["name"].as_str().unwrap().to_string()
}

/// POST /api/channels/{channel}/messages with an `image` field.
async fn post_img(
    app: &TestApp,
    token: &str,
    channel: i64,
    client_id: &str,
    body: &str,
    image: Value,
) -> (u16, Value) {
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/messages")))
        .bearer_auth(token)
        .json(&json!({ "client_id": client_id, "body": body, "image": image }))
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

/// The message an upload is attached to (`None` while unattached); panics if no row.
async fn attached_to(app: &TestApp, name: &str) -> Option<i64> {
    sqlx::query_scalar("SELECT message_id FROM uploads WHERE name = ?")
        .bind(name)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

async fn upload_exists(app: &TestApp, name: &str) -> bool {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM uploads WHERE name = ?)")
        .bind(name)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

fn file_exists(app: &TestApp, name: &str) -> bool {
    app.state.config.uploads.dir.join(name).exists()
}

fn image_json(name: &str) -> Value {
    json!({
        "url": format!("/files/{name}"),
        "width": 640,
        "height": 480,
        "content_type": "image/png",
    })
}

#[tokio::test]
async fn send_with_image_returns_it_and_broadcasts_it() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let name = upload_png(&app, &admin).await;
    let mut ws = connected(&app, &admin).await;

    let (status, sent) = post_img(&app, &admin, room, "img-1", " olha ", json!(name)).await;
    assert_eq!(status, 201, "{sent}");
    assert_eq!(sent["body"], json!("olha"));
    assert_eq!(sent["image"], image_json(&name));
    assert_eq!(attached_to(&app, &name).await, sent["id"].as_i64());

    match ws_next(&mut ws).await {
        ServerMessage::MessageCreated { message } => {
            assert_eq!(serde_json::to_value(&message).unwrap(), sent);
        }
        other => panic!("expected message_created, got {other:?}"),
    }

    // A text-only message carries `image: null`.
    let (status, text) = post_msg(&app, &admin, room, "txt-1", "só texto").await;
    assert_eq!(status, 201, "{text}");
    assert_eq!(text["image"], Value::Null);

    let (_, page) = get_page(&app, &admin, room, "").await;
    assert_eq!(page["messages"], json!([sent, text]));
    let (_, older) = get_page(&app, &admin, room, &format!("?before={}", text["id"])).await;
    assert_eq!(older["messages"], json!([sent]));
    let (_, newer) = get_page(&app, &admin, room, "?after=0").await;
    assert_eq!(newer["messages"], json!([sent, text]));
}

#[tokio::test]
async fn image_only_message_may_have_empty_text() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;

    for (i, text) in ["", "  \n "].into_iter().enumerate() {
        let name = upload_png(&app, &admin).await;
        let (status, sent) =
            post_img(&app, &admin, room, &format!("img-{i}"), text, json!(name)).await;
        assert_eq!(status, 201, "{text:?}: {sent}");
        assert_eq!(sent["body"], json!(""));
        assert_eq!(sent["image"], image_json(&name));
    }
}

#[tokio::test]
async fn text_only_message_still_refuses_empty() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;

    let (status, body) = post_msg(&app, &admin, room, "c1", " ").await;
    assert_eq!((status, body), (400, json!({ "code": "empty_message" })));
    let (status, body) = post_img(&app, &admin, room, "c1", " ", Value::Null).await;
    assert_eq!((status, body), (400, json!({ "code": "empty_message" })));
}

#[tokio::test]
async fn stale_or_foreign_image_name_is_refused() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let room = create_voice(&app, &admin).await;

    let bobs = upload_png(&app, &bob).await;
    let used = upload_png(&app, &admin).await;
    let (status, first) = post_img(&app, &admin, room, "first", "", json!(used)).await;
    assert_eq!(status, 201, "{first}");
    let preview = backend::uploads::new_name().unwrap();
    sqlx::query(
        "INSERT INTO uploads
         (name, uploader_id, message_id, purpose, content_type, size, width, height, created_at)
         VALUES (?, ?, NULL, 'preview', 'image/png', 100, 1, 1, ?)",
    )
    .bind(&preview)
    .bind(admin_id)
    .bind(backend::now())
    .execute(&app.pool)
    .await
    .unwrap();
    let unknown = backend::uploads::new_name().unwrap();
    let upper = used.to_uppercase();
    let mut ws = connected(&app, &admin).await;

    let refused = [
        unknown.as_str(),
        "../app.db",
        "",
        bobs.as_str(),
        used.as_str(),
        preview.as_str(),
        upper.as_str(),
    ];
    for (i, image) in refused.into_iter().enumerate() {
        for text in ["", "com texto"] {
            let (status, body) =
                post_img(&app, &admin, room, &format!("c{i}"), text, json!(image)).await;
            assert_eq!(
                (status, body),
                (400, json!({ "code": "invalid_image" })),
                "{image:?} {text:?}"
            );
        }
    }

    assert!(ws_try_next(&mut ws, QUIET).await.is_none());
    let (_, page) = get_page(&app, &admin, room, "").await;
    assert_eq!(page["messages"], json!([first]));
    assert_eq!(attached_to(&app, &bobs).await, None);
    assert_eq!(attached_to(&app, &preview).await, None);
    assert_eq!(attached_to(&app, &used).await, first["id"].as_i64());
}

#[tokio::test]
async fn retry_with_same_client_id_and_image_returns_the_stored_message() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let name = upload_png(&app, &admin).await;
    let (status, first) = post_img(&app, &admin, room, "retry-img", "oi", json!(name)).await;
    assert_eq!(status, 201, "{first}");
    let mut ws = connected(&app, &admin).await;

    let (status, again) = post_img(&app, &admin, room, "retry-img", "oi", json!(name)).await;
    assert_eq!(status, 200, "{again}");
    assert_eq!(again, first);
    // A retry carrying another (fresh) upload still returns the stored message and
    // attaches nothing.
    let fresh = upload_png(&app, &admin).await;
    let (status, again) = post_img(&app, &admin, room, "retry-img", "oi", json!(fresh)).await;
    assert_eq!(status, 200, "{again}");
    assert_eq!(again, first);
    assert!(ws_try_next(&mut ws, QUIET).await.is_none());

    assert_eq!(attached_to(&app, &fresh).await, None);
    let attached: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM uploads WHERE message_id = ?")
        .bind(first["id"].as_i64().unwrap())
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(attached, 1);
}

#[tokio::test]
async fn edit_may_empty_the_text_of_an_image_message() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let name = upload_png(&app, &admin).await;
    let (_, sent) = post_img(&app, &admin, room, "img-1", "legenda", json!(name)).await;
    let id = sent["id"].as_i64().unwrap();

    let (status, edited) = patch_msg(&app, &admin, id, "  ").await;
    assert_eq!(status, 200, "{edited}");
    assert_eq!(edited["body"], json!(""));
    assert_eq!(edited["image"], image_json(&name));
    assert!(edited["edited_at"].as_i64().is_some());
    let (_, page) = get_page(&app, &admin, room, "").await;
    assert_eq!(page["messages"][0], edited);

    let (_, text) = post_msg(&app, &admin, room, "txt-1", "só texto").await;
    let (status, body) = patch_msg(&app, &admin, text["id"].as_i64().unwrap(), "").await;
    assert_eq!((status, body), (400, json!({ "code": "empty_message" })));
}

#[tokio::test]
async fn deleting_a_message_removes_its_upload_and_file() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let room = create_voice(&app, &admin).await;
    let name = upload_png(&app, &admin).await;
    let other = upload_png(&app, &admin).await;
    let (_, sent) = post_img(&app, &admin, room, "img-1", "", json!(name)).await;
    // Present before, so the checks after the delete cannot pass vacuously.
    assert!(upload_exists(&app, &name).await && file_exists(&app, &name));

    let (status, _) = delete_msg(&app, &admin, sent["id"].as_i64().unwrap()).await;
    assert_eq!(status, 204);

    assert!(!upload_exists(&app, &name).await);
    assert!(
        !file_exists(&app, &name),
        "the file is removed before the reply"
    );
    assert!(upload_exists(&app, &other).await && file_exists(&app, &other));
}

// ---- Text channels (plan 4c): the server already serves them ----

#[tokio::test]
async fn messages_work_in_a_text_channel() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob, _) = register_member(&app, &admin, "bob").await;
    let text = create_channel(&app, &admin, "text", "geral").await;

    let (status, msg) = post_msg(&app, &admin, text, "t1", "oi, canal").await;
    assert_eq!(status, 201, "{msg}");
    assert_eq!(msg["channel_id"], json!(text));
    let id = msg["id"].as_i64().unwrap();

    let (status, page) = get_page(&app, &bob, text, "").await;
    assert_eq!(status, 200, "{page}");
    assert_eq!(page, json!({ "messages": [msg], "has_more": false }));

    let (status, body) = post_read(&app, &admin, text, id).await;
    assert_eq!(status, 204, "{body}");

    let (_ws, hello) = ws_hello(&app, &bob, 1).await;
    let ServerMessage::HelloOk { latest, .. } = hello else {
        panic!("expected hello_ok, got {hello:?}");
    };
    let pairs: Vec<(i64, i64)> = latest
        .iter()
        .map(|l| (l.channel_id, l.message_id))
        .collect();
    assert_eq!(pairs, vec![(text, id)]);
}

#[tokio::test]
async fn image_message_in_a_text_channel() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let text = create_channel(&app, &admin, "text", "fotos").await;
    let name = upload_png(&app, &admin).await;

    let (status, sent) = post_img(&app, &admin, text, "i1", "olha", json!(name)).await;
    assert_eq!(status, 201, "{sent}");
    assert_eq!(sent["channel_id"], json!(text));
    assert_eq!(sent["image"]["url"], json!(format!("/files/{name}")));
    assert_eq!(attached_to(&app, &name).await, sent["id"].as_i64());
}

#[tokio::test]
async fn deleting_a_text_channel_sends_channel_deleted_and_no_voice_events() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let text = create_channel(&app, &admin, "text", "geral").await;
    let mut ws = connected(&app, &admin).await;

    let res = app
        .client
        .delete(app.url(&format!("/api/channels/{text}")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);

    let mut events = Vec::new();
    while let Some(event) = ws_try_next(&mut ws, QUIET).await {
        events.push(event);
    }
    assert!(
        events.iter().any(
            |e| matches!(e, ServerMessage::ChannelDeleted { channel_id } if *channel_id == text)
        ),
        "no channel_deleted in {events:?}"
    );
    assert!(
        !events.iter().any(|e| matches!(
            e,
            ServerMessage::VoiceLeft { .. } | ServerMessage::ScreenShareStopped { .. }
        )),
        "voice events for a text channel: {events:?}"
    );
}
