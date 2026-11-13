//! Profile images (avatars, and later the server icon): a PNG, JPEG or WebP of exactly
//! 256 x 256 and at most 256 KiB, stored in the uploads folder under a random name and
//! recorded in `profile_images`. The app crops and scales; the server only checks.

use axum::extract::Request;
use axum::http::header;
use sqlx::SqliteConnection;

use crate::error::ApiError;
use crate::now;
use crate::state::AppState;
use crate::uploads::{PartFile, Received, blocking, new_name, receive, too_large, unsupported};

/// Width and height of every profile image.
pub const PROFILE_IMAGE_SIDE: u32 = 256;
/// The most bytes a profile image may have.
pub const PROFILE_IMAGE_MAX_BYTES: u64 = 262_144;

/// A profile image that is on disk and recorded.
#[derive(Debug)]
pub struct StoredImage {
    pub name: String,
}

/// Streams the request body to the uploads folder and records it in `profile_images`, same
/// order and cleanup as `uploads::create`. 413 over the size limit (also from `Content-Length`,
/// before reading), 415 for a GIF or anything unreadable, `400 invalid_image_size` unless it is
/// exactly 256 x 256. Nothing is left behind on an error.
pub async fn store(
    state: &AppState,
    uploader_id: i64,
    req: Request,
) -> Result<StoredImage, ApiError> {
    let declared = req
        .headers()
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<u64>().ok());
    if declared.is_some_and(|n| n > PROFILE_IMAGE_MAX_BYTES) {
        return Err(too_large());
    }
    let name = new_name()?;
    let dir = &state.config.uploads.dir;
    let final_path = dir.join(&name);
    let mut part = PartFile {
        path: dir.join(format!("{name}.part")),
        created: false,
    };

    let received = match receive(req.into_body(), &mut part, PROFILE_IMAGE_MAX_BYTES).await {
        Ok(received) => received,
        Err(e) => {
            part.discard().await;
            return Err(e);
        }
    };
    if let Err(e) = check(&received) {
        part.discard().await;
        return Err(e);
    }
    let from = part.path.clone();
    let to = final_path.clone();
    if let Err(e) = blocking(move || std::fs::rename(&from, &to)).await {
        part.discard().await;
        return Err(ApiError::internal(format!(
            "renaming profile image {name}: {e}"
        )));
    }
    part.kept();

    let inserted = sqlx::query(
        "INSERT INTO profile_images
         (name, uploader_id, content_type, size, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&name)
    .bind(uploader_id)
    .bind(received.content_type)
    .bind(received.size as i64)
    .bind(i64::from(received.width))
    .bind(i64::from(received.height))
    .bind(now())
    .execute(&state.pool)
    .await;
    if let Err(e) = inserted {
        let _ = blocking(move || {
            crate::uploads::remove_quietly(&final_path);
            Ok(())
        })
        .await;
        return Err(ApiError::internal(e));
    }
    Ok(StoredImage { name })
}

/// What a profile image must be on top of what every upload must be.
fn check(received: &Received) -> Result<(), ApiError> {
    if received.content_type == "image/gif" {
        return Err(unsupported());
    }
    if received.width != PROFILE_IMAGE_SIDE || received.height != PROFILE_IMAGE_SIDE {
        return Err(ApiError::bad_request("invalid_image_size"));
    }
    Ok(())
}

/// Deletes the row of `name` inside the caller's transaction. Clear the reference to it
/// (`users.avatar`, ...) first or in the same transaction; the file goes with
/// [`remove_file_later`] once the transaction has committed.
pub async fn drop_image(conn: &mut SqliteConnection, name: &str) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM profile_images WHERE name = ?")
        .bind(name)
        .execute(conn)
        .await?;
    Ok(())
}

/// Removes the file of a dropped image; call it after the transaction committed. A single
/// unlink, a file already gone is fine and any other failure is logged.
pub fn remove_file_later(dir: &std::path::Path, name: &str) {
    crate::uploads::remove_files(dir, &[name.to_string()]);
}
