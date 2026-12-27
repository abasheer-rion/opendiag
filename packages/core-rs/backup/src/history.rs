//! The hash-chain check of the car history, ported from `verifyRecords`, `recordSha`, `anchorSha` and `canonJson` in
//! `packages/core/src/pro/history-store.ts`. Pure: records in, a verdict out. It reads no folder and writes nothing.
//!
//! The wording of every problem is the TypeScript's, byte for byte. TypeScript stays the reference.

use crate::json::{is_integer, js_number, u16s, write_canon, write_string, Value};
use sha2::{Digest, Sha256};
use std::cmp::Ordering;
use std::collections::BTreeMap;
use subtle::ConstantTimeEq;

pub const HISTORY_SCHEMA: f64 = 1.0;
pub const HISTORY_GENESIS: &str = "0000000000000000000000000000000000000000000000000000000000000000";
pub const MAX_SEQ: f64 = 999_999.0;
const KINDS: [&str; 5] = ["scan", "clear", "coding", "backup", "note"];

#[derive(Clone, Debug, PartialEq)]
pub struct ChainResult {
    pub ok: bool,
    pub problem: Option<String>,
    /// `badSeq`. A float because the TypeScript reads it from the record, where it can be any number.
    pub bad_seq: Option<f64>,
}

impl ChainResult {
    fn bad(problem: impl Into<String>, bad_seq: f64) -> Self {
        ChainResult { ok: false, problem: Some(problem.into()), bad_seq: Some(bad_seq) }
    }
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let d = Sha256::digest(bytes);
    let mut s = String::with_capacity(64);
    for b in d {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// `canonJson(withoutSha(v))`: the object with its top-level `sha` member left out.
fn canon_without_sha(v: &Value) -> String {
    let mut out = String::new();
    match v {
        Value::Obj(m) => {
            out.push('{');
            let mut first = true;
            for (k, x) in m {
                if k.iter().copied().eq("sha".encode_utf16()) {
                    continue;
                }
                if !first {
                    out.push(',');
                }
                first = false;
                write_string(&mut out, k);
                out.push(':');
                write_canon(&mut out, x);
            }
            out.push('}');
        }
        other => write_canon(&mut out, other),
    }
    out
}

/// `recordSha`: SHA-256 of the canonical text of the record without its `sha`, as 64 lower-case hex characters.
pub fn record_sha(r: &Value) -> String {
    sha256_hex(canon_without_sha(r).as_bytes())
}

/// `anchorSha`: the same rule for the prune note.
pub fn anchor_sha(a: &Value) -> String {
    record_sha(a)
}

/// `sameHex`: equal length (in UTF-16 units) and equal bytes, compared without an early exit.
///
/// TypeScript difference, kept visible: when the two strings have the same number of UTF-16 units but different numbers of UTF-8 bytes
/// (a "hash" made of non-ASCII characters), Node's `timingSafeEqual` throws a RangeError. Here that is simply "not equal", which is what the
/// caller wants (a changed record). The differential test lists these cases as `ts-throws`, not as a mismatch.
pub fn same_hex(a: &[u16], b: &[u16]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let (sa, sb) = (String::from_utf16_lossy(a), String::from_utf16_lossy(b));
    if sa.len() != sb.len() {
        return false;
    }
    bool::from(sa.as_bytes().ct_eq(sb.as_bytes()))
}

/// The case where Node's `timingSafeEqual` throws: the same number of UTF-16 units, a different number of UTF-8 bytes. The head note and
/// prune note compare inside a `try`, so TypeScript reports them as unreadable.
fn compare_throws(a: &[u16], b: &[u16]) -> bool {
    a.len() == b.len() && String::from_utf16_lossy(a).len() != String::from_utf16_lossy(b).len()
}

fn is_hex64(s: &[u16]) -> bool {
    s.len() == 64 && s.iter().all(|c| matches!(*c, 0x30..=0x39 | 0x61..=0x66))
}

fn num_in(v: Option<&Value>, lo: f64, hi: Option<f64>) -> bool {
    match v.and_then(Value::as_f64) {
        Some(n) => is_integer(n) && n >= lo && hi.is_none_or(|h| n <= h),
        None => false,
    }
}

/// `anchorShapeOk`. `a` is truthy here (the caller skips a falsy anchor).
fn anchor_shape_ok(a: &Value) -> bool {
    a.is_obj()
        && a.get("schema").and_then(Value::as_f64) == Some(1.0)
        && num_in(a.get("firstSeq"), 2.0, Some(MAX_SEQ))
        && num_in(a.get("prunedCount"), 1.0, None)
        && a.get("prevSha").and_then(Value::as_str16).is_some_and(is_hex64)
        && a.get("sha").is_some_and(Value::is_str)
}

/// `bodyShapeOk`, run after `kind` is known to be one of the five.
fn body_shape_ok(r: &Value) -> bool {
    let (Some(b), Some(s)) = (r.get("body"), r.get("safety")) else { return false };
    if !b.is_obj() || !s.is_obj() {
        return false;
    }
    let g = |k: &str| b.get(k);
    let arr = |k: &str| g(k).is_some_and(Value::is_arr);
    let string = |k: &str| g(k).is_some_and(Value::is_str);
    let kind = r.get("kind").and_then(Value::as_str16).map(String::from_utf16_lossy).unwrap_or_default();
    match kind.as_str() {
        "scan" => {
            arr("modules")
                && arr("coding")
                && arr("notRead")
                && arr("codingUnread")
                && g("odometer").is_some_and(Value::is_obj)
                && matches!(g("modules"), Some(Value::Arr(ms)) if ms.iter().all(|m| m.is_obj() && m.get("faults").is_some_and(Value::is_arr) && m.get("ident").is_some_and(Value::is_obj)))
        }
        "clear" => arr("before") && string("beforeScanId") && string("jobId"),
        "coding" => string("jobId") && g("address").is_some_and(Value::is_num) && g("did").is_some_and(Value::is_num),
        "note" => string("text") && g("log").is_none_or(is_log_pointer),
        _ => string("state") && string("message"),
    }
}

/// `isLogPointer` from `log-file.ts`: file name `log-<word chars . ->.odlog` with no `..`, and the other members of the right type.
fn is_log_pointer(v: &Value) -> bool {
    if !v.is_obj() {
        return false;
    }
    let file_ok = v.get("file").and_then(Value::as_str16).is_some_and(|f| {
        let s = String::from_utf16_lossy(f);
        // A lone surrogate becomes U+FFFD in the lossy string, which is not a word character either way, so the answer is the same.
        let Some(mid) = s.strip_prefix("log-").and_then(|x| x.strip_suffix(".odlog")) else { return false };
        !mid.is_empty() && mid.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')) && !s.contains("..")
    });
    file_ok
        && v.get("head").is_some_and(Value::is_str)
        && v.get("rows").is_some_and(Value::is_num)
        && v.get("profile").is_some_and(Value::is_str)
        && v.get("profileName").is_some_and(Value::is_str)
        && v.get("durationMs").is_some_and(Value::is_num)
        && v.get("stop").is_some_and(Value::is_str)
}

/// `verifyRecords`: the chain check. `records` is the list as read; `anchor` is the prune note if there is one; `vin`, when given, must
/// match every record. Same order of checks, same words, same `badSeq` as the TypeScript.
pub fn verify_records(records: &[Value], anchor: Option<&Value>, vin: Option<&[u16]>) -> ChainResult {
    let anchor = anchor.filter(|a| a.truthy());
    if let Some(a) = anchor {
        if !anchor_shape_ok(a) {
            return ChainResult::bad("the prune note has a layout this version does not know", 1.0);
        }
    }
    let mut prev: Vec<u16> = match anchor.and_then(|a| a.get("prevSha")).and_then(Value::as_str16) {
        Some(p) => p.to_vec(),
        None => u16s(HISTORY_GENESIS),
    };
    let mut seq: f64 = anchor.and_then(|a| a.get("firstSeq")).and_then(Value::as_f64).unwrap_or(1.0) - 1.0;
    if records.len() as f64 > MAX_SEQ {
        return ChainResult::bad("there are more records than the file names can number", MAX_SEQ);
    }
    for r in records {
        let bad = |problem: &str| {
            let at = r.get("seq").and_then(Value::as_f64).unwrap_or(seq + 1.0);
            ChainResult::bad(problem, at)
        };
        // Anything that is not an object has no `schema`, so this also covers null, numbers, text and lists.
        if r.get("schema").and_then(Value::as_f64) != Some(HISTORY_SCHEMA) {
            return bad("a record has a layout this version does not know");
        }
        let kind_ok = r.get("kind").and_then(Value::as_str16).is_some_and(|k| KINDS.iter().any(|n| k.iter().copied().eq(n.encode_utf16())));
        let str_of = |k: &str| r.get(k).and_then(Value::as_str16);
        let (true, Some(_), Some(rvin), Some(sha), Some(rprev)) = (kind_ok, str_of("t"), str_of("vin"), str_of("sha"), str_of("prev")) else {
            return bad("a record is missing a field");
        };
        let rseq = r.get("seq").and_then(Value::as_f64);
        if !rseq.is_some_and(|n| is_integer(n) && (1.0..=MAX_SEQ).contains(&n)) {
            return bad("a record has a number outside the allowed range");
        }
        let rseq = rseq.unwrap_or(0.0);
        if !body_shape_ok(r) {
            return bad("a record body has a layout this version does not know");
        }
        match rseq.total_cmp(&(seq + 1.0)) {
            Ordering::Greater => return bad(&format!("a record is missing before number {}", js_number(rseq))),
            Ordering::Less => return bad("records are out of order"),
            Ordering::Equal => {}
        }
        if !same_hex(&u16s(&record_sha(r)), sha) {
            return bad("a record was changed after it was saved");
        }
        if !same_hex(rprev, &prev) {
            return bad("a record does not follow the one before it");
        }
        if let Some(v) = vin {
            if rvin != v {
                return bad("a record belongs to another car");
            }
        }
        prev = sha.to_vec();
        seq = rseq;
    }
    ChainResult { ok: true, problem: None, bad_seq: None }
}

// ---- the folder check (`HistoryStore.load`) -------------------------------------------------------------------

const ANCHOR: &str = "anchor.json";
const HEAD: &str = "head.json";

/// The verdict on a history folder, as far as it depends only on the files (size limits, the screen line and "can it be written" stay in TypeScript).
#[derive(Clone, Debug, PartialEq)]
pub struct FolderCheck {
    pub problem: Option<String>,
    pub bad_seq: Option<f64>,
    /// Records that could be read and are part of the live chain.
    pub count: usize,
    /// UTF-8 bytes of the record files as read.
    pub bytes: usize,
    /// Meaningful when `problem` is `None`.
    pub head_seq: f64,
    pub head: Vec<u16>,
}

/// `NNNNNN-<lower case letters>.json`.
pub fn parse_name(n: &str) -> Option<(f64, &str)> {
    let stem = n.strip_suffix(".json")?;
    let (num, kind) = stem.split_once('-')?;
    if num.len() != 6 || !num.bytes().all(|c| c.is_ascii_digit()) || kind.is_empty() || !kind.bytes().all(|c| c.is_ascii_lowercase()) {
        return None;
    }
    Some((num.parse().ok()?, kind))
}

fn read_anchor(text: &str) -> Result<Value, &'static str> {
    const UNREADABLE: &str = "the prune note cannot be read";
    let a = crate::json::parse(text).map_err(|_| UNREADABLE)?;
    if a == Value::Null {
        return Err(UNREADABLE);
    }
    let want = u16s(&anchor_sha(&a));
    let sha = a.get("sha").and_then(Value::as_str16).filter(|_| a.get("schema").and_then(Value::as_f64) == Some(1.0));
    if sha.is_some_and(|s| compare_throws(&want, s)) {
        return Err(UNREADABLE);
    }
    if !sha.is_some_and(|s| same_hex(&want, s)) {
        return Err("the prune note was changed after it was saved");
    }
    Ok(a)
}

/// `load`: every record file in name order, the prune note, the chain, then the head note. `files` maps a file name to its bytes.
///
/// Stricter than TypeScript in one crafted case: a head note whose `seq` is there but is not a number is "cannot be read"
/// (JavaScript would compare it after converting it).
pub fn check_folder(files: &BTreeMap<String, Vec<u8>>, vin: &[u16]) -> FolderCheck {
    let text = |n: &str| files.get(n).map(|b| String::from_utf8_lossy(b));
    let mut problem: Option<String> = None;
    let mut bad_seq: Option<f64> = None;
    let anchor = match text(ANCHOR).map(|t| read_anchor(&t)) {
        None => None,
        Some(Ok(a)) => Some(a),
        Some(Err(p)) => {
            problem = Some(p.to_string());
            None
        }
    };
    let first_seq = anchor.as_ref().and_then(|a| a.get("firstSeq")).and_then(Value::as_f64);
    let mut records = Vec::new();
    let mut bytes = 0;
    for (name, raw) in files {
        let Some((seq, kind)) = parse_name(name) else { continue };
        let t = String::from_utf8_lossy(raw);
        bytes += t.len();
        match crate::json::parse(&t) {
            Ok(r) if r != Value::Null => {
                let rseq = r.get("seq").and_then(Value::as_f64);
                if rseq != Some(seq) || !r.get("kind").is_some_and(|k| k.str_is(kind)) {
                    problem.get_or_insert_with(|| format!("file {name} does not match its own number or kind"));
                    bad_seq = bad_seq.or(rseq);
                }
                // Left over from an interrupted prune: covered by the prune note, so not part of the live chain.
                if rseq.zip(first_seq).is_some_and(|(s, f)| s < f) {
                    continue;
                }
                records.push(r);
            }
            _ => {
                problem.get_or_insert_with(|| format!("file {name} cannot be read"));
                bad_seq = bad_seq.or(Some(seq));
            }
        }
    }
    if problem.is_none() {
        let c = verify_records(&records, anchor.as_ref(), Some(vin));
        if !c.ok {
            problem = c.problem;
            bad_seq = c.bad_seq;
        }
    }
    let last = records.last();
    let head_seq = last.and_then(|r| r.get("seq")).and_then(Value::as_f64).unwrap_or_else(|| first_seq.map_or(0.0, |f| f - 1.0));
    let head = last
        .and_then(|r| r.get("sha"))
        .or_else(|| anchor.as_ref().and_then(|a| a.get("prevSha")))
        .and_then(Value::as_str16)
        .map_or_else(|| u16s(HISTORY_GENESIS), <[u16]>::to_vec);
    if problem.is_none() {
        match text(HEAD) {
            None => {
                if records.len() > 1 {
                    problem = Some("the head note is missing".to_string());
                    bad_seq = Some(head_seq);
                }
            }
            Some(t) => {
                if let Some(p) = head_problem(&t, head_seq, &head) {
                    problem = Some(p.to_string());
                    if p != HEAD_UNREADABLE {
                        bad_seq = Some(head_seq);
                    }
                }
            }
        }
    }
    FolderCheck { problem, bad_seq, count: records.len(), bytes, head_seq, head }
}

const HEAD_UNREADABLE: &str = "the head note cannot be read";

fn head_problem(text: &str, head_seq: f64, head: &[u16]) -> Option<&'static str> {
    let Ok(h) = crate::json::parse(text) else { return Some(HEAD_UNREADABLE) };
    if h == Value::Null {
        return Some(HEAD_UNREADABLE);
    }
    let seq = match h.get("seq") {
        None => return None,
        Some(Value::Num(n)) => *n,
        Some(_) => return Some(HEAD_UNREADABLE),
    };
    let sha = h.get("sha").and_then(Value::as_str16);
    if seq == head_seq && sha.is_some_and(|s| compare_throws(s, head)) {
        Some(HEAD_UNREADABLE)
    } else if seq > head_seq {
        Some("the newest records are missing")
    } else if seq < head_seq - 1.0 {
        Some("the head note is behind the records")
    } else if seq == head_seq && !sha.is_some_and(|s| same_hex(s, head)) {
        // A `sha` that is not text is "not equal", as in TypeScript.
        Some("the head note does not match the newest record")
    } else {
        None
    }
}
