use std::sync::Arc;

use sqlx::SqlitePool;

use crate::config::Config;
use crate::media::MediaServer;
use crate::ws::hub::Hub;

// Later tasks add presence and limiter.
#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<Config>,
    pub media: Arc<dyn MediaServer>,
    pub hub: Arc<Hub>,
    pub registration_lock: Arc<tokio::sync::Mutex<()>>,
}
