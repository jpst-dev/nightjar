mod common;
#[path = "common/ws.rs"]
mod wsh;

use std::time::Duration;

use backend::api::{PresenceState, ServerMessage, UserPresence, UserStatus};
use backend::state::OnlineGuard;
use common::{PW, TestApp, WAIT, register_admin};
use futures_util::SinkExt;
use serde_json::{Value, json};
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

async fn connected(app: &TestApp, token: &str) -> wsh::WsStream {
    connected_with_hello(app, token).await.0
}

async fn connected_with_hello(app: &TestApp, token: &str) -> (wsh::WsStream, ServerMessage) {
    let (ws, hello) = ws_hello(app, token, 1).await;
    assert!(matches!(hello, ServerMessage::HelloOk { .. }), "{hello:?}");
    (ws, hello)
}

/// Skips other events until a `PresenceUpdated` for `user_id`.
async fn next_presence(ws: &mut wsh::WsStream, user_id: i64) -> PresenceState {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next_raw(ws, left).await {
            Some(ServerMessage::PresenceUpdated { user_id: u, state }) if u == user_id => {
                return state;
            }
            Some(_) => continue,
            None => panic!("no presence_updated for user {user_id} within the timeout"),
        }
    }
}

/// Asserts no `PresenceUpdated` for `user_id` arrives within `wait`.
async fn no_presence_for(ws: &mut wsh::WsStream, user_id: i64, wait: Duration) {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next_raw(ws, left).await {
            Some(ServerMessage::PresenceUpdated { user_id: u, state }) if u == user_id => {
                panic!("unexpected presence for user {user_id}: {state:?}")
            }
            Some(_) => continue,
            None => return,
        }
    }
}

async fn send_idle(ws: &mut wsh::WsStream, idle: bool) {
    ws.send(Message::text(
        json!({ "type": "idle", "idle": idle }).to_string(),
    ))
    .await
    .unwrap();
}

fn hello_fields(hello: &ServerMessage) -> (UserStatus, Vec<UserPresence>) {
    match hello {
        ServerMessage::HelloOk {
            status, presence, ..
        } => (*status, presence.clone()),
        other => panic!("not hello_ok: {other:?}"),
    }
}

const QUIET: Duration = Duration::from_millis(300);

#[tokio::test]
async fn hello_ok_lists_presence_and_my_status() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let _admin_ws = connected(&app, &admin).await;
    let (_ana_ws, hello) = connected_with_hello(&app, &ana).await;
    let (status, presence) = hello_fields(&hello);
    assert_eq!(status, UserStatus::Online);
    let has = |id, state| presence.iter().any(|p| p.user_id == id && p.state == state);
    assert!(has(admin_id, PresenceState::Online), "{presence:?}");
    assert!(has(ana_id, PresenceState::Online), "{presence:?}");
}

#[tokio::test]
async fn connect_and_close_are_broadcast() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let mut admin_ws = connected(&app, &admin).await;
    let mut ana_ws = connected(&app, &ana).await;
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Online
    );
    ana_ws.close(None).await.unwrap();
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Offline
    );
}

#[tokio::test]
async fn a_second_connection_sends_nothing() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let mut a1 = connected(&app, &ana).await;
    let mut admin_ws = connected(&app, &admin).await;
    let mut a2 = connected(&app, &ana).await;
    no_presence_for(&mut admin_ws, ana_id, QUIET).await;
    a2.close(None).await.unwrap();
    no_presence_for(&mut admin_ws, ana_id, QUIET).await;
    a1.close(None).await.unwrap();
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Offline
    );
}

#[tokio::test]
async fn idle_on_every_connection_makes_away() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let mut a1 = connected(&app, &ana).await;
    let mut a2 = connected(&app, &ana).await;
    let mut admin_ws = connected(&app, &admin).await;
    send_idle(&mut a1, true).await;
    no_presence_for(&mut admin_ws, ana_id, QUIET).await;
    send_idle(&mut a2, true).await;
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Away
    );
    send_idle(&mut a1, false).await;
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Online
    );
}

#[tokio::test]
async fn invisible_user_never_shows_to_others() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    sqlx::query("UPDATE users SET status = 'invisible' WHERE id = ?")
        .bind(ana_id)
        .execute(&app.pool)
        .await
        .unwrap();
    let mut admin_ws = connected(&app, &admin).await;
    let (mut ana_ws, ana_hello) = connected_with_hello(&app, &ana).await;
    no_presence_for(&mut admin_ws, ana_id, QUIET).await;
    assert_eq!(hello_fields(&ana_hello).0, UserStatus::Invisible);
    let (_second, hello) = connected_with_hello(&app, &admin).await;
    assert!(
        hello_fields(&hello).1.iter().all(|p| p.user_id != ana_id),
        "{hello:?}"
    );
    ana_ws.close(None).await.unwrap();
    no_presence_for(&mut admin_ws, ana_id, QUIET).await;
}

#[tokio::test]
async fn disabling_a_user_takes_them_offline() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let mut admin_ws = connected(&app, &admin).await;
    let _ana_ws = connected(&app, &ana).await;
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Online
    );
    let res = app
        .client
        .post(app.url(&format!("/api/users/{ana_id}/disable")))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert!(res.status().is_success(), "{}", res.status());
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Offline
    );
}

#[tokio::test]
async fn an_unknown_client_frame_is_ignored() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let mut admin_ws = connected(&app, &admin).await;
    let mut ana_ws = connected(&app, &ana).await;
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Online
    );
    ana_ws
        .send(Message::text(json!({ "type": "nope" }).to_string()))
        .await
        .unwrap();
    ana_ws.send(Message::text("garbage")).await.unwrap();
    send_idle(&mut ana_ws, true).await;
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Away
    );
}

#[tokio::test]
async fn online_guard_disconnects_on_drop() {
    let app = TestApp::spawn().await;
    let mut conn = 0;
    app.state.update_online(|o| {
        let (c, e) = o.connect(7, UserStatus::Online);
        conn = c;
        e
    });
    assert_eq!(
        app.state.read_online(|o| o.state_of(7)),
        PresenceState::Online
    );
    let guard = OnlineGuard::new(app.state.clone(), 7, conn);
    drop(guard);
    assert_eq!(
        app.state.read_online(|o| o.state_of(7)),
        PresenceState::Offline
    );
}

async fn post_status(app: &TestApp, token: Option<&str>, body: &Value) -> reqwest::Response {
    let mut req = app.client.post(app.url("/api/me/status")).json(body);
    if let Some(token) = token {
        req = req.bearer_auth(token);
    }
    req.send().await.unwrap()
}

async fn next_status_updated(ws: &mut wsh::WsStream) -> UserStatus {
    match wsh::ws_try_next(ws, WAIT).await {
        Some(ServerMessage::StatusUpdated { status, .. }) => status,
        other => panic!("expected status_updated, got {other:?}"),
    }
}

#[tokio::test]
async fn set_status_round_trip() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let (bia, _) = register_member(&app, &admin, "bia").await;
    let mut a1 = connected(&app, &ana).await;
    let mut a2 = connected(&app, &ana).await;
    let mut b = connected(&app, &bia).await;
    let mut admin_ws = connected(&app, &admin).await;

    let res = post_status(&app, Some(&ana), &json!({"status": "dnd"})).await;
    assert_eq!(res.status(), 204);
    let stored: String = sqlx::query_scalar("SELECT status FROM users WHERE id = ?")
        .bind(ana_id)
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(stored, "dnd");
    assert_eq!(next_status_updated(&mut a1).await, UserStatus::Dnd);
    assert_eq!(next_status_updated(&mut a2).await, UserStatus::Dnd);
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Dnd
    );
    assert!(wsh::ws_try_next(&mut b, QUIET).await.is_none());

    let res = post_status(&app, Some(&ana), &json!({"status": "invisible"})).await;
    assert_eq!(res.status(), 204);
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Offline
    );
    let res = post_status(&app, Some(&ana), &json!({"status": "online"})).await;
    assert_eq!(res.status(), 204);
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Online
    );
}

#[tokio::test]
async fn set_status_rejects_bad_bodies_and_anonymous() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    for body in [json!({"status": "busy"}), json!({})] {
        let res = post_status(&app, Some(&admin), &body).await;
        assert_eq!(res.status(), 400, "{body}");
        let got: Value = res.json().await.unwrap();
        assert_eq!(got, json!({"code": "invalid_body"}));
    }
    let res = post_status(&app, None, &json!({"status": "away"})).await;
    assert_eq!(res.status(), 401);
}

#[tokio::test]
async fn status_survives_a_reconnect() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (ana, ana_id) = register_member(&app, &admin, "ana").await;
    let mut admin_ws = connected(&app, &admin).await;
    let res = post_status(&app, Some(&ana), &json!({"status": "away"})).await;
    assert_eq!(res.status(), 204);
    let (_ana_ws, hello) = connected_with_hello(&app, &ana).await;
    assert_eq!(hello_fields(&hello).0, UserStatus::Away);
    assert_eq!(
        next_presence(&mut admin_ws, ana_id).await,
        PresenceState::Away
    );
}
