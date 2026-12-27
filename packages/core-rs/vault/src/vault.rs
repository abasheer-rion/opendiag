//! `Vault` of `pro/vault.ts` as pure functions over the files the host read.

use crate::js::{self, greater, object, stringify, stringify_pretty, to_number, u16s, Value};
use opendiag_link::js::num_to_string;
use sha2::{Digest, Sha256};

const ZERO: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub const DAMAGED_FOLDER: &str =
    "The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again.";
pub const NUMBER_TAKEN: &str = "A saved file with that number already exists. Nothing was changed on the car.";
pub const NOT_READ_BACK: &str = "The saved backup did not read back the same. Nothing was changed on the car.";
pub const FAILED_CHECK: &str = "The saved backup failed its own check. Nothing was changed on the car.";
pub const NO_SUCH_ID: &str = "No saved backup with that id.";

const CHANGED: &str = "file was changed after it was saved";
const NOT_FOLLOWING: &str = "does not follow the file before it";
const BAD_CONTENTS: &str = "contents do not match their hash";
const UNREADABLE: &str = "file cannot be read";

/// One file as the host's storage gives it. `text: None` is a name whose read answered nothing.
#[derive(Clone, Debug)]
pub struct File {
    pub name: String,
    pub text: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum VaultError {
    /// The TypeScript's `VaultError`, with its message.
    Vault(String),
    /// The TypeScript throws a `TypeError` here (a hand-made file with an object where a number or a time should be).
    Type,
}

impl From<js::TypeError> for VaultError {
    fn from(_: js::TypeError) -> Self {
        VaultError::Type
    }
}

fn refuse<T>(m: &str) -> Result<T, VaultError> {
    Err(VaultError::Vault(m.to_string()))
}

fn sha256_hex(text: &str) -> String {
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

struct Row<'a> {
    name: &'a str,
    /// `None` when the file could not be read as an entry.
    entry: Option<Value>,
    problem: Option<&'static str>,
}

/// `/^\d{6}-.*\.json$/`: `.` takes no line terminator.
fn is_entry_name(n: &str) -> bool {
    let b = n.as_bytes();
    b.len() >= 12 && b[..6].iter().all(u8::is_ascii_digit) && b[6] == b'-' && n.ends_with(".json") && !n.contains(['\n', '\r', '\u{2028}', '\u{2029}'])
}

/// The hash of an entry without its `sha` member, or `None` where no `sha` could ever equal it (not an object).
fn entry_sha(e: &Value) -> Option<String> {
    match e {
        Value::Obj(m) => {
            let rest = m.iter().filter(|(k, _)| !k.iter().copied().eq("sha".encode_utf16())).cloned().collect();
            Some(sha256_hex(&stringify(&object(rest))))
        }
        _ => None,
    }
}

fn entries(files: &[File]) -> Vec<Row<'_>> {
    let mut out = Vec::new();
    // What the next entry's `prev` must be. `None` is `undefined`: the entry before had no `sha`.
    let mut prev: Option<Value> = Some(Value::str(ZERO));
    for f in files.iter().filter(|f| is_entry_name(&f.name)) {
        // `null` cannot be taken apart, so it is unreadable like text that is not JSON.
        let Some(e) = js::parse(f.text.as_deref().unwrap_or("")).filter(|e| *e != Value::Null) else {
            out.push(Row { name: &f.name, entry: None, problem: Some(UNREADABLE) });
            continue;
        };
        let sealed = matches!((entry_sha(&e), e.get("sha")), (Some(h), Some(s)) if s.str_is(&h));
        // `!==`: two parsed objects or arrays are never the same one.
        let follows = match (e.get("prev"), &prev) {
            (None, None) => true,
            (Some(Value::Arr(_) | Value::Obj(_)), _) => false,
            (Some(a), Some(b)) => a == b,
            _ => false,
        };
        let problem = if !sealed {
            Some(CHANGED)
        } else if !follows {
            Some(NOT_FOLLOWING)
        } else {
            // `JSON.stringify(undefined)` is undefined, which `TextEncoder` turns into no bytes.
            let payload = e.get("payload").map(stringify).unwrap_or_default();
            let ok = e.get("payloadSha256").is_some_and(|s| s.str_is(&sha256_hex(&payload)));
            (!ok).then_some(BAD_CONTENTS)
        };
        prev = e.get("sha").cloned();
        out.push(Row { name: &f.name, entry: Some(e), problem });
    }
    out
}

/// The entry, when JavaScript would take it as one (truthy).
fn held<'a>(r: &'a Row<'_>) -> Option<&'a Value> {
    r.entry.as_ref().filter(|e| e.truthy())
}

fn member(out: &mut Vec<(Vec<u16>, Value)>, k: &str, v: Option<&Value>) {
    if let Some(v) = v {
        out.push((u16s(k), v.clone()));
    }
}

/// `list()`: every file with a flag, as the array of `VaultMeta` (an `undefined` member is left out, as `JSON.stringify` leaves it).
pub fn list(files: &[File]) -> Value {
    Value::Arr(
        entries(files)
            .iter()
            .map(|r| {
                let mut m = Vec::new();
                match held(r) {
                    None => {
                        m.push((u16s("id"), Value::str(r.name)));
                        m.push((u16s("seq"), Value::Num(0.0)));
                        m.push((u16s("kind"), Value::str("fault-snapshot")));
                        m.push((u16s("label"), Value::str(r.name)));
                        m.push((u16s("created"), Value::str("")));
                        m.push((u16s("ok"), Value::Bool(false)));
                        m.push((u16s("problem"), Value::str(r.problem.unwrap_or("unreadable"))));
                    }
                    Some(e) => {
                        for k in ["id", "seq", "kind", "label", "created"] {
                            member(&mut m, k, e.get(k));
                        }
                        m.push((u16s("ok"), Value::Bool(r.problem.is_none())));
                        if let Some(p) = r.problem {
                            m.push((u16s("problem"), Value::str(p)));
                        }
                    }
                }
                object(m)
            })
            .collect(),
    )
}

/// The part of `health()` that comes from the files: how many are damaged and the newest `created`. Room and writability are the host's.
pub fn health(files: &[File]) -> Result<(usize, Option<Value>), VaultError> {
    let all = entries(files);
    let damaged = all.iter().filter(|r| r.problem.is_some()).count();
    let mut newest: Option<&Value> = None;
    for r in &all {
        let Some(e) = held(r) else { continue };
        let created = e.get("created");
        if !newest.is_some_and(Value::truthy) || greater(created, newest)? {
            newest = created;
        }
    }
    Ok((damaged, newest.filter(|v| v.truthy()).cloned()))
}

fn load_from<'a>(all: &'a [Row<'_>], id: &Value) -> Result<&'a Value, VaultError> {
    let hit = all.iter().find(|r| match r.entry.as_ref().and_then(|e| e.get("id")) {
        Some(Value::Arr(_) | Value::Obj(_)) | None => false,
        Some(v) => v == id,
    });
    match hit.and_then(|r| held(r).map(|e| (e, r.problem))) {
        None => refuse(NO_SUCH_ID),
        Some((_, Some(p))) => refuse(&format!("That backup cannot be trusted: {p}.")),
        Some((e, None)) => Ok(e),
    }
}

/// `load(id)`: the entry with its hashes checked. A bad file is an error, never an answer.
pub fn load(files: &[File], id: &str) -> Result<Value, VaultError> {
    load_from(&entries(files), &Value::str(id)).cloned()
}

/// What the host gives to save. `payload` is `JSON.stringify(payload)`, `None` for `undefined`; `id` and `created` come from the host.
#[derive(Clone, Debug)]
pub struct SaveRequest<'a> {
    pub kind: &'a str,
    /// UTF-16, as JavaScript holds it: a label cut through an emoji is written as an escape, not replaced.
    pub label: &'a [u16],
    pub vin: Option<&'a [u16]>,
    pub payload: Option<&'a str>,
    pub id: &'a str,
    pub created: &'a str,
}

/// The file the host must write, whole. Saved only once [`check_saved`] agrees.
#[derive(Clone, Debug, PartialEq)]
pub struct Planned {
    pub name: String,
    pub text: String,
    /// The `VaultMeta` that `save` returns.
    pub meta: Value,
    id: String,
    sha: String,
}

/// The first half of `save`: refuse a damaged folder or a taken name, and make the file.
pub fn plan_save(files: &[File], r: &SaveRequest) -> Result<Planned, VaultError> {
    let all = entries(files);
    if all.iter().any(|x| x.problem.is_some()) {
        return refuse(DAMAGED_FOLDER);
    }
    let last = all.last().and_then(|x| x.entry.as_ref());
    // Next number comes from the file names too, so an unreadable last file is never overwritten.
    let mut top = match last.and_then(|e| e.get("seq")).filter(|s| **s != Value::Null) {
        Some(s) => to_number(Some(s))?,
        None => 0.0,
    };
    for x in &all {
        let n = x.name.get(..6).and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0);
        // `Math.max`: a NaN stays.
        if n > top {
            top = n;
        }
    }
    let seq = top + 1.0;
    let payload = match r.payload {
        Some(p) => Some(js::parse(p).ok_or(VaultError::Type)?),
        None => None,
    };
    let prev = last.and_then(|e| e.get("sha")).filter(|s| **s != Value::Null).cloned().unwrap_or_else(|| Value::str(ZERO));
    let mut body = vec![
        (u16s("schema"), Value::Num(1.0)),
        (u16s("id"), Value::str(r.id)),
        (u16s("seq"), Value::Num(seq)),
        (u16s("kind"), Value::str(r.kind)),
        (u16s("label"), Value::Str(r.label.to_vec())),
        (u16s("vin"), r.vin.map_or(Value::Null, |v| Value::Str(v.to_vec()))),
        (u16s("created"), Value::str(r.created)),
    ];
    let payload_sha = sha256_hex(&payload.as_ref().map(stringify).unwrap_or_default());
    member(&mut body, "payload", payload.as_ref());
    body.push((u16s("payloadSha256"), Value::str(&payload_sha)));
    body.push((u16s("prev"), prev));
    let sha = sha256_hex(&stringify(&object(body.clone())));
    body.push((u16s("sha"), Value::str(&sha)));
    let number = num_to_string(seq);
    let name = format!("{number:0>6}-{}.json", r.kind);
    if files.iter().any(|f| f.name == name && f.text.is_some()) {
        return refuse(NUMBER_TAKEN);
    }
    let meta = object(vec![
        (u16s("id"), Value::str(r.id)),
        (u16s("seq"), Value::Num(seq)),
        (u16s("kind"), Value::str(r.kind)),
        (u16s("label"), Value::Str(r.label.to_vec())),
        (u16s("created"), Value::str(r.created)),
        (u16s("ok"), Value::Bool(true)),
    ]);
    Ok(Planned { name, text: stringify_pretty(&object(body)), meta, id: r.id.to_string(), sha })
}

/// The second half of `save`, given the folder as read after the write: the same bytes are back, and the entry loads and passes.
pub fn check_saved(files: &[File], planned: &Planned) -> Result<Value, VaultError> {
    let back = files.iter().find(|f| f.name == planned.name).and_then(|f| f.text.as_deref());
    if back != Some(planned.text.as_str()) {
        return refuse(NOT_READ_BACK);
    }
    let all = entries(files);
    let again = load_from(&all, &Value::str(&planned.id))?;
    if !again.get("sha").is_some_and(|s| s.str_is(&planned.sha)) {
        return refuse(FAILED_CHECK);
    }
    Ok(planned.meta.clone())
}
