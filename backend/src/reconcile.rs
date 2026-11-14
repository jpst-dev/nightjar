//! Periodic reconcile of in-memory presence against LiveKit (the source of truth).

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use tokio::task::JoinHandle;
use tokio::time::{MissedTickBehavior, interval};
use tracing::{debug, info, warn};

use crate::api::ChannelKind;
use crate::channels;
use crate::media::{VoicePermission, channel_id_from_room, room_name};
use crate::state::AppState;

/// The permission a participant must have; `None` when the flags are unknown (leave it alone).
fn desired_permission(
    blocked: Option<&HashMap<i64, VoicePermission>>,
    user: i64,
) -> Option<VoicePermission> {
    blocked.map(|b| b.get(&user).copied().unwrap_or(VoicePermission::FULL))
}

pub async fn run_once(state: &AppState) -> anyhow::Result<()> {
    // 1. Voice channels from the DB, before taking any lock.
    let voice_ids: Vec<i64> = channels::list(&state.pool)
        .await
        .map_err(|e| anyhow::anyhow!("listing channels failed ({})", e.code))?
        .into_iter()
        .filter(|c| c.kind == ChannelKind::Voice)
        .map(|c| c.id)
        .collect();

    // 2. Generations first: a webhook landing during the fetch bumps them.
    // Also those of presence channels that are not DB voice channels (ghosts).
    let known: HashSet<i64> = voice_ids.iter().copied().collect();
    let (generations, ghosts): (Vec<u64>, Vec<(i64, u64)>) = state.read_presence(|p| {
        let generations = voice_ids.iter().map(|&id| p.generation(id)).collect();
        let ghosts = p
            .channel_ids()
            .into_iter()
            .filter(|id| !known.contains(id))
            .map(|id| (id, p.generation(id)))
            .collect();
        (generations, ghosts)
    });

    // 3. Active rooms. On error change nothing.
    let rooms = match state.media.list_rooms().await {
        Ok(rooms) => rooms,
        Err(e) => {
            warn!("reconcile: list_rooms failed: {e:#}");
            return Ok(());
        }
    };

    // Disabled accounts must not stay in a call: a kick that failed at disable time
    // (or a join with a still-valid token) is retried here.
    let disabled: HashSet<i64> =
        match sqlx::query_scalar::<_, i64>("SELECT id FROM users WHERE disabled_at IS NOT NULL")
            .fetch_all(&state.pool)
            .await
        {
            Ok(ids) => ids.into_iter().collect(),
            Err(e) => {
                warn!("reconcile: listing disabled users failed: {e}");
                HashSet::new()
            }
        };

    // Server mute / deafen: a permission that differs from the stored flags is corrected.
    // When the flags cannot be read, permissions are left alone this run.
    let blocked: Option<HashMap<i64, VoicePermission>> =
        match crate::moderation::blocked_users(&state.pool).await {
            Ok(map) => Some(map),
            Err(e) => {
                warn!("reconcile: reading voice flags failed, leaving permissions alone: {e:#}");
                None
            }
        };

    // 4. Replace each voice channel's presence with LiveKit's view.
    for (&id, &generation) in voice_ids.iter().zip(&generations) {
        let room = room_name(id);
        let participants: Vec<(i64, String, bool)> = if rooms.contains(&room) {
            match state.media.list_participants(&room).await {
                // Identities that are not user ids (egress, ingress) are ignored.
                Ok(list) => {
                    let mut participants = Vec::new();
                    for p in list {
                        let Some(user) = p.identity.parse::<i64>().ok() else {
                            continue;
                        };
                        if user.to_string() != p.identity {
                            continue;
                        }
                        if disabled.contains(&user) {
                            if let Err(e) = state.media.remove_participant(&room, &p.identity).await
                            {
                                warn!(
                                    "reconcile: removing disabled user {user} from {room} failed: {e:#}"
                                );
                            }
                        } else if let Some(desired) = desired_permission(blocked.as_ref(), user)
                            && p.permission != desired
                        {
                            // The map was read before the fetch: a change made through
                            // the route since then must not be undone, so re-read this
                            // user's flags. On a failed read, leave the permission alone.
                            match crate::moderation::user_permission(&state.pool, user).await {
                                Ok(fresh) if fresh != p.permission => {
                                    if let Err(e) =
                                        state.media.set_permission(&room, &p.identity, fresh).await
                                    {
                                        warn!(
                                            "reconcile: set permission for user {user} in {room} failed: {e:#}"
                                        );
                                    }
                                }
                                Ok(_) => {}
                                Err(e) => warn!(
                                    "reconcile: reading voice flags of user {user} failed, leaving the permission alone: {e:#}"
                                ),
                            }
                        }
                        participants.push((user, p.sid, p.screen_sharing));
                    }
                    participants
                }
                Err(e) => {
                    // An outage must not wipe presence.
                    warn!("reconcile: list_participants({room}) failed: {e:#}");
                    continue;
                }
            }
        } else {
            Vec::new()
        };
        let mut skipped = false;
        state.update_presence(
            |p| match p.replace_channel_if(id, generation, &participants) {
                Some(changes) => changes,
                None => {
                    skipped = true;
                    Vec::new()
                }
            },
        );
        if skipped {
            debug!("channel {id} changed during fetch, skipped");
        }
    }

    // 4b. Ghost presence: channels with people in presence but not in the DB (for
    // example someone with a still-valid token joined the room of a deleted
    // channel). After step 4, so a webhook during the fetches is seen by the guard.
    for (id, generation) in ghosts {
        // A channel created after step 1 is not a ghost.
        match channels::get(&state.pool, id).await {
            Ok(Some(c)) if c.kind == ChannelKind::Voice => continue,
            Ok(_) => {}
            Err(e) => {
                warn!("reconcile: checking channel {id} failed ({})", e.code);
                continue;
            }
        }
        let mut skipped = false;
        state.update_presence(|p| match p.remove_channel_if(id, generation) {
            Some(changes) => changes,
            None => {
                skipped = true;
                Vec::new()
            }
        });
        if skipped {
            debug!("deleted channel {id} changed during fetch, skipped");
        } else {
            info!("cleared presence of deleted channel {id}");
        }
    }

    // 5. Orphan rooms: `voice-<id>` rooms of channels that no longer exist.
    for room in &rooms {
        let Some(id) = channel_id_from_room(room) else {
            continue;
        };
        if known.contains(&id) {
            continue;
        }
        // A voice channel created after step 1 is not an orphan.
        match channels::get(&state.pool, id).await {
            Ok(Some(c)) if c.kind == ChannelKind::Voice => continue,
            Ok(_) => {}
            Err(e) => {
                warn!("reconcile: checking channel {id} failed ({})", e.code);
                continue;
            }
        }
        info!(room = %room, "deleting orphan room");
        if let Err(e) = state.media.delete_room(room).await {
            warn!("reconcile: failed to delete orphan room {room}: {e:#}");
        }
    }
    Ok(())
}

/// Runs [`run_once`] at startup and every `livekit.reconcile_interval_secs`.
pub fn spawn(state: AppState) -> JoinHandle<()> {
    tokio::spawn(async move {
        let period = Duration::from_secs(state.config.livekit.reconcile_interval_secs);
        let mut ticker = interval(period);
        ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
        loop {
            // The first tick is immediate: that is the startup run.
            ticker.tick().await;
            if let Err(e) = run_once(&state).await {
                warn!("reconcile failed: {e:#}");
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_flags_leave_permission_alone() {
        assert_eq!(desired_permission(None, 1), None);
    }

    #[test]
    fn known_flags_give_the_desired_permission() {
        let muted = VoicePermission {
            mic: false,
            receive: true,
        };
        let map = HashMap::from([(1, muted)]);
        assert_eq!(desired_permission(Some(&map), 1), Some(muted));
        assert_eq!(
            desired_permission(Some(&map), 2),
            Some(VoicePermission::FULL)
        );
    }
}
