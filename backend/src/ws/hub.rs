use tokio::sync::broadcast;

use crate::api::ServerMessage;

/// Fan-out of server events to every connected websocket client. A client that falls
/// more than `capacity` events behind gets `RecvError::Lagged` and is told to resync.
pub struct Hub {
    tx: broadcast::Sender<ServerMessage>,
}

impl Hub {
    pub fn new(capacity: usize) -> Self {
        Hub {
            tx: broadcast::channel(capacity).0,
        }
    }

    /// Never blocks; with no subscribers the message is dropped.
    pub fn send(&self, msg: ServerMessage) {
        let _ = self.tx.send(msg);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<ServerMessage> {
        self.tx.subscribe()
    }
}
