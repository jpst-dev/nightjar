mod common;

use common::TestApp;
use serde_json::{Value, json};

const PW: &str = "correct-horse-battery";
const ALPHABET: &str = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/// Registers the first user (the admin) and returns its token.
async fn register_admin(app: &TestApp) -> String {
    let (status, body) = app.register("admin1", PW, None).await;
    assert_eq!(status, 201, "{body}");
    body["token"].as_str().unwrap().to_string()
}

async fn create_invite(app: &TestApp, token: &str, body: Value) -> reqwest::Response {
    app.client
        .post(app.url("/api/invites"))
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .unwrap()
}

async fn list_invites(app: &TestApp, token: &str) -> Vec<Value> {
    let res = app.get_authed("/api/invites", token).await;
    assert_eq!(res.status(), 200);
    res.json().await.unwrap()
}

async fn insert_invite(app: &TestApp, code: &str, expires_at: i64, revoked: i64) {
    sqlx::query(
        "INSERT INTO invites (code, created_by, created_at, expires_at, max_uses, revoked) \
         VALUES (?, 1, 0, ?, 5, ?)",
    )
    .bind(code)
    .bind(expires_at)
    .bind(revoked)
    .execute(&app.pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn admin_creates_invite_member_cannot() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let res = create_invite(&app, &admin, json!({})).await;
    assert_eq!(res.status(), 201);
    let invite: Value = res.json().await.unwrap();
    assert_eq!(invite["max_uses"], 1);
    assert_eq!(invite["uses"], 0);
    let ttl = invite["expires_at"].as_i64().unwrap() - invite["created_at"].as_i64().unwrap();
    assert_eq!(ttl, 168 * 3600);

    let code = invite["code"].as_str().unwrap();
    let (status, body) = app.register("bia", PW, Some(code)).await;
    assert_eq!(status, 201, "{body}");
    let member = body["token"].as_str().unwrap();

    let res = create_invite(&app, member, json!({})).await;
    assert_eq!(res.status(), 403);
    assert_eq!(res.json::<Value>().await.unwrap()["code"], "forbidden");
    assert_eq!(app.get_authed("/api/invites", member).await.status(), 403);
    let res = app
        .client
        .delete(app.url(&format!("/api/invites/{code}")))
        .bearer_auth(member)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 403);
    let res = app
        .client
        .post(app.url("/api/invites"))
        .json(&json!({}))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 401);
}

#[tokio::test]
async fn invite_params_are_validated() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    for body in [
        json!({ "max_uses": 0 }),
        json!({ "max_uses": 51 }),
        json!({ "expires_in_hours": 0 }),
        json!({ "expires_in_hours": 721 }),
    ] {
        let res = create_invite(&app, &admin, body.clone()).await;
        assert_eq!(res.status(), 400, "{body}");
        assert_eq!(
            res.json::<Value>().await.unwrap()["code"],
            "invalid_invite_params"
        );
    }
    let res = create_invite(
        &app,
        &admin,
        json!({ "max_uses": 50, "expires_in_hours": 720 }),
    )
    .await;
    assert_eq!(res.status(), 201);
    let invite: Value = res.json().await.unwrap();
    assert_eq!(invite["max_uses"], 50);
}

#[tokio::test]
async fn invite_code_format() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    for _ in 0..20 {
        let invite: Value = create_invite(&app, &admin, json!({}))
            .await
            .json()
            .await
            .unwrap();
        let code = invite["code"].as_str().unwrap();
        assert_eq!(code.len(), 10, "{code}");
        assert!(code.chars().all(|c| ALPHABET.contains(c)), "{code}");
    }
}

#[tokio::test]
async fn invite_single_use() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let invite: Value = create_invite(&app, &admin, json!({}))
        .await
        .json()
        .await
        .unwrap();
    let code = invite["code"].as_str().unwrap();
    let (status, _) = app.register("bia", PW, Some(code)).await;
    assert_eq!(status, 201);
    let (status, body) = app.register("caio", PW, Some(code)).await;
    assert_eq!(status, 403);
    assert_eq!(body["code"], "invite_invalid");
}

#[tokio::test]
async fn concurrent_redeem_last_use() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let invite: Value = create_invite(&app, &admin, json!({ "max_uses": 1 }))
        .await
        .json()
        .await
        .unwrap();
    let code = invite["code"].as_str().unwrap();
    let (a, b) = tokio::join!(
        app.register("bia", PW, Some(code)),
        app.register("caio", PW, Some(code))
    );
    let mut statuses = [a.0.as_u16(), b.0.as_u16()];
    statuses.sort();
    assert_eq!(statuses, [201, 403], "{a:?} {b:?}");
    let users: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(users, 2);
}

#[tokio::test]
async fn expired_invite_rejected() {
    let app = TestApp::spawn().await;
    register_admin(&app).await;
    insert_invite(&app, "EXPIRED222", 1, 0).await;
    let (status, body) = app.register("bia", PW, Some("EXPIRED222")).await;
    assert_eq!(status, 403);
    assert_eq!(body["code"], "invite_invalid");
}

#[tokio::test]
async fn revoked_invite_rejected() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let invite: Value = create_invite(&app, &admin, json!({}))
        .await
        .json()
        .await
        .unwrap();
    let code = invite["code"].as_str().unwrap();
    let delete = |code: &str| {
        let req = app
            .client
            .delete(app.url(&format!("/api/invites/{code}")))
            .bearer_auth(&admin);
        async move { req.send().await.unwrap() }
    };
    assert_eq!(delete(code).await.status(), 204);
    assert_eq!(
        delete(code).await.status(),
        204,
        "revoking twice is idempotent"
    );
    let (status, body) = app.register("bia", PW, Some(code)).await;
    assert_eq!(status, 403);
    assert_eq!(body["code"], "invite_invalid");

    let res = delete("NOSUCHCODE").await;
    assert_eq!(res.status(), 404);
    assert_eq!(res.json::<Value>().await.unwrap()["code"], "not_found");
}

#[tokio::test]
async fn list_shows_only_usable() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    insert_invite(&app, "EXPIRED222", 1, 0).await;
    insert_invite(&app, "REVOKED222", 9_999_999_999, 1).await;
    sqlx::query(
        "INSERT INTO invites (code, created_by, created_at, expires_at, max_uses, uses) \
         VALUES ('USEDUP2222', 1, 0, 9999999999, 2, 2)",
    )
    .execute(&app.pool)
    .await
    .unwrap();
    let invite: Value = create_invite(&app, &admin, json!({ "max_uses": 3 }))
        .await
        .json()
        .await
        .unwrap();
    let list = list_invites(&app, &admin).await;
    assert_eq!(list.len(), 1, "{list:?}");
    assert_eq!(list[0]["code"], invite["code"]);
    assert_eq!(list[0]["max_uses"], 3);
}

#[tokio::test]
async fn invite_code_is_case_insensitive() {
    let app = TestApp::spawn().await;
    let admin = register_admin(&app).await;
    let invite: Value = create_invite(&app, &admin, json!({ "max_uses": 2 }))
        .await
        .json()
        .await
        .unwrap();
    let code = invite["code"].as_str().unwrap();
    let typed = format!("{} ", code.to_lowercase());
    let (status, body) = app.register("bia", PW, Some(&typed)).await;
    assert_eq!(status, 201, "{body}");

    let res = app
        .client
        .delete(app.url(&format!("/api/invites/{}", code.to_lowercase())))
        .bearer_auth(&admin)
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 204);
    let revoked: i64 = sqlx::query_scalar("SELECT revoked FROM invites WHERE code = ?")
        .bind(code)
        .fetch_one(&app.pool)
        .await
        .unwrap();
    assert_eq!(revoked, 1);
}
