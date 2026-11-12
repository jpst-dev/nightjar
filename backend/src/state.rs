use std::sync::{Arc, Mutex};

use sqlx::SqlitePool;

use crate::auth::rate_limit::Limiter;
use crate::config::Config;
use crate::media::MediaServer;
use crate::presence::{Presence, PresenceChange, changes_to_events};
use crate::preview::Previewer;
use crate::ws::hub::Hub;

#[derive(Clone)]
pub struct AppState {
    pub pool: SqlitePool,
    pub config: Arc<Config>,
    pub media: Arc<dyn MediaServer>,
    pub hub: Arc<Hub>,
    pub registration_lock: Arc<tokio::sync::Mutex<()>>,
    pub limiter: Arc<Limiter>,
    pub presence: Arc<Mutex<Presence>>,
    /// Link previews: the fetch client and its slots (plan 4e).
    pub previews: Arc<Previewer>,
}

impl AppState {
    /// Every presence mutation goes through here. Runs `f` under the presence lock
    /// and sends the resulting events to the hub while still holding it, so hub
    /// order matches the order in which presence changed. The lock is a std mutex:
    /// never `.await` under it (`clippy::await_holding_lock` enforces this).
    ///
    /// A poisoned lock is recovered with `into_inner()` rather than panicking: the
    /// state is plain maps, and the next reconcile corrects anything half-applied.
    pub fn update_presence(&self, f: impl FnOnce(&mut Presence) -> Vec<PresenceChange>) {
        let mut presence = self.presence.lock().unwrap_or_else(|e| e.into_inner());
        let changes = f(&mut presence);
        for event in changes_to_events(&changes) {
            self.hub.send(event);
        }
    }

    /// Read-only access to presence (same poisoning policy as `update_presence`).
    pub fn read_presence<R>(&self, f: impl FnOnce(&Presence) -> R) -> R {
        let presence = self.presence.lock().unwrap_or_else(|e| e.into_inner());
        f(&presence)
    }
}
