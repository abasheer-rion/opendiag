//! The length rules of the backup file, as pure number functions. No dependency, so the model checker (Kani) can prove them
//! on their own (`packages/core-rs/backup-proofs`) and the fuzzer can hit them directly.
//!
//! Layout, all numbers big-endian: 44 fixed bytes, a 4-byte label length M, M label bytes, a 4-byte ciphertext length C, C
//! ciphertext bytes, a 16-byte tag. Total `48 + M + C + 16`.

pub const FIXED: usize = 44;
pub const TAG: usize = 16;
pub const MAX_META: usize = 4096;
/// Largest file or content this reads.
pub const MAX_ARCHIVE_BYTES: usize = 256 * 1024 * 1024;

/// Why the sizes in a file were refused. Each maps to one plain sentence in `archive.rs`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LayoutError {
    TooLarge,
    TooShort,
    CutShort,
    CutShortLabel,
    ExtraBytes,
}

/// Where the parts sit, as byte offsets into the file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Layout {
    /// End of the header (start of the ciphertext): `48 + M`.
    pub head_end: usize,
    /// End of the ciphertext (start of the tag).
    pub ct_end: usize,
    /// End of the file.
    pub total: usize,
}

pub(crate) fn be32(b: &[u8], at: usize) -> u32 {
    u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

/// Whether a compressed body of this many bytes may be written into a file.
pub fn body_fits(len: usize) -> bool {
    len <= MAX_ARCHIVE_BYTES
}

/// Checks only the sizes, in the same order as the TypeScript `parse`. `len` is the true length of `b` (the function takes the slice
/// so it cannot be given a length that disagrees with the bytes).
///
/// The caller has already checked the magic, version and fixed bytes. On `Ok`, `head_end <= ct_end <= total == b.len()`.
pub fn layout(b: &[u8]) -> Result<Layout, LayoutError> {
    let len = b.len();
    if len > MAX_ARCHIVE_BYTES {
        return Err(LayoutError::TooLarge);
    }
    if len < FIXED + 4 + TAG {
        return Err(LayoutError::TooShort);
    }
    let m = be32(b, 40) as usize;
    if m > MAX_META || FIXED + m + 4 > len {
        return Err(LayoutError::CutShortLabel);
    }
    let c = be32(b, FIXED + m) as usize;
    // usize is at least 32 bits and every term is below 2^33, so on a 32-bit target this could wrap: add in u64.
    let total = (FIXED as u64) + (m as u64) + 4 + (c as u64) + (TAG as u64);
    if (len as u64) < total {
        return Err(LayoutError::CutShort);
    }
    if (len as u64) > total {
        return Err(LayoutError::ExtraBytes);
    }
    // total == len, so it fits in usize.
    Ok(Layout { head_end: FIXED + m + 4, ct_end: len - TAG, total: len })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn file(m: usize, c: usize) -> Vec<u8> {
        let mut b = vec![0u8; FIXED + m + 4 + c + TAG];
        b[40..44].copy_from_slice(&(m as u32).to_be_bytes());
        b[FIXED + m..FIXED + m + 4].copy_from_slice(&(c as u32).to_be_bytes());
        b
    }

    #[test]
    fn body_limit_is_exact() {
        assert!(body_fits(0) && body_fits(MAX_ARCHIVE_BYTES));
        assert!(!body_fits(MAX_ARCHIVE_BYTES + 1));
    }

    #[test]
    fn a_header_that_ends_exactly_at_the_end_is_cut_short_not_a_bad_label() {
        let mut b = vec![0u8; FIXED + 100 + 4];
        b[40..44].copy_from_slice(&100u32.to_be_bytes());
        assert_eq!(layout(&b), Err(LayoutError::CutShort));
        b.pop();
        assert_eq!(layout(&b), Err(LayoutError::CutShortLabel));
    }

    #[test]
    fn exact_length_is_accepted() {
        let l = layout(&file(10, 100)).unwrap();
        assert_eq!((l.head_end, l.ct_end, l.total), (58, 158, 174));
    }

    #[test]
    fn one_byte_short_or_long_is_refused() {
        let mut b = file(10, 100);
        b.pop();
        assert_eq!(layout(&b), Err(LayoutError::CutShort));
        let mut b = file(10, 100);
        b.push(0);
        assert_eq!(layout(&b), Err(LayoutError::ExtraBytes));
    }

    #[test]
    fn label_edge() {
        assert!(layout(&file(MAX_META, 0)).is_ok());
        let mut b = file(0, 0);
        b[40..44].copy_from_slice(&((MAX_META as u32) + 1).to_be_bytes());
        assert_eq!(layout(&b), Err(LayoutError::CutShortLabel));
        let mut b = file(0, 0);
        b[40..44].copy_from_slice(&u32::MAX.to_be_bytes());
        assert_eq!(layout(&b), Err(LayoutError::CutShortLabel));
    }

    #[test]
    fn huge_ciphertext_length_in_a_small_file_is_refused() {
        let mut b = file(0, 0);
        b[44..48].copy_from_slice(&u32::MAX.to_be_bytes());
        assert_eq!(layout(&b), Err(LayoutError::CutShort));
    }

    #[test]
    fn too_short_to_hold_the_fixed_part() {
        assert_eq!(layout(&[0u8; FIXED + 4 + TAG - 1]), Err(LayoutError::TooShort));
        assert_eq!(layout(&[]), Err(LayoutError::TooShort));
    }
}
