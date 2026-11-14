//! `LiveKitMedia::new` installs the rustls crypto provider itself. Each integration test file
//! is its own process, so nothing here has installed one before.

use backend::config::LiveKitConfig;
use backend::media::livekit::LiveKitMedia;

#[test]
fn livekit_media_builds_without_a_prior_install() {
    let cfg = LiveKitConfig {
        public_url: "wss://lk.test".into(),
        api_url: "http://127.0.0.1:1".into(),
        api_key: "devkey".into(),
        api_secret: "test-secret-with-enough-length-0123456789".into(),
        token_ttl_secs: 600,
        reconcile_interval_secs: 30,
        move_timeout_ms: 10_000,
    };
    assert!(rustls::crypto::CryptoProvider::get_default().is_none());
    LiveKitMedia::new(&cfg).expect("valid config");
    assert!(rustls::crypto::CryptoProvider::get_default().is_some());
}
