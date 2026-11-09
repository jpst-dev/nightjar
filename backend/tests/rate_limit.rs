mod common;

use common::TestApp;
use serde_json::{Value, json};

const PW: &str = "correct-horse-battery";

async fn spawn_with_trust(trust: bool) -> TestApp {
    let app = TestApp::spawn_with(|c| {
        c.auth.max_failures_per_account = 3;
        c.auth.max_failures_per_ip = 5;
        c.server.trust_forwarded_for = trust;
    })
    .await;
    let (status, body) = app.register("ana", PW, None).await;
    assert_eq!(status, 201, "{body}");
    app
}

async fn login_from(
    app: &TestApp,
    forwarded: Option<&str>,
    username: &str,
    password: &str,
) -> reqwest::Response {
    let mut req = app
        .client
        .post(app.url("/api/auth/login"))
        .json(&json!({ "username": username, "password": password }));
    if let Some(f) = forwarded {
        req = req.header("X-Forwarded-For", f);
    }
    req.send().await.unwrap()
}

#[tokio::test]
async fn account_locked_after_failures() {
    let app = spawn_with_trust(true).await;
    for _ in 0..3 {
        assert_eq!(app.login("ana", "wrong-password").await.0, 401);
    }
    let res = login_from(&app, None, "ana", PW).await;
    assert_eq!(res.status(), 429);
    let retry: u64 = res.headers()["retry-after"]
        .to_str()
        .unwrap()
        .parse()
        .unwrap();
    assert!((1..=300).contains(&retry), "{retry}");
    assert_eq!(res.json::<Value>().await.unwrap()["code"], "rate_limited");
    // The account key is case-insensitive.
    assert_eq!(login_from(&app, None, "ANA", PW).await.status(), 429);
}

#[tokio::test]
async fn success_resets_account_counter() {
    let app = spawn_with_trust(true).await;
    for _ in 0..2 {
        assert_eq!(app.login("ana", "wrong-password").await.0, 401);
    }
    assert_eq!(app.login("ana", PW).await.0, 200);
    for _ in 0..2 {
        assert_eq!(app.login("ana", "wrong-password").await.0, 401);
    }
}

#[tokio::test]
async fn per_ip_limit_uses_forwarded_for() {
    let app = spawn_with_trust(true).await;
    let ip = Some("10.9.9.9, 100.1.1.1");
    for i in 0..5 {
        let res = login_from(&app, ip, &format!("ghost{i}"), "wrong-password").await;
        assert_eq!(res.status(), 401);
    }
    let res = login_from(&app, ip, "ghost9", "wrong-password").await;
    assert_eq!(res.status(), 429);
    assert!(res.headers().contains_key("retry-after"));
    // A different client IP (last hop) is unaffected.
    let res = login_from(&app, Some("100.2.2.2"), "ghost9", "wrong-password").await;
    assert_eq!(res.status(), 401);
    // Same last hop, different earlier hops: still blocked.
    let res = login_from(&app, Some("1.2.3.4, 100.1.1.1"), "ghost9", "x").await;
    assert_eq!(res.status(), 429);
}

#[tokio::test]
async fn forwarded_for_ignored_when_untrusted() {
    let app = spawn_with_trust(false).await;
    for i in 0..5 {
        let header = format!("100.1.1.{i}");
        let res = login_from(&app, Some(&header), &format!("ghost{i}"), "wrong-password").await;
        assert_eq!(res.status(), 401);
    }
    let res = login_from(&app, Some("100.7.7.7"), "ghost9", "wrong-password").await;
    assert_eq!(res.status(), 429);
}

#[tokio::test]
async fn invite_guessing_counts() {
    let app = spawn_with_trust(true).await;
    for i in 0..5 {
        let (status, body) = app
            .register(&format!("user{i}"), PW, Some("BADCODE222"))
            .await;
        assert_eq!(status, 403);
        assert_eq!(body["code"], "invite_invalid");
    }
    let res = app
        .client
        .post(app.url("/api/auth/register"))
        .json(&json!({ "username": "user9", "password": PW, "invite_code": "BADCODE222" }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 429);
    assert!(res.headers().contains_key("retry-after"));
    assert_eq!(res.json::<Value>().await.unwrap()["code"], "rate_limited");
}

#[tokio::test]
async fn blocked_ip_gets_429_before_validation() {
    let app = spawn_with_trust(true).await;
    for i in 0..5 {
        let (status, _) = app
            .register(&format!("user{i}"), PW, Some("BADCODE222"))
            .await;
        assert_eq!(status, 403);
    }
    // Invalid username and password, no invite: validation (and hashing) would reject or run
    // first if the limiter were consulted later, so 429 proves it runs at the start.
    let (status, body) = app.register("x", "short", None).await;
    assert_eq!(status, 429, "{body}");
    assert_eq!(body["code"], "rate_limited");
    let res = app
        .client
        .post(app.url("/api/auth/register"))
        .body("not json")
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 429);
}

#[tokio::test]
async fn wrong_current_password_counts_toward_login_limiter() {
    let app = spawn_with_trust(true).await;
    let (status, body) = app.login("ana", PW).await;
    assert_eq!(status, 200, "{body}");
    let token = body["token"].as_str().unwrap().to_string();
    let change = |current: &'static str| {
        let req = app
            .client
            .post(app.url("/api/me/password"))
            .bearer_auth(&token)
            .json(&json!({ "current_password": current, "new_password": "brand-new-password" }));
        async move { req.send().await.unwrap() }
    };
    for _ in 0..3 {
        assert_eq!(change("wrong-password").await.status(), 401);
    }
    let res = change("wrong-password").await;
    assert_eq!(res.status(), 429);
    assert_eq!(res.json::<Value>().await.unwrap()["code"], "rate_limited");
    // The shared account counter now blocks login too, even with the right password.
    assert_eq!(app.login("ana", PW).await.0, 429);
}
