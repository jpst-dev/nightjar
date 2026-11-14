//! In-memory voice presence. Pure state (no I/O): fed by LiveKit webhooks and
//! corrected by the periodic reconcile. See `AppState::update_presence` for how
//! changes reach the hub.

use std::collections::{BTreeMap, HashSet, VecDeque};

use crate::api::{ServerMessage, VoiceChannelPresence, VoiceParticipant};
use crate::media::{WebhookEvent, channel_id_from_room};

/// How many departed participant sids are remembered (oldest forgotten first).
pub const DEPARTED_SIDS_CAP: usize = 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PresenceChange {
    Joined { channel_id: i64, user_id: i64 },
    Left { channel_id: i64, user_id: i64 },
    ShareStarted { channel_id: i64, user_id: i64 },
    ShareStopped { channel_id: i64, user_id: i64 },
}

#[derive(Debug, Clone)]
struct Member {
    sid: String,
    screen_sharing: bool,
}

/// Bounded set of sids that have left, so late webhooks for them are ignored.
#[derive(Debug, Default)]
struct DepartedSids {
    set: HashSet<String>,
    order: VecDeque<String>,
}

impl DepartedSids {
    fn contains(&self, sid: &str) -> bool {
        self.set.contains(sid)
    }

    fn insert(&mut self, sid: String) {
        if !self.set.insert(sid.clone()) {
            return;
        }
        self.order.push_back(sid);
        while self.order.len() > DEPARTED_SIDS_CAP {
            if let Some(oldest) = self.order.pop_front() {
                self.set.remove(&oldest);
            }
        }
    }

    fn remove(&mut self, sid: &str) {
        if self.set.remove(sid) {
            self.order.retain(|s| s != sid);
        }
    }
}

#[derive(Debug, Default)]
pub struct Presence {
    channels: BTreeMap<i64, BTreeMap<i64, Member>>,
    departed: DepartedSids,
    seq: u64,
    last_change: BTreeMap<i64, u64>,
}

/// `(channel, user)` for a `voice-<id>` room and a canonical numeric identity.
fn target(room: &str, identity: &str) -> Option<(i64, i64)> {
    let channel = channel_id_from_room(room)?;
    let user: i64 = identity.parse().ok()?;
    (user.to_string() == identity).then_some((channel, user))
}

fn share_change(channel_id: i64, user_id: i64, sharing: bool) -> PresenceChange {
    if sharing {
        PresenceChange::ShareStarted {
            channel_id,
            user_id,
        }
    } else {
        PresenceChange::ShareStopped {
            channel_id,
            user_id,
        }
    }
}

impl Presence {
    fn bump(&mut self, channel_id: i64) {
        self.seq += 1;
        self.last_change.insert(channel_id, self.seq);
    }

    pub fn generation(&self, channel_id: i64) -> u64 {
        self.last_change.get(&channel_id).copied().unwrap_or(0)
    }

    pub fn apply(&mut self, ev: &WebhookEvent) -> Vec<PresenceChange> {
        let mut out = Vec::new();
        match ev {
            WebhookEvent::ParticipantJoined {
                room,
                identity,
                sid,
            } => {
                if let Some((channel, user)) = target(room, identity) {
                    self.bump(channel);
                    self.join(channel, user, sid, &mut out);
                }
            }
            WebhookEvent::ParticipantLeft {
                room,
                identity,
                sid,
            } => {
                if let Some((channel, user)) = target(room, identity) {
                    self.bump(channel);
                    self.leave(channel, user, sid, &mut out);
                }
            }
            WebhookEvent::TrackPublished {
                room,
                identity,
                sid,
                screen_share,
            }
            | WebhookEvent::TrackUnpublished {
                room,
                identity,
                sid,
                screen_share,
            } => {
                if let Some((channel, user)) = target(room, identity) {
                    let published = matches!(ev, WebhookEvent::TrackPublished { .. });
                    self.bump(channel);
                    self.track(channel, user, sid, *screen_share, published, &mut out);
                }
            }
            WebhookEvent::RoomFinished { room } => {
                if let Some(channel) = channel_id_from_room(room) {
                    self.bump(channel);
                    self.clear_channel(channel, &mut out);
                }
            }
            WebhookEvent::Other => {}
        }
        out
    }

    fn join(&mut self, channel: i64, user: i64, sid: &str, out: &mut Vec<PresenceChange>) {
        if self.departed.contains(sid) {
            return;
        }
        let members = self.channels.entry(channel).or_default();
        match members.get_mut(&user) {
            None => {
                members.insert(
                    user,
                    Member {
                        sid: sid.to_string(),
                        screen_sharing: false,
                    },
                );
                out.push(PresenceChange::Joined {
                    channel_id: channel,
                    user_id: user,
                });
            }
            Some(m) if m.sid == sid => {}
            Some(m) => {
                // A new connection replaced the old one; it has not published yet.
                let old = std::mem::replace(&mut m.sid, sid.to_string());
                let was_sharing = std::mem::replace(&mut m.screen_sharing, false);
                self.departed.insert(old);
                if was_sharing {
                    out.push(share_change(channel, user, false));
                }
            }
        }
    }

    fn leave(&mut self, channel: i64, user: i64, sid: &str, out: &mut Vec<PresenceChange>) {
        let is_current = self
            .channels
            .get(&channel)
            .and_then(|m| m.get(&user))
            .is_some_and(|m| m.sid == sid);
        if is_current {
            self.remove_member(channel, user, out);
        }
        // Also for a stale or early left: a late joined/track for it is ignored.
        self.departed.insert(sid.to_string());
    }

    fn track(
        &mut self,
        channel: i64,
        user: i64,
        sid: &str,
        screen_share: bool,
        published: bool,
        out: &mut Vec<PresenceChange>,
    ) {
        if self.departed.contains(sid) {
            return;
        }
        let current = self
            .channels
            .get(&channel)
            .and_then(|m| m.get(&user))
            .map(|m| m.sid.as_str());
        if current != Some(sid) {
            self.join(channel, user, sid, out);
        }
        if !screen_share {
            return;
        }
        let Some(m) = self
            .channels
            .get_mut(&channel)
            .and_then(|m| m.get_mut(&user))
        else {
            return;
        };
        if m.screen_sharing != published {
            m.screen_sharing = published;
            out.push(share_change(channel, user, published));
        }
    }

    /// Removes a member: `ShareStopped` (if sharing), then `Left`. Its sid departs.
    fn remove_member(&mut self, channel: i64, user: i64, out: &mut Vec<PresenceChange>) {
        let Some(members) = self.channels.get_mut(&channel) else {
            return;
        };
        let Some(m) = members.remove(&user) else {
            return;
        };
        if members.is_empty() {
            self.channels.remove(&channel);
        }
        if m.screen_sharing {
            out.push(share_change(channel, user, false));
        }
        out.push(PresenceChange::Left {
            channel_id: channel,
            user_id: user,
        });
        self.departed.insert(m.sid);
    }

    fn clear_channel(&mut self, channel: i64, out: &mut Vec<PresenceChange>) {
        let users: Vec<i64> = self
            .channels
            .get(&channel)
            .map(|m| m.keys().copied().collect())
            .unwrap_or_default();
        for user in users {
            self.remove_member(channel, user, out);
        }
    }

    pub fn remove_channel(&mut self, channel_id: i64) -> Vec<PresenceChange> {
        let mut out = Vec::new();
        self.bump(channel_id);
        self.clear_channel(channel_id, &mut out);
        out
    }

    /// LiveKit's list is the truth: diff the channel against it.
    pub fn replace_channel(
        &mut self,
        channel_id: i64,
        participants: &[(i64, String, bool)],
    ) -> Vec<PresenceChange> {
        let mut out = Vec::new();
        self.bump(channel_id);
        let listed: BTreeMap<i64, (&str, bool)> = participants
            .iter()
            .map(|(user, sid, sharing)| (*user, (sid.as_str(), *sharing)))
            .collect();

        let current: Vec<i64> = self
            .channels
            .get(&channel_id)
            .map(|m| m.keys().copied().collect())
            .unwrap_or_default();
        for user in current {
            if !listed.contains_key(&user) {
                self.remove_member(channel_id, user, &mut out);
            }
        }

        for (&user, &(sid, sharing)) in &listed {
            self.departed.remove(sid);
            let members = self.channels.entry(channel_id).or_default();
            match members.get_mut(&user) {
                None => {
                    members.insert(
                        user,
                        Member {
                            sid: sid.to_string(),
                            screen_sharing: sharing,
                        },
                    );
                    out.push(PresenceChange::Joined {
                        channel_id,
                        user_id: user,
                    });
                    if sharing {
                        out.push(share_change(channel_id, user, true));
                    }
                }
                Some(m) => {
                    if m.sid != sid {
                        let old = std::mem::replace(&mut m.sid, sid.to_string());
                        self.departed.insert(old);
                    }
                    if m.screen_sharing != sharing {
                        m.screen_sharing = sharing;
                        out.push(share_change(channel_id, user, sharing));
                    }
                }
            }
        }
        out
    }

    /// Like [`replace_channel`](Self::replace_channel), but applies nothing (`None`)
    /// if the channel changed since `expected_gen` was read.
    pub fn replace_channel_if(
        &mut self,
        channel_id: i64,
        expected_gen: u64,
        participants: &[(i64, String, bool)],
    ) -> Option<Vec<PresenceChange>> {
        (self.generation(channel_id) == expected_gen)
            .then(|| self.replace_channel(channel_id, participants))
    }

    /// Like [`remove_channel`](Self::remove_channel), but applies nothing (`None`)
    /// if the channel changed since `expected_gen` was read.
    pub fn remove_channel_if(
        &mut self,
        channel_id: i64,
        expected_gen: u64,
    ) -> Option<Vec<PresenceChange>> {
        (self.generation(channel_id) == expected_gen).then(|| self.remove_channel(channel_id))
    }

    /// Ids of the channels that currently have someone in them.
    pub fn channel_ids(&self) -> Vec<i64> {
        self.channels.keys().copied().collect()
    }

    /// The participant sid presence has for `user_id` in `channel_id`, if any.
    pub fn sid_of(&self, channel_id: i64, user_id: i64) -> Option<&str> {
        self.channels
            .get(&channel_id)?
            .get(&user_id)
            .map(|m| m.sid.as_str())
    }

    /// Sorted by channel id, then user id.
    pub fn snapshot(&self) -> Vec<VoiceChannelPresence> {
        self.channels
            .iter()
            .filter(|(_, members)| !members.is_empty())
            .map(|(&channel_id, members)| VoiceChannelPresence {
                channel_id,
                participants: members
                    .iter()
                    .map(|(&user_id, m)| VoiceParticipant {
                        user_id,
                        screen_sharing: m.screen_sharing,
                    })
                    .collect(),
            })
            .collect()
    }
}

/// Pure mapping, no DB lookup.
pub fn changes_to_events(changes: &[PresenceChange]) -> Vec<ServerMessage> {
    changes
        .iter()
        .map(|c| match *c {
            PresenceChange::Joined {
                channel_id,
                user_id,
            } => ServerMessage::VoiceJoined {
                channel_id,
                user_id,
            },
            PresenceChange::Left {
                channel_id,
                user_id,
            } => ServerMessage::VoiceLeft {
                channel_id,
                user_id,
            },
            PresenceChange::ShareStarted {
                channel_id,
                user_id,
            } => ServerMessage::ScreenShareStarted {
                channel_id,
                user_id,
            },
            PresenceChange::ShareStopped {
                channel_id,
                user_id,
            } => ServerMessage::ScreenShareStopped {
                channel_id,
                user_id,
            },
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use PresenceChange::*;

    fn joined(room: &str, id: &str, sid: &str) -> WebhookEvent {
        WebhookEvent::ParticipantJoined {
            room: room.into(),
            identity: id.into(),
            sid: sid.into(),
        }
    }
    fn left(room: &str, id: &str, sid: &str) -> WebhookEvent {
        WebhookEvent::ParticipantLeft {
            room: room.into(),
            identity: id.into(),
            sid: sid.into(),
        }
    }
    fn track(room: &str, id: &str, sid: &str, screen_share: bool) -> WebhookEvent {
        WebhookEvent::TrackPublished {
            room: room.into(),
            identity: id.into(),
            sid: sid.into(),
            screen_share,
        }
    }
    fn untrack(room: &str, id: &str, sid: &str, screen_share: bool) -> WebhookEvent {
        WebhookEvent::TrackUnpublished {
            room: room.into(),
            identity: id.into(),
            sid: sid.into(),
            screen_share,
        }
    }
    fn users(p: &Presence, channel: i64) -> Vec<(i64, bool)> {
        p.snapshot()
            .into_iter()
            .filter(|c| c.channel_id == channel)
            .flat_map(|c| c.participants)
            .map(|u| (u.user_id, u.screen_sharing))
            .collect()
    }

    #[test]
    fn join_then_leave() {
        let mut p = Presence::default();
        assert_eq!(
            p.apply(&joined("voice-1", "7", "PA_a")),
            vec![Joined {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert_eq!(users(&p, 1), vec![(7, false)]);
        assert_eq!(
            p.apply(&left("voice-1", "7", "PA_a")),
            vec![Left {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert!(p.snapshot().is_empty());
    }

    #[test]
    fn duplicate_and_out_of_order_webhooks() {
        let mut p = Presence::default();
        assert!(p.apply(&left("voice-1", "7", "PA_a")).is_empty());
        assert!(p.apply(&joined("voice-1", "7", "PA_a")).is_empty());
        assert!(p.snapshot().is_empty());
        assert_eq!(
            p.apply(&joined("voice-1", "7", "PA_b")),
            vec![Joined {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert!(p.apply(&joined("voice-1", "7", "PA_b")).is_empty());
        assert_eq!(users(&p, 1), vec![(7, false)]);
    }

    #[test]
    fn stale_left_after_rejoin_ignored() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        p.apply(&joined("voice-1", "7", "PA_b"));
        assert!(p.apply(&left("voice-1", "7", "PA_a")).is_empty());
        assert_eq!(users(&p, 1), vec![(7, false)]);
        assert_eq!(
            p.apply(&left("voice-1", "7", "PA_b")),
            vec![Left {
                channel_id: 1,
                user_id: 7
            }]
        );
    }

    #[test]
    fn late_joined_after_left_ignored() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        p.apply(&left("voice-1", "7", "PA_a"));
        assert!(p.apply(&joined("voice-1", "7", "PA_a")).is_empty());
        assert!(p.snapshot().is_empty());
    }

    #[test]
    fn rejoin_while_sharing_stops_share() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        p.apply(&track("voice-1", "7", "PA_a", true));
        assert_eq!(
            p.apply(&joined("voice-1", "7", "PA_b")),
            vec![ShareStopped {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert_eq!(users(&p, 1), vec![(7, false)]);
    }

    #[test]
    fn sid_of_follows_the_current_session() {
        let mut p = Presence::default();
        assert_eq!(p.sid_of(1, 7), None);
        p.apply(&joined("voice-1", "7", "PA_a"));
        assert_eq!(p.sid_of(1, 7), Some("PA_a"));
        assert_eq!(p.sid_of(2, 7), None);
        p.apply(&joined("voice-1", "7", "PA_b"));
        assert_eq!(p.sid_of(1, 7), Some("PA_b"));
        p.apply(&left("voice-1", "7", "PA_b"));
        assert_eq!(p.sid_of(1, 7), None);
    }

    #[test]
    fn departed_sids_are_bounded() {
        let mut p = Presence::default();
        for i in 0..=DEPARTED_SIDS_CAP {
            let sid = format!("PA_{i}");
            p.apply(&joined("voice-1", "7", &sid));
            p.apply(&left("voice-1", "7", &sid));
        }
        // The most recent sid is still remembered.
        let last = format!("PA_{DEPARTED_SIDS_CAP}");
        assert!(p.apply(&joined("voice-1", "7", &last)).is_empty());
        // The first sid was forgotten, so its late `joined` applies again.
        assert_eq!(
            p.apply(&joined("voice-1", "7", "PA_0")),
            vec![Joined {
                channel_id: 1,
                user_id: 7
            }]
        );
    }

    #[test]
    fn share_start_stop() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        assert_eq!(
            p.apply(&track("voice-1", "7", "PA_a", true)),
            vec![ShareStarted {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert!(p.apply(&track("voice-1", "7", "PA_a", true)).is_empty());
        assert!(p.apply(&track("voice-1", "7", "PA_a", false)).is_empty());
        assert_eq!(users(&p, 1), vec![(7, true)]);
        assert_eq!(
            p.apply(&untrack("voice-1", "7", "PA_a", true)),
            vec![ShareStopped {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert_eq!(users(&p, 1), vec![(7, false)]);
    }

    #[test]
    fn share_without_join_implies_join() {
        let mut p = Presence::default();
        assert_eq!(
            p.apply(&track("voice-1", "7", "PA_a", true)),
            vec![
                Joined {
                    channel_id: 1,
                    user_id: 7
                },
                ShareStarted {
                    channel_id: 1,
                    user_id: 7
                }
            ]
        );
        assert_eq!(users(&p, 1), vec![(7, true)]);
    }

    #[test]
    fn track_from_departed_sid_ignored() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        p.apply(&left("voice-1", "7", "PA_a"));
        assert!(p.apply(&track("voice-1", "7", "PA_a", true)).is_empty());
        assert!(p.snapshot().is_empty());
    }

    #[test]
    fn leave_while_sharing_stops_share_first() {
        let mut p = Presence::default();
        p.apply(&track("voice-1", "7", "PA_a", true));
        assert_eq!(
            p.apply(&left("voice-1", "7", "PA_a")),
            vec![
                ShareStopped {
                    channel_id: 1,
                    user_id: 7
                },
                Left {
                    channel_id: 1,
                    user_id: 7
                }
            ]
        );
    }

    #[test]
    fn room_finished_clears_channel() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        p.apply(&track("voice-1", "8", "PA_b", true));
        p.apply(&joined("voice-2", "9", "PA_c"));
        let changes = p.apply(&WebhookEvent::RoomFinished {
            room: "voice-1".into(),
        });
        assert_eq!(
            changes,
            vec![
                Left {
                    channel_id: 1,
                    user_id: 7
                },
                ShareStopped {
                    channel_id: 1,
                    user_id: 8
                },
                Left {
                    channel_id: 1,
                    user_id: 8
                }
            ]
        );
        assert_eq!(users(&p, 2), vec![(9, false)]);
        assert!(users(&p, 1).is_empty());
        assert!(p.apply(&joined("voice-1", "7", "PA_a")).is_empty());
    }

    #[test]
    fn reconcile_removes_ghost() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        assert_eq!(
            p.replace_channel(1, &[]),
            vec![Left {
                channel_id: 1,
                user_id: 7
            }]
        );
        assert!(p.snapshot().is_empty());
    }

    #[test]
    fn reconcile_adds_missing_and_updates_share() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        let changes = p.replace_channel(1, &[(7, "PA_a".into(), true), (8, "PA_b".into(), true)]);
        assert_eq!(
            changes,
            vec![
                ShareStarted {
                    channel_id: 1,
                    user_id: 7
                },
                Joined {
                    channel_id: 1,
                    user_id: 8
                },
                ShareStarted {
                    channel_id: 1,
                    user_id: 8
                }
            ]
        );
        assert_eq!(users(&p, 1), vec![(7, true), (8, true)]);
        let changes = p.replace_channel(1, &[(7, "PA_a".into(), false), (8, "PA_b".into(), true)]);
        assert_eq!(
            changes,
            vec![ShareStopped {
                channel_id: 1,
                user_id: 7
            }]
        );
        // Different sid for a listed user: replaced silently, old sid departs.
        assert!(
            p.replace_channel(1, &[(7, "PA_z".into(), false), (8, "PA_b".into(), true)])
                .is_empty()
        );
        assert!(p.apply(&joined("voice-1", "7", "PA_a")).is_empty());
    }

    #[test]
    fn replace_channel_if_stale_generation_skipped() {
        let mut p = Presence::default();
        let gen_before = p.generation(1);
        p.apply(&joined("voice-1", "7", "PA_a"));
        assert!(p.replace_channel_if(1, gen_before, &[]).is_none());
        assert_eq!(users(&p, 1), vec![(7, false)]);
        let gen_now = p.generation(1);
        assert!(p.replace_channel_if(1, gen_now, &[]).is_some());
        assert!(p.snapshot().is_empty());
    }

    #[test]
    fn remove_channel_if_guarded_by_generation() {
        let mut p = Presence::default();
        p.apply(&joined("voice-5", "7", "PA_a"));
        let stale = p.generation(5);
        p.apply(&joined("voice-5", "8", "PA_b"));
        assert!(p.remove_channel_if(5, stale).is_none());
        assert_eq!(p.channel_ids(), vec![5]);
        let current = p.generation(5);
        assert_eq!(
            p.remove_channel_if(5, current),
            Some(vec![
                Left {
                    channel_id: 5,
                    user_id: 7
                },
                Left {
                    channel_id: 5,
                    user_id: 8
                }
            ])
        );
        assert!(p.channel_ids().is_empty());
    }

    #[test]
    fn generation_not_reused_after_remove() {
        let mut p = Presence::default();
        p.apply(&joined("voice-1", "7", "PA_a"));
        let before = p.generation(1);
        assert_eq!(
            p.remove_channel(1),
            vec![Left {
                channel_id: 1,
                user_id: 7
            }]
        );
        let after_remove = p.generation(1);
        assert!(after_remove > before);
        p.apply(&joined("voice-1", "8", "PA_b"));
        assert!(p.generation(1) > after_remove);
        assert_eq!(p.generation(99), 0);
    }

    #[test]
    fn foreign_identity_ignored() {
        let mut p = Presence::default();
        assert!(p.apply(&joined("voice-1", "egress-abc", "PA_a")).is_empty());
        assert!(p.snapshot().is_empty());
        assert_eq!(p.generation(1), 0);
    }

    #[test]
    fn foreign_room_ignored() {
        let mut p = Presence::default();
        assert!(p.apply(&joined("test", "7", "PA_a")).is_empty());
        assert!(p.snapshot().is_empty());
        assert!(p.apply(&WebhookEvent::Other).is_empty());
    }

    #[test]
    fn changes_map_to_events() {
        use crate::api::ServerMessage;
        let events = changes_to_events(&[Joined {
            channel_id: 1,
            user_id: 2,
        }]);
        assert!(matches!(
            events[0],
            ServerMessage::VoiceJoined {
                channel_id: 1,
                user_id: 2
            }
        ));
    }
}
