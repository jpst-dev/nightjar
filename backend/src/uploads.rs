//! Image uploads: format sniffing by magic bytes, random file names, the streamed
//! upload (`POST /api/uploads`), file serving (`GET /files/{name}`), file removal
//! and the hourly sweep.

use std::fs::File;
use std::io::{Read, Write};
use std::path::PathBuf;

use axum::Json;
use axum::body::{Body, Bytes};
use axum::extract::rejection::PathRejection;
use axum::extract::{Path, Request, State};
use axum::http::{StatusCode, header};
use axum::response::Response;
use futures_util::StreamExt;
use rand::TryRng;
use rand::rngs::SysRng;
use serde::Deserialize;

use crate::api::Upload;
use crate::auth::session::AuthUser;
use crate::error::ApiError;
use crate::extract::ApiQuery;
use crate::now;
use crate::state::AppState;

/// Bytes of a file's start needed to recognise every supported format.
pub const SNIFF_BYTES: usize = 12;

/// Upload bytes are buffered up to this much before each write to disk.
const WRITE_BUFFER: usize = 1024 * 1024;
/// Files are served in reads of this size.
const READ_CHUNK: usize = 64 * 1024;
/// Width and height are clamped to 1..=MAX_DIMENSION (layout only).
const MAX_DIMENSION: i64 = 16384;

fn too_large() -> ApiError {
    ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "upload_too_large")
}

fn unsupported() -> ApiError {
    ApiError::new(StatusCode::UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type")
}

/// Runs blocking `std::fs` work off the async threads.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> std::io::Result<T> + Send + 'static,
) -> std::io::Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .unwrap_or_else(|e| Err(std::io::Error::other(e)))
}

/// Removes `path`; a file already gone is fine, any other failure is logged. True
/// only when this call removed the file.
fn remove_quietly(path: &std::path::Path) -> bool {
    match std::fs::remove_file(path) {
        Ok(()) => true,
        Err(e) => {
            if e.kind() != std::io::ErrorKind::NotFound {
                tracing::warn!("could not remove {}: {e}", path.display());
            }
            false
        }
    }
}

/// The `.part` file of an upload in progress. Once created it is removed unless
/// renamed into place: by `discard` on a refusal, or by `Drop` when the request
/// future is dropped mid-upload (the connection went away).
struct PartFile {
    path: PathBuf,
    created: bool,
}

impl PartFile {
    async fn discard(mut self) {
        if self.created {
            self.created = false;
            let path = self.path.clone();
            let _ = blocking(move || {
                remove_quietly(&path);
                Ok(())
            })
            .await;
        }
    }

    /// The file was renamed to its final name: nothing left to remove.
    fn kept(mut self) {
        self.created = false;
    }
}

impl Drop for PartFile {
    fn drop(&mut self) {
        if self.created {
            let path = std::mem::take(&mut self.path);
            if let Ok(rt) = tokio::runtime::Handle::try_current() {
                rt.spawn_blocking(move || remove_quietly(&path));
            }
        }
    }
}

#[derive(Deserialize, Debug)]
pub struct UploadQuery {
    width: i64,
    height: i64,
}

/// `POST /api/uploads?width=&height=`: the raw image bytes as the body, streamed to
/// `<dir>/<name>.part` (never held whole in memory), then renamed and recorded.
pub async fn create(
    State(state): State<AppState>,
    AuthUser(user): AuthUser,
    ApiQuery(query): ApiQuery<UploadQuery>,
    req: Request,
) -> Result<(StatusCode, Json<Upload>), ApiError> {
    let max_bytes = state.config.uploads.max_bytes;
    let declared = req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|n| n > max_bytes) {
        return Err(too_large());
    }
    let width = query.width.clamp(1, MAX_DIMENSION);
    let height = query.height.clamp(1, MAX_DIMENSION);
    let name = new_name()?;
    let dir = &state.config.uploads.dir;
    let final_path = dir.join(&name);
    let mut part = PartFile {
        path: dir.join(format!("{name}.part")),
        created: false,
    };

    let (content_type, size) = match receive(req.into_body(), &mut part, max_bytes).await {
        Ok(received) => received,
        Err(e) => {
            part.discard().await;
            return Err(e);
        }
    };
    let from = part.path.clone();
    let to = final_path.clone();
    if let Err(e) = blocking(move || std::fs::rename(&from, &to)).await {
        part.discard().await;
        return Err(ApiError::internal(format!("renaming upload {name}: {e}")));
    }
    part.kept();

    let size = size as i64;
    let inserted = sqlx::query(
        "INSERT INTO uploads
         (name, uploader_id, message_id, purpose, content_type, size, width, height, created_at)
         VALUES (?, ?, NULL, 'attachment', ?, ?, ?, ?, ?)",
    )
    .bind(&name)
    .bind(user.id)
    .bind(content_type)
    .bind(size)
    .bind(width)
    .bind(height)
    .bind(now())
    .execute(&state.pool)
    .await;
    if let Err(e) = inserted {
        let _ = blocking(move || {
            remove_quietly(&final_path);
            Ok(())
        })
        .await;
        return Err(ApiError::internal(e));
    }
    Ok((
        StatusCode::CREATED,
        Json(Upload {
            url: format!("/files/{name}"),
            name,
            content_type: content_type.to_string(),
            size,
            width,
            height,
        }),
    ))
}

/// Reads `body` into `part`: sniffs the first `SNIFF_BYTES` (415), creates the part
/// file, writes in `WRITE_BUFFER` batches and counts bytes (413 past `max_bytes`). A
/// body that ends early (client gone) is `400 invalid_body`. The caller removes the
/// part file on any error. Returns the sniffed type and the size.
async fn receive(
    body: Body,
    part: &mut PartFile,
    max_bytes: u64,
) -> Result<(&'static str, u64), ApiError> {
    let mut stream = body.into_data_stream();
    let mut buf: Vec<u8> = Vec::with_capacity(WRITE_BUFFER);
    let mut file: Option<File> = None;
    let mut content_type: Option<&'static str> = None;
    let mut size: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            tracing::debug!("upload body ended early: {e}");
            ApiError::bad_request("invalid_body")
        })?;
        size += chunk.len() as u64;
        if size > max_bytes {
            return Err(too_large());
        }
        // Write out first when this chunk would take the buffer past WRITE_BUFFER
        // (only once the file exists: before that the buffer holds < SNIFF_BYTES).
        if buf.len() + chunk.len() > WRITE_BUFFER
            && !buf.is_empty()
            && let Some(f) = file.take()
        {
            let (f, b) = write_out(f, buf).await?;
            file = Some(f);
            buf = b;
        }
        buf.extend_from_slice(&chunk);
        if content_type.is_none() && buf.len() >= SNIFF_BYTES {
            content_type = Some(sniff(&buf).ok_or_else(unsupported)?);
            let path = part.path.clone();
            file = Some(
                blocking(move || File::create_new(&path))
                    .await
                    .map_err(ApiError::internal)?,
            );
            part.created = true;
        }
    }
    let content_type = content_type.ok_or_else(unsupported)?;
    if let Some(f) = file
        && !buf.is_empty()
    {
        // The file is closed when the write task drops it, before the rename.
        write_out(f, buf).await?;
    }
    Ok((content_type, size))
}

/// Appends `buf` to `file` on a blocking thread; hands both back, `buf` emptied.
async fn write_out(mut file: File, mut buf: Vec<u8>) -> Result<(File, Vec<u8>), ApiError> {
    blocking(move || {
        file.write_all(&buf)?;
        buf.clear();
        Ok((file, buf))
    })
    .await
    .map_err(ApiError::internal)
}

/// `GET /files/{name}`, without login: the stored bytes with the sniffed type and
/// headers that keep the browser from reinterpreting them. Anything but a recorded
/// 32-lowercase-hex name is `404`.
pub async fn serve(
    State(state): State<AppState>,
    name: Result<Path<String>, PathRejection>,
) -> Result<Response, ApiError> {
    // A rejected path (e.g. not UTF-8 once decoded) is a 404 like any other bad name.
    let Ok(Path(name)) = name else {
        return Err(ApiError::not_found());
    };
    if !valid_name(&name) {
        return Err(ApiError::not_found());
    }
    let content_type: String =
        sqlx::query_scalar("SELECT content_type FROM uploads WHERE name = ?")
            .bind(&name)
            .fetch_optional(&state.pool)
            .await
            .map_err(ApiError::internal)?
            .ok_or_else(ApiError::not_found)?;
    let path = state.config.uploads.dir.join(&name);
    let (file, len) = match blocking(move || {
        let file = File::open(&path)?;
        let len = file.metadata()?.len();
        Ok((file, len))
    })
    .await
    {
        Ok(opened) => opened,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            tracing::warn!("upload {name} has a row but no file");
            return Err(ApiError::not_found());
        }
        Err(e) => return Err(ApiError::internal(e)),
    };
    let chunks = futures_util::stream::unfold(Some(file), |file| async move {
        let mut file = file?;
        let read = blocking(move || {
            let mut buf = vec![0u8; READ_CHUNK];
            let n = file.read(&mut buf)?;
            buf.truncate(n);
            Ok((file, buf))
        })
        .await;
        match read {
            Ok((_, buf)) if buf.is_empty() => None,
            Ok((file, buf)) => Some((Ok(Bytes::from(buf)), Some(file))),
            Err(e) => {
                tracing::warn!("reading upload failed mid-stream: {e}");
                Some((Err(e), None))
            }
        }
    });
    Response::builder()
        .header(header::CONTENT_TYPE, content_type)
        .header(header::CONTENT_LENGTH, len)
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_DISPOSITION, "inline")
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'")
        .body(Body::from_stream(chunks))
        .map_err(ApiError::internal)
}

/// Removes the files named `names` from `dir`. Blocking `std::fs`: async code calls
/// [`remove_files_async`]. A file already gone is fine; any other failure, or a name
/// that is not an upload name, is logged. Never fails.
pub fn remove_files(dir: &std::path::Path, names: &[String]) {
    for name in names {
        if valid_name(name) {
            remove_quietly(&dir.join(name));
        } else {
            tracing::warn!("not removing {name:?}: not an upload name");
        }
    }
}

/// [`remove_files`] on a blocking thread. Handlers call it after their commit, once
/// the rows (and with them the files' links) are gone.
pub async fn remove_files_async(dir: &std::path::Path, names: Vec<String>) {
    if names.is_empty() {
        return;
    }
    let dir = dir.to_path_buf();
    let _ = blocking(move || {
        remove_files(&dir, &names);
        Ok(())
    })
    .await;
}

/// What one sweep removed.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct SweepStats {
    /// Uploads never attached to a message within `SWEEP_AGE_SECS`, rows and files.
    pub unattached: usize,
    /// Files without a row, older than `SWEEP_AGE_SECS`.
    pub orphans: usize,
    /// `.part` files older than `SWEEP_AGE_SECS`, left by a backend that died mid-upload.
    pub parts: usize,
}

/// The sweep removes what has been unattached, unrecorded or unfinished for longer
/// than this. The age also protects an upload in progress, and the gap between the
/// rename and the insert.
const SWEEP_AGE_SECS: i64 = 3600;
/// The sweep runs at startup and then this often.
const SWEEP_INTERVAL: std::time::Duration = std::time::Duration::from_secs(3600);

/// Removes, as of `now` (unix seconds):
/// - attachment uploads never attached to a message, created more than an hour ago,
///   with their files;
/// - files in `dir` without a row, modified more than an hour ago;
/// - `<name>.part` files modified more than an hour ago.
///
/// Only entries named like an upload (32 lowercase hex, optionally `.part`) are ever
/// touched: anything else in `dir` is left alone, whatever its age.
pub async fn sweep(
    pool: &sqlx::SqlitePool,
    dir: &std::path::Path,
    now: i64,
) -> anyhow::Result<SweepStats> {
    use anyhow::Context;

    let cutoff = now - SWEEP_AGE_SECS;
    // One statement: a send that is attaching one of these holds the write lock
    // (`BEGIN IMMEDIATE`), so it either attaches first or finds the name gone.
    let unattached: Vec<String> = sqlx::query_scalar(
        "DELETE FROM uploads
         WHERE message_id IS NULL AND purpose = 'attachment' AND created_at < ?
         RETURNING name",
    )
    .bind(cutoff)
    .fetch_all(pool)
    .await
    .context("removing unattached uploads")?;
    let mut stats = SweepStats {
        unattached: unattached.len(),
        ..SweepStats::default()
    };
    remove_files_async(dir, unattached).await;

    // The listing comes before the rows are read: a file renamed in after it is not
    // seen, and one listed here whose row is inserted later is younger than the cutoff.
    let list_dir = dir.to_path_buf();
    let old = blocking(move || old_entries(&list_dir, cutoff))
        .await
        .with_context(|| format!("listing {}", dir.display()))?;
    if old.is_empty() {
        return Ok(stats);
    }
    let recorded: std::collections::HashSet<String> =
        sqlx::query_scalar("SELECT name FROM uploads")
            .fetch_all(pool)
            .await
            .context("listing upload names")?
            .into_iter()
            .collect();
    let doomed: Vec<String> = old
        .into_iter()
        .filter(|name| name.ends_with(".part") || !recorded.contains(name))
        .collect();
    let remove_dir = dir.to_path_buf();
    let (orphans, parts) = blocking(move || {
        let (mut orphans, mut parts) = (0, 0);
        for name in &doomed {
            if remove_quietly(&remove_dir.join(name)) {
                if name.ends_with(".part") {
                    parts += 1;
                } else {
                    orphans += 1;
                }
            }
        }
        Ok((orphans, parts))
    })
    .await
    .context("removing old files")?;
    stats.orphans = orphans;
    stats.parts = parts;
    Ok(stats)
}

/// Names of the regular files in `dir` named like an upload or its `.part` file and
/// modified before `cutoff` (unix seconds). An entry whose metadata cannot be read is
/// logged and skipped.
fn old_entries(dir: &std::path::Path, cutoff: i64) -> std::io::Result<Vec<String>> {
    let mut old = Vec::new();
    for entry in std::fs::read_dir(dir)? {
        let entry = match entry {
            Ok(entry) => entry,
            Err(e) => {
                tracing::warn!("sweep: reading an entry of {}: {e}", dir.display());
                continue;
            }
        };
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        if !(valid_name(&name) || name.strip_suffix(".part").is_some_and(valid_name)) {
            continue;
        }
        let modified = entry.metadata().and_then(|m| {
            if m.is_file() {
                m.modified().map(Some)
            } else {
                Ok(None)
            }
        });
        match modified {
            Ok(Some(time)) => {
                let secs = time
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_secs() as i64)
                    .unwrap_or(0);
                if secs < cutoff {
                    old.push(name);
                }
            }
            Ok(None) => {}
            Err(e) => tracing::warn!("sweep: reading the metadata of {name}: {e}"),
        }
    }
    Ok(old)
}

/// Runs [`sweep`] at startup and every `SWEEP_INTERVAL`.
pub fn spawn_sweeper(state: AppState) {
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(SWEEP_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            // The first tick is immediate: that is the startup run.
            ticker.tick().await;
            match sweep(&state.pool, &state.config.uploads.dir, now()).await {
                Ok(stats) if stats != SweepStats::default() => tracing::info!(
                    "upload sweep removed {} unattached uploads, {} files without a row, \
                     {} part files",
                    stats.unattached,
                    stats.orphans,
                    stats.parts
                ),
                Ok(_) => {}
                Err(e) => tracing::warn!("upload sweep failed: {e:#}"),
            }
        }
    });
}

/// Content type from the first bytes, or `None` when it is not a supported image.
/// Fewer than `SNIFF_BYTES` bytes is never recognised.
pub fn sniff(head: &[u8]) -> Option<&'static str> {
    if head.len() < SNIFF_BYTES {
        return None;
    }
    if head.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        Some("image/png")
    } else if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if head.starts_with(b"GIF87a") || head.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if &head[0..4] == b"RIFF" && &head[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        None
    }
}

/// A new upload name: 32 lowercase hex characters (128 random bits from the OS RNG).
pub fn new_name() -> Result<String, ApiError> {
    let mut bytes = [0u8; 16];
    SysRng
        .try_fill_bytes(&mut bytes)
        .map_err(ApiError::internal)?;
    Ok(hex::encode(bytes))
}

/// True only for exactly 32 lowercase hex characters.
pub fn valid_name(s: &str) -> bool {
    s.len() == 32 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn padded(sig: &[u8]) -> Vec<u8> {
        let mut v = sig.to_vec();
        v.resize(SNIFF_BYTES.max(sig.len()), 0);
        v
    }

    #[test]
    fn sniffs_the_four_types() {
        assert_eq!(
            sniff(&padded(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])),
            Some("image/png")
        );
        assert_eq!(sniff(&padded(&[0xFF, 0xD8, 0xFF])), Some("image/jpeg"));
        assert_eq!(sniff(&padded(b"GIF87a")), Some("image/gif"));
        assert_eq!(sniff(&padded(b"GIF89a")), Some("image/gif"));
        let mut webp = b"RIFF".to_vec();
        webp.extend_from_slice(&[1, 2, 3, 4]);
        webp.extend_from_slice(b"WEBP");
        assert_eq!(sniff(&webp), Some("image/webp"));
    }

    #[test]
    fn refuses_other_bytes() {
        assert_eq!(sniff(&padded(b"%PDF-1.7")), None);
        assert_eq!(sniff(&padded(b"<svg")), None);
        assert_eq!(sniff(&padded(b"BM")), None);
        let mut wav = b"RIFF".to_vec();
        wav.extend_from_slice(&[1, 2, 3, 4]);
        wav.extend_from_slice(b"WAVE");
        assert_eq!(sniff(&wav), None);
        let png = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0];
        assert_eq!(png.len(), 11);
        assert_eq!(sniff(&png), None);
        assert_eq!(sniff(&[]), None);
    }

    #[test]
    fn names_are_32_lowercase_hex() {
        let a = new_name().unwrap();
        let b = new_name().unwrap();
        assert_ne!(a, b);
        for n in [&a, &b] {
            assert_eq!(n.len(), 32);
            assert!(valid_name(n), "{n}");
        }
    }

    #[test]
    fn valid_name_accepts_only_32_lowercase_hex() {
        let ok = "0123456789abcdef0123456789abcdef";
        assert!(valid_name(ok));
        assert!(!valid_name(&ok.to_uppercase()));
        assert!(!valid_name(&ok[..31]));
        assert!(!valid_name(&format!("{ok}0")));
        assert!(!valid_name(".."));
        assert!(!valid_name("a.png"));
        assert!(!valid_name(&format!("{}.part", &ok[..27])));
        assert!(!valid_name(&format!("{ok}.part")));
        assert!(!valid_name(""));
    }
}
