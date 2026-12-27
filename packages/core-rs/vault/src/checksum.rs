//! The coding-backup checksum of `backup.ts`: the bytes that are hashed, the hash, and the shape check.

use crate::js::{to_number, TypeError, Value};
use sha2::{Digest, Sha256};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ShapeError {
    /// `BackupError`.
    NotABackup,
    /// `fromHex`.
    OddHex,
    /// `at()` on a DID with no bytes. The TypeScript refuses a zero-length DID this way; copied, not fixed.
    Empty,
    /// The TypeScript throws a `TypeError` (a DID that is not an object with a text `hex`).
    Type,
}

impl From<TypeError> for ShapeError {
    fn from(_: TypeError) -> Self {
        ShapeError::Type
    }
}

impl ShapeError {
    /// The TypeScript's message, where it is not the engine's own.
    pub fn message(&self) -> Option<&'static str> {
        match self {
            ShapeError::NotABackup => Some("not an OpenDiag backup file"),
            ShapeError::OddHex => Some("odd number of hex digits"),
            ShapeError::Empty => Some("index 0 out of range (length 0)"),
            ShapeError::Type => None,
        }
    }
}

/// `fromHex`: everything that is not a hex digit is dropped first.
fn from_hex(s: &[u16]) -> Result<Vec<u8>, ShapeError> {
    let digits: Vec<u8> = s.iter().filter_map(|&c| char::from_u32(u32::from(c))?.to_digit(16)).map(|d| d as u8).collect();
    if digits.len() % 2 != 0 {
        return Err(ShapeError::OddHex);
    }
    Ok(digits.as_chunks::<2>().0.iter().map(|[h, l]| h * 16 + l).collect())
}

fn hex_of(d: &Value) -> Result<Vec<u8>, ShapeError> {
    match d.get("hex") {
        Some(Value::Str(s)) => from_hex(s),
        _ => Err(ShapeError::Type),
    }
}

/// `Uint8Array.of(len >> 8, len & 0xff)`: `ToInt32`, then the low byte of each.
pub fn length_prefix(len: f64) -> [u8; 2] {
    // `ToInt32` keeps the low 32 bits of the truncated number. The cast does that for every number an `i64` holds (and is what the proof
    // covers); past that a remainder of a finite number is exact. NaN and the infinities come out as 0.
    let t = len.trunc();
    let low = if t.abs() < 9e18 { t as i64 as u32 } else { t.rem_euclid(4_294_967_296.0) as u32 };
    [(low >> 8) as u8, low as u8]
}

/// `canonicalBytes`: for each DID in order, two length bytes (from `len`, not counted) and then the bytes of `hex`.
pub fn canonical_bytes(dids: &[Value]) -> Result<Vec<u8>, ShapeError> {
    let mut out = Vec::new();
    for d in dids {
        if *d == Value::Null {
            return Err(ShapeError::Type);
        }
        out.extend_from_slice(&length_prefix(to_number(d.get("len"))?));
        out.extend(hex_of(d)?);
    }
    Ok(out)
}

/// `hashDids`.
pub fn hash_dids(dids: &[Value]) -> Result<String, ShapeError> {
    Ok(Sha256::digest(canonical_bytes(dids)?).iter().map(|b| format!("{b:02x}")).collect())
}

/// `verifyBackupHash`, for a backup whose `dids` is an array.
pub fn verify_backup_hash(b: &Value) -> Result<bool, ShapeError> {
    let Some(Value::Arr(dids)) = b.get("dids") else { return Err(ShapeError::Type) };
    let hash = hash_dids(dids)?;
    Ok(b.get("sha256").is_some_and(|s| s.str_is(&hash)))
}

/// `assertBackupShape`.
pub fn assert_backup_shape(b: &Value) -> Result<(), ShapeError> {
    let version = b.get("schema_version") == Some(&Value::Num(1.0));
    let (Some(Value::Arr(dids)), Some(Value::Str(_))) = (b.get("dids"), b.get("sha256")) else { return Err(ShapeError::NotABackup) };
    if !version {
        return Err(ShapeError::NotABackup);
    }
    for d in dids {
        if hex_of(d)?.is_empty() {
            return Err(ShapeError::Empty);
        }
    }
    Ok(())
}
