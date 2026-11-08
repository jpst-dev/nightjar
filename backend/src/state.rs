use std::sync::Arc;

use sqlx::SqlitePool;

use crate::config::Config;
use crate::media::MediaServer;

// Later tasks add hub, presence and limiter.
#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<Config>,
    pub media: Arc<dyn MediaServer>,
    pub registration_lock: Arc<tokio::sync::Mutex<()>>,
}
