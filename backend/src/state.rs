use std::sync::Arc;

use sqlx::SqlitePool;

use crate::auth::rate_limit::Limiter;
use crate::config::Config;
use crate::media::MediaServer;
use crate::ws::hub::Hub;

// Later tasks add presence.
#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<Config>,
    pub media: Arc<dyn MediaServer>,
    pub hub: Arc<Hub>,
    pub registration_lock: Arc<tokio::sync::Mutex<()>>,
    pub limiter: Arc<Limiter>,
}
