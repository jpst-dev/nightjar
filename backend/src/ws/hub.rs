use crate::api::ServerMessage;

/// Placeholder until Task 8 adds the websocket hub; messages are dropped.
#[derive(Default)]
pub struct Hub;

impl Hub {
    pub fn send(&self, _msg: ServerMessage) {}
}
