//! Test tool only, never shipped: answers one command per line on standard input, one line per command on standard output, so the
//! TypeScript differential test can ask the Rust code the same questions it asks the TypeScript. Every byte string travels as hex.
//!
//! Commands (`-` stands for an empty argument):
//!   canon HEXJSON                         -> OK HEXCANON | ERR
//!   recsha HEXJSON                        -> OK HEXSHA | ERR
//!   vinhash HEXJSON(string)               -> OK HEX16 | ERR
//!   pass HEXPASS                          -> OK | WEAK HEXMESSAGE
//!   folder HEXJSON({files,vin})           -> OK HEXPROBLEM|- BADSEQ COUNT BYTES HEADSEQ HEAD
//!   verify HEXJSON({records,anchor?,vin?})-> OK  or  BAD HEXPROBLEM BADSEQ
//!   peek HEXFILE                          -> OK HEXCANON(meta) | ERR CODE HEXMESSAGE
//!   open HEXFILE HEXPASS MINLOGN          -> OK HEXCANON(meta) HEXCANON(plain) | ERR CODE HEXMESSAGE
//!   seal LOGN HEXSALT HEXNONCE HEXPASS HEXMETA HEXPLAIN -> OK HEXFILE | ERR CODE HEXMESSAGE   (fixed salt and nonce: test only)
use opendiag_backup::archive::{self, ArchiveError, OpenOptions, SealOptions};
use opendiag_backup::history::{check_folder, record_sha, verify_records};
use opendiag_backup::json::{self, canon, js_number, Value};
use std::io::{BufRead, Write};

fn unhex(s: &str) -> Option<Vec<u8>> {
    if s == "-" {
        return Some(Vec::new());
    }
    if s.len() % 2 != 0 {
        return None;
    }
    (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).ok()).collect()
}

fn hex(b: &[u8]) -> String {
    if b.is_empty() {
        return "-".into();
    }
    b.iter().map(|x| format!("{x:02x}")).collect()
}

fn e(x: ArchiveError) -> String {
    format!("ERR {} {}", x.code.as_str(), hex(x.message.as_bytes()))
}

fn run(line: &str) -> String {
    let a: Vec<&str> = line.split(' ').collect();
    let arg = |i: usize| a.get(i).and_then(|s| unhex(s));
    match a[0] {
        "canon" => match arg(1).and_then(|b| json::parse_bytes(&b).ok()) {
            Some(v) => format!("OK {}", hex(canon(&v).as_bytes())),
            None => "ERR".into(),
        },
        "recsha" => match arg(1).and_then(|b| json::parse_bytes(&b).ok()) {
            Some(v) => format!("OK {}", record_sha(&v)),
            None => "ERR".into(),
        },
        "vinhash" => match arg(1).and_then(|b| json::parse_bytes(&b).ok()) {
            Some(Value::Str(s)) => format!("OK {}", archive::vin_hash(&s)),
            _ => "ERR".into(),
        },
        "pass" => match arg(1).and_then(|b| String::from_utf8(b).ok()) {
            Some(p) => match opendiag_backup::passphrase::first_problem(&p) {
                None => "OK".into(),
                Some(m) => format!("WEAK {}", hex(m.as_bytes())),
            },
            None => "ERR".into(),
        },
        "verify" => {
            let Some(v) = arg(1).and_then(|b| json::parse_bytes(&b).ok()) else { return "ERR".into() };
            let Some(Value::Arr(records)) = v.get("records") else { return "ERR".into() };
            let anchor = v.get("anchor");
            let vin = v.get("vin").and_then(Value::as_str16);
            let r = verify_records(records, anchor, vin);
            if r.ok {
                "OK".into()
            } else {
                let at = r.bad_seq.map(|n| if n.is_finite() { js_number(n) } else { "null".into() }).unwrap_or_else(|| "-".into());
                format!("BAD {} {}", hex(r.problem.unwrap_or_default().as_bytes()), at)
            }
        }
        "folder" => {
            let Some(v) = arg(1).and_then(|b| json::parse_bytes(&b).ok()) else { return "ERR".into() };
            let (Some(Value::Obj(files)), Some(vin)) = (v.get("files"), v.get("vin").and_then(Value::as_str16)) else { return "ERR".into() };
            let mut map = std::collections::BTreeMap::new();
            for (name, body) in files {
                let Some(b) = body.as_str16() else { return "ERR".into() };
                map.insert(String::from_utf16_lossy(name), String::from_utf16_lossy(b).into_bytes());
            }
            let c = check_folder(&map, vin);
            let at = c.bad_seq.map_or_else(|| "-".into(), js_number);
            let head = if c.problem.is_none() { format!("{} {}", js_number(c.head_seq), String::from_utf16_lossy(&c.head)) } else { "- -".into() };
            format!("OK {} {} {} {} {}", c.problem.map_or_else(|| "-".into(), |p| hex(p.as_bytes())), at, c.count, c.bytes, head)
        }
        "peek" => match arg(1) {
            Some(f) => match archive::peek(&f) {
                Ok(m) => format!("OK {}", hex(canon(&m.raw).as_bytes())),
                Err(x) => e(x),
            },
            None => "ERR".into(),
        },
        "open" => {
            let (Some(f), Some(p), Some(m)) = (arg(1), arg(2).and_then(|b| String::from_utf8(b).ok()), a.get(3).and_then(|s| s.parse::<u8>().ok())) else {
                return "ERR".into();
            };
            match archive::open(&f, &p, OpenOptions { min_log_n: m }) {
                Ok(o) => format!("OK {} {}", hex(canon(&o.meta.raw).as_bytes()), hex(canon(&o.plain).as_bytes())),
                Err(x) => e(x),
            }
        }
        "seal" => {
            let (Some(n), Some(salt), Some(iv), Some(p), Some(meta), Some(plain)) =
                (a.get(1).and_then(|s| s.parse::<u8>().ok()), arg(2), arg(3), arg(4).and_then(|b| String::from_utf8(b).ok()), arg(5), arg(6))
            else {
                return "ERR".into();
            };
            let mut bytes = salt;
            bytes.extend_from_slice(&iv);
            let mut at = 0usize;
            let mut rnd = |buf: &mut [u8]| {
                for b in buf.iter_mut() {
                    *b = bytes.get(at).copied().unwrap_or(0);
                    at += 1;
                }
            };
            match archive::seal_with_random(&plain, &meta, &p, SealOptions { log_n: n }, &mut rnd) {
                Ok(f) => format!("OK {}", hex(&f)),
                Err(x) => e(x),
            }
        }
        _ => "ERR unknown".into(),
    }
}

fn main() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.is_empty() {
            continue;
        }
        let _ = writeln!(out, "{}", run(&line));
        let _ = out.flush();
    }
}
