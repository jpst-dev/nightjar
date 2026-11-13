mod common;
#[path = "common/ws.rs"]
mod wsh;

use std::collections::BTreeMap;
use std::time::Duration;

use backend::api::{ChannelKind, ServerMessage, ShareCodec, VoiceChannelPresence};
use backend::media::{WebhookEvent, room_name};
use common::{
    PW, TestApp, create_channel, create_voice, joined, participant, register_admin, webhook,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::task::JoinSet;
use tokio_tungstenite::tungstenite::Message;
use wsh::{ws_connect, ws_expect_close, ws_hello, ws_next, ws_try_next};

/// Admin creates an invite and `name` registers with it; returns (token, user id).
async fn register_member(app: &TestApp, admin_token: &str, name: &str) -> (String, i64) {
    let invite: Value = app
        .client
        .post(app.url("/api/invites"))
        .bearer_auth(admin_token)
        .json(&json!({}))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    let code = invite["code"].as_str().unwrap().to_string();
    let (status, body) = app.register(name, PW, Some(&code)).await;
    assert_eq!(status, 201, "{body}");
    (
        body["token"].as_str().unwrap().to_string(),
        body["user"]["id"].as_i64().unwrap(),
    )
}

fn flat(snapshot: Vec<VoiceChannelPresence>) -> BTreeMap<(i64, i64), bool> {
    snapshot
        .into_iter()
        .flat_map(|c| {
            c.participants
                .into_iter()
                .map(move |u| ((c.channel_id, u.user_id), u.screen_sharing))
        })
        .collect()
}

#[tokio::test]
async fn hello_ok_contains_snapshot() {
    // Non-default values prove the settings are read from config.
    let app = TestApp::spawn_with(|c| {
        c.screen_share.codec = "h264".into();
        c.screen_share.default_fps = 60;
    })
    .await;
    let (admin, admin_id) = register_admin(&app).await;
    let (_bob_token, bob_id) = register_member(&app, &admin, "bob").await;
    let voice = create_voice(&app, &admin).await;
    let text = create_channel(&app, &admin, "text", "Chat").await;
    app.media
        .set_room(&room_name(voice), vec![participant(bob_id, "PA_bob", true)]);
    app.reconcile().await.unwrap();

    let (_ws, reply) = ws_hello(&app, &admin, 1).await;
    let ServerMessage::HelloOk {
        api_version,
        user,
        users,
        channels,
        voice: presence,
        share,
        reads,
        latest,
        mentions,
        muted,
        ..
    } = reply
    else {
        panic!("expected hello_ok, got {reply:?}");
    };
    assert_eq!(api_version, 1);
    assert_eq!(user.id, admin_id);
    let mut user_ids: Vec<i64> = users.iter().map(|u| u.id).collect();
    user_ids.sort();
    assert_eq!(user_ids, vec![admin_id, bob_id]);
    let channel_ids: Vec<(i64, ChannelKind)> = channels.iter().map(|c| (c.id, c.kind)).collect();
    assert_eq!(
        channel_ids,
        vec![(voice, ChannelKind::Voice), (text, ChannelKind::Text)]
    );
    assert_eq!(
        flat(presence),
        BTreeMap::from([((voice, bob_id), true)]),
        "voice presence comes from the reconciled fake"
    );
    assert_eq!(share.codec, ShareCodec::H264);
    assert_eq!((share.default_fps, share.max_fps), (60, 60));
    assert_eq!(share.max_height, 1080);
    assert_eq!((share.bitrate_kbps_30, share.bitrate_kbps_60), (5000, 8000));
    let read_pairs: Vec<(i64, i64)> = reads
        .iter()
        .map(|r| (r.channel_id, r.last_read_message_id))
        .collect();
    assert_eq!(read_pairs, vec![(voice, 0), (text, 0)]);
    assert!(latest.is_empty(), "no messages yet: {latest:?}");
    assert!(mentions.is_empty(), "no mentions yet: {mentions:?}");
    assert!(muted.is_empty(), "nothing muted yet: {muted:?}");
}

/// Inserts a message straight into the database; returns its id.
async fn insert_message(app: &TestApp, channel_id: i64, author_id: i64, client_id: &str) -> i64 {
    sqlx::query_scalar(
        "INSERT INTO messages (channel_id, author_id, client_id, body, created_at)
         VALUES (?, ?, ?, 'oi', 1) RETURNING id",
    )
    .bind(channel_id)
    .bind(author_id)
    .bind(client_id)
    .fetch_one(&app.pool)
    .await
    .unwrap()
}

#[tokio::test]
async fn hello_ok_saves_missing_read_positions_at_the_newest_message() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let a = create_channel(&app, &admin, "voice", "A").await;
    let b = create_channel(&app, &admin, "voice", "B").await;
    let c = create_channel(&app, &admin, "voice", "C").await;
    let mut a_ids = Vec::new();
    for n in 1..=3 {
        a_ids.push(insert_message(&app, a, admin_id, &format!("a{n}")).await);
    }
    assert_eq!(a_ids, [1, 2, 3]);
    insert_message(&app, c, admin_id, "c1").await;
    insert_message(&app, c, admin_id, "c2").await;
    // A and B have no read row (as for channels from before 0003); C's row is at 1.
    sqlx::query("DELETE FROM channel_reads WHERE channel_id IN (?, ?)")
        .bind(a)
        .bind(b)
        .execute(&app.pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT OR REPLACE INTO channel_reads (user_id, channel_id, last_read_message_id)
         VALUES (?, ?, 1)",
    )
    .bind(admin_id)
    .bind(c)
    .execute(&app.pool)
    .await
    .unwrap();

    let (_ws, reply) = ws_hello(&app, &admin, 1).await;
    let ServerMessage::HelloOk { reads, .. } = reply else {
        panic!("expected hello_ok, got {reply:?}");
    };
    let pairs: Vec<(i64, i64)> = reads
        .iter()
        .map(|r| (r.channel_id, r.last_read_message_id))
        .collect();
    assert_eq!(pairs, vec![(a, 3), (b, 0), (c, 1)]);

    let saved: Vec<(i64, i64)> = sqlx::query_as(
        "SELECT channel_id, last_read_message_id FROM channel_reads WHERE user_id = ?
         ORDER BY channel_id",
    )
    .bind(admin_id)
    .fetch_all(&app.pool)
    .await
    .unwrap();
    assert_eq!(
        saved, pairs,
        "the missing positions are saved, not just sent"
    );
}

#[tokio::test]
async fn hello_ok_lists_the_newest_message_per_channel() {
    let app = TestApp::spawn().await;
    let (admin, admin_id) = register_admin(&app).await;
    let a = create_channel(&app, &admin, "voice", "A").await;
    let _b = create_channel(&app, &admin, "voice", "B").await;
    for n in 1..=3 {
        insert_message(&app, a, admin_id, &format!("a{n}")).await;
    }

    let (_ws, reply) = ws_hello(&app, &admin, 1).await;
    let ServerMessage::HelloOk { latest, .. } = reply else {
        panic!("expected hello_ok, got {reply:?}");
    };
    let pairs: Vec<(i64, i64)> = latest
        .iter()
        .map(|l| (l.channel_id, l.message_id))
        .collect();
    assert_eq!(pairs, vec![(a, 3)], "only channels that have messages");
}

#[tokio::test]
async fn version_mismatch_closes() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (mut ws, reply) = ws_hello(&app, &admin, 2).await;
    assert!(
        matches!(
            reply,
            ServerMessage::VersionMismatch {
                server_min: 1,
                server_max: 1
            }
        ),
        "got {reply:?}"
    );
    assert_eq!(ws_expect_close(&mut ws).await, 4000);
}

#[tokio::test]
async fn bad_token_closes() {
    let app = TestApp::spawn().await;
    register_admin(&app).await;
    let (mut ws, reply) = ws_hello(&app, "not-a-session-token", 1).await;
    assert!(
        matches!(reply, ServerMessage::Unauthorized),
        "got {reply:?}"
    );
    assert_eq!(ws_expect_close(&mut ws).await, 4001);
}

#[tokio::test]
async fn no_hello_times_out() {
    let app = TestApp::spawn_with(|c| c.server.ws_hello_timeout_ms = 200).await;
    let mut ws = ws_connect(&app).await;
    assert_eq!(ws_expect_close(&mut ws).await, 4002);
}

#[tokio::test]
async fn events_are_broadcast() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, bob_id) = register_member(&app, &admin, "bob").await;
    let voice = create_voice(&app, &admin).await;
    let (mut a, hello_a) = ws_hello(&app, &admin, 1).await;
    let (mut b, hello_b) = ws_hello(&app, &bob_token, 1).await;
    assert!(matches!(hello_a, ServerMessage::HelloOk { .. }));
    assert!(matches!(hello_b, ServerMessage::HelloOk { .. }));

    let new_id = create_channel(&app, &admin, "text", "Novo").await;
    for ws in [&mut a, &mut b] {
        match ws_next(ws).await {
            ServerMessage::ChannelCreated { channel } => {
                assert_eq!((channel.id, channel.name.as_str()), (new_id, "Novo"));
            }
            other => panic!("expected channel_created, got {other:?}"),
        }
    }

    let res = webhook(&app, "valid", joined(&room_name(voice), bob_id, "PA_bob")).await;
    assert_eq!(res.status(), 200);
    for ws in [&mut a, &mut b] {
        match ws_next(ws).await {
            ServerMessage::VoiceJoined {
                channel_id,
                user_id,
            } => assert_eq!((channel_id, user_id), (voice, bob_id)),
            other => panic!("expected voice_joined, got {other:?}"),
        }
    }
}

/// Strict replay of presence events on an empty snapshot: panics on any transition
/// that cannot happen if events are emitted in the order presence changed.
fn replay(events: &[ServerMessage]) -> BTreeMap<(i64, i64), bool> {
    let mut state: BTreeMap<(i64, i64), bool> = BTreeMap::new();
    for (i, ev) in events.iter().enumerate() {
        match ev {
            ServerMessage::VoiceJoined {
                channel_id,
                user_id,
            } => {
                let prev = state.insert((*channel_id, *user_id), false);
                assert!(prev.is_none(), "event {i}: {ev:?} for a present user");
            }
            ServerMessage::VoiceLeft {
                channel_id,
                user_id,
            } => {
                let prev = state.remove(&(*channel_id, *user_id));
                assert!(prev.is_some(), "event {i}: {ev:?} for an absent user");
            }
            ServerMessage::ScreenShareStarted {
                channel_id,
                user_id,
            } => match state.get_mut(&(*channel_id, *user_id)) {
                Some(sharing) if !*sharing => *sharing = true,
                Some(_) => panic!("event {i}: {ev:?} for an already-sharing user"),
                None => panic!("event {i}: {ev:?} for an absent user"),
            },
            ServerMessage::ScreenShareStopped {
                channel_id,
                user_id,
            } => match state.get_mut(&(*channel_id, *user_id)) {
                Some(sharing) if *sharing => *sharing = false,
                Some(_) => panic!("event {i}: {ev:?} for a non-sharer"),
                None => panic!("event {i}: {ev:?} for an absent user"),
            },
            other => panic!("event {i}: unexpected {other:?}"),
        }
    }
    state
}

/// Multi-threaded on purpose: with a single-thread runtime nothing can run between
/// "presence changed" and "event sent", so a send moved outside the presence lock
/// would go unnoticed. Several rounds raise the odds of hitting such a race.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn events_preserve_presence_order() {
    const ROUNDS: usize = 10;
    const HOT_ITERATIONS: usize = 4000;
    // A big hub backlog: the hot phase produces thousands of events in a burst.
    let app = TestApp::spawn_with(|c| c.server.ws_hub_capacity = 131072).await;
    let (admin, admin_id) = register_admin(&app).await;
    // Presence does not look users up, so ids next to the admin's are enough.
    let users: Vec<i64> = (0..5).map(|i| admin_id + i).collect();

    let (mut ws, hello) = ws_hello(&app, &admin, 1).await;
    match hello {
        ServerMessage::HelloOk { voice, .. } => assert!(voice.is_empty()),
        other => panic!("expected hello_ok, got {other:?}"),
    }

    let mut events = Vec::new();
    for round in 0..ROUNDS {
        // Fresh channels and sids every round.
        let c1 = create_voice(&app, &admin).await;
        let c2 = create_voice(&app, &admin).await;
        let (r1, r2) = (room_name(c1), room_name(c2));
        // The channel-created events arrive on this socket too; skip them below.

        // 10 webhooks per user (50 in all), all in flight at once.
        let mut bodies: Vec<Value> = Vec::new();
        for &u in &users {
            let (s1, s2, s3) = (
                format!("PA_{round}_{u}_1"),
                format!("PA_{round}_{u}_2"),
                format!("PA_{round}_{u}_3"),
            );
            let track = |event: &str, room: &str, sid: &str| {
                json!({ "event": event, "room": room, "identity": u.to_string(),
                        "sid": sid, "screen_share": true })
            };
            let left = |room: &str, sid: &str| {
                json!({ "event": "participant_left", "room": room,
                        "identity": u.to_string(), "sid": sid })
            };
            bodies.extend([
                joined(&r1, u, &s1),
                track("track_published", &r1, &s1),
                track("track_unpublished", &r1, &s1),
                track("track_published", &r1, &s1),
                joined(&r1, u, &s2), // rejoin with a new sid
                track("track_published", &r1, &s2),
                left(&r1, &s2),
                joined(&r2, u, &s3),
                track("track_published", &r2, &s3),
                left(&r2, &s3),
            ]);
        }
        assert_eq!(bodies.len(), 50);

        app.media.set_room(
            &r1,
            vec![
                participant(users[0], &format!("PA_{round}_r0"), false),
                participant(users[1], &format!("PA_{round}_r1"), true),
            ],
        );
        app.media.set_room(
            &r2,
            vec![participant(users[2], &format!("PA_{round}_r2"), false)],
        );

        let mut tasks = JoinSet::new();
        for body in bodies {
            let (client, url) = (app.client.clone(), app.url("/livekit/webhook"));
            tasks.spawn(async move {
                let res = client
                    .post(url)
                    .header("authorization", "valid")
                    .body(body.to_string())
                    .send()
                    .await
                    .unwrap();
                assert_eq!(res.status(), 200);
            });
        }
        for _ in 0..2 {
            let state = app.state.clone();
            tasks.spawn(async move {
                backend::reconcile::run_once(&state).await.unwrap();
            });
        }
        tokio::time::timeout(common::WAIT, async {
            while let Some(done) = tasks.join_next().await {
                done.unwrap();
            }
        })
        .await
        .expect("concurrent requests hung");
    }

    // Hot phase: OS threads hammer one (channel, user) through `update_presence`
    // directly, which is what makes an event sent after the lock is released show up
    // (the webhook route alone is too slow to hit that window).
    let hot = create_voice(&app, &admin).await;
    let room = room_name(hot);
    let hammer: Vec<_> = (0..8)
        .map(|t| {
            let (state, room) = (app.state.clone(), room.clone());
            let identity = users[0].to_string();
            tokio::task::spawn_blocking(move || {
                for k in 0..HOT_ITERATIONS {
                    let sid = format!("PA_hot_{t}_{k}");
                    let (room, identity) = (room.clone(), identity.clone());
                    state.update_presence(|p| {
                        p.apply(&WebhookEvent::ParticipantJoined {
                            room: room.clone(),
                            identity: identity.clone(),
                            sid: sid.clone(),
                        })
                    });
                    state.update_presence(|p| {
                        p.apply(&WebhookEvent::ParticipantLeft {
                            room,
                            identity,
                            sid,
                        })
                    });
                }
            })
        })
        .collect();
    for h in hammer {
        h.await.unwrap();
    }

    // Drain until quiet for 300 ms; keep only presence events.
    while let Some(ev) = ws_try_next(&mut ws, Duration::from_millis(300)).await {
        if !matches!(ev, ServerMessage::ChannelCreated { .. }) {
            events.push(ev);
        }
    }
    assert!(!events.is_empty(), "no presence events arrived");

    let replayed = replay(&events);
    assert_eq!(replayed, flat(app.presence_snapshot()));
}

#[tokio::test]
async fn slow_client_does_not_block_others() {
    let app = TestApp::spawn().await;
    let (admin, _) = register_admin(&app).await;
    let (bob_token, _) = register_member(&app, &admin, "bob").await;
    // A completes hello and then never reads; it stays connected until the end.
    let (_a, hello_a) = ws_hello(&app, &admin, 1).await;
    let (mut b, hello_b) = ws_hello(&app, &bob_token, 1).await;
    assert!(matches!(hello_a, ServerMessage::HelloOk { .. }));
    assert!(matches!(hello_b, ServerMessage::HelloOk { .. }));

    for i in 0..20 {
        create_channel(&app, &admin, "text", &format!("c{i}")).await;
    }
    for i in 0..20 {
        match ws_next(&mut b).await {
            ServerMessage::ChannelCreated { channel } => {
                assert_eq!(channel.name, format!("c{i}"), "events out of order");
            }
            other => panic!("expected channel_created #{i}, got {other:?}"),
        }
    }
}

#[tokio::test]
async fn oversized_hello_is_rejected() {
    let app = TestApp::spawn().await;
    register_admin(&app).await;
    let mut ws = ws_connect(&app).await;
    // ~1 MiB first frame, far above any legitimate hello.
    let huge = json!({ "type": "hello", "api_version": 1, "token": "x".repeat(1 << 20) });
    // The send itself may fail if the server already dropped the connection.
    let _ = ws.send(Message::text(huge.to_string())).await;

    // No hello_ok may ever arrive: the connection must end (close frame, error or EOF).
    let outcome = tokio::time::timeout(common::WAIT, async {
        loop {
            match ws.next().await {
                Some(Ok(Message::Text(t))) => panic!("unexpected text frame: {t}"),
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => continue,
                other => return other,
            }
        }
    })
    .await
    .expect("connection stayed open after an oversized hello");
    match &outcome {
        Some(Ok(Message::Close(frame))) => eprintln!("observed: close frame {frame:?}"),
        other => eprintln!("observed: {other:?}"),
    }
    assert!(
        !matches!(outcome, Some(Ok(Message::Text(_)))),
        "got a reply to an oversized hello"
    );
}
