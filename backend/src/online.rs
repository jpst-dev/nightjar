//! In-memory online state: which users are connected, their chosen status and their
//! connections' idle flags. Pure state (no I/O). Every mutator returns the
//! `presence_updated` events to broadcast, only when the user's shown state changed.
//! Never named `presence`: that is the voice presence.

use std::collections::{BTreeMap, HashMap};

use crate::api::{PresenceState, ServerMessage, UserPresence, UserStatus};

/// Unique for the process; one per WebSocket connection.
pub type ConnId = u64;

#[derive(Debug, Default)]
struct Entry {
    /// Known once set or first connected; kept with zero connections.
    status: Option<UserStatus>,
    /// Connection id -> idle.
    conns: HashMap<ConnId, bool>,
}

impl Entry {
    fn state(&self) -> PresenceState {
        if self.conns.is_empty() {
            return PresenceState::Offline;
        }
        match self.status.unwrap_or(UserStatus::Online) {
            UserStatus::Invisible => PresenceState::Offline,
            UserStatus::Dnd => PresenceState::Dnd,
            UserStatus::Away => PresenceState::Away,
            UserStatus::Online => {
                if self.conns.values().all(|idle| *idle) {
                    PresenceState::Away
                } else {
                    PresenceState::Online
                }
            }
        }
    }
}

#[derive(Debug, Default)]
pub struct Online {
    users: HashMap<i64, Entry>,
    next_conn: ConnId,
}

impl Online {
    pub fn connect(&mut self, user_id: i64, db_status: UserStatus) -> (ConnId, Vec<ServerMessage>) {
        self.next_conn += 1;
        let conn = self.next_conn;
        let events = self.mutate(user_id, |e| {
            e.status.get_or_insert(db_status);
            e.conns.insert(conn, false);
        });
        (conn, events)
    }

    pub fn disconnect(&mut self, user_id: i64, conn: ConnId) -> Vec<ServerMessage> {
        if !self
            .users
            .get(&user_id)
            .is_some_and(|e| e.conns.contains_key(&conn))
        {
            return vec![];
        }
        self.mutate(user_id, |e| {
            e.conns.remove(&conn);
        })
    }

    pub fn set_idle(&mut self, user_id: i64, conn: ConnId, idle: bool) -> Vec<ServerMessage> {
        self.mutate(user_id, |e| {
            if let Some(flag) = e.conns.get_mut(&conn) {
                *flag = idle;
            }
        })
    }

    pub fn set_status(&mut self, user_id: i64, status: UserStatus) -> Vec<ServerMessage> {
        self.mutate(user_id, |e| e.status = Some(status))
    }

    /// The status the registry holds for the user, once known.
    pub fn status_of(&self, user_id: i64) -> Option<UserStatus> {
        self.users.get(&user_id).and_then(|e| e.status)
    }

    pub fn state_of(&self, user_id: i64) -> PresenceState {
        self.users
            .get(&user_id)
            .map_or(PresenceState::Offline, Entry::state)
    }

    /// Everyone not offline, ascending by user id.
    pub fn snapshot(&self) -> Vec<UserPresence> {
        let sorted: BTreeMap<i64, PresenceState> = self
            .users
            .iter()
            .map(|(id, e)| (*id, e.state()))
            .filter(|(_, s)| *s != PresenceState::Offline)
            .collect();
        sorted
            .into_iter()
            .map(|(user_id, state)| UserPresence { user_id, state })
            .collect()
    }

    fn mutate(&mut self, user_id: i64, f: impl FnOnce(&mut Entry)) -> Vec<ServerMessage> {
        let before = self.state_of(user_id);
        f(self.users.entry(user_id).or_default());
        let after = self.state_of(user_id);
        if before == after {
            vec![]
        } else {
            vec![ServerMessage::PresenceUpdated {
                user_id,
                state: after,
            }]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // `ServerMessage` is not `PartialEq` (it would cascade to every payload type), so
    // events are compared by their wire JSON.
    fn json(events: Vec<ServerMessage>) -> Vec<serde_json::Value> {
        events
            .iter()
            .map(|e| serde_json::to_value(e).unwrap())
            .collect()
    }

    fn ev(user_id: i64, state: PresenceState) -> Vec<serde_json::Value> {
        json(vec![ServerMessage::PresenceUpdated { user_id, state }])
    }

    fn none() -> Vec<serde_json::Value> {
        vec![]
    }

    #[test]
    fn first_connection_goes_online() {
        let mut o = Online::default();
        let (_, e) = o.connect(1, UserStatus::Online);
        assert_eq!(json(e), ev(1, PresenceState::Online));
        assert_eq!(o.state_of(1), PresenceState::Online);
    }

    #[test]
    fn second_connection_and_first_disconnect_send_nothing() {
        let mut o = Online::default();
        let (a, _) = o.connect(1, UserStatus::Online);
        let (b, e) = o.connect(1, UserStatus::Online);
        assert_eq!(json(e), none());
        assert_eq!(json(o.disconnect(1, a)), none());
        assert_eq!(json(o.disconnect(1, b)), ev(1, PresenceState::Offline));
        assert_eq!(o.state_of(1), PresenceState::Offline);
    }

    #[test]
    fn away_only_when_every_connection_is_idle() {
        let mut o = Online::default();
        let (a, _) = o.connect(1, UserStatus::Online);
        let (b, _) = o.connect(1, UserStatus::Online);
        assert_eq!(json(o.set_idle(1, a, true)), none());
        assert_eq!(json(o.set_idle(1, b, true)), ev(1, PresenceState::Away));
        assert_eq!(json(o.set_idle(1, a, false)), ev(1, PresenceState::Online));
    }

    #[test]
    fn idle_never_changes_dnd_away_or_invisible() {
        for (status, shown) in [
            (UserStatus::Dnd, PresenceState::Dnd),
            (UserStatus::Away, PresenceState::Away),
            (UserStatus::Invisible, PresenceState::Offline),
        ] {
            let mut o = Online::default();
            let (a, _) = o.connect(1, status);
            let (b, _) = o.connect(1, status);
            assert_eq!(json(o.set_idle(1, a, true)), none());
            assert_eq!(json(o.set_idle(1, b, true)), none());
            assert_eq!(o.state_of(1), shown);
            assert_eq!(json(o.set_idle(1, a, false)), none());
            assert_eq!(o.state_of(1), shown);
        }
    }

    #[test]
    fn manual_status_changes() {
        let mut o = Online::default();
        o.connect(1, UserStatus::Online);
        assert_eq!(
            json(o.set_status(1, UserStatus::Away)),
            ev(1, PresenceState::Away)
        );
        assert_eq!(
            json(o.set_status(1, UserStatus::Invisible)),
            ev(1, PresenceState::Offline)
        );
        assert_eq!(
            json(o.set_status(1, UserStatus::Online)),
            ev(1, PresenceState::Online)
        );
        assert_eq!(json(o.set_status(1, UserStatus::Online)), none());
    }

    #[test]
    fn invisible_connect_sends_nothing() {
        let mut o = Online::default();
        let (_, e) = o.connect(1, UserStatus::Invisible);
        assert_eq!(json(e), none());
        assert_eq!(o.state_of(1), PresenceState::Offline);
        assert!(o.snapshot().is_empty());
    }

    #[test]
    fn status_set_while_disconnected_wins_over_stale_db_value() {
        let mut o = Online::default();
        assert_eq!(json(o.set_status(1, UserStatus::Dnd)), none());
        let (_, e) = o.connect(1, UserStatus::Online); // stale DB read
        assert_eq!(json(e), ev(1, PresenceState::Dnd));
    }

    #[test]
    fn disconnect_of_unknown_connection_is_a_noop() {
        let mut o = Online::default();
        assert_eq!(json(o.disconnect(7, 1)), none());
        let (a, _) = o.connect(1, UserStatus::Online);
        assert_eq!(json(o.disconnect(1, a + 998)), none());
        assert_eq!(o.state_of(1), PresenceState::Online);
    }

    #[test]
    fn snapshot_lists_non_offline_by_user_id() {
        let mut o = Online::default();
        o.connect(3, UserStatus::Online);
        o.connect(1, UserStatus::Dnd);
        o.connect(2, UserStatus::Invisible);
        assert_eq!(
            o.snapshot(),
            vec![
                UserPresence {
                    user_id: 1,
                    state: PresenceState::Dnd
                },
                UserPresence {
                    user_id: 3,
                    state: PresenceState::Online
                },
            ]
        );
    }

    #[test]
    fn no_event_ever_carries_invisible() {
        let mut o = Online::default();
        let mut events = Vec::new();
        let (a, e) = o.connect(1, UserStatus::Invisible);
        events.extend(e);
        events.extend(o.set_idle(1, a, true));
        events.extend(o.set_status(1, UserStatus::Online));
        events.extend(o.set_status(1, UserStatus::Invisible));
        events.extend(o.set_status(2, UserStatus::Invisible));
        let (b, e) = o.connect(2, UserStatus::Online);
        events.extend(e);
        events.extend(o.set_status(2, UserStatus::Invisible));
        events.extend(o.disconnect(2, b));
        events.extend(o.disconnect(1, a));
        assert!(!events.is_empty());
        for e in events {
            let text = serde_json::to_string(&e).unwrap();
            assert!(!text.contains("invisible"), "{text}");
        }
    }
}
