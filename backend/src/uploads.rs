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

pub(crate) fn too_large() -> ApiError {
    ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "upload_too_large")
}

pub(crate) fn unsupported() -> ApiError {
    ApiError::new(StatusCode::UNSUPPORTED_MEDIA_TYPE, "unsupported_media_type")
}

fn image_too_large() -> ApiError {
    ApiError::new(StatusCode::PAYLOAD_TOO_LARGE, "image_too_large")
}

/// Decides on the dimensions in `head`: `Ok(Some((width, height)))` when found and within
/// `MAX_PIXELS` (413 over it), `Ok(None)` when more bytes are needed, 415 when they cannot
/// be read.
fn check_dimensions(head: &[u8], content_type: &str) -> Result<Option<(u32, u32)>, ApiError> {
    match image_dimensions(head, content_type) {
        Dimensions::Found(w, h) if too_many_pixels(w, h) => Err(image_too_large()),
        Dimensions::Found(w, h) => Ok(Some((w, h))),
        Dimensions::NeedMore if head.len() < HEADER_LIMIT => Ok(None),
        Dimensions::NeedMore | Dimensions::Invalid => Err(unsupported()),
    }
}

/// Runs blocking `std::fs` work off the async threads.
pub(crate) async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> std::io::Result<T> + Send + 'static,
) -> std::io::Result<T> {
    tokio::task::spawn_blocking(f)
        .await
        .unwrap_or_else(|e| Err(std::io::Error::other(e)))
}

/// Removes `path`; a file already gone is fine, any other failure is logged. True
/// only when this call removed the file.
pub(crate) fn remove_quietly(path: &std::path::Path) -> bool {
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
pub(crate) struct PartFile {
    pub(crate) path: PathBuf,
    pub(crate) created: bool,
}

impl PartFile {
    pub(crate) async fn discard(mut self) {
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
    pub(crate) fn kept(mut self) {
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

    let Received {
        content_type, size, ..
    } = match receive(req.into_body(), &mut part, max_bytes).await {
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

/// What [`receive`] learned about a body it wrote to disk.
pub(crate) struct Received {
    pub content_type: &'static str,
    pub size: u64,
    pub width: u32,
    pub height: u32,
}

/// Reads `body` into `part`: sniffs the first `SNIFF_BYTES` (415), creates the part
/// file, writes in `WRITE_BUFFER` batches and counts bytes (413 past `max_bytes`).
/// The dimensions are read from a copy of the first bytes: over `MAX_PIXELS` is
/// `413 image_too_large`; none within `HEADER_LIMIT`, or the body ending first, is 415.
/// A body that ends early (client gone) is `400 invalid_body`. The caller removes the
/// part file on any error. Returns the sniffed type, the size and the dimensions.
pub(crate) async fn receive(
    body: Body,
    part: &mut PartFile,
    max_bytes: u64,
) -> Result<Received, ApiError> {
    let mut stream = body.into_data_stream();
    let mut buf: Vec<u8> = Vec::with_capacity(WRITE_BUFFER);
    let mut file: Option<File> = None;
    let mut content_type: Option<&'static str> = None;
    let mut size: u64 = 0;
    // The file's first bytes, at most HEADER_LIMIT, until the dimensions are decided
    // (`buf` is written out in batches); `None` once they are. The copy is parsed
    // again only once it has doubled (or is full): a body in tiny chunks costs a few
    // parses, not one per chunk.
    let mut head: Option<Vec<u8>> = Some(Vec::new());
    let mut dims: Option<(u32, u32)> = None;
    let mut parse_at = SNIFF_BYTES;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            tracing::debug!("upload body ended early: {e}");
            ApiError::bad_request("invalid_body")
        })?;
        size += chunk.len() as u64;
        if size > max_bytes {
            return Err(too_large());
        }
        if let Some(h) = head.as_mut() {
            append_capped(h, &chunk);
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
        if let (Some(ct), Some(h)) = (content_type, &head) {
            let len = h.len();
            if len >= parse_at || len == HEADER_LIMIT {
                if let Some(found) = check_dimensions(h, ct)? {
                    dims = Some(found);
                    head = None;
                } else {
                    parse_at = len * 2;
                }
            }
        }
    }
    let content_type = content_type.ok_or_else(unsupported)?;
    if let Some(h) = &head {
        // The body ended before the dimensions were decided: they must be in what we have.
        dims = Some(check_dimensions(h, content_type)?.ok_or_else(unsupported)?);
    }
    let (width, height) = dims.ok_or_else(unsupported)?;
    if let Some(f) = file
        && !buf.is_empty()
    {
        // The file is closed when the write task drops it, before the rename.
        write_out(f, buf).await?;
    }
    Ok(Received {
        content_type,
        size,
        width,
        height,
    })
}

/// Appends to the header copy `head` the part of `chunk` that fits under `HEADER_LIMIT`.
/// The allocation grows by doubling, capped at `HEADER_LIMIT` (a plain extend could
/// reach about twice that).
fn append_capped(head: &mut Vec<u8>, chunk: &[u8]) {
    let take = chunk.len().min(HEADER_LIMIT - head.len());
    if head.capacity() - head.len() < take {
        let want = (head.capacity() * 2)
            .max(head.len() + take)
            .min(HEADER_LIMIT);
        head.reserve_exact(want - head.len());
    }
    head.extend_from_slice(&chunk[..take]);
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
    // Chat uploads and profile images share the folder and the URL space.
    let content_type: String = sqlx::query_scalar(
        "SELECT content_type FROM uploads WHERE name = ?1
         UNION ALL
         SELECT content_type FROM profile_images WHERE name = ?1",
    )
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
    /// Profile images older than `SWEEP_AGE_SECS` that no avatar and no server icon points at
    /// (a request dropped between storing the image and committing the swap), rows and files.
    pub unreferenced: usize,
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

    // Same reasoning: a swap that is pointing at one of these holds the write lock, so it
    // either commits first (the image is referenced) or finds the row gone and fails.
    let unreferenced: Vec<String> = sqlx::query_scalar(
        "DELETE FROM profile_images
         WHERE created_at < ?
           AND name NOT IN (SELECT avatar FROM users WHERE avatar IS NOT NULL)
           AND name NOT IN (SELECT icon FROM server_settings WHERE icon IS NOT NULL)
         RETURNING name",
    )
    .bind(cutoff)
    .fetch_all(pool)
    .await
    .context("removing unreferenced profile images")?;
    stats.unreferenced = unreferenced.len();
    remove_files_async(dir, unreferenced).await;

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
        sqlx::query_scalar("SELECT name FROM uploads UNION SELECT name FROM profile_images")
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

/// Images of more than this many pixels (width × height, read from the header) are
/// refused: decoding one takes gigabytes in the app.
pub const MAX_PIXELS: u64 = 50_000_000;
/// The dimensions must be found within this many bytes from the file's start.
pub const HEADER_LIMIT: usize = 1024 * 1024;

/// What a file's first bytes say about its dimensions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dimensions {
    /// Width and height, both > 0.
    Found(u32, u32),
    /// The bytes so far end before the dimensions (and before `HEADER_LIMIT`).
    NeedMore,
    /// Malformed, a width or height of 0, or no dimensions within `HEADER_LIMIT`.
    Invalid,
}

/// True when `width × height` is over `MAX_PIXELS`.
pub fn too_many_pixels(width: u32, height: u32) -> bool {
    u64::from(width) * u64::from(height) > MAX_PIXELS
}

/// The dimensions in `head`, the first bytes of a file of the sniffed `content_type`,
/// read without decoding. Same rules as `parseImageSize` in `app/src/chat/image-file.ts`.
pub fn image_dimensions(head: &[u8], content_type: &str) -> Dimensions {
    let size = match content_type {
        "image/png" => png_size(head),
        "image/gif" => gif_size(head),
        "image/webp" => webp_size(head),
        "image/jpeg" => jpeg_size(head),
        _ => Err(Dimensions::Invalid),
    };
    match size {
        Ok((w, h)) if w > 0 && h > 0 => Dimensions::Found(w, h),
        Ok(_) => Dimensions::Invalid,
        Err(d) => d,
    }
}

/// Bytes `..end` are there: `Invalid` when they would pass `HEADER_LIMIT`, `NeedMore`
/// when they pass the end of `head` so far.
fn have(head: &[u8], end: usize) -> Result<(), Dimensions> {
    if end > HEADER_LIMIT {
        Err(Dimensions::Invalid)
    } else if end > head.len() {
        Err(Dimensions::NeedMore)
    } else {
        Ok(())
    }
}

fn u16_le(b: &[u8], at: usize) -> u32 {
    u32::from(u16::from_le_bytes([b[at], b[at + 1]]))
}

fn u16_be(b: &[u8], at: usize) -> u32 {
    u32::from(u16::from_be_bytes([b[at], b[at + 1]]))
}

fn u24_le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], 0])
}

fn u32_le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn u32_be(b: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

type Size = Result<(u32, u32), Dimensions>;

/// The IHDR chunk, which must come first.
fn png_size(b: &[u8]) -> Size {
    have(b, 24)?;
    if &b[12..16] != b"IHDR" {
        return Err(Dimensions::Invalid);
    }
    Ok((u32_be(b, 16), u32_be(b, 20)))
}

/// The logical screen, grown to the first frame (as Chromium does).
fn gif_size(b: &[u8]) -> Size {
    have(b, 13)?;
    let (screen_w, screen_h) = (u16_le(b, 6), u16_le(b, 8));
    let mut pos = 13;
    if b[10] & 0x80 != 0 {
        pos += 3 << ((b[10] & 7) + 1);
    }
    loop {
        have(b, pos + 1)?;
        match b[pos] {
            0x2C => {
                have(b, pos + 9)?;
                let (left, top) = (u16_le(b, pos + 1), u16_le(b, pos + 3));
                let (w, h) = (u16_le(b, pos + 5), u16_le(b, pos + 7));
                return Ok((screen_w.max(left + w), screen_h.max(top + h)));
            }
            0x21 => {
                // Label, then sub-blocks up to an empty one.
                pos += 2;
                loop {
                    have(b, pos + 1)?;
                    let n = usize::from(b[pos]);
                    pos += 1 + n;
                    if n == 0 {
                        break;
                    }
                }
            }
            _ => return Err(Dimensions::Invalid),
        }
    }
}

/// The first chunk: `VP8 ` (lossy), `VP8L` (lossless) or `VP8X` (extended canvas).
fn webp_size(b: &[u8]) -> Size {
    have(b, 16)?;
    match &b[12..16] {
        b"VP8 " => {
            have(b, 30)?;
            if b[23..26] != [0x9D, 0x01, 0x2A] {
                return Err(Dimensions::Invalid);
            }
            Ok((u16_le(b, 26) & 0x3FFF, u16_le(b, 28) & 0x3FFF))
        }
        b"VP8L" => {
            have(b, 25)?;
            if b[20] != 0x2F {
                return Err(Dimensions::Invalid);
            }
            let bits = u32_le(b, 21);
            Ok(((bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1))
        }
        b"VP8X" => {
            have(b, 30)?;
            Ok((u24_le(b, 24) + 1, u24_le(b, 27) + 1))
        }
        _ => Err(Dimensions::Invalid),
    }
}

/// The first SOF segment, following each segment's length from after the SOI.
fn jpeg_size(b: &[u8]) -> Size {
    let mut pos = 2;
    loop {
        have(b, pos + 1)?;
        if b[pos] != 0xFF {
            return Err(Dimensions::Invalid);
        }
        // Any number of fill bytes before the marker byte.
        loop {
            pos += 1;
            have(b, pos + 1)?;
            if b[pos] != 0xFF {
                break;
            }
        }
        let marker = b[pos];
        pos += 1;
        match marker {
            0x01 | 0xD0..=0xD8 => {}
            0xD9 | 0xDA => return Err(Dimensions::Invalid),
            0xC0..=0xCF if !matches!(marker, 0xC4 | 0xC8 | 0xCC) => {
                // Length, precision, height, width.
                have(b, pos + 7)?;
                return Ok((u16_be(b, pos + 5), u16_be(b, pos + 3)));
            }
            _ => {
                have(b, pos + 2)?;
                let len = u16_be(b, pos) as usize;
                if len < 2 {
                    return Err(Dimensions::Invalid);
                }
                pos += len;
            }
        }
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

    // ---- Dimensions from the header ----

    use Dimensions::{Found, Invalid, NeedMore};

    fn png_head(w: u32, h: u32) -> Vec<u8> {
        let mut v = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13];
        v.extend_from_slice(b"IHDR");
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&[8, 6, 0, 0, 0]);
        v
    }

    /// A GIF with a 24-byte global colour table, a graphic control extension and a
    /// two-sub-block comment before its first image descriptor.
    fn gif_head(screen: (u16, u16), frame: (u16, u16, u16, u16)) -> Vec<u8> {
        let mut v = b"GIF89a".to_vec();
        v.extend_from_slice(&screen.0.to_le_bytes());
        v.extend_from_slice(&screen.1.to_le_bytes());
        v.extend_from_slice(&[0x80 | 2, 0, 0]);
        v.extend_from_slice(&[7; 24]);
        v.extend_from_slice(&[0x21, 0xF9, 4, 0, 0, 0, 0, 0]);
        v.extend_from_slice(&[0x21, 0xFE, 3, b'a', b'b', b'c', 1, b'd', 0]);
        v.push(0x2C);
        for n in [frame.0, frame.1, frame.2, frame.3] {
            v.extend_from_slice(&n.to_le_bytes());
        }
        v.extend_from_slice(&[0, 2, 2, 0x44, 0x01, 0, 0x3B]);
        v
    }

    fn webp_head(fourcc: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut v = b"RIFF".to_vec();
        v.extend_from_slice(&100u32.to_le_bytes());
        v.extend_from_slice(b"WEBP");
        v.extend_from_slice(fourcc);
        v.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        v.extend_from_slice(payload);
        v
    }

    /// A marker segment: `FF marker`, then the length (payload + 2) and the payload.
    fn segment(marker: u8, payload_len: usize) -> Vec<u8> {
        let mut v = vec![0xFF, marker];
        v.extend_from_slice(&((payload_len + 2) as u16).to_be_bytes());
        v.extend((0..payload_len).map(|i| (i % 251) as u8));
        v
    }

    fn sof(marker: u8, w: u16, h: u16) -> Vec<u8> {
        let mut v = vec![0xFF, marker, 0, 11, 8];
        v.extend_from_slice(&h.to_be_bytes());
        v.extend_from_slice(&w.to_be_bytes());
        v.extend_from_slice(&[1, 1, 0x11, 0]);
        v
    }

    /// SOI, `parts` in a row, then the start of the entropy-coded data.
    fn jpeg(parts: &[Vec<u8>]) -> Vec<u8> {
        let mut v = vec![0xFF, 0xD8];
        for p in parts {
            v.extend_from_slice(p);
        }
        v.extend_from_slice(&[0xFF, 0xDA, 0, 2, 1, 2, 3, 0xFF, 0xD9]);
        v
    }

    #[test]
    fn pixel_limit_is_50_megapixels() {
        assert!(!too_many_pixels(7071, 7071));
        assert!(too_many_pixels(7072, 7072));
        assert!(!too_many_pixels(50_000_000, 1));
        assert!(too_many_pixels(50_000_001, 1));
        assert!(too_many_pixels(u32::MAX, u32::MAX));
    }

    #[test]
    fn png_dimensions_from_ihdr() {
        assert_eq!(
            image_dimensions(&png_head(7071, 7071), "image/png"),
            Found(7071, 7071)
        );
        assert_eq!(
            image_dimensions(&png_head(7072, 7072), "image/png"),
            Found(7072, 7072)
        );
        assert!(too_many_pixels(7072, 7072));
        let mut no_ihdr = png_head(10, 10);
        no_ihdr[12..16].copy_from_slice(b"IDAT");
        assert_eq!(image_dimensions(&no_ihdr, "image/png"), Invalid);
        assert_eq!(image_dimensions(&png_head(0, 10), "image/png"), Invalid);
        assert_eq!(
            image_dimensions(&png_head(10, 10)[..23], "image/png"),
            NeedMore
        );
    }

    #[test]
    fn gif_dimensions_grow_to_the_first_frame() {
        assert_eq!(
            image_dimensions(&gif_head((300, 200), (5, 5, 20, 20)), "image/gif"),
            Found(300, 200)
        );
        assert_eq!(
            image_dimensions(&gif_head((10, 10), (0, 0, 8000, 8000)), "image/gif"),
            Found(8000, 8000)
        );
        assert!(too_many_pixels(8000, 8000));
        assert_eq!(
            image_dimensions(&gif_head((100, 100), (90, 0, 20, 30)), "image/gif"),
            Found(110, 100)
        );
        // Cut anywhere before the end of the first descriptor: more is needed.
        let full = gif_head((10, 10), (0, 0, 20, 20));
        let descriptor_end = full.len() - 7;
        for cut in [12, 20, 40, 50, descriptor_end - 1] {
            assert_eq!(
                image_dimensions(&full[..cut], "image/gif"),
                NeedMore,
                "{cut}"
            );
        }
        assert_eq!(
            image_dimensions(&full[..descriptor_end], "image/gif"),
            Found(20, 20)
        );
        // A trailer, or any other byte, before the first descriptor.
        let mut trailer = b"GIF89a".to_vec();
        trailer.extend_from_slice(&[10, 0, 10, 0, 0, 0, 0, 0x3B]);
        assert_eq!(image_dimensions(&trailer, "image/gif"), Invalid);
        let mut junk = trailer.clone();
        *junk.last_mut().unwrap() = 0x00;
        assert_eq!(image_dimensions(&junk, "image/gif"), Invalid);
    }

    #[test]
    fn webp_vp8_dimensions() {
        let mut p = vec![0x50, 0x01, 0x00, 0x9D, 0x01, 0x2A];
        // The top two bits are the scale: not part of the size.
        p.extend_from_slice(&(640u16 | 0xC000).to_le_bytes());
        p.extend_from_slice(&(480u16 | 0x4000).to_le_bytes());
        assert_eq!(
            image_dimensions(&webp_head(b"VP8 ", &p), "image/webp"),
            Found(640, 480)
        );
        p[3] = 0x9E;
        assert_eq!(
            image_dimensions(&webp_head(b"VP8 ", &p), "image/webp"),
            Invalid
        );
    }

    #[test]
    fn webp_vp8l_dimensions() {
        let bits: u32 = (1920 - 1) | ((1080 - 1) << 14) | (1 << 28);
        let mut p = vec![0x2F];
        p.extend_from_slice(&bits.to_le_bytes());
        assert_eq!(
            image_dimensions(&webp_head(b"VP8L", &p), "image/webp"),
            Found(1920, 1080)
        );
        p[0] = 0x2E;
        assert_eq!(
            image_dimensions(&webp_head(b"VP8L", &p), "image/webp"),
            Invalid
        );
    }

    #[test]
    fn webp_vp8x_dimensions() {
        let mut p = vec![0x10, 0, 0, 0];
        p.extend_from_slice(&(9999u32 - 1).to_le_bytes()[..3]);
        p.extend_from_slice(&(6000u32 - 1).to_le_bytes()[..3]);
        assert_eq!(
            image_dimensions(&webp_head(b"VP8X", &p), "image/webp"),
            Found(9999, 6000)
        );
        assert!(too_many_pixels(9999, 6000));
        assert_eq!(
            image_dimensions(&webp_head(b"ALPH", &p), "image/webp"),
            Invalid
        );
        assert_eq!(
            image_dimensions(&webp_head(b"VP8X", &p)[..29], "image/webp"),
            NeedMore
        );
    }

    #[test]
    fn jpeg_baseline_dimensions() {
        let j = jpeg(&[segment(0xE0, 14), sof(0xC0, 640, 480)]);
        assert_eq!(image_dimensions(&j, "image/jpeg"), Found(640, 480));
    }

    #[test]
    fn jpeg_progressive_dimensions() {
        let j = jpeg(&[
            segment(0xE1, 2000),
            segment(0xDB, 65),
            sof(0xC2, 4000, 3000),
        ]);
        assert_eq!(image_dimensions(&j, "image/jpeg"), Found(4000, 3000));
    }

    #[test]
    fn jpeg_every_sof_variant_and_not_dht_jpg_dac() {
        for marker in 0xC0..=0xCF_u8 {
            if matches!(marker, 0xC4 | 0xC8 | 0xCC) {
                // Skipped as a plain segment: the SOF0 after it gives the size.
                let j = jpeg(&[segment(marker, 20), sof(0xC0, 1, 2)]);
                assert_eq!(
                    image_dimensions(&j, "image/jpeg"),
                    Found(1, 2),
                    "{marker:#x} is not a SOF"
                );
            } else {
                let j = jpeg(&[sof(marker, 300, 200), sof(0xC0, 1, 2)]);
                assert_eq!(
                    image_dimensions(&j, "image/jpeg"),
                    Found(300, 200),
                    "{marker:#x}"
                );
            }
        }
    }

    #[test]
    fn jpeg_after_300_kb_of_metadata_and_fill_bytes() {
        let mut parts: Vec<Vec<u8>> = (0..5)
            .map(|i| segment(if i % 2 == 0 { 0xE1 } else { 0xE2 }, 60_000))
            .collect();
        parts.push(segment(0xE1, 65_533)); // the largest a segment can be
        parts.push(vec![0xFF, 0xFF, 0xFF]); // fill bytes before the SOF0's FF C0
        parts.push(sof(0xC0, 7071, 7071)[1..].to_vec());
        let j = jpeg(&parts);
        assert!(j.len() > 300_000);
        assert_eq!(image_dimensions(&j, "image/jpeg"), Found(7071, 7071));
        // Standalone markers (TEM, RST, SOI) are stepped over.
        let j = jpeg(&[
            vec![0xFF, 0x01, 0xFF, 0xD0, 0xFF, 0xD7, 0xFF, 0xD8],
            sof(0xC0, 5, 6),
        ]);
        assert_eq!(image_dimensions(&j, "image/jpeg"), Found(5, 6));
    }

    #[test]
    fn jpeg_sof_past_the_header_limit_is_invalid() {
        let mut parts: Vec<Vec<u8>> = (0..17).map(|_| segment(0xE1, 65_000)).collect();
        parts.push(sof(0xC0, 10, 10));
        let j = jpeg(&parts);
        assert!(j.len() > HEADER_LIMIT);
        assert_eq!(image_dimensions(&j, "image/jpeg"), Invalid);
        // Only the first HEADER_LIMIT bytes so far: no more can help either.
        assert_eq!(image_dimensions(&j[..HEADER_LIMIT], "image/jpeg"), Invalid);
    }

    #[test]
    fn jpeg_truncated_needs_more() {
        let j = jpeg(&[segment(0xE1, 5000), sof(0xC0, 640, 480)]);
        // The SOF0 starts at 5006; its width ends at 5015.
        for cut in [2, 3, 4, 5, 3000, 5006, 5007, 5010, 5014] {
            assert_eq!(image_dimensions(&j[..cut], "image/jpeg"), NeedMore, "{cut}");
        }
        assert_eq!(image_dimensions(&j[..5015], "image/jpeg"), Found(640, 480));
    }

    #[test]
    fn jpeg_malformed_is_invalid() {
        // SOS or EOI before any SOF.
        let sos = jpeg(&[segment(0xE0, 14)]);
        assert_eq!(image_dimensions(&sos, "image/jpeg"), Invalid);
        let eoi = jpeg(&[vec![0xFF, 0xD9], sof(0xC0, 1, 1)]);
        assert_eq!(image_dimensions(&eoi, "image/jpeg"), Invalid);
        // A width or height of 0.
        let zero = jpeg(&[sof(0xC0, 0, 480)]);
        assert_eq!(image_dimensions(&zero, "image/jpeg"), Invalid);
        let zero = jpeg(&[sof(0xC2, 640, 0)]);
        assert_eq!(image_dimensions(&zero, "image/jpeg"), Invalid);
        // A length under 2.
        let short = jpeg(&[vec![0xFF, 0xE1, 0, 1], sof(0xC0, 1, 1)]);
        assert_eq!(image_dimensions(&short, "image/jpeg"), Invalid);
        // Not a marker where one should start.
        let stray = jpeg(&[segment(0xE0, 14), vec![0x00], sof(0xC0, 1, 1)]);
        assert_eq!(image_dimensions(&stray, "image/jpeg"), Invalid);
    }

    #[test]
    fn header_copy_never_holds_or_allocates_past_the_limit() {
        let body: Vec<u8> = (0..HEADER_LIMIT + 5000).map(|i| (i % 251) as u8).collect();
        // A first chunk just under a power of two (doubling would overshoot to ~2 MiB),
        // the test helper's 300 bytes, 8 KiB, and one chunk larger than the limit.
        for first in [262_143, 300, 8192, HEADER_LIMIT + 10] {
            let mut head = Vec::new();
            append_capped(&mut head, &body[..first]);
            for chunk in body[first..].chunks(300) {
                append_capped(&mut head, chunk);
                assert!(
                    head.capacity() <= HEADER_LIMIT,
                    "{first}: {}",
                    head.capacity()
                );
            }
            assert!(
                head.capacity() <= HEADER_LIMIT,
                "{first}: {}",
                head.capacity()
            );
            assert!(
                head[..] == body[..HEADER_LIMIT],
                "{first}: wrong bytes kept"
            );
        }
    }

    #[test]
    fn jpeg_sof_read_ending_exactly_at_the_header_limit() {
        // SOI, 15 full APP1 segments and one of 65510 bytes: the SOF0 marker starts at
        // byte 1048567, so its width (the last byte read) ends exactly at 1048576.
        let jpeg_with_last = |last_payload: usize| {
            let mut parts: Vec<Vec<u8>> = (0..15).map(|_| segment(0xE1, 65_533)).collect();
            parts.push(segment(0xE2, last_payload));
            parts.push(sof(0xC0, 640, 480));
            jpeg(&parts)
        };
        let at_limit = jpeg_with_last(65_506);
        assert_eq!(&at_limit[HEADER_LIMIT - 9..HEADER_LIMIT - 7], &[0xFF, 0xC0]);
        assert_eq!(image_dimensions(&at_limit, "image/jpeg"), Found(640, 480));
        assert_eq!(
            image_dimensions(&at_limit[..HEADER_LIMIT], "image/jpeg"),
            Found(640, 480)
        );
        // One more payload byte: the width ends at 1048577, past the limit.
        let past = jpeg_with_last(65_507);
        assert_eq!(&past[HEADER_LIMIT - 8..HEADER_LIMIT - 6], &[0xFF, 0xC0]);
        assert_eq!(image_dimensions(&past, "image/jpeg"), Invalid);
        assert_eq!(
            image_dimensions(&past[..HEADER_LIMIT], "image/jpeg"),
            Invalid
        );
    }

    #[test]
    fn unknown_type_has_no_dimensions() {
        assert_eq!(image_dimensions(&png_head(1, 1), "image/bmp"), Invalid);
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
