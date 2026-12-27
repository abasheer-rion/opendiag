//! The encrypted backup file `ODBK` v1, ported from `packages/core/src/pro/backup-archive.ts`: read it (`peek`, `open`), write it (`seal`).
//!
//! Layout, all numbers big-endian. Everything before the ciphertext is the header and is covered by the tag as additional data:
//!
//! ```text
//!    0   4  "ODBK"
//!    4   1  format version (1)
//!    5   1  flags (bit 0: the history is inside)
//!    6   1  key method (1 = scrypt)
//!    7   1  log2 of scrypt N (17 now; opening accepts 15 to 18)
//!    8   1  scrypt r (8)
//!    9   1  scrypt p (1)
//!   10   2  zero
//!   12  16  salt        28  12  nonce        40  4  label length M
//!   44   M  label block (JSON, readable without the passphrase, covered by the tag)
//!  44+M  4  ciphertext length C
//!  48+M  C  AES-256-GCM of the gzip of the JSON content
//! 48+M+C 16 tag
//! ```
//!
//! The file must be exactly that long. TypeScript is the reference and keeps writing the files; this is the shadow reader and a second writer.
//! The wording of every refusal is the TypeScript's, byte for byte. Nothing here logs, prints or stores a passphrase or a key.

use crate::json::{self, is_integer, u16s, Value};
use crate::layout::{self, LayoutError, FIXED, MAX_ARCHIVE_BYTES, MAX_META, TAG};
use crate::passphrase;
use aes_gcm::aead::{AeadInPlace, KeyInit, OsRng};
use aes_gcm::{Aes256Gcm, Key, Nonce, Tag};
use flate2::bufread::GzDecoder;
use flate2::write::GzEncoder;
use flate2::Compression;
use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use zeroize::Zeroizing;

pub const ARCHIVE_MAGIC: &[u8; 4] = b"ODBK";
pub const ARCHIVE_VERSION: u8 = 1;
pub const KDF_LOG_N: u8 = 17;
pub const KDF_MIN_LOG_N: u8 = 15;
pub const KDF_MAX_LOG_N: u8 = 18;
const SALT: usize = 16;
const IV: usize = 12;

/// The one message for a wrong passphrase, a changed file and a damaged file: the tag cannot tell them apart.
pub const OPEN_FAILED: &str = "That passphrase does not open this file, or the file was changed or damaged. Nothing was imported.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
    Format,
    Version,
    Limits,
    Open,
    Weak,
    Content,
}

impl Code {
    pub fn as_str(self) -> &'static str {
        match self {
            Code::Format => "format",
            Code::Version => "version",
            Code::Limits => "limits",
            Code::Open => "open",
            Code::Weak => "weak",
            Code::Content => "content",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ArchiveError {
    pub code: Code,
    pub message: String,
}

fn err<T>(message: &str, code: Code) -> Result<T, ArchiveError> {
    Err(ArchiveError { code, message: message.to_string() })
}

/// What is in the label block and is checked: the five members the TypeScript checks. The rest stays in `raw`.
#[derive(Clone, Debug, PartialEq)]
pub struct Meta {
    pub vin_hash: Vec<u16>,
    pub backups: f64,
    pub history_records: f64,
    pub raw: Value,
}

/// A file taken apart: sizes checked, the label block read, nothing decrypted.
#[derive(Debug)]
pub struct Parsed<'a> {
    pub flags: u8,
    pub log_n: u8,
    pub salt: &'a [u8],
    pub iv: &'a [u8],
    pub meta: Meta,
    /// Bytes 0 to `48 + M`: the additional data of the tag.
    pub head: &'a [u8],
    pub ct: &'a [u8],
    pub tag: &'a [u8],
}

/// `vinHash`: the first 16 hex characters of SHA-256 of `opendiag-archive-v1`, a zero byte, and the car number.
pub fn vin_hash(vin: &[u16]) -> String {
    let mut h = Sha256::new();
    h.update(b"opendiag-archive-v1\0");
    h.update(String::from_utf16_lossy(vin).as_bytes());
    let d = h.finalize();
    d.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

fn meta_of(label: &[u8]) -> Result<Meta, ArchiveError> {
    const DAMAGED: &str = "The label block of this backup file is damaged.";
    let Ok(raw) = json::parse_bytes(label) else { return err(DAMAGED, Code::Format) };
    let ok = raw.get("format").is_some_and(|f| f.str_is("opendiag-backup"))
        && raw.get("version").and_then(Value::as_f64) == Some(1.0)
        && raw.get("vinHash").is_some_and(Value::is_str)
        && raw.get("backups").and_then(Value::as_f64).is_some_and(is_integer)
        && raw.get("historyRecords").and_then(Value::as_f64).is_some_and(is_integer);
    if !ok {
        return err(DAMAGED, Code::Format);
    }
    Ok(Meta {
        vin_hash: raw.get("vinHash").and_then(Value::as_str16).unwrap_or_default().to_vec(),
        backups: raw.get("backups").and_then(Value::as_f64).unwrap_or(0.0),
        history_records: raw.get("historyRecords").and_then(Value::as_f64).unwrap_or(0.0),
        raw,
    })
}

/// `parse`: every size and header check, in the TypeScript's order. Decrypts nothing.
pub fn parse(b: &[u8]) -> Result<Parsed<'_>, ArchiveError> {
    if b.len() > MAX_ARCHIVE_BYTES {
        return err("This file is larger than a backup file may be.", Code::Limits);
    }
    // The TypeScript reads the magic with Node's "ascii" decoding, which drops the top bit of each byte. Mirrored here: `open` still fails on such
    // a file (the tag covers these bytes), but `peek` reads it. See docs/design/rust-core-backup.md.
    if b.len() < FIXED + 4 + TAG || b[0..4].iter().map(|c| c & 0x7f).ne(ARCHIVE_MAGIC.iter().copied()) {
        return err("This is not an OpenDiag backup file.", Code::Format);
    }
    if b[4] != ARCHIVE_VERSION {
        return err(&format!("This backup file is version {}. This app opens version {}.", b[4], ARCHIVE_VERSION), Code::Version);
    }
    if b[6] != 1 {
        return err("This backup file uses a key method this app does not know.", Code::Version);
    }
    let log_n = b[7];
    if b[5] & !1 != 0 || b[8] != 8 || b[9] != 1 || b[10] != 0 || b[11] != 0 {
        return err("This is not an OpenDiag backup file, or it is damaged.", Code::Format);
    }
    if !(1..=KDF_MAX_LOG_N).contains(&log_n) {
        return err("The file asks for key settings this app refuses.", Code::Limits);
    }
    let l = match layout::layout(b) {
        Ok(l) => l,
        Err(LayoutError::CutShortLabel) => return err("This backup file is cut short or damaged.", Code::Format),
        Err(LayoutError::CutShort) => return err("This backup file is cut short. Nothing was imported.", Code::Format),
        Err(LayoutError::ExtraBytes) => {
            return err("This backup file has extra bytes after its end, so it is not the file that was saved. Nothing was imported.", Code::Format)
        }
        // Checked above: the length is within the limit and long enough.
        Err(LayoutError::TooLarge) => return err("This file is larger than a backup file may be.", Code::Limits),
        Err(LayoutError::TooShort) => return err("This is not an OpenDiag backup file.", Code::Format),
    };
    let m = l.head_end - FIXED - 4;
    let meta = meta_of(&b[FIXED..FIXED + m])?;
    Ok(Parsed { flags: b[5], log_n, salt: &b[12..28], iv: &b[28..40], meta, head: &b[..l.head_end], ct: &b[l.head_end..l.ct_end], tag: &b[l.ct_end..l.total] })
}

/// `peekArchive`: the label block without the passphrase. NOT proven: nothing has checked the tag. Say which file this is, never trust it.
pub fn peek(b: &[u8]) -> Result<Meta, ArchiveError> {
    parse(b).map(|p| p.meta)
}

fn derive(pass: &[u8], salt: &[u8], log_n: u8) -> Result<Zeroizing<[u8; 32]>, ArchiveError> {
    let mut key = Zeroizing::new([0u8; 32]);
    // r = 8 and p = 1 are fixed by the format. An N the crate refuses cannot happen for 1..=18.
    let params = scrypt::Params::new(log_n, 8, 1, 32)
        .map_err(|_| ArchiveError { code: Code::Limits, message: "The file asks for key settings this app refuses.".into() })?;
    scrypt::scrypt(pass, salt, &params, &mut key[..])
        .map_err(|_| ArchiveError { code: Code::Limits, message: "The file asks for key settings this app refuses.".into() })?;
    Ok(key)
}

fn pass_bytes(p: &str) -> Zeroizing<Vec<u8>> {
    Zeroizing::new(passphrase::nfkc(p).into_bytes())
}

/// What `open` returns: the label block and the content, both parsed.
#[derive(Debug)]
pub struct Opened {
    pub meta: Meta,
    pub plain: Value,
}

#[derive(Clone, Copy, Debug)]
pub struct OpenOptions {
    /// Test only: accept a cheaper key method. The app uses the floor of 2^15.
    pub min_log_n: u8,
}

impl Default for OpenOptions {
    fn default() -> Self {
        OpenOptions { min_log_n: KDF_MIN_LOG_N }
    }
}

/// The checks that tie the label to the content: `schema` 1, `vin` a string, `entries` a list, and the label's counts and flag equal to the content's.
/// Shared by `open` and `seal`. `flags` is bit 0 of byte 5.
fn check_content(plain: &Value, meta: &Meta, flags: u8) -> Result<(), ArchiveError> {
    let schema_ok = plain.get("schema").and_then(Value::as_f64) == Some(1.0);
    let vin = plain.get("vin").and_then(Value::as_str16);
    let (true, Some(vin), Some(Value::Arr(entries))) = (schema_ok, vin, plain.get("entries")) else {
        return err("The file opened but its contents are not a backup. Nothing was imported.", Code::Content);
    };
    let entries = entries.len() as f64;
    // The TypeScript reads `plain.history?.records.length`: absent or null means none, and any other history without `records` throws
    // there. Here `history` must be absent, null, or an object with a list of records; everything else is refused.
    let history = plain.get("history").filter(|h| **h != Value::Null);
    let records = match history {
        None => Some(0.0),
        Some(h) => match h.get("records") {
            Some(Value::Arr(r)) => Some(r.len() as f64),
            _ => None,
        },
    };
    let Some(records) = records else { return err("The file opened but its label does not match its contents. Nothing was imported.", Code::Content) };
    let hash = u16s(&vin_hash(vin));
    if hash != meta.vin_hash || entries != meta.backups || records != meta.history_records || u8::from(history.is_some()) != (flags & 1) {
        return err("The file opened but its label does not match its contents. Nothing was imported.", Code::Content);
    }
    Ok(())
}

/// `gunzipSync` with `maxOutputLength`, as Node does it: one or more gzip members one after the other. After a member, a zero byte
/// ends the reading (padding is ignored); any other byte must start another member.
fn gunzip(body: &[u8], limit: usize) -> Result<Zeroizing<Vec<u8>>, ()> {
    let mut out = Zeroizing::new(Vec::new());
    let mut rest = body;
    loop {
        // One byte over the limit tells "exactly the limit" from "too long".
        let room = (limit + 1).saturating_sub(out.len()) as u64;
        let mut d = GzDecoder::new(&mut rest);
        (&mut d).take(room).read_to_end(&mut out).map_err(|_| ())?;
        if out.len() > limit {
            return Err(());
        }
        if matches!(rest.first(), None | Some(0)) {
            return Ok(out);
        }
    }
}

/// `openArchive`: decrypt, check the tag, and check the content. Any failure is `OPEN_FAILED` or a plain format message. Returns nothing on failure.
pub fn open(bytes: &[u8], passphrase: &str, o: OpenOptions) -> Result<Opened, ArchiveError> {
    let p = parse(bytes)?;
    if p.log_n < o.min_log_n {
        return err("The file asks for weaker key settings than this app accepts. Nothing was imported.", Code::Limits);
    }
    let units = passphrase.encode_utf16().count();
    if !(1..=1024).contains(&units) {
        return err(OPEN_FAILED, Code::Open);
    }
    let pass = pass_bytes(passphrase);
    let key = derive(&pass, p.salt, p.log_n)?;
    let mut body = Zeroizing::new(p.ct.to_vec());
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key[..]));
    if cipher.decrypt_in_place_detached(Nonce::from_slice(p.iv), p.head, &mut body, Tag::from_slice(p.tag)).is_err() {
        return err(OPEN_FAILED, Code::Open);
    }
    const UNREADABLE: &str = "The file opened but its contents are not readable. Nothing was imported.";
    let Ok(text) = gunzip(&body, MAX_ARCHIVE_BYTES) else { return err(UNREADABLE, Code::Content) };
    let Ok(plain) = json::parse_bytes(&text) else { return err(UNREADABLE, Code::Content) };
    check_content(&plain, &p.meta, p.flags)?;
    Ok(Opened { meta: p.meta, plain })
}

#[derive(Clone, Copy, Debug)]
pub struct SealOptions {
    /// Test only: a cheaper key method. The real default is 2^17.
    pub log_n: u8,
}

impl Default for SealOptions {
    fn default() -> Self {
        SealOptions { log_n: KDF_LOG_N }
    }
}

fn os_random(buf: &mut [u8]) {
    use aes_gcm::aead::rand_core::RngCore;
    OsRng.fill_bytes(buf);
}

/// Makes the file from the content and label block as JSON text, the way the TypeScript has already written them.
///
/// Stricter than the TypeScript on purpose: the label and the content must agree (the same checks `open` makes), so a file that could not be opened again is never made.
/// The salt and nonce come from the operating system.
pub fn seal(plain_json: &[u8], meta_json: &[u8], passphrase: &str, o: SealOptions) -> Result<Vec<u8>, ArchiveError> {
    seal_with_random(plain_json, meta_json, passphrase, o, &mut os_random)
}

/// The same with the salt and nonce supplied. Only the differential tests and known-answer tests call this, with obviously fake fixed bytes.
/// A fixed salt and nonce with a real passphrase would be a serious mistake: use [`seal`].
pub fn seal_with_random(
    plain_json: &[u8],
    meta_json: &[u8],
    passphrase: &str,
    o: SealOptions,
    random: &mut dyn FnMut(&mut [u8]),
) -> Result<Vec<u8>, ArchiveError> {
    if let Some(problem) = passphrase::first_problem(passphrase) {
        return err(problem, Code::Weak);
    }
    if !(1..=KDF_MAX_LOG_N).contains(&o.log_n) {
        return err("The file asks for key settings this app refuses.", Code::Limits);
    }
    if meta_json.len() > MAX_META {
        return err("The label block is too long.", Code::Limits);
    }
    let meta = meta_of(meta_json)?;
    let Ok(plain) = json::parse_bytes(plain_json) else {
        return err("The file opened but its contents are not readable. Nothing was imported.", Code::Content);
    };
    let flags = u8::from(plain.get("history").is_some_and(Value::truthy));
    check_content(&plain, &meta, flags)?;
    let body = {
        let mut gz = GzEncoder::new(Vec::new(), Compression::default());
        gz.write_all(plain_json)
            .map_err(|_| ArchiveError { code: Code::Content, message: "The file opened but its contents are not readable. Nothing was imported.".into() })?;
        Zeroizing::new(
            gz.finish().map_err(|_| ArchiveError {
                code: Code::Content,
                message: "The file opened but its contents are not readable. Nothing was imported.".into(),
            })?,
        )
    };
    if !layout::body_fits(body.len()) {
        return err("This backup is larger than a backup file may be.", Code::Limits);
    }
    let mut salt = [0u8; SALT];
    let mut iv = [0u8; IV];
    random(&mut salt);
    random(&mut iv);
    let mut head = Vec::with_capacity(FIXED + meta_json.len() + 4);
    head.extend_from_slice(ARCHIVE_MAGIC);
    head.extend_from_slice(&[ARCHIVE_VERSION, flags, 1, o.log_n, 8, 1, 0, 0]);
    head.extend_from_slice(&salt);
    head.extend_from_slice(&iv);
    head.extend_from_slice(&(meta_json.len() as u32).to_be_bytes());
    head.extend_from_slice(meta_json);
    head.extend_from_slice(&(body.len() as u32).to_be_bytes());
    let pass = pass_bytes(passphrase);
    let key = derive(&pass, &salt, o.log_n)?;
    let cipher = Aes256Gcm::new(Key::<Aes256Gcm>::from_slice(&key[..]));
    let mut ct = body.to_vec();
    let tag = cipher
        .encrypt_in_place_detached(Nonce::from_slice(&iv), &head, &mut ct)
        .map_err(|_| ArchiveError { code: Code::Limits, message: "This backup is larger than a backup file may be.".into() })?;
    let mut out = head;
    out.extend_from_slice(&ct);
    out.extend_from_slice(&tag);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gz(b: &[u8]) -> Vec<u8> {
        let mut e = GzEncoder::new(Vec::new(), Compression::default());
        e.write_all(b).unwrap();
        e.finish().unwrap()
    }

    #[test]
    fn gunzip_limit_is_exact() {
        let body = gz(&[7u8; 100]);
        assert_eq!(gunzip(&body, 100).unwrap().len(), 100);
        assert!(gunzip(&body, 99).is_err());
        let two = [gz(&[1u8; 60]), gz(&[2u8; 40])].concat();
        assert_eq!(gunzip(&two, 100).unwrap().len(), 100);
        assert!(gunzip(&two, 99).is_err());
    }

    #[test]
    fn gunzip_trailing_bytes_follow_node() {
        let mut body = gz(b"abc");
        body.extend_from_slice(&[0, 0, 9, 9]);
        assert_eq!(&gunzip(&body, 100).unwrap()[..], b"abc");
        let mut bad = gz(b"abc");
        bad.push(0x1f);
        assert!(gunzip(&bad, 100).is_err());
        let mut junk = gz(b"abc");
        junk.extend_from_slice(&[9, 9]);
        assert!(gunzip(&junk, 100).is_err());
        assert!(gunzip(b"", 100).is_err());
        assert!(gunzip(b"not gzip at all", 100).is_err());
    }
}
