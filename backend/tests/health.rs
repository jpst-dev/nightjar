mod common;

use common::TestApp;

#[tokio::test]
async fn health_ok() {
    let app = TestApp::spawn().await;
    let res = app.client.get(app.url("/health")).send().await.unwrap();
    assert_eq!(res.status(), 200);
    assert_eq!(res.text().await.unwrap(), "ok");
}

#[tokio::test]
async fn cors_allows_tauri_origin() {
    let app = TestApp::spawn().await;
    let preflight = |origin: &'static str| {
        app.client
            .request(reqwest::Method::OPTIONS, app.url("/health"))
            .header("origin", origin)
            .header("access-control-request-method", "GET")
            .header("access-control-request-headers", "authorization")
            .send()
    };

    let ok = preflight("http://tauri.localhost").await.unwrap();
    assert_eq!(
        ok.headers().get("access-control-allow-origin").unwrap(),
        "http://tauri.localhost"
    );

    let evil = preflight("http://evil.test").await.unwrap();
    assert!(evil.headers().get("access-control-allow-origin").is_none());
}

/// `PUT /api/channels/{id}/mute` comes from the app's origin, so the preflight allows PUT.
#[tokio::test]
async fn cors_allows_put() {
    let app = TestApp::spawn().await;
    let res = app
        .client
        .request(reqwest::Method::OPTIONS, app.url("/api/channels/1/mute"))
        .header("origin", "http://tauri.localhost")
        .header("access-control-request-method", "PUT")
        .header(
            "access-control-request-headers",
            "authorization,content-type",
        )
        .send()
        .await
        .unwrap();
    let methods = res
        .headers()
        .get("access-control-allow-methods")
        .map(|v| v.to_str().unwrap().to_string())
        .unwrap_or_default();
    assert!(methods.split(',').any(|m| m.trim() == "PUT"), "{methods:?}");
}

#[tokio::test]
async fn unknown_route_is_404_with_code() {
    let app = TestApp::spawn().await;
    let res = app.client.get(app.url("/nope")).send().await.unwrap();
    assert_eq!(res.status(), 404);
    let body: serde_json::Value = res.json().await.unwrap();
    assert_eq!(body, serde_json::json!({ "code": "not_found" }));
}

#[tokio::test]
async fn wrong_method_is_405_with_code() {
    let app = TestApp::spawn().await;
    for (method, path) in [
        (reqwest::Method::DELETE, "/health"),
        (reqwest::Method::GET, "/api/auth/login"),
    ] {
        let res = app
            .client
            .request(method, app.url(path))
            .send()
            .await
            .unwrap();
        assert_eq!(res.status(), 405, "{path}");
        let body: serde_json::Value = res.json().await.unwrap();
        assert_eq!(body, serde_json::json!({ "code": "method_not_allowed" }));
    }
}
