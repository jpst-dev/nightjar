//! In-memory share viewers: who is watching whose screen share. Pure state (no I/O).
//!
//! Each connection's `watching` flags are **stored** whatever the voice presence says,
//! and **filtered** when a sharer's list is computed: a flag counts only while viewer and
//! sharer are in the same voice room and the sharer shares. The voice facts come from the
//! registry's own mirror, fed only by [`Viewers::presence_changed`]; it never reads
//! `Presence` (lock order: voice presence, then viewers). Every mutator returns the
//! `share_viewers` events of the sharers whose list changed since the last one sent. See
//! `AppState::update_viewers` for how they reach the hub.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::time::{Duration, Instant};

use crate::api::ServerMessage;
use crate::online::ConnId;
use crate::presence::PresenceChange;

/// How long a closed connection keeps its flags.
pub const GRACE: Duration = Duration::from_secs(15);
/// Updates this soon after a share started are quiet.
pub const QUIET_AFTER_SHARE: Duration = Duration::from_secs(3);
/// Updates this soon after the server started are quiet.
pub const QUIET_AFTER_START: Duration = Duration::from_secs(60);
/// A connection's `watching: true` for a new sharer is ignored once it flags this many
/// (bounds what a hand-made client can store).
pub const MAX_FLAGS_PER_CONN: usize = 64;

#[derive(Debug, Default)]
struct Flags {
    /// The sharers this connection watches.
    sharers: BTreeSet<i64>,
    /// Set when the connection closed: its flags count until then.
    lingers_until: Option<Instant>,
}

#[derive(Debug)]
pub struct Viewers {
    server_started: Instant,
    /// `(channel, user)` for everyone in a voice room.
    members: BTreeSet<(i64, i64)>,
    /// `(channel, sharer)` -> when that share started.
    shares: BTreeMap<(i64, i64), Instant>,
    /// `(viewer, connection)` -> that connection's flags; never empty.
    conns: HashMap<(i64, ConnId), Flags>,
    /// Sharer -> the last list sent, only while it is not empty.
    sent: BTreeMap<i64, Vec<i64>>,
}

impl Viewers {
    pub fn new(server_started: Instant) -> Self {
        Viewers {
            server_started,
            members: BTreeSet::new(),
            shares: BTreeMap::new(),
            conns: HashMap::new(),
            sent: BTreeMap::new(),
        }
    }

    /// `viewer`'s live connection `conn` has (or no longer has) `sharer`'s share in its
    /// watched list.
    pub fn set_watching(
        &mut self,
        viewer: i64,
        conn: ConnId,
        sharer: i64,
        watching: bool,
        now: Instant,
    ) -> Vec<ServerMessage> {
        let full = self
            .conns
            .get(&(viewer, conn))
            .is_some_and(|f| f.sharers.len() >= MAX_FLAGS_PER_CONN && !f.sharers.contains(&sharer));
        if watching && full {
            return Vec::new();
        }
        // The live connection now speaks for the person about this share: their closed
        // connections stop holding it, so a `false` after a reconnect takes effect at once.
        for ((who, _), flags) in &mut self.conns {
            if *who == viewer && flags.lingers_until.is_some() {
                flags.sharers.remove(&sharer);
            }
        }
        let flags = self.conns.entry((viewer, conn)).or_default();
        if watching {
            flags.sharers.insert(sharer);
        } else {
            flags.sharers.remove(&sharer);
        }
        self.conns.retain(|_, f| !f.sharers.is_empty());
        self.changed(now)
    }

    /// The connection closed: its flags linger until `now + GRACE` (see [`expire`]).
    ///
    /// [`expire`]: Self::expire
    pub fn disconnect(&mut self, viewer: i64, conn: ConnId, now: Instant) -> Vec<ServerMessage> {
        if let Some(flags) = self.conns.get_mut(&(viewer, conn)) {
            flags.lingers_until = Some(now + GRACE);
        }
        self.changed(now)
    }

    /// Drops the flags of the closed connections whose grace ended by `now`.
    pub fn expire(&mut self, now: Instant) -> Vec<ServerMessage> {
        self.conns
            .retain(|_, f| !matches!(f.lingers_until, Some(until) if until <= now));
        self.changed(now)
    }

    /// Mirrors the voice presence changes (in order) and reports the lists they changed.
    /// The lists are compared once, after the whole batch: a room that empties at once
    /// (removed channel, finished room) must not tell a sharer that a viewer left before
    /// their own share stopped.
    pub fn presence_changed(
        &mut self,
        changes: &[PresenceChange],
        now: Instant,
    ) -> Vec<ServerMessage> {
        for change in changes {
            match *change {
                PresenceChange::Joined {
                    channel_id,
                    user_id,
                } => {
                    self.members.insert((channel_id, user_id));
                }
                PresenceChange::Left {
                    channel_id,
                    user_id,
                } => {
                    self.members.remove(&(channel_id, user_id));
                    self.shares.remove(&(channel_id, user_id));
                }
                PresenceChange::ShareStarted {
                    channel_id,
                    user_id,
                } => {
                    self.shares.insert((channel_id, user_id), now);
                    // A new share starts from an empty list.
                    self.sent.remove(&user_id);
                }
                PresenceChange::ShareStopped {
                    channel_id,
                    user_id,
                } => {
                    self.shares.remove(&(channel_id, user_id));
                }
            }
        }
        self.changed(now)
    }

    /// The people watching `sharer`'s share, ascending by id; empty when not sharing.
    pub fn list_for(&self, sharer: i64) -> Vec<i64> {
        let rooms: Vec<i64> = self
            .shares
            .keys()
            .filter(|(_, user)| *user == sharer)
            .map(|(channel, _)| *channel)
            .collect();
        if rooms.is_empty() {
            return Vec::new();
        }
        let ids: BTreeSet<i64> = self
            .conns
            .iter()
            .filter(|((viewer, _), flags)| *viewer != sharer && flags.sharers.contains(&sharer))
            .map(|((viewer, _), _)| *viewer)
            .filter(|viewer| rooms.iter().any(|c| self.members.contains(&(*c, *viewer))))
            .collect();
        ids.into_iter().collect()
    }

    /// When `sharer`'s current share started; `None` when not sharing.
    fn share_started(&self, sharer: i64) -> Option<Instant> {
        self.shares
            .iter()
            .filter(|((_, user), _)| *user == sharer)
            .map(|(_, started)| *started)
            .max()
    }

    /// A `share_viewers` for every sharer whose list differs from the last one sent.
    fn changed(&mut self, now: Instant) -> Vec<ServerMessage> {
        let sharers: BTreeSet<i64> = self
            .shares
            .keys()
            .map(|(_, user)| *user)
            .chain(self.sent.keys().copied())
            .collect();
        let mut out = Vec::new();
        for sharer in sharers {
            let list = self.list_for(sharer);
            let last = self.sent.get(&sharer).map_or(&[][..], Vec::as_slice);
            if list == last {
                continue;
            }
            let quiet = match self.share_started(sharer) {
                // The share stopped: the empty list is never news.
                None => true,
                Some(started) => {
                    now.saturating_duration_since(self.server_started) < QUIET_AFTER_START
                        || now.saturating_duration_since(started) < QUIET_AFTER_SHARE
                }
            };
            if list.is_empty() {
                self.sent.remove(&sharer);
            } else {
                self.sent.insert(sharer, list.clone());
            }
            out.push(ServerMessage::ShareViewers {
                user_ids: list,
                quiet,
                user_id: sharer,
            });
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use PresenceChange::*;

    const ROOM: i64 = 1;
    const OTHER_ROOM: i64 = 2;
    const SHARER: i64 = 10;
    const V: i64 = 20;
    const W: i64 = 30;

    fn secs(s: u64) -> Duration {
        Duration::from_secs(s)
    }

    /// `ServerMessage` is not `PartialEq`: events are compared as
    /// `(sharer, user_ids, quiet)`.
    fn lists(events: Vec<ServerMessage>) -> Vec<(i64, Vec<i64>, bool)> {
        events
            .into_iter()
            .map(|e| match e {
                ServerMessage::ShareViewers {
                    user_ids,
                    quiet,
                    user_id,
                } => (user_id, user_ids, quiet),
                other => panic!("unexpected event {other:?}"),
            })
            .collect()
    }

    fn none() -> Vec<(i64, Vec<i64>, bool)> {
        vec![]
    }

    fn join(v: &mut Viewers, channel_id: i64, user_id: i64, now: Instant) -> Vec<ServerMessage> {
        v.presence_changed(
            &[Joined {
                channel_id,
                user_id,
            }],
            now,
        )
    }

    fn leave(v: &mut Viewers, channel_id: i64, user_id: i64, now: Instant) -> Vec<ServerMessage> {
        v.presence_changed(
            &[Left {
                channel_id,
                user_id,
            }],
            now,
        )
    }

    fn share(v: &mut Viewers, channel_id: i64, user_id: i64, now: Instant) -> Vec<ServerMessage> {
        v.presence_changed(
            &[ShareStarted {
                channel_id,
                user_id,
            }],
            now,
        )
    }

    fn unshare(v: &mut Viewers, channel_id: i64, user_id: i64, now: Instant) -> Vec<ServerMessage> {
        v.presence_changed(
            &[ShareStopped {
                channel_id,
                user_id,
            }],
            now,
        )
    }

    /// The sharer and `V` in `ROOM`, the share started at `t0 + 100 s`.
    fn sharing(v: &mut Viewers, t0: Instant) {
        join(v, ROOM, SHARER, t0 + secs(100));
        join(v, ROOM, V, t0 + secs(100));
        assert_eq!(lists(share(v, ROOM, SHARER, t0 + secs(100))), none());
    }

    #[test]
    fn viewer_in_same_room_counts_and_sharer_is_told() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(110))),
            vec![(SHARER, vec![V], false)]
        );
        assert_eq!(v.list_for(SHARER), vec![V]);
        // The same flag again changes nothing.
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(111))),
            none()
        );
    }

    #[test]
    fn flag_before_presence_counts_when_presence_arrives() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        join(&mut v, ROOM, SHARER, t0 + secs(100));
        share(&mut v, ROOM, SHARER, t0 + secs(100));
        // The viewer's "watching" arrives before the webhook that puts them in the room.
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(110))),
            none()
        );
        assert_eq!(
            lists(join(&mut v, ROOM, V, t0 + secs(111))),
            vec![(SHARER, vec![V], false)]
        );
    }

    #[test]
    fn sharer_in_another_room_not_counted() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        join(&mut v, ROOM, SHARER, t0 + secs(100));
        share(&mut v, ROOM, SHARER, t0 + secs(100));
        join(&mut v, OTHER_ROOM, V, t0 + secs(100));
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(110))),
            none()
        );
        assert!(v.list_for(SHARER).is_empty());
        // Moving into the sharer's room makes the stored flag count.
        leave(&mut v, OTHER_ROOM, V, t0 + secs(111));
        assert_eq!(
            lists(join(&mut v, ROOM, V, t0 + secs(111))),
            vec![(SHARER, vec![V], false)]
        );
    }

    #[test]
    fn leaving_room_removes_at_once() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        assert_eq!(
            lists(leave(&mut v, ROOM, V, t0 + secs(120))),
            vec![(SHARER, vec![], false)]
        );
        // The flag is still stored: coming back counts again.
        assert_eq!(
            lists(join(&mut v, ROOM, V, t0 + secs(130))),
            vec![(SHARER, vec![V], false)]
        );
    }

    #[test]
    fn watching_false_removes_at_once() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, false, t0 + secs(120))),
            vec![(SHARER, vec![], false)]
        );
        assert!(v.list_for(SHARER).is_empty());
    }

    #[test]
    fn two_connections_count_once_and_leave_with_the_last() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(110))),
            vec![(SHARER, vec![V], false)]
        );
        assert_eq!(
            lists(v.set_watching(V, 2, SHARER, true, t0 + secs(111))),
            none()
        );
        assert_eq!(v.list_for(SHARER), vec![V]);
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, false, t0 + secs(112))),
            none()
        );
        assert_eq!(lists(v.disconnect(V, 2, t0 + secs(113))), none());
        assert_eq!(lists(v.expire(t0 + secs(120))), none());
        assert_eq!(
            lists(v.expire(t0 + secs(113) + GRACE)),
            vec![(SHARER, vec![], false)]
        );
    }

    #[test]
    fn reconnect_within_grace_sends_nothing() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        let t = t0 + secs(200);
        assert_eq!(lists(v.disconnect(V, 1, t)), none());
        assert_eq!(
            lists(v.set_watching(V, 2, SHARER, true, t + secs(5))),
            none()
        );
        assert_eq!(lists(v.expire(t + secs(16))), none());
        assert_eq!(v.list_for(SHARER), vec![V]);
    }

    /// After a reconnect, the live connection speaks for the person: its `false` takes
    /// effect at once, without waiting for the closed connection's grace.
    #[test]
    fn watching_false_after_a_reconnect_takes_effect_at_once() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        let t = t0 + secs(200);
        v.disconnect(V, 1, t);
        v.set_watching(V, 2, SHARER, true, t + secs(5));
        assert_eq!(
            lists(v.set_watching(V, 2, SHARER, false, t + secs(6))),
            vec![(SHARER, vec![], false)]
        );
        assert_eq!(lists(v.expire(t + GRACE)), none());
    }

    #[test]
    fn disconnect_without_reconnect_removes_after_grace() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        let t = t0 + secs(200);
        assert_eq!(lists(v.disconnect(V, 1, t)), none());
        assert_eq!(v.list_for(SHARER), vec![V]);
        assert_eq!(lists(v.expire(t + secs(14))), none());
        assert_eq!(lists(v.expire(t + secs(15))), vec![(SHARER, vec![], false)]);
    }

    #[test]
    fn share_stop_sends_empty_quiet_and_restart_restores_quietly() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        assert_eq!(
            lists(unshare(&mut v, ROOM, SHARER, t0 + secs(120))),
            vec![(SHARER, vec![], true)]
        );
        assert!(v.list_for(SHARER).is_empty());
        // V kept the share in their list: it counts again when the share restarts.
        let s = t0 + secs(200);
        assert_eq!(
            lists(share(&mut v, ROOM, SHARER, s)),
            vec![(SHARER, vec![V], true)]
        );
        join(&mut v, ROOM, W, s);
        assert_eq!(
            lists(v.set_watching(W, 3, SHARER, true, s + secs(4))),
            vec![(SHARER, vec![V, W], false)]
        );
    }

    #[test]
    fn share_stop_with_nobody_watching_sends_nothing() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        assert_eq!(lists(unshare(&mut v, ROOM, SHARER, t0 + secs(120))), none());
    }

    #[test]
    fn leaving_while_sharing_sends_empty_quiet() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        // Presence sends `ShareStopped` before `Left`.
        let events = v.presence_changed(
            &[
                ShareStopped {
                    channel_id: ROOM,
                    user_id: SHARER,
                },
                Left {
                    channel_id: ROOM,
                    user_id: SHARER,
                },
            ],
            t0 + secs(120),
        );
        assert_eq!(lists(events), vec![(SHARER, vec![], true)]);
    }

    /// A removed channel (or finished room) empties in user-id order: a viewer with a
    /// lower id leaves before the sharer's `ShareStopped`. The sharer gets one quiet `[]`.
    #[test]
    fn channel_removal_with_lower_id_viewer_sends_only_quiet_empty() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        const LOW: i64 = 5;
        const { assert!(LOW < SHARER) };
        join(&mut v, ROOM, LOW, t0 + secs(100));
        assert_eq!(
            lists(v.set_watching(LOW, 1, SHARER, true, t0 + secs(110))),
            vec![(SHARER, vec![LOW], false)]
        );
        // What `Presence::remove_channel` returns for this room.
        let events = v.presence_changed(
            &[
                Left {
                    channel_id: ROOM,
                    user_id: LOW,
                },
                ShareStopped {
                    channel_id: ROOM,
                    user_id: SHARER,
                },
                Left {
                    channel_id: ROOM,
                    user_id: SHARER,
                },
                Left {
                    channel_id: ROOM,
                    user_id: V,
                },
            ],
            t0 + secs(120),
        );
        assert_eq!(lists(events), vec![(SHARER, vec![], true)]);
    }

    #[test]
    fn flags_per_connection_are_capped() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        let others: Vec<i64> = (1000..1000 + MAX_FLAGS_PER_CONN as i64).collect();
        for &other in &others {
            v.set_watching(V, 1, other, true, t0 + secs(110));
        }
        // Full: a new sharer is ignored...
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(111))),
            none()
        );
        assert!(v.list_for(SHARER).is_empty());
        // ...but another connection of the same person is not affected by this one's cap.
        assert_eq!(
            lists(v.set_watching(V, 2, SHARER, true, t0 + secs(112))),
            vec![(SHARER, vec![V], false)]
        );
        v.set_watching(V, 2, SHARER, false, t0 + secs(113));
        // A flag already held can be re-sent, and a `false` frees a slot.
        v.set_watching(V, 1, others[0], true, t0 + secs(114));
        v.set_watching(V, 1, others[0], false, t0 + secs(115));
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(116))),
            vec![(SHARER, vec![V], false)]
        );
    }

    #[test]
    fn updates_in_first_minute_are_quiet() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        join(&mut v, ROOM, SHARER, t0 + secs(10));
        join(&mut v, ROOM, V, t0 + secs(10));
        share(&mut v, ROOM, SHARER, t0 + secs(10));
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(30))),
            vec![(SHARER, vec![V], true)]
        );
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, false, t0 + secs(60))),
            vec![(SHARER, vec![], false)]
        );
    }

    #[test]
    fn updates_right_after_the_share_started_are_quiet() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, true, t0 + secs(102))),
            vec![(SHARER, vec![V], true)]
        );
        assert_eq!(
            lists(v.set_watching(V, 1, SHARER, false, t0 + secs(103))),
            vec![(SHARER, vec![], false)]
        );
    }

    #[test]
    fn list_for_is_sorted_and_excludes_sharer() {
        let t0 = Instant::now();
        let mut v = Viewers::new(t0);
        sharing(&mut v, t0);
        join(&mut v, ROOM, W, t0 + secs(100));
        join(&mut v, ROOM, 5, t0 + secs(100));
        v.set_watching(W, 3, SHARER, true, t0 + secs(110));
        v.set_watching(V, 1, SHARER, true, t0 + secs(110));
        v.set_watching(5, 4, SHARER, true, t0 + secs(110));
        // The sharer's own app flagging their own share never counts.
        assert_eq!(
            lists(v.set_watching(SHARER, 9, SHARER, true, t0 + secs(110))),
            none()
        );
        assert_eq!(v.list_for(SHARER), vec![5, V, W]);
        // Someone not sharing has an empty list.
        assert!(v.list_for(V).is_empty());
    }
}
