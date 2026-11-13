use std::sync::{Arc, Mutex};

use sqlx::SqlitePool;

use crate::api::ServerMessage;
use crate::auth::rate_limit::Limiter;
use crate::config::Config;
use crate::media::MediaServer;
use crate::online::{ConnId, Online};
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
    /// Who is connected, with which status (online presence; not the voice `presence`).
    pub online: Arc<Mutex<Online>>,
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

impl AppState {
    /// Every online-registry mutation goes through here. Same policy as
    /// `update_presence`: events go to the hub while the lock is held, a poisoned lock is
    /// recovered with `into_inner()`, and nothing is `.await`ed under it.
    pub fn update_online(&self, f: impl FnOnce(&mut Online) -> Vec<ServerMessage>) {
        let mut online = self.online.lock().unwrap_or_else(|e| e.into_inner());
        for event in f(&mut online) {
            self.hub.send(event);
        }
    }

    /// Read-only access to the online registry (same poisoning policy).
    pub fn read_online<R>(&self, f: impl FnOnce(&Online) -> R) -> R {
        let online = self.online.lock().unwrap_or_else(|e| e.into_inner());
        f(&online)
    }
}

/// Removes one connection from the online registry when dropped, so every exit path of a
/// WebSocket (including a failed handshake) unregisters it.
pub struct OnlineGuard {
    state: AppState,
    user_id: i64,
    conn: ConnId,
}

impl OnlineGuard {
    pub fn new(state: AppState, user_id: i64, conn: ConnId) -> Self {
        Self {
            state,
            user_id,
            conn,
        }
    }
}

impl Drop for OnlineGuard {
    fn drop(&mut self) {
        let (user_id, conn) = (self.user_id, self.conn);
        self.state.update_online(|o| o.disconnect(user_id, conn));
    }
}
