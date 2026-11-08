#![allow(dead_code)]

use std::net::SocketAddr;
use std::sync::Arc;

use backend::config::Config;
use backend::media::fake::FakeMediaServer;
use backend::state::AppState;
use tempfile::TempDir;

pub struct TestApp {
    pub addr: SocketAddr,
    pub client: reqwest::Client,
    pub media: Arc<FakeMediaServer>,
    pub _dir: TempDir,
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
        let media = Arc::new(FakeMediaServer::default());
        let state = AppState {
            pool,
            config: Arc::new(config),
            media: media.clone(),
            registration_lock: Arc::new(tokio::sync::Mutex::new(())),
        };
        let app = backend::build_app(state);

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        TestApp {
            addr,
            client: reqwest::Client::new(),
            media,
            _dir: dir,
        }
    }

    pub fn url(&self, path: &str) -> String {
        format!("http://{}{}", self.addr, path)
    }
}
