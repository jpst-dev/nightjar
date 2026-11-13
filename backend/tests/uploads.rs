mod common;

use backend::uploads::SweepStats;
use common::{TestApp, WAIT, create_voice, register_admin};
use serde_json::{Value, json};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const PNG_SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A];

/// `len` bytes starting with the PNG signature and an IHDR of `width` × `height`; the
/// rest varies so ordering bugs show.
fn png_sized(len: usize, width: u32, height: u32) -> Vec<u8> {
    let mut v = PNG_SIG.to_vec();
    v.extend_from_slice(&[0, 0, 0, 13]);
    v.extend_from_slice(b"IHDR");
    v.extend_from_slice(&width.to_be_bytes());
    v.extend_from_slice(&height.to_be_bytes());
    let header = v.len();
    v.extend((0..len.saturating_sub(header)).map(|i| (i % 251) as u8));
    v.truncate(len);
    v
}

/// [`png_sized`] of 1 × 1.
fn png(len: usize) -> Vec<u8> {
    png_sized(len, 1, 1)
}

/// A JPEG marker segment: `FF marker`, the length (payload + 2), then the payload.
fn jpeg_segment(marker: u8, payload_len: usize) -> Vec<u8> {
    let mut v = vec![0xFF, marker];
    v.extend_from_slice(&((payload_len + 2) as u16).to_be_bytes());
    v.extend((0..payload_len).map(|i| (i % 251) as u8));
    v
}

/// POST /api/uploads{query} with `body` as the raw body (reqwest sets `Content-Length`).
async fn upload(
    app: &TestApp,
    token: Option<&str>,
    query: &str,
    content_type: &str,
    body: Vec<u8>,
) -> (u16, Value) {
    let mut req = app
        .client
        .post(app.url(&format!("/api/uploads{query}")))
        .header("content-type", content_type)
        .body(body);
    if let Some(token) = token {
        req = req.bearer_auth(token);
    }
    let res = req.send().await.unwrap();
    (res.status().as_u16(), res.json().await.unwrap_or_default())
}

/// Names of every entry in the uploads dir (files and `.part` files alike).
fn dir_entries(app: &TestApp) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(&app.state.config.uploads.dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

async fn upload_rows(app: &TestApp) -> i64 {
    sqlx::query_scalar("SELECT COUNT(*) FROM uploads")
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

/// Sends `request` over a raw TCP connection and reads until the server closes it;
/// returns the status and the JSON body. The request should carry `Connection: close`.
///
/// The write side stays open until the response is read, so a request that sends only
/// part of its declared body gets an answer only from a server that decided without
/// the rest. Those requests send no byte past the point of refusal: a server that
/// closes with unread bytes makes Windows reset the connection, which discards the
/// response before the client reads it.
async fn raw_http(app: &TestApp, request: &[u8]) -> (u16, Value) {
    let mut stream = TcpStream::connect(app.addr).await.unwrap();
    stream.write_all(request).await.unwrap();
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        match tokio::time::timeout(WAIT, stream.read(&mut chunk))
            .await
            .expect("the server answers and closes in time")
            .unwrap()
        {
            0 => break,
            n => buf.extend_from_slice(&chunk[..n]),
        }
    }
    let text = String::from_utf8_lossy(&buf);
    let status: u16 = text
        .split(' ')
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or_else(|| panic!("no status line in {text:?}"));
    let body = text
        .split_once("\r\n\r\n")
        .map(|(_, b)| serde_json::from_str(b).unwrap_or_default())
        .unwrap_or_default();
    (status, body)
}

/// The head of a raw upload request; `framing` is its `Content-Length` or
/// `Transfer-Encoding` header line.
fn upload_head(app: &TestApp, token: &str, framing: &str) -> Vec<u8> {
    format!(
        "POST /api/uploads?width=10&height=10 HTTP/1.1\r\nHost: {}\r\n\
         Authorization: Bearer {token}\r\nContent-Type: image/png\r\n\
         {framing}\r\nConnection: close\r\n\r\n",
        app.addr
    )
    .into_bytes()
}

/// `body` in chunked encoding, 300 bytes a chunk, without the final empty chunk.
fn chunks(body: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    for part in body.chunks(300) {
        out.extend_from_slice(format!("{:x}\r\n", part.len()).as_bytes());
        out.extend_from_slice(part);
        out.extend_from_slice(b"\r\n");
    }
    out
}

const LAST_CHUNK: &[u8] = b"0\r\n\r\n";

#[tokio::test]
async fn upload_png_returns_201_and_the_record() {
    let app = TestApp::spawn().await;
    let (token, admin_id) = register_admin(&app).await;
    let bytes = png(5000);
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=640&height=480",
        "image/png",
        bytes.clone(),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let name = body["name"].as_str().unwrap();
    assert!(backend::uploads::valid_name(name), "{name}");
    assert_eq!(body["url"], format!("/files/{name}"));
    assert_eq!(body["content_type"], "image/png");
    assert_eq!(body["size"], 5000);
    assert_eq!(body["width"], 640);
    assert_eq!(body["height"], 480);

    let row: (i64, Option<i64>, String, String, i64, i64, i64) = sqlx::query_as(
        "SELECT uploader_id, message_id, purpose, content_type, size, width, height
         FROM uploads WHERE name = ?",
    )
    .bind(name)
    .fetch_one(&app.pool)
    .await
    .unwrap();
    assert_eq!(
        row,
        (
            admin_id,
            None,
            "attachment".into(),
            "image/png".into(),
            5000,
            640,
            480
        )
    );
    let stored = std::fs::read(app.state.config.uploads.dir.join(name)).unwrap();
    assert_eq!(stored, bytes);
    assert_eq!(dir_entries(&app), vec![name.to_string()]);
}

#[tokio::test]
async fn upload_larger_than_the_default_body_limit_is_streamed_whole() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    // 3 MB: above axum's 2 MB default and above the 1 MiB write buffer.
    let bytes = png(3 * 1024 * 1024 + 17);
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=1&height=1",
        "image/png",
        bytes.clone(),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["size"], bytes.len());
    let name = body["name"].as_str().unwrap();
    let stored = std::fs::read(app.state.config.uploads.dir.join(name)).unwrap();
    assert!(stored == bytes, "stored bytes differ from the upload");
}

#[tokio::test]
async fn upload_needs_login() {
    let app = TestApp::spawn().await;
    let (status, body) = upload(&app, None, "?width=1&height=1", "image/png", png(100)).await;
    assert_eq!(status, 401, "{body}");
    assert_eq!(body, json!({ "code": "unauthorized" }));
    let (status, _) = upload(
        &app,
        Some("not-a-token"),
        "?width=1&height=1",
        "image/png",
        png(100),
    )
    .await;
    assert_eq!(status, 401);
    assert!(dir_entries(&app).is_empty());
}

#[tokio::test]
async fn upload_clamps_dimensions() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=0&height=99999",
        "image/png",
        png(100),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["width"], 1);
    assert_eq!(body["height"], 16384);
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=-5&height=16384",
        "image/png",
        png(100),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["width"], 1);
    assert_eq!(body["height"], 16384);
}

#[tokio::test]
async fn upload_missing_or_bad_dimensions_is_invalid_query() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    for query in [
        "",
        "?width=10",
        "?height=10",
        "?width=abc&height=10",
        "?width=1.5&height=2",
    ] {
        let (status, body) = upload(&app, Some(&token), query, "image/png", png(100)).await;
        assert_eq!(status, 400, "{query}: {body}");
        assert_eq!(body, json!({ "code": "invalid_query" }), "{query}");
    }
    assert!(dir_entries(&app).is_empty());
    assert_eq!(upload_rows(&app).await, 0);
}

#[tokio::test]
async fn upload_sniffs_not_trusts_the_header() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=1&height=1",
        "text/plain",
        png(100),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["content_type"], "image/png");

    let html = b"<!doctype html><html><script>alert(1)</script></html>".to_vec();
    let (status, body) = upload(&app, Some(&token), "?width=1&height=1", "image/png", html).await;
    assert_eq!(status, 415, "{body}");
    assert_eq!(body, json!({ "code": "unsupported_media_type" }));

    // Fewer than 12 bytes is never an image, even with a valid signature.
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=1&height=1",
        "image/png",
        png(11),
    )
    .await;
    assert_eq!(status, 415, "{body}");
    let (status, _) = upload(&app, Some(&token), "?width=1&height=1", "image/png", vec![]).await;
    assert_eq!(status, 415);

    assert_eq!(dir_entries(&app).len(), 1, "{:?}", dir_entries(&app));
    assert_eq!(upload_rows(&app).await, 1);
}

#[tokio::test]
async fn upload_over_the_cap_is_413() {
    let app = TestApp::spawn_with(|c| c.uploads.max_bytes = 1000).await;
    let (token, _) = register_admin(&app).await;

    // With Content-Length: refused before reading, so the 1001 bytes are never sent.
    let req = upload_head(&app, &token, "Content-Length: 1001");
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 413, "{body}");
    assert_eq!(body, json!({ "code": "upload_too_large" }));

    // No Content-Length: the server's own byte count refuses it at byte 1001, without
    // waiting for the end of the body.
    let mut req = upload_head(&app, &token, "Transfer-Encoding: chunked");
    req.extend_from_slice(&chunks(&png(1001)));
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 413, "{body}");
    assert_eq!(body, json!({ "code": "upload_too_large" }));

    // The part file is removed before the 413 goes out: no wait here.
    assert!(dir_entries(&app).is_empty(), "{:?}", dir_entries(&app));
    assert_eq!(upload_rows(&app).await, 0);

    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=10&height=10",
        "image/png",
        png(1000),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let mut req = upload_head(&app, &token, "Transfer-Encoding: chunked");
    req.extend_from_slice(&chunks(&png(1000)));
    req.extend_from_slice(LAST_CHUNK);
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["size"], 1000);
    assert_eq!(dir_entries(&app).len(), 2, "{:?}", dir_entries(&app));
}

#[tokio::test]
async fn upload_over_50_megapixels_is_413_image_too_large() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    // The declared query is small: the header decides.
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=10&height=10",
        "image/png",
        png_sized(5000, 7072, 7072),
    )
    .await;
    assert_eq!(status, 413, "{body}");
    assert_eq!(body, json!({ "code": "image_too_large" }));
    assert!(dir_entries(&app).is_empty(), "{:?}", dir_entries(&app));
    assert_eq!(upload_rows(&app).await, 0);

    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=7071&height=7071",
        "image/png",
        png_sized(5000, 7071, 7071),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(upload_rows(&app).await, 1);
}

#[tokio::test]
async fn upload_without_readable_dimensions_is_415() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let mut no_ihdr = png(100);
    no_ihdr[12..16].copy_from_slice(b"IDAT");
    // A zero width; and a body that ends before the IHDR's height.
    for bytes in [no_ihdr, png_sized(100, 0, 10), png(20)] {
        let (status, body) =
            upload(&app, Some(&token), "?width=1&height=1", "image/png", bytes).await;
        assert_eq!(status, 415, "{body}");
        assert_eq!(body, json!({ "code": "unsupported_media_type" }));
    }
    assert!(dir_entries(&app).is_empty(), "{:?}", dir_entries(&app));
    assert_eq!(upload_rows(&app).await, 0);
}

#[tokio::test]
async fn upload_jpeg_with_300_kb_of_metadata_in_small_chunks() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let mut jpeg = vec![0xFF, 0xD8];
    for i in 0..5 {
        jpeg.extend_from_slice(&jpeg_segment(if i % 2 == 0 { 0xE1 } else { 0xE2 }, 60_000));
    }
    // SOF0, 640 × 480, then the scan and EOI.
    jpeg.extend_from_slice(&[0xFF, 0xC0, 0, 11, 8, 0x01, 0xE0, 0x02, 0x80, 1, 1, 0x11, 0]);
    jpeg.extend_from_slice(&[0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9]);
    assert!(jpeg.len() > 300_000);

    // 300-byte chunks: the SOF is found across about a thousand of them.
    let mut req = upload_head(&app, &token, "Transfer-Encoding: chunked");
    req.extend_from_slice(&chunks(&jpeg));
    req.extend_from_slice(LAST_CHUNK);
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 201, "{body}");
    assert_eq!(body["content_type"], "image/jpeg");
    assert_eq!(body["size"], jpeg.len());
    let name = body["name"].as_str().unwrap();
    let stored = std::fs::read(app.state.config.uploads.dir.join(name)).unwrap();
    assert!(stored == jpeg, "stored bytes differ from the upload");
}

#[tokio::test]
async fn upload_jpeg_without_a_sof_in_its_first_mib_is_415() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    const HEADER_LIMIT: usize = 1024 * 1024;
    assert_eq!(backend::uploads::HEADER_LIMIT, HEADER_LIMIT);
    // APP segments that end exactly at 1 MiB (so nothing before byte 1 MiB can decide),
    // then more of them past it: about 1.1 MB with no SOF in the first MiB.
    let mut jpeg = vec![0xFF, 0xD8];
    for _ in 0..16 {
        jpeg.extend_from_slice(&jpeg_segment(0xE1, 65_531));
    }
    jpeg.extend_from_slice(&jpeg_segment(0xE2, 6));
    jpeg.extend_from_slice(&jpeg_segment(0xE1, 0));
    assert_eq!(jpeg.len(), HEADER_LIMIT);
    for _ in 0..2 {
        jpeg.extend_from_slice(&jpeg_segment(0xE1, 30_000));
    }
    jpeg.extend_from_slice(&[0xFF, 0xC0, 0, 11, 8, 0, 10, 0, 10, 1, 1, 0x11, 0]);
    assert!(jpeg.len() > 1_100_000);

    // Only the first MiB is sent, the body left open: the server decides there,
    // without waiting for the rest.
    let mut req = upload_head(&app, &token, "Transfer-Encoding: chunked");
    req.extend_from_slice(&chunks(&jpeg[..HEADER_LIMIT]));
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 415, "{body}");
    assert_eq!(body, json!({ "code": "unsupported_media_type" }));
    assert!(dir_entries(&app).is_empty(), "{:?}", dir_entries(&app));
    assert_eq!(upload_rows(&app).await, 0);
}

#[tokio::test]
async fn upload_jpeg_with_its_sof_just_past_the_first_mib_is_415() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    const HEADER_LIMIT: usize = 1024 * 1024;
    // The SOF0 marker starts at byte 1048568, so its width ends one byte past the cap.
    let mut jpeg = vec![0xFF, 0xD8];
    for _ in 0..15 {
        jpeg.extend_from_slice(&jpeg_segment(0xE1, 65_533));
    }
    jpeg.extend_from_slice(&jpeg_segment(0xE2, 65_507));
    assert_eq!(jpeg.len(), HEADER_LIMIT - 8);
    jpeg.extend_from_slice(&[0xFF, 0xC0, 0, 11, 8, 0x01, 0xE0, 0x02, 0x80, 1, 1, 0x11, 0]);
    jpeg.extend_from_slice(&[0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9]);
    assert!(jpeg.len() > HEADER_LIMIT);

    // The last 300-byte chunk crosses the cap and holds every byte that can decide
    // (from the SOF0 marker on): the server reads it all, then answers. The body is
    // left open, so no byte is sent past that point.
    assert!(jpeg.len() - jpeg.len() % 300 < HEADER_LIMIT - 8);
    let mut req = upload_head(&app, &token, "Transfer-Encoding: chunked");
    req.extend_from_slice(&chunks(&jpeg));
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 415, "{body}");
    assert_eq!(body, json!({ "code": "unsupported_media_type" }));
    assert!(dir_entries(&app).is_empty(), "{:?}", dir_entries(&app));
    assert_eq!(upload_rows(&app).await, 0);
}

#[tokio::test]
async fn aborted_upload_leaves_no_file() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let mut stream = TcpStream::connect(app.addr).await.unwrap();
    let head = format!(
        "POST /api/uploads?width=10&height=10 HTTP/1.1\r\nHost: {}\r\n\
         Authorization: Bearer {token}\r\nContent-Type: image/png\r\n\
         Content-Length: 5000\r\n\r\n",
        app.addr
    );
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(&png(2000)).await.unwrap();
    // Wait until the handler has created the part file, so the test cannot pass
    // trivially; then the client goes away.
    let deadline = tokio::time::Instant::now() + WAIT;
    while !dir_entries(&app).iter().any(|n| n.ends_with(".part")) {
        assert!(
            tokio::time::Instant::now() < deadline,
            "no part file appeared: {:?}",
            dir_entries(&app)
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    drop(stream);

    let deadline = tokio::time::Instant::now() + WAIT;
    while !dir_entries(&app).is_empty() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "part file left behind: {:?}",
            dir_entries(&app)
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(upload_rows(&app).await, 0);
}

#[tokio::test]
async fn other_routes_keep_the_default_body_limit() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let channel = create_voice(&app, &token).await;
    // A 3 MB JSON body: above axum's 2 MB default, which this route keeps. Only the
    // bytes up to one past the limit are sent: a route without the limit would wait
    // for the rest and time out instead of answering.
    const DEFAULT_LIMIT: usize = 2 * 1024 * 1024;
    let big = json!({ "client_id": "c1", "body": "x".repeat(3 * 1024 * 1024) }).to_string();
    let mut req = format!(
        "POST /api/channels/{channel}/messages HTTP/1.1\r\nHost: {}\r\n\
         Authorization: Bearer {token}\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n",
        app.addr,
        big.len()
    )
    .into_bytes();
    req.extend_from_slice(&big.as_bytes()[..DEFAULT_LIMIT + 1]);
    let (status, body) = raw_http(&app, &req).await;
    assert_eq!(status, 400, "{body}");
    assert_eq!(body, json!({ "code": "invalid_body" }));
}

#[tokio::test]
async fn files_serves_bytes_and_headers() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    // Several 64 KiB reads, plus a partial last one.
    let bytes = png(200_000);
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=1&height=1",
        "application/octet-stream",
        bytes.clone(),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let url = body["url"].as_str().unwrap();

    // No login.
    let res = app.client.get(app.url(url)).send().await.unwrap();
    assert_eq!(res.status(), 200);
    let h = res.headers().clone();
    let header = |name: &str| h.get(name).map(|v| v.to_str().unwrap().to_string());
    assert_eq!(header("content-type").as_deref(), Some("image/png"));
    assert_eq!(header("x-content-type-options").as_deref(), Some("nosniff"));
    assert_eq!(header("content-disposition").as_deref(), Some("inline"));
    assert_eq!(
        header("cache-control").as_deref(),
        Some("public, max-age=31536000, immutable")
    );
    assert_eq!(
        header("content-security-policy").as_deref(),
        Some("default-src 'none'")
    );
    let served = res.bytes().await.unwrap();
    assert!(served.as_ref() == bytes.as_slice(), "served bytes differ");
}

#[tokio::test]
async fn files_unknown_or_malformed_name_is_404() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let (status, body) = upload(
        &app,
        Some(&token),
        "?width=1&height=1",
        "image/png",
        png(100),
    )
    .await;
    assert_eq!(status, 201, "{body}");
    let name = body["name"].as_str().unwrap().to_string();
    // A `.part` next to the real file must not be reachable either.
    std::fs::write(
        app.state.config.uploads.dir.join(format!("{name}.part")),
        b"x",
    )
    .unwrap();

    let unknown = "0123456789abcdef0123456789abcdef";
    assert_ne!(unknown, name);
    for path in [
        format!("/files/{unknown}"),
        format!("/files/{}", name.to_uppercase()),
        "/files/..%2Fapp.db".to_string(),
        format!("/files/{name}.part"),
        "/files/x.part".to_string(),
        // Not UTF-8 once decoded: still our 404, not axum's plain-text path rejection.
        "/files/%FF".to_string(),
        "/files/".to_string(),
        "/files".to_string(),
    ] {
        let res = app.client.get(app.url(&path)).send().await.unwrap();
        assert_eq!(res.status(), 404, "{path}");
        let body: Value = res.json().await.unwrap_or_default();
        assert_eq!(body, json!({ "code": "not_found" }), "{path}");
    }
}

// ---- The sweep ----

const HOUR: Duration = Duration::from_secs(3600);

/// Sets `name`'s modified time in the uploads dir to `age` ago.
fn age_file(app: &TestApp, name: &str, age: Duration) {
    let file = std::fs::File::options()
        .write(true)
        .open(app.state.config.uploads.dir.join(name))
        .unwrap();
    file.set_modified(std::time::SystemTime::now() - age)
        .unwrap();
}

/// Writes `bytes` as `name` in the uploads dir, modified `age` ago.
fn put_file(app: &TestApp, name: &str, age: Duration) {
    std::fs::write(app.state.config.uploads.dir.join(name), png(100)).unwrap();
    age_file(app, name, age);
}

async fn upload_name(app: &TestApp, token: &str) -> String {
    let (status, body) = upload(app, Some(token), "?width=1&height=1", "image/png", png(100)).await;
    assert_eq!(status, 201, "{body}");
    body["name"].as_str().unwrap().to_string()
}

async fn set_created_at(app: &TestApp, name: &str, created_at: i64) {
    sqlx::query("UPDATE uploads SET created_at = ? WHERE name = ?")
        .bind(created_at)
        .bind(name)
        .execute(&app.pool)
        .await
        .unwrap();
}

async fn has_row(app: &TestApp, name: &str) -> bool {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM uploads WHERE name = ?)")
        .bind(name)
        .fetch_one(&app.pool)
        .await
        .unwrap()
}

async fn sweep(app: &TestApp) -> SweepStats {
    backend::uploads::sweep(&app.pool, &app.state.config.uploads.dir, backend::now())
        .await
        .unwrap()
}

#[tokio::test]
async fn sweep_removes_unattached_uploads_older_than_an_hour() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let room = create_voice(&app, &token).await;
    let now = backend::now();
    let old = upload_name(&app, &token).await;
    let young = upload_name(&app, &token).await;
    let attached = upload_name(&app, &token).await;
    let res = app
        .client
        .post(app.url(&format!("/api/channels/{room}/messages")))
        .bearer_auth(&token)
        .json(&json!({ "client_id": "c1", "body": "", "image": attached }))
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 201);
    set_created_at(&app, &old, now - 2 * 3600).await;
    set_created_at(&app, &young, now - 50 * 60).await;
    set_created_at(&app, &attached, now - 30 * 24 * 3600).await;

    let stats = sweep(&app).await;

    assert_eq!(
        stats,
        SweepStats {
            unattached: 1,
            orphans: 0,
            parts: 0,
            unreferenced: 0
        }
    );
    assert!(!has_row(&app, &old).await);
    let mut kept = vec![young.clone(), attached.clone()];
    kept.sort();
    assert_eq!(dir_entries(&app), kept);
    assert!(has_row(&app, &young).await && has_row(&app, &attached).await);
}

#[tokio::test]
async fn sweep_removes_old_files_without_a_row_and_keeps_young_ones() {
    let app = TestApp::spawn().await;
    let (token, _) = register_admin(&app).await;
    let orphan_old = backend::uploads::new_name().unwrap();
    let orphan_young = backend::uploads::new_name().unwrap();
    put_file(&app, &orphan_old, 2 * HOUR);
    put_file(&app, &orphan_young, Duration::from_secs(10 * 60));
    // A file with a row is kept however old the file is.
    let recorded = upload_name(&app, &token).await;
    age_file(&app, &recorded, 48 * HOUR);
    // Not one of our names: never touched, whatever its age.
    put_file(&app, "notes.txt", 48 * HOUR);

    let stats = sweep(&app).await;

    assert_eq!(
        stats,
        SweepStats {
            unattached: 0,
            orphans: 1,
            parts: 0,
            unreferenced: 0
        }
    );
    let mut kept = vec![orphan_young, recorded.clone(), "notes.txt".to_string()];
    kept.sort();
    assert_eq!(dir_entries(&app), kept);
    assert!(has_row(&app, &recorded).await);
}

#[tokio::test]
async fn sweep_removes_stale_part_files() {
    let app = TestApp::spawn().await;
    let stale = format!("{}.part", backend::uploads::new_name().unwrap());
    let live = format!("{}.part", backend::uploads::new_name().unwrap());
    put_file(&app, &stale, 2 * HOUR);
    put_file(&app, &live, Duration::from_secs(10 * 60));

    let stats = sweep(&app).await;

    assert_eq!(
        stats,
        SweepStats {
            unattached: 0,
            orphans: 0,
            parts: 1,
            unreferenced: 0
        }
    );
    assert_eq!(dir_entries(&app), vec![live]);
}
