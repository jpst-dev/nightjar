//! The SSRF guard for link previews (spec, "Security" and "Link previews (4e)"; plan 4e, D9).
//!
//! The fetch client (Task 5) runs [`check_url`] on the first URL and on every redirect target,
//! and resolves every domain through [`GuardedResolver`], which runs [`check_addrs`] on what DNS
//! returns. An IP-literal host never reaches the resolver (hyper connects to it directly), so
//! [`check_url`] judges it itself.

use std::error::Error;
use std::fmt;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::sync::Arc;

use reqwest::Url;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};

/// Why a URL or an address was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Not http or https.
    Scheme,
    /// The URL carries a user name or a password.
    UserInfo,
    /// A port other than 80 or 443.
    Port,
    /// An address that is not public (and not allowed by the policy).
    Address,
    /// The name resolved to no address at all.
    NoAddress,
}

impl Refusal {
    /// The code for the logs.
    pub fn code(&self) -> &'static str {
        match self {
            Refusal::Scheme => "scheme",
            Refusal::UserInfo => "userinfo",
            Refusal::Port => "port",
            Refusal::Address => "address",
            Refusal::NoAddress => "no_address",
        }
    }
}

/// What a fetch may reach beyond the public internet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchPolicy {
    /// Addresses accepted even though they are not public (tests only).
    allowed: Vec<IpAddr>,
    /// Accept any port, not just 80 and 443 (tests only).
    any_port: bool,
}

impl FetchPolicy {
    /// The production policy: public addresses on ports 80 and 443 only.
    pub fn public() -> Self {
        Self {
            allowed: Vec::new(),
            any_port: false,
        }
    }

    /// For tests against a local server: also `allowed`, on any port.
    pub fn local_test(allowed: Vec<IpAddr>) -> Self {
        Self {
            allowed,
            any_port: true,
        }
    }

    fn accepts(&self, ip: IpAddr) -> bool {
        is_public(ip) || self.allowed.contains(&ip)
    }
}

/// True when `ip` is in none of D9's ranges (private, loopback, link-local, the Tailscale
/// CGNAT range, documentation, multicast, reserved and their IPv6 equivalents). An IPv4
/// address embedded in IPv6 (mapped, compatible, NAT64, 6to4) is judged as that IPv4 address.
/// Hand-written because `IpAddr::is_global` is unstable.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => is_public_v6(v6),
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    let refused = a == 0 // 0.0.0.0/8
        || a == 10 // 10.0.0.0/8
        || (a == 100 && (b & 0xc0) == 64) // 100.64.0.0/10, Tailscale CGNAT
        || a == 127 // 127.0.0.0/8
        || (a == 169 && b == 254) // 169.254.0.0/16
        || (a == 172 && (b & 0xf0) == 16) // 172.16.0.0/12
        || (a == 192 && b == 0 && c == 0) // 192.0.0.0/24
        || (a == 192 && b == 0 && c == 2) // 192.0.2.0/24
        || (a == 192 && b == 168) // 192.168.0.0/16
        || (a == 198 && (b & 0xfe) == 18) // 198.18.0.0/15
        || (a == 198 && b == 51 && c == 100) // 198.51.100.0/24
        || (a == 203 && b == 0 && c == 113) // 203.0.113.0/24
        || a >= 224; // 224.0.0.0/4, 240.0.0.0/4 (with 255.255.255.255)
    !refused
}

/// The IPv4 address embedded in `ip`, if it is in one of the embedding ranges.
fn embedded_v4(ip: Ipv6Addr) -> Option<Ipv4Addr> {
    let s = ip.segments();
    let tail = || Ipv4Addr::from(((s[6] as u32) << 16) | s[7] as u32);
    match s {
        // ::ffff:0:0/96, mapped.
        [0, 0, 0, 0, 0, 0xffff, _, _] => Some(tail()),
        // ::/96, compatible (also covers :: and ::1).
        [0, 0, 0, 0, 0, 0, _, _] => Some(tail()),
        // 64:ff9b::/96, NAT64.
        [0x64, 0xff9b, 0, 0, 0, 0, _, _] => Some(tail()),
        // 2002::/16, 6to4: the IPv4 address is bits 16..48.
        [0x2002, hi, lo, ..] => Some(Ipv4Addr::from(((hi as u32) << 16) | lo as u32)),
        _ => None,
    }
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    if ip.is_unspecified() || ip.is_loopback() {
        return false;
    }
    if let Some(v4) = embedded_v4(ip) {
        return is_public_v4(v4);
    }
    let s = ip.segments();
    // ::/8 after the embedded check, so mapped and compatible public IPv4 stay public; it also
    // refuses SIIT (::ffff:0:a.b.c.d) and the rest of the reserved block.
    let refused = (s[0] & 0xff00) == 0 // ::/8, reserved
        || (s[0] & 0xfe00) == 0xfc00 // fc00::/7 (Tailscale's fd7a:115c:a1e0::/48 inside)
        || (s[0] & 0xffc0) == 0xfe80 // fe80::/10, link-local
        || (s[0] & 0xffc0) == 0xfec0 // fec0::/10, site-local
        || (s[0] & 0xff00) == 0xff00 // ff00::/8, multicast
        || (s[0] == 0x2001 && s[1] == 0x0db8) // 2001:db8::/32, documentation
        || (s[0] == 0x2001 && s[1] == 0) // 2001::/32, Teredo
        || (s[0] == 0x0100 && s[1] == 0 && s[2] == 0 && s[3] == 0) // 100::/64, discard
        || (s[0] == 0x64 && s[1] == 0xff9b && s[2] == 1); // 64:ff9b:1::/48, local-use NAT64
    !refused
}

/// The URL's host when it is an IP literal. `reqwest` does not re-export `url::Host`, so this
/// reads `host_str()`: the URL parser has already turned every IPv4 form (`0x7f.1`,
/// `2130706433`) into dotted decimal, and an IPv6 host comes in brackets. A domain never
/// parses as an address.
fn ip_literal(url: &Url) -> Option<IpAddr> {
    let host = url.host_str()?;
    let bare = host
        .strip_prefix('[')
        .and_then(|h| h.strip_suffix(']'))
        .unwrap_or(host);
    bare.parse().ok()
}

/// Checks a URL before any request (and every redirect target): http/https only, no user
/// info, ports 80/443 only (any port under [`FetchPolicy::local_test`]), and an IP-literal host
/// must be public or allowed. A domain host is left to [`GuardedResolver`].
pub fn check_url(url: &Url, policy: &FetchPolicy) -> Result<(), Refusal> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(Refusal::Scheme);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(Refusal::UserInfo);
    }
    // `port()` is None for the scheme's default port, so an explicit `:443` is accepted too.
    if !policy.any_port && !matches!(url.port_or_known_default(), Some(80 | 443)) {
        return Err(Refusal::Port);
    }
    match ip_literal(url) {
        Some(ip) if !policy.accepts(ip) => Err(Refusal::Address),
        _ => Ok(()),
    }
}

/// Checks what a name resolved to: an empty list, or any address that is neither public nor
/// allowed, is refused (one bad address refuses the whole name).
pub fn check_addrs(addrs: &[IpAddr], policy: &FetchPolicy) -> Result<(), Refusal> {
    if addrs.is_empty() {
        return Err(Refusal::NoAddress);
    }
    if addrs.iter().all(|&ip| policy.accepts(ip)) {
        Ok(())
    } else {
        Err(Refusal::Address)
    }
}

/// The error [`GuardedResolver`] returns for a refused name. It ends up in the source chain of
/// the `reqwest::Error` the request fails with; find it with [`find_refusal`], which walks
/// `std::error::Error::source()` and downcasts each link to `Refused`. For Task 5:
/// `find_refusal(&reqwest_err)` is `Some(refusal)` → `FetchError::Refused(refusal)`; `None`
/// (a DNS failure, a timeout, a reset) → `FetchError::Network`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Refused(pub Refusal);

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "link preview refused: {}", self.0.code())
    }
}

impl Error for Refused {}

/// The guard's refusal anywhere in `err`'s source chain (`err` itself included), e.g. in a
/// `reqwest::Error` from a client built with [`GuardedResolver`].
pub fn find_refusal(err: &(dyn Error + 'static)) -> Option<Refusal> {
    let mut next = Some(err);
    while let Some(e) = next {
        if let Some(refused) = e.downcast_ref::<Refused>() {
            return Some(refused.0);
        }
        next = e.source();
    }
    None
}

/// A `reqwest` DNS resolver that refuses names resolving to addresses outside the policy.
/// Every address of a name is checked, so DNS cannot slip a private one in among public ones.
#[derive(Debug, Clone)]
pub struct GuardedResolver {
    policy: Arc<FetchPolicy>,
}

impl GuardedResolver {
    /// For `reqwest::ClientBuilder::dns_resolver`, with the same policy the client passes to
    /// [`check_url`].
    pub fn new(policy: Arc<FetchPolicy>) -> Self {
        Self { policy }
    }
}

impl Resolve for GuardedResolver {
    fn resolve(&self, name: Name) -> Resolving {
        let policy = Arc::clone(&self.policy);
        let host = name.as_str().to_owned();
        Box::pin(async move {
            // Port 0: reqwest/hyper sets the real port afterwards.
            let addrs: Vec<_> = tokio::net::lookup_host((host.as_str(), 0)).await?.collect();
            let ips: Vec<IpAddr> = addrs.iter().map(|a| a.ip()).collect();
            check_addrs(&ips, &policy).map_err(Refused)?;
            Ok(Box::new(addrs.into_iter()) as Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::{IpAddr, Ipv4Addr};

    fn ip(s: &str) -> IpAddr {
        s.parse().unwrap()
    }

    fn url(s: &str) -> reqwest::Url {
        reqwest::Url::parse(s).unwrap()
    }

    #[test]
    fn is_public_table() {
        for public in [
            "8.8.8.8",
            "1.1.1.1",
            "2606:4700:4700::1111",
            "::ffff:8.8.8.8",
        ] {
            assert!(is_public(ip(public)), "{public} should be public");
        }
        let private = [
            // IPv4, one per D9 range.
            "0.0.0.0",
            "0.1.2.3",
            "10.1.2.3",
            "100.64.0.1",
            "100.100.100.100",
            "100.127.255.255",
            "127.0.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "172.31.0.1",
            "192.0.0.1",
            "192.0.2.1",
            "192.168.0.1",
            "198.18.0.1",
            "198.19.255.255",
            "198.51.100.1",
            "203.0.113.1",
            "224.0.0.1",
            "240.0.0.1",
            "255.255.255.255",
            // IPv6.
            "::",
            "::1",
            "fc00::1",
            "fd7a:115c:a1e0::1",
            "fe80::1",
            "fec0::1",
            "ff02::1",
            "2001:db8::1",
            "2001::1",
            "100::1",
            "64:ff9b:1::808:808",
            "::1:0:0:0",
            "::ffff:0:7f00:1",
            // Outside 64:ff9b::/96 and 64:ff9b:1::/48, but inside ::/8.
            "64:ff9b:2::808:808",
            // IPv4 embedded in IPv6, judged as the IPv4 address.
            "::ffff:127.0.0.1",
            "::ffff:10.0.0.1",
            "64:ff9b::a00:1",
            "2002:7f00:1::",
            "::7f00:1",
        ];
        for addr in private {
            assert!(!is_public(ip(addr)), "{addr} should not be public");
        }
    }

    /// Edges of the ranges: the first address outside each one stays public.
    #[test]
    fn is_public_range_edges() {
        for public in [
            "1.0.0.0",
            "9.255.255.255",
            "11.0.0.0",
            "100.63.255.255",
            "100.128.0.0",
            "126.255.255.255",
            "128.0.0.0",
            "169.253.255.255",
            "169.255.0.0",
            "172.15.255.255",
            "172.32.0.0",
            "192.0.1.0",
            "192.0.3.0",
            "192.167.255.255",
            "192.169.0.0",
            "198.17.255.255",
            "198.20.0.0",
            "198.51.99.255",
            "198.51.101.0",
            "203.0.112.255",
            "203.0.114.0",
            "223.255.255.255",
            "fbff::1",
            "fe00::1",
            "2001:db9::1",
            "2001:1::1",
            "100:0:0:1::1",
            "64:ff9b::808:808",
            "2002:808:808::",
        ] {
            assert!(is_public(ip(public)), "{public} should be public");
        }
    }

    #[test]
    fn check_url_refusals() {
        let policy = FetchPolicy::public();
        let rows = [
            ("ftp://a.com", Refusal::Scheme),
            ("file:///c:/x", Refusal::Scheme),
            ("https://u:p@a.com", Refusal::UserInfo),
            ("https://u@a.com", Refusal::UserInfo),
            ("https://:p@a.com", Refusal::UserInfo),
            ("https://a.com:8443", Refusal::Port),
            ("http://a.com:22", Refusal::Port),
            ("http://127.0.0.1/", Refusal::Address),
            ("http://127.0.0.1./", Refusal::Address),
            ("http://[2002:7f00:1::]/", Refusal::Address),
            ("http://[64:ff9b::7f00:1]/", Refusal::Address),
            ("http://0x7f.1/", Refusal::Address),
            ("http://2130706433/", Refusal::Address),
            ("http://[::1]/", Refusal::Address),
            ("http://[::ffff:127.0.0.1]/", Refusal::Address),
            ("http://169.254.169.254/latest", Refusal::Address),
            ("http://100.64.0.1/", Refusal::Address),
            ("http://[fd7a:115c:a1e0::1]/", Refusal::Address),
        ];
        for (u, want) in rows {
            assert_eq!(check_url(&url(u), &policy), Err(want), "{u}");
        }
    }

    #[test]
    fn check_url_accepts() {
        let policy = FetchPolicy::public();
        for u in [
            "https://a.com",
            "http://a.com:80/x",
            "https://a.com:443",
            "https://8.8.8.8/",
            "https://[2606:4700:4700::1111]/",
        ] {
            assert_eq!(check_url(&url(u), &policy), Ok(()), "{u}");
        }
    }

    #[test]
    fn local_test_policy() {
        let policy = FetchPolicy::local_test(vec![IpAddr::V4(Ipv4Addr::LOCALHOST)]);
        assert_eq!(check_url(&url("http://127.0.0.1:5123/"), &policy), Ok(()));
        assert_eq!(
            check_url(&url("http://[::1]:5123/"), &policy),
            Err(Refusal::Address)
        );
        assert_eq!(
            check_url(&url("http://10.0.0.1:5123/"), &policy),
            Err(Refusal::Address)
        );
        assert_eq!(check_addrs(&[ip("127.0.0.1")], &policy), Ok(()));
        assert_eq!(
            check_addrs(&[ip("127.0.0.1"), ip("::1")], &policy),
            Err(Refusal::Address)
        );
    }

    #[test]
    fn check_addrs_refuses_any_private() {
        let policy = FetchPolicy::public();
        assert_eq!(
            check_addrs(&[ip("8.8.8.8"), ip("10.0.0.1")], &policy),
            Err(Refusal::Address)
        );
        assert_eq!(check_addrs(&[], &policy), Err(Refusal::NoAddress));
        assert_eq!(
            check_addrs(&[ip("8.8.8.8"), ip("1.1.1.1")], &policy),
            Ok(())
        );
    }

    #[test]
    fn refusal_codes() {
        assert_eq!(Refusal::Scheme.code(), "scheme");
        assert_eq!(Refusal::UserInfo.code(), "userinfo");
        assert_eq!(Refusal::Port.code(), "port");
        assert_eq!(Refusal::Address.code(), "address");
        assert_eq!(Refusal::NoAddress.code(), "no_address");
    }

    #[tokio::test]
    async fn resolver_refuses_localhost() {
        use reqwest::dns::Resolve;
        let resolver = GuardedResolver::new(Arc::new(FetchPolicy::public()));
        let err = match resolver.resolve("localhost".parse().unwrap()).await {
            Ok(addrs) => panic!("resolved: {:?}", addrs.collect::<Vec<_>>()),
            Err(err) => err,
        };
        assert_eq!(find_refusal(&*err), Some(Refusal::Address));
        assert!(err.to_string().contains("address"), "{err}");
    }

    /// The resolver's refusal is found again through an error chain, as Task 5 reads it from
    /// a `reqwest::Error`.
    #[test]
    fn refusal_found_in_error_chain() {
        #[derive(Debug)]
        struct Outer(Box<dyn std::error::Error + Send + Sync>);
        impl std::fmt::Display for Outer {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str("outer")
            }
        }
        impl std::error::Error for Outer {
            fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
                Some(&*self.0)
            }
        }
        let chain = Outer(Box::new(Outer(Box::new(Refused(Refusal::NoAddress)))));
        assert_eq!(find_refusal(&chain), Some(Refusal::NoAddress));
        assert_eq!(find_refusal(&Outer("other".into())), None);
    }
}
