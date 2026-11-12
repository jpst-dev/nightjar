//! Link previews (plan 4e): the background work that turns a message's first link into a
//! preview card, stores it, and tells the clients.
//!
//! A send or an edit spawns [`spawn`] after its commit and its events; the fetch never runs
//! inside a transaction or a request handler's await chain (D10). Each message owns its preview
//! image: its own `uploads` row (purpose `preview`, `message_id` set), so deleting the message or
//! its channel removes it like an attachment (D7).

pub mod fetch;
pub mod guard;
pub mod html;
pub mod links;

use std::path::Path;
use std::sync::Arc;

use reqwest::Url;
use sqlx::SqliteConnection;
use tokio::sync::Semaphore;

use crate::api::{Message, ServerMessage};
use crate::error::ApiError;
use crate::messages;
use crate::now;
use crate::state::AppState;
use crate::uploads;
use fetch::{FetchError, Fetcher, Limits};
use guard::FetchPolicy;
use links::first_link;

/// Fetches at a time (D10).
const SLOTS: u32 = 4;
/// A stored preview of the same URL younger than this is copied instead of fetched (D7).
const REUSE_SECS: i64 = 24 * 60 * 60;

/// The preview fetch client and its slots. Production builds it with
/// [`FetchPolicy::public`] and [`Limits::SPEC`]; tests with a local policy.
pub struct Previewer {
    fetcher: Fetcher,
    slots: Arc<Semaphore>,
}

impl Previewer {
    pub fn new(policy: FetchPolicy, limits: Limits) -> anyhow::Result<Self> {
        Ok(Self {
            fetcher: Fetcher::new(policy, limits)?,
            slots: Arc::new(Semaphore::new(SLOTS as usize)),
        })
    }

    /// Waits until no preview holds a slot: every preview that had started is stored or
    /// dropped, its files written or removed. For tests.
    pub async fn idle(&self) {
        let _ = self.slots.acquire_many(SLOTS).await;
    }
}

/// The preview image, written under its own upload name and not yet recorded.
struct StoredImage {
    name: String,
    content_type: String,
    size: i64,
    width: i64,
    height: i64,
}

/// A preview ready to store: fetched now, or copied from a recent one.
struct Prepared {
    site: Option<String>,
    title: Option<String>,
    description: Option<String>,
    image: Option<StoredImage>,
    fetched_at: i64,
}

/// The log line of a failed fetch (D10): the message id, the URL's host and the reason code.
/// Never the path, the query or the fragment: a link can carry a token.
pub fn failure_line(message_id: i64, url: &str, error: &FetchError) -> String {
    let parsed = Url::parse(url).ok();
    let host = parsed.as_ref().and_then(Url::host_str).unwrap_or("?");
    format!(
        "link preview failed: message {message_id}, host {host}, reason {}",
        error.code()
    )
}

/// Builds the preview of `url`, the first link of message `message_id`, in the background:
/// takes a slot, copies a preview of the same URL from the last 24 h or fetches the page and
/// its image, then stores it (D7, D11) and sends `message_updated`. A failure stores nothing
/// and sends nothing; it is not retried.
pub fn spawn(state: AppState, message_id: i64, url: String) {
    tokio::spawn(async move {
        // The semaphore is never closed.
        let Ok(_slot) = Arc::clone(&state.previews.slots).acquire_owned().await else {
            return;
        };
        let prepared = match reuse(&state, message_id, &url).await {
            Some(prepared) => prepared,
            None => match fetch(&state, message_id, &url).await {
                Some(prepared) => prepared,
                None => return,
            },
        };
        store(&state, message_id, &url, prepared).await;
    });
}

/// Deletes message `message_id`'s preview row and its preview upload rows; returns the
/// uploads' file names, for the caller to remove after its commit (D11).
pub async fn clear(conn: &mut SqliteConnection, message_id: i64) -> Result<Vec<String>, ApiError> {
    sqlx::query("DELETE FROM link_previews WHERE message_id = ?")
        .bind(message_id)
        .execute(&mut *conn)
        .await
        .map_err(ApiError::internal)?;
    sqlx::query_scalar(
        "DELETE FROM uploads WHERE message_id = ? AND purpose = 'preview' RETURNING name",
    )
    .bind(message_id)
    .fetch_all(&mut *conn)
    .await
    .map_err(ApiError::internal)
}

/// A stored preview of `url` and its image, as [`reuse`] reads it.
#[derive(sqlx::FromRow)]
struct RecentRow {
    site: Option<String>,
    title: Option<String>,
    description: Option<String>,
    fetched_at: i64,
    image_name: Option<String>,
    content_type: Option<String>,
    width: Option<i64>,
    height: Option<i64>,
}

/// A copy of the newest preview of `url` fetched within the last 24 h, keeping its
/// `fetched_at` so the window never stretches (D7). Its image is read and written again under
/// a new name, never file-copied: a copy keeps the source's modification time on Windows, and
/// the sweep could take it before the row is stored. `None` (fetch instead) when there is no
/// such preview, or its image file cannot be read (its message was deleted meanwhile).
async fn reuse(state: &AppState, message_id: i64, url: &str) -> Option<Prepared> {
    let recent: Option<RecentRow> = sqlx::query_as(
        "SELECT lp.site, lp.title, lp.description, lp.fetched_at, pu.name AS image_name,
                pu.content_type, pu.width, pu.height
         FROM link_previews lp
         LEFT JOIN uploads pu ON pu.name = lp.image_name
         WHERE lp.url = ? AND lp.fetched_at >= ?
         ORDER BY lp.fetched_at DESC, lp.message_id DESC
         LIMIT 1",
    )
    .bind(url)
    .bind(now() - REUSE_SECS)
    .fetch_optional(&state.pool)
    .await
    .map_err(ApiError::internal)
    .ok()
    .flatten();
    let recent = recent?;
    let image = match (
        recent.image_name,
        recent.content_type,
        recent.width,
        recent.height,
    ) {
        (Some(source), Some(content_type), Some(width), Some(height)) => {
            let path = state.config.uploads.dir.join(&source);
            let bytes = match tokio::task::spawn_blocking(move || std::fs::read(path)).await {
                Ok(Ok(bytes)) => bytes,
                _ => return None,
            };
            let size = bytes.len() as i64;
            write_image(state, message_id, bytes)
                .await
                .map(|name| StoredImage {
                    name,
                    content_type,
                    size,
                    width,
                    height,
                })
        }
        _ => None,
    };
    Some(Prepared {
        site: recent.site,
        title: recent.title,
        description: recent.description,
        image,
        fetched_at: recent.fetched_at,
    })
}

/// Fetches the page and its image. `None` when the page gives no card (D4); an image that
/// fails leaves the card without a thumbnail (D6). Failures are logged by [`failure_line`].
async fn fetch(state: &AppState, message_id: i64, url: &str) -> Option<Prepared> {
    let fetcher = &state.previews.fetcher;
    let page = match fetcher.fetch_page(url).await {
        Ok(page) => page,
        Err(error) => {
            tracing::info!("{}", failure_line(message_id, url, &error));
            return None;
        }
    };
    // D4: no title and no description, no card (`fetch_page` already refuses it).
    if page.meta.title.is_none() && page.meta.description.is_none() {
        return None;
    }
    let image = match page.image_url() {
        None => None,
        Some(image_url) => match fetcher.fetch_image(&image_url).await {
            Ok(image) => {
                let size = image.bytes.len() as i64;
                write_image(state, message_id, image.bytes)
                    .await
                    .map(|name| StoredImage {
                        name,
                        content_type: image.content_type.to_owned(),
                        size,
                        width: i64::from(image.width),
                        height: i64::from(image.height),
                    })
            }
            Err(error) => {
                tracing::info!("{}", failure_line(message_id, image_url.as_str(), &error));
                None
            }
        },
    };
    Some(Prepared {
        site: page.meta.site,
        title: page.meta.title,
        description: page.meta.description,
        image,
        fetched_at: now(),
    })
}

/// Writes `bytes` as `<name>.part` under a new upload name, then renames it into place, like
/// an upload. A fresh file, so its modification time is now. `None` when it fails (logged).
async fn write_image(state: &AppState, message_id: i64, bytes: Vec<u8>) -> Option<String> {
    // `new_name` logs its own failure.
    let name = uploads::new_name().ok()?;
    let dir = state.config.uploads.dir.clone();
    let file = name.clone();
    let written = tokio::task::spawn_blocking(move || write_file(&dir, &file, &bytes))
        .await
        .unwrap_or_else(|e| Err(std::io::Error::other(e)));
    match written {
        Ok(()) => Some(name),
        Err(e) => {
            tracing::warn!("link preview for message {message_id}: writing its image failed: {e}");
            None
        }
    }
}

/// `<dir>/<name>.part`, then renamed to `<dir>/<name>`; the part file is removed on failure.
fn write_file(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    let part = dir.join(format!("{name}.part"));
    let result = std::fs::write(&part, bytes).and_then(|()| std::fs::rename(&part, dir.join(name)));
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

/// Stores the preview and sends its `message_updated`. A result that is not stored (the message
/// is gone, its first link changed, it has a preview already, or the write failed) removes the
/// image file just written.
async fn store(state: &AppState, message_id: i64, url: &str, prepared: Prepared) {
    let image = prepared.image.as_ref().map(|image| image.name.clone());
    match insert(state, message_id, url, &prepared).await {
        // After the commit. No `edited_at`, no count events (D11).
        Ok(Some(message)) => state.hub.send(ServerMessage::MessageUpdated { message }),
        Ok(None) | Err(_) => {
            if let Some(name) = image {
                uploads::remove_files_async(&state.config.uploads.dir, vec![name]).await;
            }
        }
    }
}

/// The store's transaction (D11): only if the message still exists, its current first link is
/// `url`, and it has no preview yet. Returns the message with its preview, or `None` when the
/// result is dropped.
async fn insert(
    state: &AppState,
    message_id: i64,
    url: &str,
    prepared: &Prepared,
) -> Result<Option<Message>, ApiError> {
    let mut tx = state
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(ApiError::internal)?;
    let found: Option<(String, i64, bool)> = sqlx::query_as(
        "SELECT m.body, m.author_id,
                EXISTS(SELECT 1 FROM link_previews lp WHERE lp.message_id = m.id)
         FROM messages m WHERE m.id = ?",
    )
    .bind(message_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    let Some((body, author_id, has_preview)) = found else {
        return Ok(None);
    };
    if has_preview || first_link(&body).as_deref() != Some(url) {
        return Ok(None);
    }
    if let Some(image) = &prepared.image {
        sqlx::query(
            "INSERT INTO uploads
             (name, uploader_id, message_id, purpose, content_type, size, width, height, created_at)
             VALUES (?, ?, ?, 'preview', ?, ?, ?, ?, ?)",
        )
        .bind(&image.name)
        .bind(author_id)
        .bind(message_id)
        .bind(&image.content_type)
        .bind(image.size)
        .bind(image.width)
        .bind(image.height)
        .bind(now())
        .execute(&mut *tx)
        .await
        .map_err(ApiError::internal)?;
    }
    sqlx::query(
        "INSERT INTO link_previews
         (message_id, url, site, title, description, image_name, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(message_id)
    .bind(url)
    .bind(&prepared.site)
    .bind(&prepared.title)
    .bind(&prepared.description)
    .bind(prepared.image.as_ref().map(|image| &image.name))
    .bind(prepared.fetched_at)
    .execute(&mut *tx)
    .await
    .map_err(ApiError::internal)?;
    let message = messages::load(&mut tx, message_id).await?;
    tx.commit().await.map_err(ApiError::internal)?;
    Ok(Some(message))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn failure_log_line_has_host_only() {
        let error = FetchError::Status(404);
        let line = failure_line(42, "https://a.com/p?token=abc#x", &error);
        assert!(line.contains("a.com"), "{line}");
        assert!(line.contains("42"), "{line}");
        assert!(line.contains(error.code()), "{line}");
        assert!(!line.contains("/p"), "{line}");
        assert!(!line.contains("token"), "{line}");
        assert!(!line.contains("abc"), "{line}");
        assert!(!line.contains("#x"), "{line}");
    }

    #[test]
    fn failure_log_line_of_an_unparsable_url() {
        let line = failure_line(7, "not a url /secret", &FetchError::Network);
        assert!(line.contains("host ?"), "{line}");
        assert!(!line.contains("secret"), "{line}");
    }

    #[test]
    fn main_uses_the_public_policy() {
        let main = include_str!("../main.rs");
        assert!(main.contains("FetchPolicy::public()"));
        assert!(main.contains("Limits::SPEC"));
        assert!(!main.contains("local_test"));
    }
}
