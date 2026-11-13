//! WebSocket test helpers. Included only by `tests/ws.rs`, `tests/users.rs`,
//! `tests/ws_sessions.rs`, `tests/messages.rs` and the like (`#[path]`), so the other test
//! binaries do not depend on `futures-util` / `tokio-tungstenite`.

#![allow(dead_code)] // each including test binary uses a subset

use std::time::Duration;

use backend::api::ServerMessage;
use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use tokio::net::TcpStream;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

use crate::common::{TestApp, WAIT};

pub type WsStream = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// Opens `/ws` without sending anything.
pub async fn ws_connect(app: &TestApp) -> WsStream {
    let url = format!("ws://{}/ws", app.addr);
    let (ws, _) = timeout(WAIT, tokio_tungstenite::connect_async(url))
        .await
        .expect("ws connect timed out")
        .expect("ws connect failed");
    ws
}

/// `TestApp::ws_hello`: connects, sends `hello`, returns the stream and the server's
/// first reply.
pub async fn ws_hello(app: &TestApp, token: &str, api_version: u32) -> (WsStream, ServerMessage) {
    let mut ws = ws_connect(app).await;
    let hello = json!({ "type": "hello", "api_version": api_version, "token": token });
    ws.send(Message::text(hello.to_string())).await.unwrap();
    let reply = ws_next(&mut ws).await;
    (ws, reply)
}

/// Next JSON text frame as a `ServerMessage` (pings/pongs skipped); panics on close,
/// error or after `WAIT`.
pub async fn ws_next(ws: &mut WsStream) -> ServerMessage {
    ws_try_next(ws, WAIT)
        .await
        .expect("no websocket message within the timeout")
}

/// Like [`ws_next`], but `None` when nothing arrives within `wait`. Online-presence
/// events (`presence_updated`) are skipped: every connect and close sends one, and the
/// tests that care about them use [`ws_try_next_raw`].
pub async fn ws_try_next(ws: &mut WsStream, wait: Duration) -> Option<ServerMessage> {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let left = deadline.saturating_duration_since(tokio::time::Instant::now());
        match ws_try_next_raw(ws, left).await? {
            ServerMessage::PresenceUpdated { .. } => continue,
            other => return Some(other),
        }
    }
}

/// Like [`ws_try_next`], but returns `presence_updated` events too.
pub async fn ws_try_next_raw(ws: &mut WsStream, wait: Duration) -> Option<ServerMessage> {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        let frame = match tokio::time::timeout_at(deadline, ws.next()).await {
            Err(_) => return None,
            Ok(frame) => frame,
        };
        match frame {
            Some(Ok(Message::Text(text))) => {
                return Some(
                    serde_json::from_str(text.as_str())
                        .unwrap_or_else(|e| panic!("bad server frame {text}: {e}")),
                );
            }
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
            Some(Ok(Message::Close(Some(frame)))) => panic!(
                "expected a text frame, got close {} ({})",
                u16::from(frame.code),
                frame.reason
            ),
            other => panic!("expected a text frame, got {other:?}"),
        }
    }
}

/// Reads until the server's close frame and returns its code; panics if a text frame
/// or end-of-stream (without a close frame) comes first, or after `WAIT`.
pub async fn ws_expect_close(ws: &mut WsStream) -> u16 {
    ws_expect_close_within(ws, WAIT).await
}

/// Like [`ws_expect_close`], but waits up to `wait` in total.
pub async fn ws_expect_close_within(ws: &mut WsStream, wait: Duration) -> u16 {
    let deadline = tokio::time::Instant::now() + wait;
    loop {
        match tokio::time::timeout_at(deadline, ws.next())
            .await
            .expect("no close within the timeout")
        {
            Some(Ok(Message::Close(Some(frame)))) => return u16::from(frame.code),
            Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
            Some(Ok(Message::Text(text))) if text.as_str().contains("presence_updated") => {
                continue;
            }
            other => panic!("expected a close frame, got {other:?}"),
        }
    }
}
