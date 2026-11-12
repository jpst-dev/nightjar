//! Image uploads: format sniffing by magic bytes and random file names.

use rand::TryRng;
use rand::rngs::SysRng;

use crate::error::ApiError;

/// Bytes of a file's start needed to recognise every supported format.
pub const SNIFF_BYTES: usize = 12;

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
