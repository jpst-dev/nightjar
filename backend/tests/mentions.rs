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

// --- Mention counts and mute ---

/// Renames `channel` as a sentinel: every connection gets `channel_updated` after all the
/// events sent before it. Returns each connection's events up to (not including) it.
async fn settle(
    app: &TestApp,
    admin: &str,
    channel: i64,
    wss: &mut [&mut wsh::WsStream],
) -> Vec<Vec<ServerMessage>> {
    let res = app
        .client
        .patch(app.url(&format!("/api/channels/{channel}")))
        .bearer_auth(admin)
        .json(&json!({ "name": "Sentinela" }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 200);
    let mut all = Vec::new();
    for ws in wss.iter_mut() {
        let mut events = Vec::new();
        loop {
            match ws_next(ws).await {
                ServerMessage::ChannelUpdated { channel: c } if c.id == channel => break,
                other => events.push(other),
            }
        }
        all.push(events);
    }
    all
}

/// The `mention_count` values for `channel` among `events`, in order.
fn counts_in(events: &[ServerMessage], channel: i64) -> Vec<i64> {
    events
        .iter()
        .filter_map(|e| match e {
            ServerMessage::MentionCount {
                channel_id, count, ..
            } if *channel_id == channel => Some(*count),
            _ => None,
        })
        .collect()
}

fn any_mention_count(events: &[ServerMessage]) -> bool {
    events
        .iter()
        .any(|e| matches!(e, ServerMessage::MentionCount { .. }))
}

/// `hello_ok`'s `mentions` (as pairs) and `muted` for `token`.
async fn hello_counts(app: &TestApp, token: &str) -> (Vec<(i64, i64)>, Vec<i64>) {
    let (_ws, reply) = ws_hello(app, token, 1).await;
    let ServerMessage::HelloOk {
        mentions, muted, ..
    } = reply
    else {
        panic!("expected hello_ok, got {reply:?}");
    };
    (
        mentions.iter().map(|m| (m.channel_id, m.count)).collect(),
        muted,
    )
}

async fn delete_msg(app: &TestApp, token: &str, id: i64) -> u16 {
    app.client
        .delete(app.url(&format!("/api/messages/{id}")))
        .bearer_auth(token)
        .send()
        .await
        .unwrap()
        .status()
        .as_u16()
}

async fn post_mute(app: &TestApp, token: &str, channel: &str, body: Value) -> (u16, Value) {
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{channel}/mute")))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

#[tokio::test]
async fn mention_raises_the_count() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;
    let mut ws_b = connected(&app, &bia).await;

    let (status, body) = post_msg(&app, &bia, room, "c-1", "oi @ana").await;
    assert_eq!(status, 201, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b]).await;
    assert_eq!(counts_in(&events[0], room), vec![1], "{:?}", events[0]);
    assert!(!any_mention_count(&events[1]), "{:?}", events[1]);
}

#[tokio::test]
async fn own_todos_counts_for_others_only() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let (caio, _) = register_member(&app, &admin, "caio").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;
    let mut ws_b = connected(&app, &bia).await;
    let mut ws_c = connected(&app, &caio).await;

    let (status, body) = post_msg(&app, &ana, room, "c-1", "@todos @ana").await;
    assert_eq!(status, 201, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b, &mut ws_c]).await;
    assert!(!any_mention_count(&events[0]), "{:?}", events[0]);
    assert_eq!(counts_in(&events[1], room), vec![1], "{:?}", events[1]);
    assert_eq!(counts_in(&events[2], room), vec![1], "{:?}", events[2]);

    let (mentions, _) = hello_counts(&app, &ana).await;
    assert_eq!(mentions, vec![], "the author's own message never counts");
    let (mentions, _) = hello_counts(&app, &bia).await;
    assert_eq!(mentions, vec![(room, 1)]);
}

#[tokio::test]
async fn edit_removing_a_mention_lowers_the_count() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;
    let mut ws_b = connected(&app, &bia).await;

    let (_, sent) = post_msg(&app, &bia, room, "c-1", "@ana").await;
    let id = sent["id"].as_i64().unwrap();
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b]).await;
    assert_eq!(counts_in(&events[0], room), vec![1]);

    let (status, body) = patch_msg(&app, &bia, id, "oi").await;
    assert_eq!(status, 200, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b]).await;
    assert_eq!(counts_in(&events[0], room), vec![0], "{:?}", events[0]);
    assert!(!any_mention_count(&events[1]), "{:?}", events[1]);
    assert_eq!(hello_counts(&app, &ana).await.0, vec![]);

    let (status, body) = patch_msg(&app, &bia, id, "de novo @ana").await;
    assert_eq!(status, 200, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b]).await;
    assert_eq!(counts_in(&events[0], room), vec![1], "{:?}", events[0]);
    assert!(
        !events[0]
            .iter()
            .any(|e| matches!(e, ServerMessage::MessageCreated { .. })),
        "an edit never sends message_created, so it never notifies: {:?}",
        events[0]
    );
    assert!(!any_mention_count(&events[1]), "{:?}", events[1]);
}

/// `@todos` edited into a direct mention: everyone who was counted gets their new count
/// (the union with `everyone` is every active user), so B gets its unchanged 1 and C drops
/// to 0.
#[tokio::test]
async fn edit_from_todos_to_a_direct_mention() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let (caio, _) = register_member(&app, &admin, "caio").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;
    let mut ws_b = connected(&app, &bia).await;
    let mut ws_c = connected(&app, &caio).await;

    let (_, sent) = post_msg(&app, &ana, room, "c-1", "@todos").await;
    let id = sent["id"].as_i64().unwrap();
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b, &mut ws_c]).await;
    assert_eq!(counts_in(&events[1], room), vec![1]);
    assert_eq!(counts_in(&events[2], room), vec![1]);

    let (status, body) = patch_msg(&app, &ana, id, "só @bia").await;
    assert_eq!(status, 200, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a, &mut ws_b, &mut ws_c]).await;
    assert!(!any_mention_count(&events[0]), "{:?}", events[0]);
    assert_eq!(counts_in(&events[1], room), vec![1], "{:?}", events[1]);
    assert_eq!(counts_in(&events[2], room), vec![0], "{:?}", events[2]);
    assert_eq!(hello_counts(&app, &bia).await.0, vec![(room, 1)]);
    assert_eq!(hello_counts(&app, &caio).await.0, vec![]);
}

#[tokio::test]
async fn deleting_a_mention_lowers_the_count() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;
    let mut ws_b = connected(&app, &bia).await;
    let mut ws_admin = connected(&app, &admin).await;

    // Deleted by the author.
    let (_, sent) = post_msg(&app, &bia, room, "c-1", "@ana").await;
    settle(
        &app,
        &admin,
        room,
        &mut [&mut ws_a, &mut ws_b, &mut ws_admin],
    )
    .await;
    assert_eq!(
        delete_msg(&app, &bia, sent["id"].as_i64().unwrap()).await,
        204
    );
    let events = settle(
        &app,
        &admin,
        room,
        &mut [&mut ws_a, &mut ws_b, &mut ws_admin],
    )
    .await;
    assert_eq!(counts_in(&events[0], room), vec![0], "{:?}", events[0]);
    assert!(!any_mention_count(&events[1]), "{:?}", events[1]);
    assert!(!any_mention_count(&events[2]), "{:?}", events[2]);

    // Deleted by an admin.
    let (_, sent) = post_msg(&app, &bia, room, "c-2", "@ana @todos").await;
    let events = settle(
        &app,
        &admin,
        room,
        &mut [&mut ws_a, &mut ws_b, &mut ws_admin],
    )
    .await;
    assert_eq!(counts_in(&events[0], room), vec![1]);
    assert_eq!(counts_in(&events[2], room), vec![1]);
    assert_eq!(
        delete_msg(&app, &admin, sent["id"].as_i64().unwrap()).await,
        204
    );
    let events = settle(
        &app,
        &admin,
        room,
        &mut [&mut ws_a, &mut ws_b, &mut ws_admin],
    )
    .await;
    assert_eq!(counts_in(&events[0], room), vec![0], "{:?}", events[0]);
    assert!(!any_mention_count(&events[1]), "{:?}", events[1]);
    assert_eq!(counts_in(&events[2], room), vec![0], "{:?}", events[2]);
    assert_eq!(hello_counts(&app, &ana).await.0, vec![]);
}

#[tokio::test]
async fn reading_clears_the_count() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;

    let (_, first) = post_msg(&app, &bia, room, "c-1", "@ana").await;
    let (_, second) = post_msg(&app, &bia, room, "c-2", "@ana de novo").await;
    let events = settle(&app, &admin, room, &mut [&mut ws_a]).await;
    assert_eq!(counts_in(&events[0], room), vec![1, 2]);

    for (read_to, expected) in [(&first, 1), (&second, 0)] {
        let res = app
            .client
            .post(app.url(&format!("/api/channels/{room}/read")))
            .bearer_auth(&ana)
            .json(&json!({ "message_id": read_to["id"] }))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 204);
        let events = settle(&app, &admin, room, &mut [&mut ws_a]).await;
        assert_eq!(
            counts_in(&events[0], room),
            vec![expected],
            "{:?}",
            events[0]
        );
    }
    assert_eq!(hello_counts(&app, &ana).await.0, vec![]);
}

#[tokio::test]
async fn sending_moves_my_count() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;

    post_msg(&app, &bia, room, "c-1", "@ana").await;
    let events = settle(&app, &admin, room, &mut [&mut ws_a]).await;
    assert_eq!(counts_in(&events[0], room), vec![1]);

    let (status, body) = post_msg(&app, &ana, room, "c-2", "oi").await;
    assert_eq!(status, 201, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a]).await;
    assert_eq!(counts_in(&events[0], room), vec![0], "{:?}", events[0]);
    assert_eq!(hello_counts(&app, &ana).await.0, vec![]);
}

#[tokio::test]
async fn hello_ok_carries_mentions_and_muted() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let other = create_channel(&app, &admin, "voice", "Sala").await;

    assert_eq!(hello_counts(&app, &ana).await, (vec![], vec![]));

    post_msg(&app, &bia, room, "c-1", "@ana").await;
    let (status, body) = post_mute(&app, &ana, &room.to_string(), json!({ "muted": true })).await;
    assert_eq!(status, 204, "{body}");

    // A channel with no saved position: the mention sent before it reads as already
    // read, since hello saves the missing positions before counting.
    sqlx::query("DELETE FROM channel_reads WHERE user_id = ? AND channel_id = ?")
        .bind(ana_id)
        .bind(other)
        .execute(&app.pool)
        .await
        .unwrap();
    post_msg(&app, &bia, other, "c-2", "@ana na sala").await;

    assert_eq!(
        hello_counts(&app, &ana).await,
        (vec![(room, 1)], vec![room])
    );
}

#[tokio::test]
async fn mute_round_trip() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a1 = connected(&app, &ana).await;
    let mut ws_a2 = connected(&app, &ana).await;
    let mut ws_b = connected(&app, &bia).await;
    let mutes = |events: &[ServerMessage]| -> Vec<(i64, bool)> {
        events
            .iter()
            .filter_map(|e| match e {
                ServerMessage::MuteUpdated {
                    channel_id, muted, ..
                } => Some((*channel_id, *muted)),
                _ => None,
            })
            .collect()
    };

    let (status, body) = post_mute(&app, &ana, &room.to_string(), json!({ "muted": true })).await;
    assert_eq!(status, 204, "{body}");
    let events = settle(&app, &admin, room, &mut [&mut ws_a1, &mut ws_a2, &mut ws_b]).await;
    assert_eq!(mutes(&events[0]), vec![(room, true)], "{:?}", events[0]);
    assert_eq!(mutes(&events[1]), vec![(room, true)], "{:?}", events[1]);
    assert_eq!(mutes(&events[2]), vec![], "{:?}", events[2]);

    let (status, _) = post_mute(&app, &ana, &room.to_string(), json!({ "muted": true })).await;
    assert_eq!(status, 204);
    let events = settle(&app, &admin, room, &mut [&mut ws_a1, &mut ws_a2, &mut ws_b]).await;
    assert_eq!(mutes(&events[0]), vec![], "unchanged: no event");
    assert_eq!(mutes(&events[1]), vec![]);

    let (status, _) = post_mute(&app, &ana, &room.to_string(), json!({ "muted": false })).await;
    assert_eq!(status, 204);
    let events = settle(&app, &admin, room, &mut [&mut ws_a1, &mut ws_a2, &mut ws_b]).await;
    assert_eq!(mutes(&events[0]), vec![(room, false)]);
    assert_eq!(mutes(&events[1]), vec![(room, false)]);
    assert_eq!(mutes(&events[2]), vec![]);
    assert_eq!(hello_counts(&app, &ana).await.1, Vec::<i64>::new());

    let (status, body) = post_mute(&app, &ana, "999999", json!({ "muted": true })).await;
    assert_eq!((status, body), (404, json!({ "code": "not_found" })));
    let (status, body) = post_mute(&app, &ana, "abc", json!({ "muted": true })).await;
    assert_eq!((status, body), (404, json!({ "code": "not_found" })));
    let (status, body) = post_mute(&app, &ana, &room.to_string(), json!({})).await;
    assert_eq!((status, body), (400, json!({ "code": "invalid_body" })));
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{room}/mute")))
        .json(&json!({ "muted": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 401);
}

#[tokio::test]
async fn muted_channel_still_counts() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let mut ws_a = connected(&app, &ana).await;
    let (status, _) = post_mute(&app, &ana, &room.to_string(), json!({ "muted": true })).await;
    assert_eq!(status, 204);

    post_msg(&app, &bia, room, "c-1", "@ana").await;
    post_msg(&app, &bia, room, "c-2", "@todos").await;
    let events = settle(&app, &admin, room, &mut [&mut ws_a]).await;
    assert_eq!(counts_in(&events[0], room), vec![1, 2], "{:?}", events[0]);
    assert_eq!(
        hello_counts(&app, &ana).await,
        (vec![(room, 2)], vec![room])
    );
}

#[tokio::test]
async fn deleting_a_channel_drops_mutes() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, _) = register_member(&app, &admin, "ana").await;
    let room = create_channel(&app, &admin, "text", "Geral").await;
    let (status, _) = post_mute(&app, &ana, &room.to_string(), json!({ "muted": true })).await;
    assert_eq!(status, 204);
    let mute_rows = || async {
        sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM channel_mutes")
            .fetch_one(&app.pool)
            .await
            .unwrap()
    };
    assert_eq!(mute_rows().await, 1);

    let res = app
        .client
        .delete(app.url(&format!("/api/channels/{room}")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    assert_eq!(mute_rows().await, 0);
}
