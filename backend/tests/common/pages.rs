//! A small page server for the link-preview tests: fixed pages, their images, a page that
//! waits on a gate the test opens, and request counters. Included only by `tests/previews.rs`
//! (`#[path]`). It listens on 127.0.0.1 only: the tests never reach the internet.

#![allow(dead_code)] // the including test binary uses a subset

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use axum::Router;
use axum::extract::{Path, Request};
use axum::http::header;
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use tokio::sync::watch;

use crate::common::WAIT;

/// The first page's title, description and site.
pub const TITLE: &str = "Página";
pub const DESCRIPTION: &str = "Descrição";
pub const SITE: &str = "Site";
/// The second page's title.
pub const TITLE2: &str = "Outra";

/// A PNG header (signature and IHDR): enough for the sniffer and the dimension reader.
pub fn png(width: u32, height: u32) -> Vec<u8> {
    let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
    v.extend_from_slice(b"IHDR");
    v.extend_from_slice(&width.to_be_bytes());
    v.extend_from_slice(&height.to_be_bytes());
    v.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
    v
}

fn og_page(title: &str, description: Option<&str>, site: Option<&str>, image: &str) -> String {
    let mut head = format!(r#"<meta property="og:title" content="{title}">"#);
    if let Some(description) = description {
        head.push_str(&format!(
            r#"<meta property="og:description" content="{description}">"#
        ));
    }
    if let Some(site) = site {
        head.push_str(&format!(
            r#"<meta property="og:site_name" content="{site}">"#
        ));
    }
    head.push_str(&format!(r#"<meta property="og:image" content="{image}">"#));
    format!("<html><head>{head}</head><body></body></html>")
}

fn typed(content_type: &'static str, body: impl IntoResponse) -> Response {
    ([(header::CONTENT_TYPE, content_type)], body).into_response()
}

fn html(body: String) -> Response {
    typed("text/html; charset=utf-8", body)
}

/// Counts down `in_flight` when the waiting handler ends or is dropped.
struct InFlight(Arc<AtomicUsize>);

impl Drop for InFlight {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

pub struct Pages {
    pub addr: SocketAddr,
    /// Requests per path.
    hits: Arc<Mutex<HashMap<String, usize>>>,
    /// `/wait/{n}` requests waiting on the gate now, and the most at once.
    in_flight: Arc<AtomicUsize>,
    max_in_flight: Arc<AtomicUsize>,
    gate: Arc<watch::Sender<bool>>,
}

impl Pages {
    pub async fn start() -> Pages {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let hits: Arc<Mutex<HashMap<String, usize>>> = Arc::default();
        let in_flight = Arc::new(AtomicUsize::new(0));
        let max_in_flight = Arc::new(AtomicUsize::new(0));
        let gate = Arc::new(watch::Sender::new(false));

        // `/wait/{n}` counts itself in flight, waits until the gate opens, then serves a page.
        let wait = {
            let in_flight = Arc::clone(&in_flight);
            let max_in_flight = Arc::clone(&max_in_flight);
            let gate = Arc::clone(&gate);
            move |Path(n): Path<u32>| {
                let now = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                max_in_flight.fetch_max(now, Ordering::SeqCst);
                let guard = InFlight(Arc::clone(&in_flight));
                let mut open = gate.subscribe();
                async move {
                    let _guard = guard;
                    let _ = open.wait_for(|open| *open).await;
                    html(og_page(
                        &format!("Esperada {n}"),
                        Some(DESCRIPTION),
                        None,
                        "/img.png",
                    ))
                }
            }
        };
        let counter = {
            let hits = Arc::clone(&hits);
            move |req: Request, next: Next| {
                *hits
                    .lock()
                    .unwrap()
                    .entry(req.uri().path().to_owned())
                    .or_default() += 1;
                next.run(req)
            }
        };

        let app = Router::new()
            .route(
                "/page",
                get(|| async { html(og_page(TITLE, Some(DESCRIPTION), Some(SITE), "/img.png")) }),
            )
            .route(
                "/page2",
                get(|| async { html(og_page(TITLE2, None, None, "/img2.png")) }),
            )
            .route(
                "/plain",
                get(|| async { html("<html><head></head><body>nada</body></html>".into()) }),
            )
            .route(
                "/svg",
                get(|| async { html(og_page("Vetor", None, None, "/img.svg")) }),
            )
            .route("/wait/{n}", get(wait))
            .route("/img.png", get(|| async { typed("image/png", png(2, 3)) }))
            .route("/img2.png", get(|| async { typed("image/png", png(4, 5)) }))
            .route(
                "/img.svg",
                get(|| async {
                    typed(
                        "image/svg+xml",
                        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>"#,
                    )
                }),
            )
            .layer(middleware::from_fn(counter));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Pages {
            addr,
            hits,
            in_flight,
            max_in_flight,
            gate,
        }
    }

    pub fn url(&self, path: &str) -> String {
        format!("http://{}{path}", self.addr)
    }

    /// Requests that reached `path`.
    pub fn hits(&self, path: &str) -> usize {
        self.hits.lock().unwrap().get(path).copied().unwrap_or(0)
    }

    /// Requests that reached the server.
    pub fn total_hits(&self) -> usize {
        self.hits.lock().unwrap().values().sum()
    }

    /// `/wait/{n}` requests waiting now.
    pub fn in_flight(&self) -> usize {
        self.in_flight.load(Ordering::SeqCst)
    }

    /// The most `/wait/{n}` requests waiting at once.
    pub fn max_in_flight(&self) -> usize {
        self.max_in_flight.load(Ordering::SeqCst)
    }

    /// Opens the gate: every waiting and later `/wait/{n}` request is served.
    pub fn release(&self) {
        self.gate.send_replace(true);
    }

    /// Polls until `cond` holds; panics after `WAIT`.
    pub async fn until(&self, what: &str, cond: impl Fn(&Pages) -> bool) {
        let deadline = tokio::time::Instant::now() + WAIT;
        while !cond(self) {
            assert!(
                tokio::time::Instant::now() < deadline,
                "timed out waiting for {what}"
            );
            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
        }
    }
}
