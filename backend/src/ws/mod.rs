pub mod hub;

use std::time::Duration;

use axum::extract::State;
use axum::extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade};
use axum::response::Response;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use sqlx::SqlitePool;
use tokio::sync::broadcast::{self, error::RecvError};
use tokio::sync::mpsc;
use tokio::time::{Instant, MissedTickBehavior, interval_at, sleep};
use tracing::{debug, info, warn};

use crate::api::{
    API_VERSION_MAX, API_VERSION_MIN, ClientMessage, ServerMessage, ShareCodec, ShareSettings,
};
use crate::auth::{self, session};
use crate::channels;
use crate::config::ShareConfig;
use crate::error::ApiError;
use crate::online::ConnId;
use crate::state::{AppState, OnlineGuard, ViewersGuard};
use crate::status;
use crate::{mentions, mutes};

const PING_INTERVAL: Duration = Duration::from_secs(20);
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
/// Bound on one session check's query, so a stalled read cannot stall the client loop.
const SESSION_CHECK_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a server-initiated close waits for the client's close reply (RFC 6455 close
/// handshake): dropping the socket earlier makes the OS reset it, and Windows then discards
/// the close frame the client has not read yet.
const CLOSE_GRACE: Duration = Duration::from_secs(2);

/// Close codes of the websocket protocol.
const CLOSE_VERSION_MISMATCH: u16 = 4000;
const CLOSE_UNAUTHORIZED: u16 = 4001;
const CLOSE_BAD_HELLO: u16 = 4002;
const CLOSE_RESYNC: u16 = 4003;
const CLOSE_INTERNAL: u16 = 1011;

/// A send on the socket failed (peer gone).
#[derive(Debug)]
pub struct WsSendError;

/// Send half of a client socket. Generic (no `dyn`) so the per-client loop can be
/// tested with a fake that blocks or never completes.
pub trait WsSink: Send {
    fn send(&mut self, msg: Message) -> impl Future<Output = Result<(), WsSendError>> + Send;
}

/// Re-checks the connection's session, so that a logout, password change, reset or
/// expiry ends the connection. Generic (no `dyn`) so the loop can be tested with a fake.
pub trait SessionCheck: Send {
    /// Ok(true) = session still live; Ok(false) = gone; Err = could not tell.
    fn is_live(&mut self) -> impl Future<Output = Result<bool, ApiError>> + Send;
}

#[derive(Debug, Clone, Copy)]
pub struct LoopConfig {
    pub ping_interval: Duration,
    pub idle_timeout: Duration,
    pub send_timeout: Duration,
    pub session_check_interval: Duration,
    /// See [`CLOSE_GRACE`].
    pub close_grace: Duration,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoopExit {
    Resync,
    SendTimeout,
    Idle,
    ClientClosed,
    SendError,
    HubClosed,
    /// The session ended or the account was disabled.
    Unauthorized,
}

impl WsSink for SplitSink<WebSocket, Message> {
    async fn send(&mut self, msg: Message) -> Result<(), WsSendError> {
        SinkExt::send(self, msg).await.map_err(|_| WsSendError)
    }
}

fn close_frame(code: u16) -> Message {
    Message::Close(Some(CloseFrame {
        code,
        reason: "".into(),
    }))
}

fn text_frame(msg: &ServerMessage) -> Message {
    // ServerMessage is plain data: serialization cannot fail.
    Message::text(serde_json::to_string(msg).expect("ServerMessage serializes"))
}

/// The only way the server writes to a socket: bounded by `send_timeout`, so a
/// blocked peer cannot stall the caller (and with it the idle deadline).
async fn send_bounded<S: WsSink>(
    sink: &mut S,
    msg: Message,
    send_timeout: Duration,
) -> Result<(), LoopExit> {
    match tokio::time::timeout(send_timeout, sink.send(msg)).await {
        Ok(Ok(())) => Ok(()),
        Ok(Err(WsSendError)) => Err(LoopExit::SendError),
        Err(_) => {
            info!("ws send timed out, dropping client");
            Err(LoopExit::SendTimeout)
        }
    }
}

/// Sends close `code`, then waits up to `close_grace` for the client's close reply (or the
/// end of `incoming`), ignoring other frames, and returns `exit`.
async fn close_and_wait<S: WsSink>(
    sink: &mut S,
    incoming: &mut mpsc::Receiver<Message>,
    code: u16,
    exit: LoopExit,
    cfg: &LoopConfig,
) -> LoopExit {
    if let Err(failed) = send_bounded(sink, close_frame(code), cfg.send_timeout).await {
        return failed;
    }
    let reply = async {
        while let Some(frame) = incoming.recv().await {
            if matches!(frame, Message::Close(_)) {
                break;
            }
        }
    };
    // A timeout only means the client did not answer: the connection ends anyway.
    let _ = tokio::time::timeout(cfg.close_grace, reply).await;
    exit
}

/// Sends close 4001 and ends the loop: the session ended or the account was disabled.
async fn close_unauthorized<S: WsSink>(
    sink: &mut S,
    incoming: &mut mpsc::Receiver<Message>,
    cfg: &LoopConfig,
) -> LoopExit {
    close_and_wait(
        sink,
        incoming,
        CLOSE_UNAUTHORIZED,
        LoopExit::Unauthorized,
        cfg,
    )
    .await
}

/// Drives one connected client after hello: forwards hub events, pings, re-checks the
/// session, and enforces the idle deadline. Returns why it ended.
pub(crate) async fn client_loop<S: WsSink, C: SessionCheck>(
    mut sink: S,
    mut hub_rx: broadcast::Receiver<ServerMessage>,
    mut incoming: mpsc::Receiver<Message>,
    cfg: LoopConfig,
    user_id: i64,
    mut session: C,
    mut on_client: impl FnMut(ClientMessage),
) -> LoopExit {
    // Checked once before the loop: a disable or password change that committed between
    // the hello's lookup and the hub subscription would otherwise go unseen until the
    // first tick.
    match session.is_live().await {
        Ok(true) => {}
        Ok(false) => return close_unauthorized(&mut sink, &mut incoming, &cfg).await,
        Err(e) => warn!("ws session check failed ({})", e.code),
    }
    let mut ping = interval_at(Instant::now() + cfg.ping_interval, cfg.ping_interval);
    ping.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut session_tick = interval_at(
        Instant::now() + cfg.session_check_interval,
        cfg.session_check_interval,
    );
    session_tick.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let idle = sleep(cfg.idle_timeout);
    tokio::pin!(idle);
    loop {
        tokio::select! {
            event = hub_rx.recv() => match event {
                Ok(ServerMessage::UserDisabled { user_id: disabled }) if disabled == user_id => {
                    return close_unauthorized(&mut sink, &mut incoming, &cfg).await;
                }
                // A read position, a mention count, a mute, a status or a share's viewers
                // goes only to its owner's connections.
                Ok(
                    ServerMessage::ReadUpdated { user_id: owner, .. }
                    | ServerMessage::MentionCount { user_id: owner, .. }
                    | ServerMessage::MuteUpdated { user_id: owner, .. }
                    | ServerMessage::VoiceMove { user_id: owner, .. }
                    | ServerMessage::StatusUpdated { user_id: owner, .. }
                    | ServerMessage::ShareViewers { user_id: owner, .. },
                ) if owner != user_id => {}
                Ok(msg) => {
                    if let Err(exit) =
                        send_bounded(&mut sink, text_frame(&msg), cfg.send_timeout).await
                    {
                        return exit;
                    }
                }
                Err(RecvError::Lagged(missed)) => {
                    // Events were dropped: tell the client to reconnect and resync.
                    info!("ws client lagged by {missed} events, asking it to resync");
                    return close_and_wait(
                        &mut sink,
                        &mut incoming,
                        CLOSE_RESYNC,
                        LoopExit::Resync,
                        &cfg,
                    )
                    .await;
                }
                Err(RecvError::Closed) => return LoopExit::HubClosed,
            },
            frame = incoming.recv() => match frame {
                None | Some(Message::Close(_)) => return LoopExit::ClientClosed,
                Some(other) => {
                    idle.as_mut().reset(Instant::now() + cfg.idle_timeout);
                    match other {
                        Message::Text(text) => {
                            match serde_json::from_str::<ClientMessage>(text.as_str()) {
                                Ok(
                                    msg @ (ClientMessage::Idle { .. }
                                    | ClientMessage::Watching { .. }),
                                ) => on_client(msg),
                                _ => debug!("ignoring client text frame after hello"),
                            }
                        }
                        other => debug!("ignoring client frame after hello: {other:?}"),
                    }
                }
            },
            _ = ping.tick() => {
                if let Err(exit) =
                    send_bounded(&mut sink, Message::Ping(Vec::new().into()), cfg.send_timeout).await
                {
                    return exit;
                }
            }
            _ = session_tick.tick() => match session.is_live().await {
                Ok(true) => {}
                Ok(false) => return close_unauthorized(&mut sink, &mut incoming, &cfg).await,
                Err(e) => warn!("ws session check failed ({})", e.code),
            },
            () = &mut idle => return LoopExit::Idle,
        }
    }
}

fn share_settings(s: &ShareConfig) -> ShareSettings {
    ShareSettings {
        codec: if s.codec == "av1" {
            ShareCodec::Av1
        } else {
            ShareCodec::H264
        },
        default_fps: s.default_fps as u16,
        max_fps: s.max_fps as u16,
        max_height: s.max_height as u16,
        bitrate_kbps_30: s.bitrate_kbps_30,
        bitrate_kbps_60: s.bitrate_kbps_60,
    }
}

/// Largest client message/frame accepted. Clients are unauthenticated until hello, and
/// everything they send (hello, later ignored frames) is tiny; tungstenite's default
/// would buffer up to 64 MiB per message.
const WS_MAX_MESSAGE_BYTES: usize = 64 * 1024;

pub async fn ws_handler(State(state): State<AppState>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(WS_MAX_MESSAGE_BYTES)
        .max_frame_size(WS_MAX_MESSAGE_BYTES)
        .on_upgrade(move |socket| handle_socket(state, socket))
}

/// What a successful handshake hands to `handle_socket`.
struct Handshake {
    user_id: i64,
    token_hash: Vec<u8>,
    hub_rx: broadcast::Receiver<ServerMessage>,
    hello_ok: ServerMessage,
    /// Unregisters the connection from the online registry when dropped.
    online_guard: OnlineGuard,
    conn: ConnId,
}

/// Reads the first frame and answers it. `Some(handshake)` when the client is
/// authenticated; otherwise the reply and close frame were already sent.
async fn handshake<S: WsSink>(
    state: &AppState,
    sink: &mut S,
    stream: &mut SplitStream<WebSocket>,
) -> Option<Handshake> {
    let server = &state.config.server;
    let send_timeout = Duration::from_millis(server.ws_send_timeout_ms);
    let hello_timeout = Duration::from_millis(server.ws_hello_timeout_ms);

    // Errors on the sends below only mean the client is already gone.
    let first = tokio::time::timeout(hello_timeout, async {
        loop {
            match stream.next().await {
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                other => return other,
            }
        }
    })
    .await;
    let hello = match first {
        Ok(Some(Ok(Message::Text(text)))) => {
            serde_json::from_str::<ClientMessage>(text.as_str()).ok()
        }
        _ => None,
    };
    let Some(ClientMessage::Hello { api_version, token }) = hello else {
        let _ = send_bounded(sink, close_frame(CLOSE_BAD_HELLO), send_timeout).await;
        return None;
    };

    if !(API_VERSION_MIN..=API_VERSION_MAX).contains(&api_version) {
        let mismatch = ServerMessage::VersionMismatch {
            server_min: API_VERSION_MIN,
            server_max: API_VERSION_MAX,
        };
        let _ = send_bounded(sink, text_frame(&mismatch), send_timeout).await;
        let _ = send_bounded(sink, close_frame(CLOSE_VERSION_MISMATCH), send_timeout).await;
        return None;
    }

    let user = match session::lookup(&state.pool, &token).await {
        Ok(Some(user)) => {
            session::renew_in_background(
                &state.pool,
                session::hash_token(&token),
                state.config.auth.session_ttl_days,
            );
            user
        }
        Ok(None) => {
            let _ =
                send_bounded(sink, text_frame(&ServerMessage::Unauthorized), send_timeout).await;
            let _ = send_bounded(sink, close_frame(CLOSE_UNAUTHORIZED), send_timeout).await;
            return None;
        }
        Err(e) => {
            warn!("ws hello: session lookup failed ({})", e.code);
            let _ = send_bounded(sink, close_frame(CLOSE_INTERNAL), send_timeout).await;
            return None;
        }
    };

    // Subscribe BEFORE reading the snapshot: an event between the two is then seen
    // twice at worst (clients apply events idempotently), never lost. The viewer list is
    // the exception: it is read in the same step, under the viewers lock, because a
    // replayed `share_viewers` is not idempotent for the app (it would play a sound).
    let (hub_rx, share_viewers) = state.subscribe_with_viewers(user.id);
    let db_status = match status::load(&state.pool, user.id).await {
        Ok(status) => status,
        Err(e) => {
            warn!("ws hello: loading the status failed ({})", e.code);
            let _ = send_bounded(sink, close_frame(CLOSE_INTERNAL), send_timeout).await;
            return None;
        }
    };
    // Registered before the snapshot is built, so the snapshot lists this connection;
    // the guard unregisters it on every path out of here that does not return it.
    let mut conn = 0;
    state.update_online(|o| {
        let (c, events) = o.connect(user.id, db_status);
        conn = c;
        events
    });
    let online_guard = OnlineGuard::new(state.clone(), user.id, conn);
    let snapshot = async {
        Ok::<_, crate::error::ApiError>(ServerMessage::HelloOk {
            api_version: API_VERSION_MAX,
            user: user.clone(),
            users: auth::list_all(&state.pool).await?,
            channels: channels::list(&state.pool).await?,
            voice: state.read_presence(|p| p.snapshot()),
            share: share_settings(&state.config.screen_share),
            // Fields are evaluated in this order: `read_positions` saves the missing
            // positions before `counts` reads them.
            reads: channels::read_positions(&state.pool, user.id).await?,
            latest: channels::latest_messages(&state.pool).await?,
            mentions: mentions::counts(&state.pool, user.id).await?,
            muted: mutes::muted(&state.pool, user.id).await?,
            status: state
                .read_online(|o| o.status_of(user.id))
                .unwrap_or(db_status),
            presence: state.read_online(|o| o.snapshot()),
            server: crate::profile::load_server(&state.pool)
                .await
                .map_err(crate::error::ApiError::internal)?,
            share_viewers,
        })
    }
    .await;
    match snapshot {
        Ok(hello_ok) => Some(Handshake {
            user_id: user.id,
            token_hash: session::hash_token(&token),
            hub_rx,
            hello_ok,
            online_guard,
            conn,
        }),
        Err(e) => {
            warn!("ws hello: building snapshot failed ({})", e.code);
            let _ = send_bounded(sink, close_frame(CLOSE_INTERNAL), send_timeout).await;
            None
        }
    }
}

/// Checks the connection's session row in the database.
struct DbSessionCheck {
    pool: SqlitePool,
    token_hash: Vec<u8>,
    ttl_days: u32,
}

impl SessionCheck for DbSessionCheck {
    async fn is_live(&mut self) -> Result<bool, ApiError> {
        let live = tokio::time::timeout(
            SESSION_CHECK_TIMEOUT,
            session::is_live(&self.pool, &self.token_hash),
        )
        .await
        .map_err(|_| ApiError::internal("session check timed out"))??;
        if live {
            // Best effort and off the loop: events and pings never wait on this write.
            session::renew_in_background(&self.pool, self.token_hash.clone(), self.ttl_days);
        }
        Ok(live)
    }
}

async fn handle_socket(state: AppState, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    let cfg = LoopConfig {
        ping_interval: PING_INTERVAL,
        idle_timeout: IDLE_TIMEOUT,
        send_timeout: Duration::from_millis(state.config.server.ws_send_timeout_ms),
        session_check_interval: PING_INTERVAL,
        close_grace: CLOSE_GRACE,
    };
    let Some(Handshake {
        user_id,
        token_hash,
        hub_rx,
        hello_ok,
        online_guard,
        conn,
    }) = handshake(&state, &mut sink, &mut stream).await
    else {
        return;
    };
    if send_bounded(&mut sink, text_frame(&hello_ok), cfg.send_timeout)
        .await
        .is_err()
    {
        return;
    }

    // The reader owns the receive half and forwards every frame; it ends when the
    // socket closes or the loop is gone.
    let (tx, incoming) = mpsc::channel(16);
    let reader = tokio::spawn(async move {
        while let Some(Ok(frame)) = stream.next().await {
            if tx.send(frame).await.is_err() {
                break;
            }
        }
    });
    let check = DbSessionCheck {
        pool: state.pool.clone(),
        token_hash,
        ttl_days: state.config.auth.session_ttl_days,
    };
    // No flag is stored before `on_client` runs, so the guard starts here.
    let viewers_guard = ViewersGuard::new(state.clone(), user_id, conn);
    let on_client = |msg: ClientMessage| match msg {
        ClientMessage::Idle { idle } => state.update_online(|o| o.set_idle(user_id, conn, idle)),
        ClientMessage::Watching {
            user_id: sharer,
            watching,
        } => state.update_viewers(|v| {
            v.set_watching(user_id, conn, sharer, watching, std::time::Instant::now())
        }),
        // Hello after hello is ignored.
        ClientMessage::Hello { .. } => {}
    };
    let exit = client_loop(sink, hub_rx, incoming, cfg, user_id, check, on_client).await;
    // Before the online guard: once others see this user offline, the registry already
    // treats the connection as closed.
    drop(viewers_guard);
    drop(online_guard);
    reader.abort();
    debug!("ws client done: {exit:?}");
}

#[cfg(test)]
mod tests {
    use std::collections::VecDeque;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex};

    use tokio::sync::{Notify, mpsc, watch};
    use tokio::time::timeout;

    use super::hub::Hub;
    use super::*;
    use crate::api::ServerMessage;

    async fn check_pool() -> (tempfile::TempDir, SqlitePool) {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::db::open(dir.path()).await.unwrap();
        sqlx::query(
            "INSERT INTO users (username, password_hash, is_admin, created_at) VALUES ('a', 'x', 0, 0)",
        )
        .execute(&pool)
        .await
        .unwrap();
        (dir, pool)
    }

    async fn expiry_of(pool: &SqlitePool, hash: &[u8]) -> i64 {
        sqlx::query_scalar("SELECT expires_at FROM sessions WHERE token_hash = ?")
            .bind(hash)
            .fetch_one(pool)
            .await
            .unwrap()
    }

    async fn add_session(pool: &SqlitePool, hash: &[u8], expires_at: i64) {
        sqlx::query(
            "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, 1, 0, ?)",
        )
        .bind(hash)
        .bind(expires_at)
        .execute(pool)
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn db_session_check_renews_a_live_old_session() {
        let (_d, pool) = check_pool().await;
        let hash = session::hash_token("tok");
        let old = crate::now() + 10 * 86400;
        add_session(&pool, &hash, old).await;
        let mut check = DbSessionCheck {
            pool: pool.clone(),
            token_hash: hash.clone(),
            ttl_days: 30,
        };
        assert!(check.is_live().await.unwrap());
        let mut moved = false;
        for _ in 0..100 {
            if expiry_of(&pool, &hash).await > old {
                moved = true;
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert!(moved, "expiry never moved");
    }

    #[tokio::test]
    async fn db_session_check_does_not_renew_a_disabled_user() {
        let (_d, pool) = check_pool().await;
        let hash = session::hash_token("tok");
        let old = crate::now() + 10 * 86400;
        add_session(&pool, &hash, old).await;
        sqlx::query("UPDATE users SET disabled_at = 1")
            .execute(&pool)
            .await
            .unwrap();
        let mut check = DbSessionCheck {
            pool: pool.clone(),
            token_hash: hash.clone(),
            ttl_days: 30,
        };
        assert!(!check.is_live().await.unwrap());
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(expiry_of(&pool, &hash).await, old);
    }

    #[derive(Clone, Copy)]
    enum Mode {
        /// Every `send` blocks until `release()`.
        Gate,
        /// Every `send` awaits `pending()`.
        NeverReady,
    }

    /// Cloneable fake: the loop owns one clone, the test keeps another as a probe.
    #[derive(Clone)]
    struct FakeSink {
        mode: Mode,
        sent: Arc<Mutex<Vec<Message>>>,
        /// Notified (one permit) when the first blocked send begins.
        started: Arc<Notify>,
        signalled: Arc<AtomicBool>,
        gate: Arc<watch::Sender<bool>>,
    }

    impl FakeSink {
        fn new(mode: Mode) -> Self {
            FakeSink {
                mode,
                sent: Default::default(),
                started: Default::default(),
                signalled: Default::default(),
                gate: Arc::new(watch::channel(false).0),
            }
        }

        fn release(&self) {
            self.gate.send_replace(true);
        }

        fn sent(&self) -> Vec<Message> {
            self.sent.lock().unwrap().clone()
        }

        fn signal_started(&self) {
            if !self.signalled.swap(true, Ordering::SeqCst) {
                self.started.notify_one();
            }
        }
    }

    impl WsSink for FakeSink {
        async fn send(&mut self, msg: Message) -> Result<(), WsSendError> {
            match self.mode {
                Mode::Gate => {
                    self.signal_started();
                    let mut open = self.gate.subscribe();
                    open.wait_for(|released| *released)
                        .await
                        .map_err(|_| WsSendError)?;
                }
                Mode::NeverReady => {
                    self.signal_started();
                    std::future::pending::<()>().await;
                }
            }
            self.sent.lock().unwrap().push(msg);
            Ok(())
        }
    }

    fn event(i: i64) -> ServerMessage {
        ServerMessage::ChannelDeleted { channel_id: i }
    }

    /// A session that never ends.
    struct AlwaysLive;

    impl SessionCheck for AlwaysLive {
        async fn is_live(&mut self) -> Result<bool, ApiError> {
            Ok(true)
        }
    }

    /// Answers each check with the next scripted result; the last one repeats.
    #[derive(Clone)]
    struct FakeCheck {
        answers: Arc<Mutex<VecDeque<Result<bool, ApiError>>>>,
        calls: Arc<AtomicUsize>,
    }

    impl FakeCheck {
        fn new(answers: impl IntoIterator<Item = Result<bool, ApiError>>) -> Self {
            FakeCheck {
                answers: Arc::new(Mutex::new(answers.into_iter().collect())),
                calls: Default::default(),
            }
        }

        fn calls(&self) -> usize {
            self.calls.load(Ordering::SeqCst)
        }
    }

    impl SessionCheck for FakeCheck {
        async fn is_live(&mut self) -> Result<bool, ApiError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            let mut answers = self.answers.lock().unwrap();
            if answers.len() > 1 {
                answers.pop_front().unwrap()
            } else {
                *answers
                    .front()
                    .expect("FakeCheck needs at least one answer")
            }
        }
    }

    fn cfg(send_timeout: Duration) -> LoopConfig {
        LoopConfig {
            // Long, so neither pings, session checks nor the idle deadline fire during a test.
            ping_interval: Duration::from_secs(3600),
            idle_timeout: Duration::from_secs(3600),
            send_timeout,
            session_check_interval: Duration::from_secs(3600),
            close_grace: Duration::from_millis(50),
        }
    }

    fn cfg_checking_every(session_check_interval: Duration) -> LoopConfig {
        LoopConfig {
            session_check_interval,
            ..cfg(Duration::from_secs(5))
        }
    }

    fn assert_close_4001(msg: Option<&Message>) {
        match msg {
            Some(Message::Close(Some(frame))) => assert_eq!(frame.code, 4001),
            other => panic!("expected close 4001, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn lagging_client_is_closed_for_resync() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            // The sender stays alive so the loop never sees the client close.
            let (_incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                1,
                AlwaysLive,
                |_| {},
            ));

            hub.send(event(0));
            probe.started.notified().await; // the loop is stuck sending event 0
            for i in 1..20 {
                hub.send(event(i)); // capacity 4: the receiver lags
            }
            probe.release();

            let exit = task.await.unwrap();
            assert_eq!(exit, LoopExit::Resync);
            match probe.sent().last() {
                Some(Message::Close(Some(frame))) => assert_eq!(frame.code, 4003),
                other => panic!("last message should be close 4003, got {other:?}"),
            }
        })
        .await
        .expect("test hung");
    }

    #[tokio::test]
    async fn send_timeout_drops_client() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::NeverReady);
            let (_incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_millis(100)),
                1,
                AlwaysLive,
                |_| {},
            ));

            hub.send(event(0));
            let exit = task.await.unwrap();
            assert_eq!(exit, LoopExit::SendTimeout);
        })
        .await
        .expect("test hung");
    }

    #[tokio::test]
    async fn user_disabled_for_self_closes_4001() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (_incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                7,
                AlwaysLive,
                |_| {},
            ));

            hub.send(ServerMessage::UserDisabled { user_id: 7 });
            assert_eq!(task.await.unwrap(), LoopExit::Unauthorized);
            let sent = probe.sent();
            assert_eq!(sent.len(), 1, "only the close frame: {sent:?}");
            match &sent[0] {
                Message::Close(Some(frame)) => assert_eq!(frame.code, 4001),
                other => panic!("expected close 4001, got {other:?}"),
            }
        })
        .await
        .expect("test hung");
    }

    #[tokio::test]
    async fn user_disabled_for_other_is_forwarded() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                7,
                AlwaysLive,
                |_| {},
            ));

            hub.send(ServerMessage::UserDisabled { user_id: 8 });
            hub.send(event(0));
            // Wait until both were forwarded, then end the loop.
            while probe.sent().len() < 2 {
                tokio::task::yield_now().await;
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
            let sent = probe.sent();
            assert!(
                matches!(&sent[0], Message::Text(t) if t.as_str().contains("user_disabled")),
                "{sent:?}"
            );
        })
        .await
        .expect("test hung");
    }

    /// A text `idle` frame reaches `on_client`; other frames do not.
    #[tokio::test]
    async fn idle_frame_reaches_on_client() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            sink.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let got = Arc::new(Mutex::new(Vec::<bool>::new()));
            let seen = got.clone();
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                1,
                AlwaysLive,
                move |msg| match msg {
                    ClientMessage::Idle { idle } => seen.lock().unwrap().push(idle),
                    other => panic!("unexpected {other:?}"),
                },
            ));

            for text in [
                r#"{"type":"nope"}"#,
                "garbage",
                r#"{"type":"idle","idle":true}"#,
            ] {
                incoming_tx.send(Message::Text(text.into())).await.unwrap();
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
            assert_eq!(*got.lock().unwrap(), vec![true]);
        })
        .await
        .expect("test hung");
    }

    /// A text `watching` frame reaches `on_client`.
    #[tokio::test]
    async fn watching_frame_reaches_on_client() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            sink.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let got = Arc::new(Mutex::new(Vec::<(i64, bool)>::new()));
            let seen = got.clone();
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                1,
                AlwaysLive,
                move |msg| match msg {
                    ClientMessage::Watching { user_id, watching } => {
                        seen.lock().unwrap().push((user_id, watching))
                    }
                    other => panic!("unexpected {other:?}"),
                },
            ));

            for text in [
                r#"{"type":"watching","user_id":8}"#,
                r#"{"type":"watching","user_id":8,"watching":true}"#,
                r#"{"type":"watching","user_id":9,"watching":false}"#,
            ] {
                incoming_tx.send(Message::Text(text.into())).await.unwrap();
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
            assert_eq!(*got.lock().unwrap(), vec![(8, true), (9, false)]);
        })
        .await
        .expect("test hung");
    }

    /// `share_viewers` goes only to the sharer's connections.
    #[tokio::test]
    async fn share_viewers_for_another_user_is_not_forwarded() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(8);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                7,
                AlwaysLive,
                |_| {},
            ));

            hub.send(ServerMessage::ShareViewers {
                user_ids: vec![7],
                quiet: false,
                user_id: 8,
            });
            hub.send(ServerMessage::ShareViewers {
                user_ids: vec![8, 9],
                quiet: true,
                user_id: 7,
            });
            hub.send(event(0));
            // Events arrive in order: two frames sent means the first event was skipped.
            while probe.sent().len() < 2 {
                tokio::task::yield_now().await;
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
            let sent = probe.sent();
            assert_eq!(sent.len(), 2, "{sent:?}");
            assert!(
                matches!(&sent[0], Message::Text(t)
                    if t.as_str() == r#"{"type":"share_viewers","user_ids":[8,9],"quiet":true}"#),
                "{sent:?}"
            );
            assert!(
                matches!(&sent[1], Message::Text(t) if t.as_str().contains("channel_deleted")),
                "{sent:?}"
            );
        })
        .await
        .expect("test hung");
    }

    /// `read_updated` goes only to the owner's connections.
    #[tokio::test]
    async fn read_updated_for_another_user_is_not_forwarded() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(8);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                7,
                AlwaysLive,
                |_| {},
            ));

            hub.send(ServerMessage::ReadUpdated {
                channel_id: 1,
                last_read_message_id: 10,
                user_id: 8,
            });
            hub.send(ServerMessage::ReadUpdated {
                channel_id: 2,
                last_read_message_id: 20,
                user_id: 7,
            });
            hub.send(event(0));
            // Events arrive in order: two frames sent means the first event was skipped.
            while probe.sent().len() < 2 {
                tokio::task::yield_now().await;
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
            let sent = probe.sent();
            assert_eq!(sent.len(), 2, "{sent:?}");
            assert!(
                matches!(&sent[0], Message::Text(t)
                    if t.as_str() == r#"{"type":"read_updated","channel_id":2,"last_read_message_id":20}"#),
                "{sent:?}"
            );
            assert!(
                matches!(&sent[1], Message::Text(t) if t.as_str().contains("channel_deleted")),
                "{sent:?}"
            );
        })
        .await
        .expect("test hung");
    }

    /// `mention_count` and `mute_updated` go only to the owner's connections, like
    /// `read_updated`.
    #[tokio::test]
    async fn mention_count_and_mute_updated_for_another_user_are_not_forwarded() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(8);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg(Duration::from_secs(5)),
                7,
                AlwaysLive,
                |_| {},
            ));

            hub.send(ServerMessage::MentionCount {
                channel_id: 1,
                count: 3,
                user_id: 8,
            });
            hub.send(ServerMessage::MuteUpdated {
                channel_id: 1,
                muted: true,
                user_id: 8,
            });
            hub.send(ServerMessage::MentionCount {
                channel_id: 2,
                count: 4,
                user_id: 7,
            });
            hub.send(ServerMessage::MuteUpdated {
                channel_id: 2,
                muted: false,
                user_id: 7,
            });
            hub.send(event(0));
            // Events arrive in order: three frames sent means the first two were skipped.
            while probe.sent().len() < 3 {
                tokio::task::yield_now().await;
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
            let sent = probe.sent();
            assert_eq!(sent.len(), 3, "{sent:?}");
            assert!(
                matches!(&sent[0], Message::Text(t)
                    if t.as_str() == r#"{"type":"mention_count","channel_id":2,"count":4}"#),
                "{sent:?}"
            );
            assert!(
                matches!(&sent[1], Message::Text(t)
                    if t.as_str() == r#"{"type":"mute_updated","channel_id":2,"muted":false}"#),
                "{sent:?}"
            );
            assert!(
                matches!(&sent[2], Message::Text(t) if t.as_str().contains("channel_deleted")),
                "{sent:?}"
            );
        })
        .await
        .expect("test hung");
    }

    /// The session was already gone when the loop started: nothing but the close frame
    /// is sent.
    #[tokio::test]
    async fn gone_session_at_start_closes_4001_before_any_event() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (_incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let hub_rx = hub.subscribe();
            hub.send(event(0));
            let task = tokio::spawn(super::client_loop(
                sink,
                hub_rx,
                incoming,
                cfg(Duration::from_secs(5)),
                7,
                FakeCheck::new([Ok(false)]),
                |_| {},
            ));

            assert_eq!(task.await.unwrap(), LoopExit::Unauthorized);
            let sent = probe.sent();
            assert_eq!(sent.len(), 1, "only the close frame: {sent:?}");
            assert_close_4001(sent.first());
        })
        .await
        .expect("test hung");
    }

    /// Live at start, gone at the next tick.
    #[tokio::test]
    async fn session_gone_later_closes_4001() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (_incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg_checking_every(Duration::from_millis(50)),
                7,
                FakeCheck::new([Ok(true), Ok(false)]),
                |_| {},
            ));

            assert_eq!(task.await.unwrap(), LoopExit::Unauthorized);
            assert_close_4001(probe.sent().last());
        })
        .await
        .expect("test hung");
    }

    /// A failed check keeps the connection.
    #[tokio::test]
    async fn session_check_error_keeps_connection() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let check = FakeCheck::new([Ok(true), Err(ApiError::internal("db busy"))]);
            let check_probe = check.clone();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                cfg_checking_every(Duration::from_millis(20)),
                7,
                check,
                |_| {},
            ));

            // The start check plus at least two failed periodic checks.
            while check_probe.calls() < 3 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            hub.send(event(0));
            while !probe.sent().iter().any(|m| matches!(m, Message::Text(_))) {
                tokio::task::yield_now().await;
            }
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::ClientClosed);
        })
        .await
        .expect("test hung");
    }

    /// After a server-initiated close, the loop returns as soon as the client answers the
    /// close handshake.
    #[tokio::test]
    async fn close_returns_once_client_replies() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            let (incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                LoopConfig {
                    // Longer than the outer timeout: only the reply can end the wait.
                    close_grace: Duration::from_secs(3600),
                    ..cfg(Duration::from_secs(5))
                },
                7,
                FakeCheck::new([Ok(false)]),
                |_| {},
            ));

            while probe.sent().is_empty() {
                tokio::task::yield_now().await;
            }
            assert_close_4001(probe.sent().first());
            // Frames before the close reply are ignored.
            incoming_tx
                .send(Message::Pong(Vec::new().into()))
                .await
                .unwrap();
            tokio::time::sleep(Duration::from_millis(50)).await;
            assert!(!task.is_finished(), "the loop returned on the pong");
            incoming_tx.send(Message::Close(None)).await.unwrap();
            assert_eq!(task.await.unwrap(), LoopExit::Unauthorized);
        })
        .await
        .expect("test hung");
    }

    /// Without a close reply, the loop waits out the grace and then returns anyway.
    #[tokio::test]
    async fn close_waits_grace_without_reply() {
        timeout(Duration::from_secs(5), async {
            let hub = Hub::new(4);
            let sink = FakeSink::new(Mode::Gate);
            let probe = sink.clone();
            probe.release();
            // The sender stays alive and silent.
            let (_incoming_tx, incoming) = mpsc::channel::<Message>(8);
            let grace = Duration::from_millis(300);
            let started = Instant::now();
            let task = tokio::spawn(super::client_loop(
                sink,
                hub.subscribe(),
                incoming,
                LoopConfig {
                    close_grace: grace,
                    ..cfg(Duration::from_secs(5))
                },
                7,
                FakeCheck::new([Ok(false)]),
                |_| {},
            ));

            assert_eq!(task.await.unwrap(), LoopExit::Unauthorized);
            assert!(
                started.elapsed() >= grace,
                "returned after {:?}, before the grace",
                started.elapsed()
            );
            assert_close_4001(probe.sent().last());
        })
        .await
        .expect("test hung");
    }
}
