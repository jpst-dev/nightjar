mod common;
#[path = "common/ws.rs"]
mod wsh;

use std::time::{Duration, Instant};

use backend::api::{PresenceState, ServerMessage};
use backend::presence::PresenceChange;
use backend::viewers::GRACE;
use common::{PW, TestApp, WAIT, create_voice, joined, register_admin, webhook};
use futures_util::SinkExt;
use serde_json::{Value, json};
use tokio::sync::broadcast::error::TryRecvError;
use tokio_tungstenite::tungstenite::Message;
use wsh::{ws_hello, ws_try_next_raw};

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

async fn connected_with_hello(app: &TestApp, token: &str) -> (wsh::WsStream, ServerMessage) {
    let (ws, hello) = ws_hello(app, token, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }), "{hello:?}");
    (ws, hello)
}

fn hello_viewers(hello: &ServerMessage) -> Vec<i64> {
    match hello {
        ServerMessage::HelloOk { share_viewers, .. } => share_viewers.clone(),
        other => panic!("not hello_ok: {other:?}"),
    }
}

/// Puts `user` in `room` and, when `sharing`, starts their screen share (webhooks).
async fn in_room(app: &TestApp, room: &str, user: i64, sharing: bool) {
    let sid = format!("PA_{user}");
    let res = webhook(app, "valid", joined(room, user, &sid)).await;
    assert!(res.status().is_success(), "{}", res.status());
    if sharing {
        let body = json!({
            "event": "track_published", "room": room, "identity": user.to_string(),
            "sid": sid, "screen_share": true,
        });
        let res = webhook(app, "valid", body).await;
        assert!(res.status().is_success(), "{}", res.status());
    }
}

async fn send_watching(ws: &mut wsh::WsStream, sharer: i64, watching: bool) {
    ws.send(Message::text(
        json!({ "type": "watching", "user_id": sharer, "watching": watching }).to_string(),
    ))
    .await
    .unwrap();
}

/// Skips other events until a `share_viewers`; returns its list.
async fn next_viewers(ws: &mut wsh::WsStream) -> Vec<i64> {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next_raw(ws, left).await {
            Some(ServerMessage::ShareViewers { user_ids, .. }) => return user_ids,
            Some(_) => continue,
            None => panic!("no share_viewers within the timeout"),
        }
    }
}

/// Asserts no `share_viewers` arrives within `wait` (other events are skipped).
async fn no_viewers_for(ws: &mut wsh::WsStream, wait: Duration) {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next_raw(ws, left).await {
            Some(msg @ ServerMessage::ShareViewers { .. }) => panic!("unexpected {msg:?}"),
            Some(_) => continue,
            None => return,
        }
    }
}

/// Skips other events until `user_id` goes offline.
async fn until_offline(ws: &mut wsh::WsStream, user_id: i64) {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next_raw(ws, left).await {
            Some(ServerMessage::PresenceUpdated {
                user_id: u,
                state: PresenceState::Offline,
            }) if u == user_id => return,
            Some(msg @ ServerMessage::ShareViewers { .. }) => panic!("unexpected {msg:?}"),
            Some(_) => continue,
            None => panic!("user {user_id} never went offline"),
        }
    }
}

const QUIET: Duration = Duration::from_millis(300);

/// Admin shares in a voice room with Ana and Bia; returns the room and the three ids.
async fn sharing_setup(app: &TestApp) -> (String, [(String, i64); 3]) {
    let (admin, admin_id) = register_admin(app).await;
    let (ana, ana_id) = register_member(app, &admin, "ana").await;
    let (bia, bia_id) = register_member(app, &admin, "bia").await;
    let ch = create_voice(app, &admin).await;
    let room = format!("voice-{ch}");
    in_room(app, &room, admin_id, true).await;
    in_room(app, &room, ana_id, false).await;
    in_room(app, &room, bia_id, false).await;
    (room, [(admin, admin_id), (ana, ana_id), (bia, bia_id)])
}

#[tokio::test]
async fn share_viewers_reaches_only_the_sharer() {
    let app = TestApp::spawn().await;
    let (_, [(admin, admin_id), (ana, ana_id), (bia, _)]) = sharing_setup(&app).await;
    let (mut admin_ws, _) = connected_with_hello(&app, &admin).await;
    let (mut ana_ws, _) = connected_with_hello(&app, &ana).await;
    let (mut bia_ws, _) = connected_with_hello(&app, &bia).await;

    send_watching(&mut ana_ws, admin_id, true).await;
    assert_eq!(next_viewers(&mut admin_ws).await, vec![ana_id]);
    no_viewers_for(&mut bia_ws, QUIET).await;
    no_viewers_for(&mut ana_ws, QUIET).await;

    send_watching(&mut ana_ws, admin_id, false).await;
    assert_eq!(next_viewers(&mut admin_ws).await, Vec::<i64>::new());
    no_viewers_for(&mut bia_ws, QUIET).await;
}

#[tokio::test]
async fn hello_ok_carries_my_viewer_list() {
    let app = TestApp::spawn().await;
    let (_, [(admin, admin_id), (ana, ana_id), (bia, _)]) = sharing_setup(&app).await;
    let (mut admin_ws, hello) = connected_with_hello(&app, &admin).await;
    assert!(hello_viewers(&hello).is_empty(), "{hello:?}");
    let (mut ana_ws, _) = connected_with_hello(&app, &ana).await;
    send_watching(&mut ana_ws, admin_id, true).await;
    assert_eq!(next_viewers(&mut admin_ws).await, vec![ana_id]);

    // A second connection of the sharer gets the list without an update.
    let (_admin2, hello) = connected_with_hello(&app, &admin).await;
    assert_eq!(hello_viewers(&hello), vec![ana_id]);
    // Someone not sharing gets an empty list.
    let (_bia_ws, hello) = connected_with_hello(&app, &bia).await;
    assert!(hello_viewers(&hello).is_empty(), "{hello:?}");
}

/// The hello's list and its subscription split the updates: one already in the list is
/// not replayed on the subscription, a later one arrives on it. (Both are taken under the
/// viewers lock, under which every update is sent, so this holds for concurrent updates
/// too.)
#[tokio::test]
async fn subscribe_with_viewers_never_replays_a_listed_update() {
    let app = TestApp::spawn().await;
    let (sharer, v, w, room) = (10, 20, 30, 1);
    let changes = [
        PresenceChange::Joined {
            channel_id: room,
            user_id: sharer,
        },
        PresenceChange::Joined {
            channel_id: room,
            user_id: v,
        },
        PresenceChange::Joined {
            channel_id: room,
            user_id: w,
        },
        PresenceChange::ShareStarted {
            channel_id: room,
            user_id: sharer,
        },
    ];
    app.state
        .update_viewers(|x| x.presence_changed(&changes, Instant::now()));
    app.state
        .update_viewers(|x| x.set_watching(v, 1, sharer, true, Instant::now()));

    let (mut rx, list) = app.state.subscribe_with_viewers(sharer);
    assert_eq!(list, vec![v]);
    assert!(matches!(rx.try_recv(), Err(TryRecvError::Empty)));

    app.state
        .update_viewers(|x| x.set_watching(w, 2, sharer, true, Instant::now()));
    match rx.try_recv() {
        Ok(ServerMessage::ShareViewers {
            user_ids, user_id, ..
        }) => {
            assert_eq!((user_id, user_ids), (sharer, vec![v, w]));
        }
        other => panic!("expected share_viewers, got {other:?}"),
    }
}

#[tokio::test]
async fn closing_the_viewer_socket_removes_after_grace() {
    let app = TestApp::spawn().await;
    let (_, [(admin, admin_id), (ana, ana_id), _]) = sharing_setup(&app).await;
    let (mut admin_ws, _) = connected_with_hello(&app, &admin).await;
    let (mut ana_ws, _) = connected_with_hello(&app, &ana).await;
    send_watching(&mut ana_ws, admin_id, true).await;
    assert_eq!(next_viewers(&mut admin_ws).await, vec![ana_id]);

    ana_ws.close(None).await.unwrap();
    // Ana's connection is gone (the viewers registry lets go of it first)...
    until_offline(&mut admin_ws, ana_id).await;
    // ...but her flag lingers: nothing changes for the sharer yet.
    no_viewers_for(&mut admin_ws, Duration::from_secs(1)).await;
    assert_eq!(
        app.state.read_viewers(|v| v.list_for(admin_id)),
        vec![ana_id]
    );

    app.state
        .update_viewers(|v| v.expire(Instant::now() + GRACE));
    assert_eq!(next_viewers(&mut admin_ws).await, Vec::<i64>::new());
}
