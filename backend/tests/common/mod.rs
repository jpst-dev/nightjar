#![allow(dead_code)]

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use backend::auth::rate_limit::Limiter;
use backend::config::Config;
use backend::media::fake::FakeMediaServer;
use backend::media::{ParticipantInfo, VoicePermission};
use backend::preview::Previewer;
use backend::preview::fetch::Limits;
use backend::preview::guard::FetchPolicy;
use backend::state::AppState;
use backend::viewers::{QUIET_AFTER_START, Viewers};
use serde_json::{Value, json};
use tempfile::TempDir;

pub const PW: &str = "correct-horse-battery";
/// Upper bound for any single wait in a test, so a bug fails instead of hanging.
pub const WAIT: Duration = Duration::from_secs(5);

/// Link-preview limits for the tests: short, so a failing fetch ends fast.
pub const PREVIEW_LIMITS: Limits = Limits {
    request_timeout: Duration::from_secs(3),
    max_redirects: 3,
    html_bytes: 64 * 1024,
    image_bytes: 1024 * 1024,
    image_pixels: 16_000_000,
};

pub struct TestApp {
    pub addr: SocketAddr,
    pub client: reqwest::Client,
    pub media: Arc<FakeMediaServer>,
    pub pool: sqlx::SqlitePool,
    pub state: AppState,
    pub _dir: TempDir,
    public_url: String,
}

impl TestApp {
    pub async fn spawn() -> TestApp {
        Self::spawn_with(|_| {}).await
    }

    pub async fn spawn_with(tweak: impl FnOnce(&mut Config)) -> TestApp {
        backend::install_crypto_provider();
        let dir = tempfile::tempdir().unwrap();
        let example = include_str!("../../config.example.toml")
            .replace("api_secret = \"\"", "api_secret = \"test-secret\"");
        let mut config: Config = toml::from_str(&example).unwrap();
        config.server.data_dir = dir.path().to_path_buf();
        config.uploads.dir = dir.path().join("uploads");
        std::fs::create_dir_all(&config.uploads.dir).unwrap();
        tweak(&mut config);

        let pool = backend::db::open(&config.server.data_dir).await.unwrap();
        let public_url = config.livekit.public_url.clone();
        let media = Arc::new(FakeMediaServer::new(public_url.clone()));
        let limiter = Arc::new(Limiter::new(
            Duration::from_secs(config.auth.login_window_secs),
            config.auth.max_failures_per_ip,
            config.auth.max_failures_per_account,
        ));
        let hub_capacity = config.server.ws_hub_capacity;
        // Previews reach only the tests' own 127.0.0.1 servers.
        let previews = Previewer::new(
            FetchPolicy::local_test(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]),
            PREVIEW_LIMITS,
        )
        .unwrap();
        let state = AppState {
            pool: pool.clone(),
            config: Arc::new(config),
            media: media.clone(),
            hub: Arc::new(backend::ws::hub::Hub::new(hub_capacity)),
            registration_lock: Arc::new(tokio::sync::Mutex::new(())),
            limiter,
            presence: Default::default(),
            online: Default::default(),
            previews: Arc::new(previews),
            // Started past the quiet window, so tests see real `quiet` values without
            // sleeping.
            viewers: Arc::new(Mutex::new(Viewers::new(
                Instant::now()
                    .checked_sub(QUIET_AFTER_START + Duration::from_secs(1))
                    .unwrap(),
            ))),
        };
        let app = backend::build_app(state.clone());

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap();
        });

        TestApp {
            addr,
            client: reqwest::Client::new(),
            media,
            pool,
            state,
            _dir: dir,
            public_url,
        }
    }

    /// The `livekit.public_url` the app was configured (and the fake built) with.
    pub fn media_public_url(&self) -> &str {
        &self.public_url
    }

    /// Current in-memory voice presence.
    pub fn presence_snapshot(&self) -> Vec<backend::api::VoiceChannelPresence> {
        self.state.read_presence(|p| p.snapshot())
    }

    /// One reconcile pass against the fake media server.
    pub async fn reconcile(&self) -> anyhow::Result<()> {
        backend::reconcile::run_once(&self.state).await
    }

    /// POST /api/auth/register; returns the status and the JSON body.
    pub async fn register(
        &self,
        username: &str,
        password: &str,
        invite_code: Option<&str>,
    ) -> (reqwest::StatusCode, serde_json::Value) {
        let res = self
            .client
            .post(self.url("/api/auth/register"))
            .json(&serde_json::json!({
                "username": username,
                "password": password,
                "invite_code": invite_code,
            }))
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or_default())
    }

    /// POST /api/auth/login; returns the status and the JSON body.
    pub async fn login(
        &self,
        username: &str,
        password: &str,
    ) -> (reqwest::StatusCode, serde_json::Value) {
        let res = self
            .client
            .post(self.url("/api/auth/login"))
            .json(&serde_json::json!({ "username": username, "password": password }))
            .send()
            .await
            .unwrap();
        (res.status(), res.json().await.unwrap_or_default())
    }

    pub async fn get_authed(&self, path: &str, token: &str) -> reqwest::Response {
        self.client
            .get(self.url(path))
            .bearer_auth(token)
            .send()
            .await
            .unwrap()
    }

    pub fn url(&self, path: &str) -> String {
        format!("http://{}{}", self.addr, path)
    }
}

/// Registers the first user (admin); returns (token, user id).
pub async fn register_admin(app: &TestApp) -> (String, i64) {
    let (status, body) = app.register("admin1", PW, None).await;
    assert_eq!(status, 201, "{body}");
    (
        body["token"].as_str().unwrap().to_string(),
        body["user"]["id"].as_i64().unwrap(),
    )
}

/// Admin creates a channel of `kind` ("voice" | "text"); returns its id.
pub async fn create_channel(app: &TestApp, token: &str, kind: &str, name: &str) -> i64 {
    let ch: Value = app
        .client
        .post(app.url("/api/channels"))
        .bearer_auth(token)
        .json(&json!({ "kind": kind, "name": name }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    ch["id"].as_i64().unwrap()
}

pub async fn create_voice(app: &TestApp, token: &str) -> i64 {
    create_channel(app, token, "voice", "Geral").await
}

pub async fn webhook(app: &TestApp, auth: &str, body: Value) -> reqwest::Response {
    app.client
        .post(app.url("/livekit/webhook"))
        .header("authorization", auth)
        .body(body.to_string())
        .send()
        .await
        .unwrap()
}

pub fn joined(room: &str, user: i64, sid: &str) -> Value {
    json!({ "event": "participant_joined", "room": room, "identity": user.to_string(), "sid": sid })
}

pub fn participant(user: i64, sid: &str, sharing: bool) -> ParticipantInfo {
    participant_with(user, sid, sharing, VoicePermission::FULL)
}

pub fn participant_with(
    user: i64,
    sid: &str,
    sharing: bool,
    permission: VoicePermission,
) -> ParticipantInfo {
    ParticipantInfo {
        identity: user.to_string(),
        sid: sid.to_string(),
        screen_sharing: sharing,
        permission,
    }
}
