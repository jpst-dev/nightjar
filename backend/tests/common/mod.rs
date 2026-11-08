#![allow(dead_code)]

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use backend::auth::rate_limit::Limiter;
use backend::config::Config;
use backend::media::fake::FakeMediaServer;
use backend::state::AppState;
use tempfile::TempDir;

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
        let dir = tempfile::tempdir().unwrap();
        let example = include_str!("../../config.example.toml")
            .replace("api_secret = \"\"", "api_secret = \"test-secret\"");
        let mut config: Config = toml::from_str(&example).unwrap();
        config.server.data_dir = dir.path().to_path_buf();
        tweak(&mut config);

        let pool = backend::db::open(&config.server.data_dir).await.unwrap();
        let public_url = config.livekit.public_url.clone();
        let media = Arc::new(FakeMediaServer::new(public_url.clone()));
        let limiter = Arc::new(Limiter::new(
            Duration::from_secs(config.auth.login_window_secs),
            config.auth.max_failures_per_ip,
            config.auth.max_failures_per_account,
        ));
        let state = AppState {
            pool: pool.clone(),
            config: Arc::new(config),
            media: media.clone(),
            hub: Arc::new(Default::default()),
            registration_lock: Arc::new(tokio::sync::Mutex::new(())),
            limiter,
            presence: Default::default(),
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
