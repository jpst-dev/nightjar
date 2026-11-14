use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use anyhow::Context;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct Config {
    pub server: ServerConfig,
    pub auth: AuthConfig,
    pub livekit: LiveKitConfig,
    pub screen_share: ShareConfig,
    pub uploads: UploadsConfig,
    // Absent section = automatic backups off.
    pub backup: Option<BackupConfig>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ServerConfig {
    pub bind: String,
    pub data_dir: PathBuf,
    pub allowed_origins: Vec<String>,
    pub trust_forwarded_for: bool,
    pub ws_hello_timeout_ms: u64,
    pub ws_hub_capacity: usize,
    pub ws_send_timeout_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AuthConfig {
    pub session_ttl_days: u32,
    pub invite_default_hours: u32,
    pub login_window_secs: u64,
    pub max_failures_per_ip: u32,
    pub max_failures_per_account: u32,
}

#[derive(Clone, Deserialize)]
pub struct LiveKitConfig {
    pub public_url: String,
    pub api_url: String,
    pub api_key: String,
    pub api_secret: String,
    pub token_ttl_secs: u64,
    pub reconcile_interval_secs: u64,
    /// How long after a move request the person may take to arrive before the
    /// server removes them from the old room.
    #[serde(default = "default_move_timeout_ms")]
    pub move_timeout_ms: u64,
}

fn default_move_timeout_ms() -> u64 {
    10_000
}

// Manual Debug: the API secret must never reach a log line.
impl std::fmt::Debug for LiveKitConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LiveKitConfig")
            .field("public_url", &self.public_url)
            .field("api_url", &self.api_url)
            .field("api_key", &self.api_key)
            .field("api_secret", &"<redacted>")
            .field("token_ttl_secs", &self.token_ttl_secs)
            .field("reconcile_interval_secs", &self.reconcile_interval_secs)
            .field("move_timeout_ms", &self.move_timeout_ms)
            .finish()
    }
}

// Screen-share settings pushed to clients. Codec: "av1" by default, "h264" as the
// alternative (plan 1 spike, Task 6). The keys are required; the values live in
// config.example.toml.
#[derive(Debug, Clone, Deserialize)]
pub struct ShareConfig {
    pub codec: String,
    pub default_fps: u32,
    pub max_fps: u32,
    pub max_height: u32,
    pub bitrate_kbps_30: u32,
    pub bitrate_kbps_60: u32,
}

// Image uploads: one file per image under `dir`; `max_bytes` caps a single image.
#[derive(Debug, Clone, Deserialize)]
pub struct UploadsConfig {
    pub dir: PathBuf,
    pub max_bytes: u64,
}

// Automatic backups: `keep` database copies under `dir`; a new copy when the newest is at
// least `interval_hours` old.
#[derive(Debug, Clone, Deserialize)]
pub struct BackupConfig {
    pub dir: PathBuf,
    pub keep: usize,
    pub interval_hours: u64,
}

impl Config {
    pub fn load(path: &Path) -> anyhow::Result<Config> {
        let text = std::fs::read_to_string(path)
            .with_context(|| format!("reading config {}", path.display()))?;
        let mut config: Config =
            toml::from_str(&text).with_context(|| format!("parsing config {}", path.display()))?;
        // A relative data_dir is relative to the config file, not the cwd
        // (a Windows service runs with cwd = System32).
        if config.server.data_dir.is_relative() {
            let base = path.parent().unwrap_or_else(|| Path::new(""));
            config.server.data_dir = base.join(&config.server.data_dir);
        }
        if config.uploads.dir.is_relative() {
            let base = path.parent().unwrap_or_else(|| Path::new(""));
            config.uploads.dir = base.join(&config.uploads.dir);
        }
        if let Some(backup) = &mut config.backup
            && backup.dir.is_relative()
        {
            let base = path.parent().unwrap_or_else(|| Path::new(""));
            backup.dir = base.join(&backup.dir);
        }
        Ok(config)
    }

    pub fn validate(&self) -> Result<(), String> {
        let bind: SocketAddr = self
            .server
            .bind
            .parse()
            .map_err(|e| format!("server.bind is not a socket address: {e}"))?;
        if !bind.ip().is_loopback() {
            return Err("server.bind must be a loopback address".into());
        }
        for origin in &self.server.allowed_origins {
            if axum::http::HeaderValue::from_str(origin).is_err() {
                return Err(format!(
                    "server.allowed_origins has an invalid entry: {origin:?}"
                ));
            }
        }
        let server = &self.server;
        if server.ws_hello_timeout_ms == 0 {
            return Err("server.ws_hello_timeout_ms must be > 0".into());
        }
        if server.ws_hub_capacity == 0 {
            return Err("server.ws_hub_capacity must be > 0".into());
        }
        if server.ws_send_timeout_ms == 0 {
            return Err("server.ws_send_timeout_ms must be > 0".into());
        }
        if self.auth.session_ttl_days < 2 {
            return Err("auth.session_ttl_days must be >= 2".into());
        }
        if self.livekit.api_secret.is_empty() {
            return Err("livekit.api_secret is required".into());
        }
        if self.livekit.reconcile_interval_secs < 5 {
            return Err("livekit.reconcile_interval_secs must be >= 5".into());
        }
        if self.livekit.move_timeout_ms == 0 {
            return Err("livekit.move_timeout_ms must be > 0".into());
        }
        let s = &self.screen_share;
        if !matches!(s.default_fps, 30 | 60) || !matches!(s.max_fps, 30 | 60) {
            return Err("screen_share fps must be 30 or 60".into());
        }
        if s.default_fps > s.max_fps {
            return Err("screen_share.default_fps must be <= max_fps".into());
        }
        if !matches!(s.codec.as_str(), "h264" | "av1") {
            return Err("screen_share.codec must be \"h264\" or \"av1\"".into());
        }
        if !(360..=2160).contains(&s.max_height) {
            return Err("screen_share.max_height must be in 360..=2160".into());
        }
        if s.bitrate_kbps_30 == 0 || s.bitrate_kbps_60 == 0 {
            return Err("screen_share bitrates must be > 0".into());
        }
        if self.uploads.max_bytes == 0 {
            return Err("uploads.max_bytes must be > 0".into());
        }
        if let Some(b) = &self.backup {
            if b.keep == 0 {
                return Err("backup.keep must be >= 1".into());
            }
            if b.interval_hours == 0 {
                return Err("backup.interval_hours must be >= 1".into());
            }
            if b.dir == self.server.data_dir {
                return Err("backup.dir must not be the data dir".into());
            }
            if b.dir.starts_with(&self.uploads.dir) {
                return Err("backup.dir must not be inside uploads.dir".into());
            }
            if self.uploads.dir.starts_with(&b.dir) {
                return Err("backup.dir must not contain uploads.dir".into());
            }
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn example() -> Config {
        let text = include_str!("../config.example.toml")
            .replace("api_secret = \"\"", "api_secret = \"test-secret\"");
        toml::from_str(&text).unwrap()
    }

    #[test]
    fn livekit_debug_redacts_api_secret() {
        let c = example();
        let out = format!("{:?}", c.livekit);
        assert!(out.contains("<redacted>"), "{out}");
        assert!(!out.contains("test-secret"), "{out}");
        assert!(out.contains(&c.livekit.api_key), "{out}");
        assert!(!format!("{c:?}").contains("test-secret"));
    }

    #[test]
    fn example_config_is_valid() {
        assert_eq!(example().validate(), Ok(()));
    }

    #[test]
    fn example_config_defaults_to_av1() {
        assert_eq!(example().screen_share.codec, "av1");
    }

    #[test]
    fn rejects_session_ttl_under_two_days() {
        for days in [0, 1] {
            let mut c = example();
            c.auth.session_ttl_days = days;
            assert!(c.validate().is_err(), "{days}");
        }
        let mut c = example();
        c.auth.session_ttl_days = 2;
        assert_eq!(c.validate(), Ok(()));
    }

    #[test]
    fn rejects_non_loopback_bind() {
        let mut c = example();
        c.server.bind = "0.0.0.0:3100".into();
        assert!(c.validate().is_err());
    }

    #[test]
    fn rejects_default_fps_above_max() {
        let mut c = example();
        c.screen_share.default_fps = 60;
        c.screen_share.max_fps = 30;
        assert!(c.validate().is_err());
    }

    #[test]
    fn rejects_unknown_codec() {
        let mut c = example();
        c.screen_share.codec = "vp9".into();
        assert!(c.validate().is_err());
    }

    #[test]
    fn rejects_invalid_origin() {
        let mut c = example();
        c.server.allowed_origins.push("http://bad\norigin".into());
        let err = c.validate().unwrap_err();
        assert!(err.contains("bad"), "error should name the entry: {err}");
    }

    #[test]
    fn relative_data_dir_resolves_against_config_dir() {
        let dir = tempfile::tempdir().unwrap();
        let text = include_str!("../config.example.toml")
            .replace("api_secret = \"\"", "api_secret = \"x\"");

        let rel = dir.path().join("rel.toml");
        std::fs::write(&rel, &text).unwrap();
        let c = Config::load(&rel).unwrap();
        assert_eq!(c.server.data_dir, dir.path().join("./data"));

        let abs_dir = dir.path().join("abs-data");
        let abs_text = text.replace(
            "data_dir = \"./data\"",
            &format!("data_dir = '{}'", abs_dir.display()),
        );
        let abs = dir.path().join("abs.toml");
        std::fs::write(&abs, abs_text).unwrap();
        assert_eq!(Config::load(&abs).unwrap().server.data_dir, abs_dir);
    }

    #[test]
    fn relative_uploads_dir_resolves_against_config_dir() {
        let dir = tempfile::tempdir().unwrap();
        let text = include_str!("../config.example.toml")
            .replace("api_secret = \"\"", "api_secret = \"x\"");

        let rel = dir.path().join("rel.toml");
        std::fs::write(&rel, &text).unwrap();
        let c = Config::load(&rel).unwrap();
        assert_eq!(c.uploads.dir, dir.path().join("./uploads"));

        let abs_dir = dir.path().join("abs-uploads");
        let abs_text = text.replace(
            "dir = \"./uploads\"",
            &format!("dir = '{}'", abs_dir.display()),
        );
        let abs = dir.path().join("abs.toml");
        std::fs::write(&abs, abs_text).unwrap();
        assert_eq!(Config::load(&abs).unwrap().uploads.dir, abs_dir);
    }

    #[test]
    fn backup_section_is_optional() {
        assert!(example().backup.is_none());
    }

    #[test]
    fn relative_backup_dir_resolves_against_config_dir() {
        let dir = tempfile::tempdir().unwrap();
        let text = format!(
            "{}
[backup]
dir = \"./bk\"
keep = 30
interval_hours = 24
",
            include_str!("../config.example.toml")
                .replace("api_secret = \"\"", "api_secret = \"x\"")
        );

        let rel = dir.path().join("rel.toml");
        std::fs::write(&rel, &text).unwrap();
        let c = Config::load(&rel).unwrap();
        assert_eq!(c.backup.unwrap().dir, dir.path().join("./bk"));

        let abs_dir = dir.path().join("abs-bk");
        let abs_text = text.replace("dir = \"./bk\"", &format!("dir = '{}'", abs_dir.display()));
        let abs = dir.path().join("abs.toml");
        std::fs::write(&abs, abs_text).unwrap();
        assert_eq!(Config::load(&abs).unwrap().backup.unwrap().dir, abs_dir);
    }

    #[test]
    fn rejects_invalid_backup_values() {
        let with = |dir: PathBuf, keep: usize, interval_hours: u64| {
            let mut c = example();
            c.backup = Some(BackupConfig {
                dir,
                keep,
                interval_hours,
            });
            c
        };
        let ok_dir = PathBuf::from("./backups");
        assert_eq!(with(ok_dir.clone(), 30, 24).validate(), Ok(()));
        assert_eq!(
            with(ok_dir.clone(), 0, 24).validate(),
            Err("backup.keep must be >= 1".to_string())
        );
        assert_eq!(
            with(ok_dir, 30, 0).validate(),
            Err("backup.interval_hours must be >= 1".to_string())
        );
        let data_dir = example().server.data_dir;
        assert_eq!(
            with(data_dir, 30, 24).validate(),
            Err("backup.dir must not be the data dir".to_string())
        );
        let inside = example().uploads.dir.join("x");
        assert_eq!(
            with(inside, 30, 24).validate(),
            Err("backup.dir must not be inside uploads.dir".to_string())
        );
        let contains_uploads = example().uploads.dir.parent().unwrap().to_path_buf();
        assert_eq!(
            with(contains_uploads, 30, 24).validate(),
            Err("backup.dir must not contain uploads.dir".to_string())
        );
        // Siblings (the test stack's layout) are fine.
        let sibling = example().server.data_dir.join("backups");
        assert_eq!(with(sibling, 30, 24).validate(), Ok(()));
    }

    #[test]
    fn uploads_max_bytes_must_be_positive() {
        let mut c = example();
        c.uploads.max_bytes = 0;
        assert!(c.validate().is_err());
    }

    #[test]
    fn rejects_invalid_values() {
        type Case = (&'static str, fn(&mut Config));
        let cases: [Case; 12] = [
            ("empty api_secret", |c| c.livekit.api_secret.clear()),
            ("move_timeout_ms = 0", |c| c.livekit.move_timeout_ms = 0),
            ("reconcile_interval_secs = 4", |c| {
                c.livekit.reconcile_interval_secs = 4
            }),
            ("max_height = 359", |c| c.screen_share.max_height = 359),
            ("max_height = 2161", |c| c.screen_share.max_height = 2161),
            ("bitrate_kbps_30 = 0", |c| {
                c.screen_share.bitrate_kbps_30 = 0
            }),
            ("bitrate_kbps_60 = 0", |c| {
                c.screen_share.bitrate_kbps_60 = 0
            }),
            ("default_fps = 45", |c| c.screen_share.default_fps = 45),
            ("max_fps = 45", |c| c.screen_share.max_fps = 45),
            ("ws_hello_timeout_ms = 0", |c| {
                c.server.ws_hello_timeout_ms = 0
            }),
            ("ws_hub_capacity = 0", |c| c.server.ws_hub_capacity = 0),
            ("ws_send_timeout_ms = 0", |c| {
                c.server.ws_send_timeout_ms = 0
            }),
        ];
        for (name, mutate) in cases {
            let mut c = example();
            mutate(&mut c);
            assert!(c.validate().is_err(), "case not rejected: {name}");
        }
    }
}
