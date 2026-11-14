mod common;

use common::TestApp;
use serde_json::{Value, json};

const PW: &str = "correct-horse-battery";

/// Registers the first user (the admin) and returns its token.
async fn register_admin(app: &TestApp) -> String {
    let (status, body) = app.register("admin1", PW, None).await;
    assert_eq!(status, 201, "{body}");
    body["token"].as_str().unwrap().to_string()
}

/// Stored uppercase like real codes; the server normalizes typed codes to uppercase.
async fn insert_invite(app: &TestApp, code: &str) {
    sqlx::query(
        "INSERT INTO invites (code, created_by, created_at, expires_at, max_uses) \
         VALUES (?, 1, 0, 9999999999, 5)",
    )
    .bind(code.to_ascii_uppercase())
    .execute(&app.pool)
    .await
    .unwrap();
}

async fn setup_status(app: &TestApp) -> Value {
    app.client
        .get(app.url("/api/setup"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap_or_default()
}

fn code_of(res: &(reqwest::StatusCode, Value)) -> (u16, Option<&str>) {
    (res.0.as_u16(), res.1["code"].as_str())
}

#[tokio::test]
async fn first_user_becomes_admin_without_invite() {
    let app = TestApp::spawn().await;
    assert_eq!(
        setup_status(&app).await,
        json!({ "needs_first_user": true })
    );
    let (status, body) = app.register("ana", PW, None).await;
    assert_eq!(status, 201);
    assert_eq!(body["user"]["is_admin"], true);
    assert_eq!(body["user"]["username"], "ana");
    assert!(body["token"].as_str().is_some_and(|t| t.len() == 64));
    assert_eq!(
        setup_status(&app).await,
        json!({ "needs_first_user": false })
    );
}

#[tokio::test]
async fn second_user_needs_invite() {
    let app = TestApp::spawn().await;
    register_admin(&app).await;
    let res = app.register("bob", PW, None).await;
    assert_eq!(code_of(&res), (403, Some("invite_required")));
}

#[tokio::test]
async fn second_user_with_invite_is_member() {
    let app = TestApp::spawn().await;
    register_admin(&app).await;
    insert_invite(&app, "abc").await;
    let (status, body) = app.register("bob", PW, Some("abc")).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["user"]["is_admin"], false);
    let res = app.register("carl", PW, Some("nope")).await;
    assert_eq!(code_of(&res), (403, Some("invite_invalid")));
}

#[tokio::test]
async fn concurrent_first_registration_one_admin() {
    let app = TestApp::spawn().await;
    let (r1, r2) = tokio::join!(
        app.register("first", PW, None),
        app.register("second", PW, None)
    );
    let mut results = [r1, r2];
    results.sort_by_key(|(s, _)| s.as_u16());
    assert_eq!(results[0].0, 201);
    assert_eq!(results[0].1["user"]["is_admin"], true);
    assert_eq!(code_of(&results[1]), (403, Some("invite_required")));
}

#[tokio::test]
async fn username_rules() {
    let app = TestApp::spawn().await;
    let res = app.register("ab", PW, None).await;
    assert_eq!(code_of(&res), (400, Some("invalid_username")));
    let res = app.register("Todos", PW, None).await;
    assert_eq!(code_of(&res), (400, Some("reserved_username")));
    let res = app.register("joão", PW, None).await;
    assert_eq!(code_of(&res), (400, Some("invalid_username")));
    let (status, _) = app.register("ana", PW, None).await;
    assert_eq!(status, 201);
    insert_invite(&app, "inv").await;
    let res = app.register("Ana", PW, Some("inv")).await;
    assert_eq!(code_of(&res), (409, Some("username_taken")));
    // The failed insert must roll back the invite redemption too.
    let uses: i64 = sqlx::query_scalar("SELECT uses FROM invites WHERE code = 'INV'")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(uses, 0, "invite use consumed by a failed registration");
}

#[tokio::test]
async fn password_rules() {
    let app = TestApp::spawn().await;
    for pw in ["1234567".to_string(), "x".repeat(129)] {
        let res = app.register("ana", &pw, None).await;
        assert_eq!(code_of(&res), (400, Some("invalid_password")));
    }
}

#[tokio::test]
async fn login_ok_and_me() {
    let app = TestApp::spawn().await;
    let (_, reg) = app.register("ana", PW, None).await;
    let (status, body) = app.login("ANA", PW).await;
    assert_eq!(status, 200);
    let token = body["token"].as_str().unwrap();
    let me: Value = app.get_authed("/api/me", token).await.json().await.unwrap();
    assert_eq!(me, reg["user"]);
}

#[tokio::test]
async fn login_wrong_password_401() {
    let app = TestApp::spawn().await;
    app.register("ana", PW, None).await;
    let (status, body) = app.login("ana", "wrong-password").await;
    assert_eq!(status, 401);
    assert_eq!(body, json!({ "code": "invalid_credentials" }));
}

#[tokio::test]
async fn login_unknown_user_401() {
    let app = TestApp::spawn().await;
    app.register("ana", PW, None).await;
    let (status, body) = app.login("ghost", PW).await;
    assert_eq!(status, 401);
    assert_eq!(body, json!({ "code": "invalid_credentials" }));
}

#[tokio::test]
async fn logout_invalidates_token() {
    let app = TestApp::spawn().await;
    let token = register_admin(&app).await;
    let res = app
        .client
        .post(app.url("/api/auth/logout"))
        .bearer_auth(&token)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    assert_eq!(app.get_authed("/api/me", &token).await.status(), 401);
}

#[tokio::test]
async fn login_prunes_expired_sessions() {
    let app = TestApp::spawn().await;
    app.register("ana", PW, None).await;
    sqlx::query(
        "INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (x'00', 1, 0, 1)",
    )
    .execute(&app.pool)
    .await
    .unwrap();
    let (status, body) = app.login("ana", PW).await;
    assert_eq!(status, 200);
    let expired: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM sessions WHERE expires_at <= 1")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(expired, 0);
    let token = body["token"].as_str().unwrap();
    assert_eq!(app.get_authed("/api/me", token).await.status(), 200);
}

fn unix_now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

async fn set_expiry(app: &TestApp, token: &str, expires_at: i64) {
    sqlx::query("UPDATE sessions SET expires_at = ? WHERE token_hash = ?")
        .bind(expires_at)
        .bind(backend::auth::session::hash_token(token))
        .execute(&app.pool)
        .await
        .unwrap();
}

async fn expiry(app: &TestApp, token: &str) -> i64 {
    sqlx::query_scalar("SELECT expires_at FROM sessions WHERE token_hash = ?")
        .bind(backend::auth::session::hash_token(token))
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

/// Renewal runs in a background task: poll briefly for the expiry to reach `at_least`.
async fn expiry_reaches(app: &TestApp, token: &str, at_least: i64) -> bool {
    for _ in 0..100 {
        if expiry(app, token).await >= at_least {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    false
}

#[tokio::test]
async fn authenticated_request_renews_an_old_session() {
    let app = TestApp::spawn().await;
    let token = register_admin(&app).await;
    set_expiry(&app, &token, unix_now() + 10 * 86400).await;
    assert_eq!(app.get_authed("/api/me", &token).await.status(), 200);
    assert!(expiry_reaches(&app, &token, unix_now() + 180 * 86400 - 60).await);
}

#[tokio::test]
async fn fresh_session_is_not_rewritten() {
    let app = TestApp::spawn().await;
    let token = register_admin(&app).await;
    let fresh = unix_now() + 180 * 86400 - 3600;
    set_expiry(&app, &token, fresh).await;
    assert_eq!(app.get_authed("/api/me", &token).await.status(), 200);
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(expiry(&app, &token).await, fresh);
}

#[tokio::test]
async fn expired_session_stays_rejected() {
    let app = TestApp::spawn().await;
    let token = register_admin(&app).await;
    let past = unix_now() - 1;
    set_expiry(&app, &token, past).await;
    assert_eq!(app.get_authed("/api/me", &token).await.status(), 401);
    tokio::time::sleep(std::time::Duration::from_millis(300)).await;
    assert_eq!(expiry(&app, &token).await, past);
}

#[tokio::test]
async fn users_list_requires_auth() {
    let app = TestApp::spawn().await;
    let token = register_admin(&app).await;
    insert_invite(&app, "inv").await;
    app.register("bob", PW, Some("inv")).await;

    let res = app.client.get(app.url("/api/users")).send().await.unwrap();
    assert_eq!(res.status(), 401);
    let users: Vec<Value> = app
        .get_authed("/api/users", &token)
        .await
        .json()
        .await
        .unwrap();
    let names: Vec<&str> = users
        .iter()
        .map(|u| u["username"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["admin1", "bob"]);
}

#[tokio::test]
async fn register_waits_for_concurrent_writer() {
    use std::time::{Duration, Instant};

    let app = TestApp::spawn().await;
    // Calibrate: a registration is dominated by Argon2, which is slow in debug builds.
    let started = Instant::now();
    register_admin(&app).await;
    // At least 1 s so register has finished hashing; at most 3 s so the wait on the write
    // lock stays well under the 5 s busy_timeout (otherwise a spurious SQLITE_BUSY).
    let margin = (started.elapsed() * 2).clamp(Duration::from_secs(1), Duration::from_secs(3));
    insert_invite(&app, "inv").await;
    // Another connection holds the write lock and changes the database meanwhile.
    let mut writer = app.pool.acquire().await.unwrap();
    sqlx::query("BEGIN IMMEDIATE")
        .execute(&mut *writer)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO channels (kind, name, position, created_at) VALUES ('voice', 'x', 0, 0)",
    )
    .execute(&mut *writer)
    .await
    .unwrap();

    let register = tokio::spawn({
        let client = app.client.clone();
        let url = app.url("/api/auth/register");
        async move {
            client
                .post(url)
                .json(&json!({ "username": "ana", "password": PW, "invite_code": "inv" }))
                .send()
                .await
                .unwrap()
        }
    });
    // Margin for Argon2 hashing, so register has reached the database.
    tokio::time::sleep(margin).await;
    sqlx::query("COMMIT").execute(&mut *writer).await.unwrap();

    let res = register.await.unwrap();
    let status = res.status();
    let body = res.text().await.unwrap();
    assert_eq!(status, 201, "{body}");
}

#[tokio::test]
async fn malformed_json_returns_code() {
    let app = TestApp::spawn().await;
    let post = |body: &'static str| {
        app.client
            .post(app.url("/api/auth/register"))
            .header("content-type", "application/json")
            .body(body)
            .send()
    };
    for body in ["{", r#"{"username":"ana"}"#] {
        let res = post(body).await.unwrap();
        assert_eq!(res.status(), 400);
        assert_eq!(
            res.json::<Value>().await.unwrap(),
            json!({ "code": "invalid_body" })
        );
    }
}

#[tokio::test]
async fn accepted_boundaries() {
    let app = TestApp::spawn().await;
    insert_invite_after_first(&app).await;
    for (name, pw) in [
        ("abc".to_string(), "12345678".to_string()),
        ("a".repeat(32), "x".repeat(128)),
        ("accents".to_string(), "çãéíõúâê".to_string()),
    ] {
        let (status, body) = app.register(&name, &pw, Some("inv")).await;
        assert_eq!(status, 201, "{name}: {body}");
        let (status, _) = app.login(&name, &pw).await;
        assert_eq!(status, 200, "login {name}");
    }
}

/// Registers the first user and inserts a reusable invite "inv".
async fn insert_invite_after_first(app: &TestApp) {
    register_admin(app).await;
    insert_invite(app, "inv").await;
}
