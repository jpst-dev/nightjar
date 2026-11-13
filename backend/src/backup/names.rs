//! Pure naming helpers: UTC stamps, backup file names, the folder marker and
//! the "is a backup due" check.

use std::path::Path;

use anyhow::bail;
use sha2::{Digest, Sha256};

const MARKER_PREFIX: &str = "nightjar-backup-";
const MARKER_SUFFIX: &str = ".marker";

/// Days since 1970-01-01 for a proleptic Gregorian date (Howard Hinnant).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Inverse of `days_from_civil`: (year, month, day).
fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// `YYYYMMDDTHHMMSSZ` (UTC) for Unix seconds.
pub fn format_stamp(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}{m:02}{d:02}T{:02}{:02}{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

/// Inverse of `format_stamp`; only the exact 16-char form with a valid date.
pub fn parse_stamp(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if b.len() != 16 || b[8] != b'T' || b[15] != b'Z' {
        return None;
    }
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let part = &b[r];
        if !part.iter().all(u8::is_ascii_digit) {
            return None;
        }
        std::str::from_utf8(part).ok()?.parse().ok()
    };
    let (y, m, d) = (num(0..4)?, num(4..6)?, num(6..8)?);
    let (hh, mm, ss) = (num(9..11)?, num(11..13)?, num(13..15)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || hh > 23 || mm > 59 || ss > 59 {
        return None;
    }
    let secs = days_from_civil(y, m, d) * 86_400 + hh * 3600 + mm * 60 + ss;
    // Rejects dates that do not exist (e.g. Feb 30), which would not round-trip.
    (format_stamp(secs) == s).then_some(secs)
}

/// `app-<stamp>.db`.
pub fn db_name(secs: i64) -> String {
    format!("app-{}.db", format_stamp(secs))
}

/// Inverse of `db_name`; anything else (`.part` files, `app.db`) is `None`.
pub fn parse_db_name(name: &str) -> Option<i64> {
    parse_stamp(name.strip_prefix("app-")?.strip_suffix(".db")?)
}

/// `nightjar-backup-<16 hex>.marker`, derived from the canonical data dir.
pub fn marker_name(data_dir: &Path) -> std::io::Result<String> {
    let canonical = std::fs::canonicalize(data_dir)?;
    let digest = Sha256::digest(canonical.display().to_string().as_bytes());
    Ok(format!(
        "{MARKER_PREFIX}{}{MARKER_SUFFIX}",
        &hex::encode(digest)[..16]
    ))
}

/// Read-only: refuses a backup folder tagged by another data dir; returns
/// whether this data dir's own marker is present. Creates nothing.
pub fn check_marker(backup_dir: &Path, data_dir: &Path) -> anyhow::Result<bool> {
    let ours = marker_name(data_dir)?;
    let mut found_ours = false;
    for entry in std::fs::read_dir(backup_dir)? {
        let name = entry?.file_name().to_string_lossy().into_owned();
        if name.starts_with(MARKER_PREFIX) && name.ends_with(MARKER_SUFFIX) {
            if name == ours {
                found_ours = true;
            } else {
                bail!(
                    "backup folder belongs to another data dir: {} (if the data dir moved on purpose, rename the old nightjar-backup-*.marker file there)",
                    backup_dir.display()
                );
            }
        }
    }
    Ok(found_ours)
}

/// Creates the backup folder and tags it with this data dir's marker; refuses
/// a folder already tagged by another data dir.
pub fn ensure_marker(backup_dir: &Path, data_dir: &Path) -> anyhow::Result<()> {
    std::fs::create_dir_all(backup_dir)?;
    if !check_marker(backup_dir, data_dir)? {
        std::fs::File::create(backup_dir.join(marker_name(data_dir)?))?;
    }
    Ok(())
}

/// A backup is due when none exists, the newest is at least the interval old,
/// or the newest is stamped in the future.
pub fn is_due(newest: Option<i64>, now: i64, interval_hours: u64) -> bool {
    match newest {
        None => true,
        // A newest copy stamped in the future (the clock moved back) counts as due.
        Some(n) => n > now || i128::from(now) - i128::from(n) >= i128::from(interval_hours) * 3600,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stamps_format_and_round_trip() {
        assert_eq!(format_stamp(0), "19700101T000000Z");
        assert_eq!(format_stamp(1_794_542_400), "20261113T040000Z");
        assert_eq!(format_stamp(951_782_400), "20000229T000000Z");
        for s in [0, 1_794_542_400, 951_782_400] {
            assert_eq!(parse_stamp(&format_stamp(s)), Some(s));
        }
        let mut s = 0;
        while s <= 4_102_444_800 {
            assert_eq!(parse_stamp(&format_stamp(s)), Some(s), "secs {s}");
            s += 86_399;
        }
    }

    #[test]
    fn parse_stamp_rejects_bad_forms() {
        for bad in [
            "20261313T000000Z",
            "20261113T040000",
            "20261113t040000Z",
            "",
        ] {
            assert_eq!(parse_stamp(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn db_names() {
        assert_eq!(db_name(1_794_542_400), "app-20261113T040000Z.db");
        assert_eq!(
            parse_db_name("app-20261113T040000Z.db"),
            Some(1_794_542_400)
        );
        assert_eq!(parse_db_name("app-20261113T040000Z.db.123.part"), None);
        assert_eq!(parse_db_name("app.db"), None);
    }

    #[test]
    fn due_check() {
        assert!(is_due(None, 0, 24));
        assert!(!is_due(Some(0), 86_399, 24));
        assert!(is_due(Some(0), 86_400, 24));
        // Newest copy stamped in the future (clock moved back): due.
        assert!(is_due(Some(100), 50, 24));
    }

    #[test]
    fn marker_is_created_then_accepted_then_foreign_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let data_a = tmp.path().join("a");
        let data_b = tmp.path().join("b");
        let backup = tmp.path().join("backups");
        std::fs::create_dir_all(&data_a).unwrap();
        std::fs::create_dir_all(&data_b).unwrap();

        ensure_marker(&backup, &data_a).unwrap();
        let ours = backup.join(marker_name(&data_a).unwrap());
        assert!(ours.is_file());
        ensure_marker(&backup, &data_a).unwrap();
        let err = ensure_marker(&backup, &data_b).unwrap_err();
        assert!(err.to_string().contains("belongs to another data dir"));
        assert!(!backup.join(marker_name(&data_b).unwrap()).exists());
    }
}
