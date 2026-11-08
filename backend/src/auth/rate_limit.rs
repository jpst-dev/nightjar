use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::HeaderMap;

/// Failures seen for one key since its window opened.
struct Entry {
    failures: u32,
    window_start: Instant,
}

#[derive(Default)]
struct Counters {
    ips: HashMap<IpAddr, Entry>,
    accounts: HashMap<String, Entry>,
}

/// Fixed-window failure counters per client IP and per account. In memory only:
/// a restart forgets them, which is fine for a small friend group.
pub struct Limiter {
    window: Duration,
    max_per_ip: u32,
    max_per_account: u32,
    counters: Mutex<Counters>,
}

impl Limiter {
    pub fn new(window: Duration, max_per_ip: u32, max_per_account: u32) -> Self {
        Self {
            window,
            max_per_ip,
            max_per_account,
            counters: Mutex::default(),
        }
    }

    // Never held across an await: every method is synchronous.
    fn lock(&self) -> std::sync::MutexGuard<'_, Counters> {
        // The counters stay consistent even if a holder panicked.
        self.counters.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn prune(&self, counters: &mut Counters, now: Instant) {
        let window = self.window;
        let live = |e: &Entry| now.duration_since(e.window_start) < window;
        counters.ips.retain(|_, e| live(e));
        counters.accounts.retain(|_, e| live(e));
    }

    /// `Err(retry_after)` when the IP or the account has used up its failures.
    pub fn check(&self, ip: IpAddr, account: Option<&str>) -> Result<(), Duration> {
        let now = Instant::now();
        let mut counters = self.lock();
        self.prune(&mut counters, now);
        let remaining = |e: &Entry| {
            self.window
                .saturating_sub(now.duration_since(e.window_start))
        };
        let mut retry: Option<Duration> = None;
        if let Some(e) = counters
            .ips
            .get(&ip)
            .filter(|e| e.failures >= self.max_per_ip)
        {
            retry = Some(remaining(e));
        }
        if let Some(e) = account
            .and_then(|a| counters.accounts.get(&a.to_lowercase()))
            .filter(|e| e.failures >= self.max_per_account)
        {
            retry = retry.max(Some(remaining(e)));
        }
        retry.map_or(Ok(()), Err)
    }

    pub fn record_failure(&self, ip: IpAddr, account: Option<&str>) {
        let now = Instant::now();
        let mut counters = self.lock();
        self.prune(&mut counters, now);
        let bump = |e: &mut Entry| e.failures += 1;
        let fresh = || Entry {
            failures: 0,
            window_start: now,
        };
        bump(counters.ips.entry(ip).or_insert_with(fresh));
        if let Some(a) = account {
            bump(
                counters
                    .accounts
                    .entry(a.to_lowercase())
                    .or_insert_with(fresh),
            );
        }
    }

    /// Clears that account's counter (not the IP's).
    pub fn record_success(&self, account: &str) {
        self.lock().accounts.remove(&account.to_lowercase());
    }
}

/// The client's IP: the last `X-Forwarded-For` entry when `trust_forwarded_for` is set and
/// it parses (the proxy appends the real peer last), otherwise the socket peer.
pub fn client_ip(headers: &HeaderMap, peer: SocketAddr, trust_forwarded_for: bool) -> IpAddr {
    if trust_forwarded_for
        && let Some(ip) = headers
            .get_all("x-forwarded-for")
            .iter()
            .next_back()
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.rsplit(',').next())
            .and_then(|last| last.trim().parse::<IpAddr>().ok())
    {
        return ip.to_canonical();
    }
    peer.ip().to_canonical()
}

#[cfg(test)]
mod tests {
    use super::*;

    const IP: IpAddr = IpAddr::V4(std::net::Ipv4Addr::new(100, 1, 1, 1));

    #[test]
    fn window_expiry() {
        let limiter = Limiter::new(Duration::from_millis(50), 2, 2);
        limiter.record_failure(IP, Some("Ana"));
        limiter.record_failure(IP, Some("ana"));
        let retry = limiter.check(IP, None).unwrap_err();
        assert!(retry <= Duration::from_millis(50));
        assert!(limiter.check(IP, Some("ANA")).is_err());
        std::thread::sleep(Duration::from_millis(80));
        assert!(limiter.check(IP, Some("ana")).is_ok());
    }

    #[test]
    fn success_clears_account_only() {
        let limiter = Limiter::new(Duration::from_secs(60), 2, 2);
        limiter.record_failure(IP, Some("ana"));
        limiter.record_failure(IP, Some("ana"));
        limiter.record_success("ANA");
        assert!(limiter.check(IP, Some("ana")).is_err(), "ip still limited");
        let other: IpAddr = "100.2.2.2".parse().unwrap();
        assert!(limiter.check(other, Some("ana")).is_ok());
    }

    #[test]
    fn client_ip_picks_last_forwarded_hop() {
        let peer: SocketAddr = "127.0.0.1:1234".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert("x-forwarded-for", "9.9.9.9, 100.1.1.1".parse().unwrap());
        assert_eq!(client_ip(&headers, peer, true), IP);
        assert_eq!(client_ip(&headers, peer, false), peer.ip());
        headers.insert("x-forwarded-for", "garbage".parse().unwrap());
        assert_eq!(client_ip(&headers, peer, true), peer.ip());
    }

    #[test]
    fn client_ip_is_canonical() {
        let peer: SocketAddr = "[::ffff:100.1.1.1]:1234".parse().unwrap();
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            "9.9.9.9, ::ffff:100.1.1.1".parse().unwrap(),
        );
        assert_eq!(client_ip(&headers, peer, true), IP);
        assert_eq!(client_ip(&HeaderMap::new(), peer, true), IP);
        assert_eq!(client_ip(&headers, peer, false), IP);
    }
}
