use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;
use backend::auth::rate_limit::Limiter;
use backend::config::Config;
use backend::media::livekit::LiveKitMedia;
use backend::preview::Previewer;
use backend::preview::fetch::Limits;
use backend::preview::guard::FetchPolicy;
use backend::state::AppState;
use backend::viewers::Viewers;
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

struct Cli {
    config: PathBuf,
    reset_password: Option<String>,
    backup_now: bool,
    restore: Option<String>,
}

fn parse_args() -> anyhow::Result<Cli> {
    let mut args = std::env::args().skip(1);
    let mut cli = Cli {
        config: PathBuf::from("config.local.toml"),
        reset_password: None,
        backup_now: false,
        restore: None,
    };
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--config" => cli.config = args.next().context("--config needs a path")?.into(),
            "--reset-password" => {
                cli.reset_password = Some(args.next().context("--reset-password needs a username")?)
            }
            "--backup-now" => cli.backup_now = true,
            "--restore" => {
                cli.restore = Some(
                    args.next()
                        .context("--restore needs latest or an app-<stamp>.db name")?,
                )
            }
            other => anyhow::bail!("unknown argument: {other}"),
        }
    }
    let chosen = usize::from(cli.backup_now)
        + usize::from(cli.restore.is_some())
        + usize::from(cli.reset_password.is_some());
    if chosen > 1 {
        anyhow::bail!("--backup-now, --restore and --reset-password are exclusive");
    }
    Ok(cli)
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    backend::install_crypto_provider();
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let cli = parse_args()?;
    let config = Config::load(&cli.config)?;
    config
        .validate()
        .map_err(|e| anyhow::anyhow!("invalid config: {e}"))?;

    if cli.backup_now {
        let paths =
            backend::backup::paths(&config).context("--backup-now needs a [backup] section")?;
        let keep = config.backup.as_ref().map_or(1, |b| b.keep);
        let pool = backend::backup::db_copy::open_existing(&config.server.data_dir).await?;
        let stats = backend::backup::run_once(&pool, &paths, keep, backend::now()).await?;
        println!("{}", backend::backup::log_line(&stats));
        return Ok(());
    }

    if let Some(which) = &cli.restore {
        let r = backend::backup::restore::restore(&config, which, backend::now()).await?;
        let uploads_aside = r
            .uploads_aside
            .as_ref()
            .map_or("none".to_string(), |p| p.display().to_string());
        println!(
            "restored {}; old database at {}; old uploads at {}; {} uploads restored; start the stack",
            r.copy,
            r.db_aside.display(),
            uploads_aside,
            r.uploads_restored
        );
        return Ok(());
    }

    let pool = backend::db::open(&config.server.data_dir).await?;
    if let Some(username) = &cli.reset_password {
        let temp = backend::users::reset_password(&pool, username).await?;
        println!("temporary password for {username}: {temp}");
        return Ok(());
    }
    let uploads_dir = &config.uploads.dir;
    std::fs::create_dir_all(uploads_dir)
        .with_context(|| format!("creating uploads dir {}", uploads_dir.display()))?;
    backend::auth::password::warm_dummy().await;
    let media = Arc::new(LiveKitMedia::new(&config.livekit)?);
    let bind = config.server.bind.clone();
    let limiter = Arc::new(Limiter::new(
        Duration::from_secs(config.auth.login_window_secs),
        config.auth.max_failures_per_ip,
        config.auth.max_failures_per_account,
    ));
    let hub_capacity = config.server.ws_hub_capacity;
    // Production previews reach public addresses on ports 80 and 443 only (D9).
    let previews = Arc::new(Previewer::new(FetchPolicy::public(), Limits::SPEC)?);
    let state = AppState {
        pool,
        config: Arc::new(config),
        media,
        hub: Arc::new(backend::ws::hub::Hub::new(hub_capacity)),
        registration_lock: Arc::new(tokio::sync::Mutex::new(())),
        limiter,
        presence: Default::default(),
        online: Default::default(),
        previews,
        viewers: Arc::new(Mutex::new(Viewers::new(Instant::now()))),
    };
    backend::reconcile::spawn(state.clone());
    backend::uploads::spawn_sweeper(state.clone());
    backend::backup::spawn(state.clone());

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
