//! Fetches a linked page and its image for a preview card, SSRF-safe (plan 4e, D5, D6, D9).
//!
//! Redirects are followed here, not by `reqwest`: every hop runs [`check_url`] before it
//! connects, and every domain goes through [`GuardedResolver`].

use std::sync::Arc;
use std::time::Duration;

use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE, HeaderMap, HeaderValue, LOCATION};
use reqwest::redirect::Policy;
use reqwest::{Client, Response, Url};

use super::guard::{FetchPolicy, GuardedResolver, Refusal, check_url, find_refusal};
use super::html::{self, PageMeta};
use crate::uploads::{self, Dimensions};

const USER_AGENT: &str = "Mozilla/5.0 (compatible; Nightjar-LinkPreview/0.1)";
/// `Accept` for a page; an image keeps `reqwest`'s `*/*`.
const PAGE_ACCEPT: &str = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1";
const LANGUAGES: &str = "pt-BR,pt;q=0.9,en;q=0.8";

/// The fetch limits (D6, D9). Tests pass shorter ones.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    /// Per request, reading the body included (`reqwest`'s total timeout).
    pub request_timeout: Duration,
    /// Redirects followed; one more is [`FetchError::TooManyRedirects`].
    pub max_redirects: u8,
    /// HTML read from a page; the rest is never read.
    pub html_bytes: usize,
    /// Largest image; a larger one is [`FetchError::TooBig`].
    pub image_bytes: usize,
    /// Most pixels (width × height) of a thumbnail's source.
    pub image_pixels: u64,
}

impl Limits {
    /// The spec's limits.
    pub const SPEC: Limits = Limits {
        request_timeout: Duration::from_secs(5),
        max_redirects: 3,
        html_bytes: 1_048_576,
        image_bytes: 5_242_880,
        image_pixels: 16_000_000,
    };
}

/// A fetched page: where the redirects ended, and what its head says.
#[derive(Debug)]
pub struct Page {
    pub final_url: Url,
    /// `site` is already the host (without `www.`) when the page names none.
    pub meta: PageMeta,
}

/// A fetched image, checked: a supported type, within the byte and pixel limits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Image {
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
    pub width: u32,
    pub height: u32,
}

/// Why a page or an image gave nothing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchError {
    Refused(Refusal),
    TooManyRedirects,
    Status(u16),
    NotHtml,
    NoMeta,
    TooBig,
    NotAnImage,
    TooManyPixels,
    Network,
}

impl FetchError {
    /// The reason code for the logs.
    pub fn code(&self) -> &'static str {
        match self {
            FetchError::Refused(Refusal::Scheme) => "refused_scheme",
            FetchError::Refused(Refusal::UserInfo) => "refused_userinfo",
            FetchError::Refused(Refusal::Port) => "refused_port",
            FetchError::Refused(Refusal::Address) => "refused_address",
            FetchError::Refused(Refusal::NoAddress) => "refused_no_address",
            FetchError::TooManyRedirects => "too_many_redirects",
            FetchError::Status(_) => "status",
            FetchError::NotHtml => "not_html",
            FetchError::NoMeta => "no_meta",
            FetchError::TooBig => "too_big",
            FetchError::NotAnImage => "not_an_image",
            FetchError::TooManyPixels => "too_many_pixels",
            FetchError::Network => "network",
        }
    }
}

/// A `reqwest` error: the guard's refusal when the resolver refused the name, else `Network`
/// (a DNS failure, a timeout, a reset).
fn network(err: reqwest::Error) -> FetchError {
    match find_refusal(&err) {
        Some(refusal) => FetchError::Refused(refusal),
        None => FetchError::Network,
    }
}

/// The preview client: one `reqwest::Client` that follows no redirect, uses no proxy, keeps
/// no cookies, asks for no compression and resolves every name through [`GuardedResolver`].
pub struct Fetcher {
    client: Client,
    policy: Arc<FetchPolicy>,
    limits: Limits,
}

impl Fetcher {
    pub fn new(policy: FetchPolicy, limits: Limits) -> anyhow::Result<Self> {
        crate::install_crypto_provider();
        let policy = Arc::new(policy);
        let mut headers = HeaderMap::new();
        headers.insert(ACCEPT_LANGUAGE, HeaderValue::from_static(LANGUAGES));
        let client = Client::builder()
            .redirect(Policy::none())
            // With a proxy, the target host would never reach the resolver.
            .no_proxy()
            .dns_resolver(GuardedResolver::new(Arc::clone(&policy)))
            .timeout(limits.request_timeout)
            .user_agent(USER_AGENT)
            .default_headers(headers)
            .build()?;
        Ok(Self {
            client,
            policy,
            limits,
        })
    }

    /// Fetches the page at `url` and reads its head (D4, D5). A page with neither a title nor
    /// a description is [`FetchError::NoMeta`]. A string that does not parse as a URL is
    /// refused like a URL of another scheme.
    pub async fn fetch_page(&self, url: &str) -> Result<Page, FetchError> {
        let url = Url::parse(url).map_err(|_| FetchError::Refused(Refusal::Scheme))?;
        let (final_url, mut response) = self.get(url, Some(PAGE_ACCEPT)).await?;
        let content_type = response
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_owned();
        if !is_html(&content_type) {
            return Err(FetchError::NotHtml);
        }
        // Past the limit the rest is never read: the scanner gets what was read.
        let (body, _complete) = read_capped(&mut response, self.limits.html_bytes).await?;
        drop(response);
        let mut meta = html::extract(&body, html::charset_of(&content_type));
        if meta.title.is_none() && meta.description.is_none() {
            return Err(FetchError::NoMeta);
        }
        if meta.site.is_none() {
            meta.site = site_from_host(&final_url);
        }
        Ok(Page { final_url, meta })
    }

    /// Fetches a page's image (D6): within the byte limit (a larger `Content-Length` is refused
    /// before reading), sniffed as PNG, JPEG, GIF or WebP, and within the pixel limit by its
    /// header, never decoded.
    pub async fn fetch_image(&self, url: &Url) -> Result<Image, FetchError> {
        let (_, mut response) = self.get(url.clone(), None).await?;
        let max = self.limits.image_bytes;
        if response.content_length().is_some_and(|n| n > max as u64) {
            return Err(FetchError::TooBig);
        }
        let (bytes, complete) = read_capped(&mut response, max).await?;
        if !complete {
            return Err(FetchError::TooBig);
        }
        drop(response);
        let content_type = uploads::sniff(&bytes).ok_or(FetchError::NotAnImage)?;
        let Dimensions::Found(width, height) = uploads::image_dimensions(&bytes, content_type)
        else {
            return Err(FetchError::NotAnImage);
        };
        if u64::from(width) * u64::from(height) > self.limits.image_pixels {
            return Err(FetchError::TooManyPixels);
        }
        Ok(Image {
            bytes,
            content_type,
            width,
            height,
        })
    }

    /// GETs `url`, following up to `max_redirects` redirects by hand (D9): `check_url` runs
    /// before every request, so a refused URL never connects. Returns the final URL and its
    /// successful response; any other status is [`FetchError::Status`].
    async fn get(
        &self,
        mut url: Url,
        accept: Option<&'static str>,
    ) -> Result<(Url, Response), FetchError> {
        let mut redirects = 0;
        loop {
            check_url(&url, &self.policy).map_err(FetchError::Refused)?;
            let mut request = self.client.get(url.clone());
            if let Some(accept) = accept {
                request = request.header(ACCEPT, accept);
            }
            let response = request.send().await.map_err(network)?;
            let status = response.status().as_u16();
            if matches!(status, 301 | 302 | 303 | 307 | 308) {
                let next = response
                    .headers()
                    .get(LOCATION)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|location| url.join(location).ok())
                    .ok_or(FetchError::Status(status))?;
                if redirects == self.limits.max_redirects {
                    return Err(FetchError::TooManyRedirects);
                }
                redirects += 1;
                url = next;
                continue;
            }
            if !response.status().is_success() {
                return Err(FetchError::Status(status));
            }
            return Ok((url, response));
        }
    }
}

impl Page {
    /// The card's image: `meta.image` resolved against the final URL, http/https only (D4).
    pub fn image_url(&self) -> Option<Url> {
        let url = self.final_url.join(self.meta.image.as_deref()?).ok()?;
        matches!(url.scheme(), "http" | "https").then_some(url)
    }
}

/// `text/html` or `application/xhtml+xml`, parameters ignored (D5).
fn is_html(content_type: &str) -> bool {
    let essence = content_type.split(';').next().unwrap_or_default().trim();
    essence.eq_ignore_ascii_case("text/html")
        || essence.eq_ignore_ascii_case("application/xhtml+xml")
}

/// Reads the body up to `cap` bytes. `complete` is false when there was more: the rest is
/// never read, and dropping the response closes the connection.
async fn read_capped(response: &mut Response, cap: usize) -> Result<(Vec<u8>, bool), FetchError> {
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(network)? {
        let room = cap - body.len();
        if chunk.len() > room {
            body.extend_from_slice(&chunk[..room]);
            return Ok((body, false));
        }
        body.extend_from_slice(&chunk);
    }
    Ok((body, true))
}

/// The site for a page that names none (D4): the host without a leading `www.`.
fn site_from_host(url: &Url) -> Option<String> {
    let host = url.host_str()?;
    html::clean(host.strip_prefix("www.").unwrap_or(host), html::MAX_SITE)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr, SocketAddr};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::time::Instant;

    use axum::Router;
    use axum::body::{Body, Bytes};
    use axum::extract::{Path, Request};
    use axum::http::{HeaderMap, StatusCode, header};
    use axum::middleware::{self, Next};
    use axum::response::{IntoResponse, Response as AxumResponse};
    use axum::routing::get;
    use futures_util::StreamExt;
    use tokio::sync::Notify;

    const PAGE: &str = concat!(
        r#"<html><head><title>Fallback</title>"#,
        r#"<meta property="og:title" content="Título">"#,
        r#"<meta property="og:description" content="Descrição">"#,
        r#"<meta property="og:site_name" content="Site">"#,
        r#"<meta property="og:image" content="/img/small.png">"#,
        r#"</head><body></body></html>"#
    );
    const PLAIN: &str = "<html><head><title>Só título</title></head><body></body></html>";
    const EMPTY: &str = "<html><head></head><body>nada</body></html>";
    /// Chunks of the 3 MB page: its head, then 64 KB of filler each.
    const BIG_CHUNKS: usize = 48;
    const FILLER: usize = 64 * 1024;

    fn png(width: u32, height: u32) -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&width.to_be_bytes());
        v.extend_from_slice(&height.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        v
    }

    fn local() -> FetchPolicy {
        FetchPolicy::local_test(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)])
    }

    fn limits() -> Limits {
        Limits {
            request_timeout: Duration::from_secs(2),
            ..Limits::SPEC
        }
    }

    fn fetcher() -> Fetcher {
        Fetcher::new(local(), limits()).unwrap()
    }

    fn typed(content_type: &'static str, body: impl Into<Body>) -> AxumResponse {
        ([(header::CONTENT_TYPE, content_type)], body.into()).into_response()
    }

    fn html(body: impl Into<Body>) -> AxumResponse {
        typed("text/html; charset=utf-8", body)
    }

    fn redirect(status: StatusCode, to: String) -> AxumResponse {
        (status, [(header::LOCATION, to)]).into_response()
    }

    /// Notifies when dropped: the response body is gone, finished or not.
    struct DropSignal(Arc<Notify>);

    impl Drop for DropSignal {
        fn drop(&mut self) {
            self.0.notify_one();
        }
    }

    struct Server {
        addr: SocketAddr,
        /// Requests that reached the server.
        hits: Arc<AtomicUsize>,
        /// The 3 MB page's last chunk was produced.
        big_done: Arc<AtomicBool>,
        /// The 3 MB page's body was dropped.
        big_dropped: Arc<Notify>,
        /// The headers of the last `/headers` request.
        seen_headers: Arc<Mutex<Option<HeaderMap>>>,
    }

    impl Server {
        fn url(&self, path: &str) -> String {
            format!("http://{}{path}", self.addr)
        }
    }

    async fn start() -> Server {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let base = format!("http://{addr}");
        let hits = Arc::new(AtomicUsize::new(0));
        let big_done = Arc::new(AtomicBool::new(false));
        let big_dropped = Arc::new(Notify::new());
        let seen_headers = Arc::new(Mutex::new(None));

        // `/r/{n}` redirects to `/r/{n-1}` (absolute), and `/r/1` to `/page`; each hop with
        // another 3xx code.
        let chain = {
            let base = base.clone();
            move |Path(n): Path<u8>| {
                let base = base.clone();
                async move {
                    let status = match n % 4 {
                        0 => StatusCode::FOUND,
                        1 => StatusCode::PERMANENT_REDIRECT,
                        2 => StatusCode::TEMPORARY_REDIRECT,
                        _ => StatusCode::MOVED_PERMANENTLY,
                    };
                    let to = if n <= 1 {
                        format!("{base}/page")
                    } else {
                        format!("{base}/r/{}", n - 1)
                    };
                    redirect(status, to)
                }
            }
        };
        let to_v6 = move || async move {
            redirect(
                StatusCode::FOUND,
                format!("http://[::1]:{}/page", addr.port()),
            )
        };
        let big = {
            let done = Arc::clone(&big_done);
            let dropped = Arc::clone(&big_dropped);
            move || {
                let state = (0usize, Arc::clone(&done), DropSignal(Arc::clone(&dropped)));
                async move {
                    let stream = futures_util::stream::unfold(
                        state,
                        |(i, done, signal)| async move {
                            if i == BIG_CHUNKS {
                                return None;
                            }
                            let bytes = if i == 0 {
                                Bytes::from_static(
                                br#"<html><head><meta property="og:title" content="Grande"></head><body>"#,
                            )
                            } else {
                                tokio::time::sleep(Duration::from_millis(5)).await;
                                Bytes::from(vec![b'x'; FILLER])
                            };
                            if i == BIG_CHUNKS - 1 {
                                done.store(true, Ordering::SeqCst);
                            }
                            Some((Ok::<_, std::io::Error>(bytes), (i + 1, done, signal)))
                        },
                    );
                    html(Body::from_stream(stream))
                }
            }
        };
        let headers = {
            let seen = Arc::clone(&seen_headers);
            move |headers: HeaderMap| {
                *seen.lock().unwrap() = Some(headers);
                async { html(PAGE) }
            }
        };
        let counter = {
            let hits = Arc::clone(&hits);
            move |req: Request, next: Next| {
                hits.fetch_add(1, Ordering::SeqCst);
                next.run(req)
            }
        };

        let app = Router::new()
            .route("/page", get(|| async { html(PAGE) }))
            .route("/plain", get(|| async { html(PLAIN) }))
            .route("/empty", get(|| async { html(EMPTY) }))
            .route(
                "/xhtml",
                get(|| async { typed("application/xhtml+xml", PAGE) }),
            )
            .route(
                "/pdf",
                get(|| async { typed("application/pdf", "%PDF-1.4") }),
            )
            .route("/headers", get(headers))
            .route("/r/{n}", get(chain))
            .route(
                "/rel",
                get(|| async { redirect(StatusCode::SEE_OTHER, "/page".into()) }),
            )
            .route(
                "/to-private",
                get(|| async { redirect(StatusCode::FOUND, "http://169.254.169.254/".into()) }),
            )
            .route("/to-v6", get(to_v6))
            .route(
                "/to-file",
                get(|| async { redirect(StatusCode::FOUND, "file:///c:/x".into()) }),
            )
            .route("/bare-302", get(|| async { StatusCode::FOUND }))
            .route("/big", get(big))
            .route(
                "/slow",
                get(|| async {
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    html(PAGE)
                }),
            )
            .route(
                "/img/small.png",
                get(|| async { typed("image/png", png(2, 3)) }),
            )
            .route(
                "/img/huge.png",
                get(|| async { typed("image/png", png(5000, 5000)) }),
            )
            .route(
                "/img/a.svg",
                get(|| async {
                    typed(
                        "image/svg+xml",
                        r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>"#,
                    )
                }),
            )
            .route("/img/fake.png", get(|| async { typed("image/png", PAGE) }))
            .route(
                "/img/length-6mb",
                get(|| async {
                    // A 6 MB length, then one chunk and a body that never ends: reading it
                    // would time out instead of being refused.
                    let body = futures_util::stream::once(async {
                        Ok::<_, std::io::Error>(Bytes::from(png(2, 3)))
                    })
                    .chain(futures_util::stream::pending());
                    AxumResponse::builder()
                        .header(header::CONTENT_TYPE, "image/png")
                        .header(header::CONTENT_LENGTH, 6 * 1024 * 1024)
                        .body(Body::from_stream(body))
                        .unwrap()
                }),
            )
            .route(
                "/img/stream-6mb",
                get(|| async {
                    let first = futures_util::stream::once(async {
                        Ok::<_, std::io::Error>(Bytes::from(png(2, 3)))
                    });
                    let rest = futures_util::stream::iter(
                        (0..96).map(|_| Ok(Bytes::from(vec![0u8; FILLER]))),
                    );
                    typed("image/png", Body::from_stream(first.chain(rest)))
                }),
            )
            .route(
                "/img/to-private",
                get(|| async { redirect(StatusCode::FOUND, "http://10.0.0.1/a.png".into()) }),
            )
            .layer(middleware::from_fn(counter));
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        Server {
            addr,
            hits,
            big_done,
            big_dropped,
            seen_headers,
        }
    }

    fn url(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn limits_spec_values() {
        assert_eq!(
            Limits::SPEC,
            Limits {
                request_timeout: Duration::from_secs(5),
                max_redirects: 3,
                html_bytes: 1024 * 1024,
                image_bytes: 5 * 1024 * 1024,
                image_pixels: 16_000_000,
            }
        );
    }

    #[test]
    fn error_codes() {
        let rows = [
            (FetchError::Refused(Refusal::Scheme), "refused_scheme"),
            (FetchError::Refused(Refusal::UserInfo), "refused_userinfo"),
            (FetchError::Refused(Refusal::Port), "refused_port"),
            (FetchError::Refused(Refusal::Address), "refused_address"),
            (
                FetchError::Refused(Refusal::NoAddress),
                "refused_no_address",
            ),
            (FetchError::TooManyRedirects, "too_many_redirects"),
            (FetchError::Status(404), "status"),
            (FetchError::NotHtml, "not_html"),
            (FetchError::NoMeta, "no_meta"),
            (FetchError::TooBig, "too_big"),
            (FetchError::NotAnImage, "not_an_image"),
            (FetchError::TooManyPixels, "too_many_pixels"),
            (FetchError::Network, "network"),
        ];
        for (error, code) in rows {
            assert_eq!(error.code(), code, "{error:?}");
        }
    }

    #[tokio::test]
    async fn page_with_meta() {
        let s = start().await;
        let page = fetcher().fetch_page(&s.url("/page")).await.unwrap();
        assert_eq!(page.final_url, url(&s.url("/page")));
        assert_eq!(
            page.meta,
            PageMeta {
                site: Some("Site".into()),
                title: Some("Título".into()),
                description: Some("Descrição".into()),
                image: Some("/img/small.png".into()),
            }
        );
        assert_eq!(page.image_url(), Some(url(&s.url("/img/small.png"))));
    }

    #[tokio::test]
    async fn xhtml_is_a_page() {
        let s = start().await;
        let page = fetcher().fetch_page(&s.url("/xhtml")).await.unwrap();
        assert_eq!(page.meta.title.as_deref(), Some("Título"));
    }

    #[tokio::test]
    async fn request_headers() {
        let s = start().await;
        fetcher().fetch_page(&s.url("/headers")).await.unwrap();
        let seen = s.seen_headers.lock().unwrap().take().unwrap();
        let get = |name: header::HeaderName| seen.get(name).map(|v| v.to_str().unwrap().to_owned());
        assert_eq!(
            get(header::USER_AGENT).as_deref(),
            Some("Mozilla/5.0 (compatible; Nightjar-LinkPreview/0.1)")
        );
        assert_eq!(
            get(header::ACCEPT).as_deref(),
            Some("text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
        );
        assert_eq!(
            get(header::ACCEPT_LANGUAGE).as_deref(),
            Some("pt-BR,pt;q=0.9,en;q=0.8")
        );
        assert_eq!(get(header::ACCEPT_ENCODING), None);
        assert_eq!(get(header::COOKIE), None);
    }

    #[tokio::test]
    async fn site_falls_back_to_host() {
        let s = start().await;
        let page = fetcher().fetch_page(&s.url("/plain")).await.unwrap();
        assert_eq!(page.meta.site.as_deref(), Some("127.0.0.1"));
        assert_eq!(page.meta.title.as_deref(), Some("Só título"));
    }

    #[test]
    fn site_from_host_drops_www() {
        assert_eq!(
            site_from_host(&url("https://www.a.com/x")).as_deref(),
            Some("a.com")
        );
        assert_eq!(
            site_from_host(&url("https://wwwa.com/")).as_deref(),
            Some("wwwa.com")
        );
        assert_eq!(
            site_from_host(&url("https://sub.www.a.com/")).as_deref(),
            Some("sub.www.a.com")
        );
    }

    #[test]
    fn image_url_resolves_http_only() {
        let page = |image: &str| Page {
            final_url: url("https://a.com/dir/page?q=1"),
            meta: PageMeta {
                image: Some(image.into()),
                ..PageMeta::default()
            },
        };
        assert_eq!(
            page("img.png").image_url(),
            Some(url("https://a.com/dir/img.png"))
        );
        assert_eq!(
            page("//cdn.a.com/i.png").image_url(),
            Some(url("https://cdn.a.com/i.png"))
        );
        assert_eq!(
            page("http://b.com/i.png").image_url(),
            Some(url("http://b.com/i.png"))
        );
        assert_eq!(page("data:image/png;base64,AAAA").image_url(), None);
        assert_eq!(page("javascript:alert(1)").image_url(), None);
        assert_eq!(page("file:///c:/x.png").image_url(), None);
        let none = Page {
            final_url: url("https://a.com/"),
            meta: PageMeta::default(),
        };
        assert_eq!(none.image_url(), None);
    }

    #[tokio::test]
    async fn page_without_title_or_description_is_no_meta() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/empty")).await.unwrap_err();
        assert_eq!(err, FetchError::NoMeta);
    }

    #[tokio::test]
    async fn follows_three_redirects() {
        let s = start().await;
        let page = fetcher().fetch_page(&s.url("/r/3")).await.unwrap();
        assert_eq!(page.final_url, url(&s.url("/page")));
        assert_eq!(page.meta.title.as_deref(), Some("Título"));
    }

    #[tokio::test]
    async fn fourth_redirect_is_refused() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/r/4")).await.unwrap_err();
        assert_eq!(err, FetchError::TooManyRedirects);
        // r/4, r/3, r/2 and r/1: the fourth Location (/page) is never requested.
        assert_eq!(s.hits.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn redirect_to_private_is_refused() {
        let s = start().await;
        let started = Instant::now();
        let err = fetcher()
            .fetch_page(&s.url("/to-private"))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::Refused(Refusal::Address));
        // Refused by `check_url`: no connection attempt to wait on.
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[tokio::test]
    async fn redirect_to_ipv6_loopback_is_refused() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/to-v6")).await.unwrap_err();
        assert_eq!(err, FetchError::Refused(Refusal::Address));
        assert_eq!(s.hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn redirect_to_other_scheme_is_refused() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/to-file")).await.unwrap_err();
        assert_eq!(err, FetchError::Refused(Refusal::Scheme));
    }

    #[tokio::test]
    async fn relative_redirect_resolves() {
        let s = start().await;
        let page = fetcher().fetch_page(&s.url("/rel")).await.unwrap();
        assert_eq!(page.final_url, url(&s.url("/page")));
    }

    #[tokio::test]
    async fn redirect_without_location_is_a_status() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/bare-302")).await.unwrap_err();
        assert_eq!(err, FetchError::Status(302));
    }

    #[tokio::test]
    async fn not_html_is_ignored() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/pdf")).await.unwrap_err();
        assert_eq!(err, FetchError::NotHtml);
    }

    #[tokio::test]
    async fn html_over_1_mb_is_cut_not_failed() {
        let s = start().await;
        let page = fetcher().fetch_page(&s.url("/big")).await.unwrap();
        assert_eq!(page.meta.title.as_deref(), Some("Grande"));
        tokio::time::timeout(Duration::from_secs(2), s.big_dropped.notified())
            .await
            .expect("the server's body was never dropped");
        assert!(
            !s.big_done.load(Ordering::SeqCst),
            "the whole 3 MB page was sent"
        );
    }

    #[tokio::test]
    async fn slow_server_times_out() {
        let s = start().await;
        let fetcher = Fetcher::new(
            local(),
            Limits {
                request_timeout: Duration::from_millis(300),
                ..Limits::SPEC
            },
        )
        .unwrap();
        let started = Instant::now();
        let err = fetcher.fetch_page(&s.url("/slow")).await.unwrap_err();
        assert_eq!(err, FetchError::Network);
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[tokio::test]
    async fn status_error() {
        let s = start().await;
        let err = fetcher().fetch_page(&s.url("/missing")).await.unwrap_err();
        assert_eq!(err, FetchError::Status(404));
    }

    #[tokio::test]
    async fn image_refusals_svg() {
        let s = start().await;
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/a.svg")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::NotAnImage);
    }

    #[tokio::test]
    async fn image_refusals_html_as_png() {
        let s = start().await;
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/fake.png")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::NotAnImage);
    }

    #[tokio::test]
    async fn image_refusals_content_length_over_limit() {
        let s = start().await;
        let started = Instant::now();
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/length-6mb")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::TooBig);
        // The body never ends: reading it would have waited for the 2 s timeout.
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[tokio::test]
    async fn image_refusals_streamed_over_limit() {
        let s = start().await;
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/stream-6mb")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::TooBig);
    }

    #[tokio::test]
    async fn image_refusals_too_many_pixels() {
        let s = start().await;
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/huge.png")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::TooManyPixels);
    }

    #[tokio::test]
    async fn image_refusals_redirect_to_private() {
        let s = start().await;
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/to-private")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::Refused(Refusal::Address));
    }

    #[tokio::test]
    async fn image_ok() {
        let s = start().await;
        let image = fetcher()
            .fetch_image(&url(&s.url("/img/small.png")))
            .await
            .unwrap();
        assert_eq!(
            image,
            Image {
                bytes: png(2, 3),
                content_type: "image/png",
                width: 2,
                height: 3,
            }
        );
    }

    #[tokio::test]
    async fn image_status_error() {
        let s = start().await;
        let err = fetcher()
            .fetch_image(&url(&s.url("/img/missing.png")))
            .await
            .unwrap_err();
        assert_eq!(err, FetchError::Status(404));
    }

    #[tokio::test]
    async fn public_policy_refuses_the_test_server() {
        let s = start().await;
        let fetcher = Fetcher::new(FetchPolicy::public(), limits()).unwrap();
        let err = fetcher.fetch_page(&s.url("/page")).await.unwrap_err();
        assert!(
            matches!(err, FetchError::Refused(Refusal::Port | Refusal::Address)),
            "{err:?}"
        );
        let err = fetcher
            .fetch_image(&url(&s.url("/img/small.png")))
            .await
            .unwrap_err();
        assert!(
            matches!(err, FetchError::Refused(Refusal::Port | Refusal::Address)),
            "{err:?}"
        );
        assert_eq!(s.hits.load(Ordering::SeqCst), 0);
    }

    /// The resolver's refusal survives `reqwest`'s real error chain: port 80 passes
    /// `check_url`, the domain goes to the resolver, and `localhost` resolves to loopback offline.
    #[tokio::test]
    async fn resolver_refusal_maps_through_reqwest() {
        let fetcher = Fetcher::new(FetchPolicy::public(), Limits::SPEC).unwrap();
        let err = fetcher.fetch_page("http://localhost/").await.unwrap_err();
        assert_eq!(err, FetchError::Refused(Refusal::Address));
    }

    #[tokio::test]
    async fn unparsable_url_is_refused() {
        let err = fetcher().fetch_page("not a url").await.unwrap_err();
        assert_eq!(err, FetchError::Refused(Refusal::Scheme));
    }
}
