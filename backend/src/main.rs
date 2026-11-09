use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use anyhow::Context;
use backend::auth::rate_limit::Limiter;
use backend::config::Config;
use backend::media::livekit::LiveKitMedia;
use backend::state::AppState;
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

fn config_path() -> anyhow::Result<PathBuf> {
    let mut args = std::env::args().skip(1);
    let mut path = PathBuf::from("config.local.toml");
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--config" => path = args.next().context("--config needs a path")?.into(),
            other => anyhow::bail!("unknown argument: {other}"),
        }
    }
    Ok(path)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config = Config::load(&config_path()?)?;
    config
        .validate()
        .map_err(|e| anyhow::anyhow!("invalid config: {e}"))?;

    let pool = backend::db::open(&config.server.data_dir).await?;
    backend::auth::password::warm_dummy().await;
    let media = Arc::new(LiveKitMedia::new(&config.livekit)?);
    let bind = config.server.bind.clone();
    let limiter = Arc::new(Limiter::new(
        Duration::from_secs(config.auth.login_window_secs),
        config.auth.max_failures_per_ip,
        config.auth.max_failures_per_account,
    ));
    let hub_capacity = config.server.ws_hub_capacity;
    let state = AppState {
        pool,
        config: Arc::new(config),
        media,
        hub: Arc::new(backend::ws::hub::Hub::new(hub_capacity)),
        registration_lock: Arc::new(tokio::sync::Mutex::new(())),
        limiter,
        presence: Default::default(),
    };
    backend::reconcile::spawn(state.clone());

    let listener = tokio::net::TcpListener::bind(&bind)
        .await
        .with_context(|| format!("binding {bind}"))?;
    info!("listening on {bind}");
    axum::serve(
        listener,
        backend::build_app(state).into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async {
        if let Err(e) = tokio::signal::ctrl_c().await {
            // Do not shut down because the handler failed to install.
            error!("failed to listen for Ctrl+C: {e}");
            std::future::pending::<()>().await;
        }
    })
    .await?;
    Ok(())
}
