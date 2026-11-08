//! Manual E2E helper (plan 2, Task 10): connects to the backend's `/ws`, sends
//! `hello`, and prints every server frame until the socket closes.
//!
//! Usage: `cargo run --manifest-path backend/Cargo.toml --example ws-watch -- <ws url> <session token>`
//! e.g. `... -- ws://127.0.0.1:3100/ws <token printed by backend/scripts/e2e.ps1>`

use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use tokio_tungstenite::tungstenite::Message;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    let (Some(url), Some(token), None) = (args.next(), args.next(), args.next()) else {
        anyhow::bail!("usage: ws-watch <ws url> <session token>");
    };

    let (mut ws, _) = tokio_tungstenite::connect_async(url.as_str()).await?;
    let hello = json!({ "type": "hello", "api_version": 1, "token": token });
    ws.send(Message::text(hello.to_string())).await?;
    println!("connected to {url}, hello sent");

    while let Some(frame) = ws.next().await {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)?
            .as_millis();
        match frame? {
            Message::Text(text) => println!("[{now}] {text}"),
            Message::Close(close) => {
                println!("[{now}] close: {close:?}");
                break;
            }
            _ => {}
        }
    }
    Ok(())
}
