//! Differential test: reads the recorded JSON lines and compares the Rust decision, the reason code and
//! the plain sentence with what the TypeScript `checkFrame` said. Zero mismatches is the pass rule.
//!
//!   diff <frames.jsonl> [more.jsonl ...]
#![forbid(unsafe_code)]

use opendiag_ceiling::{decide, frame_class, is_never_on_wire, Decision, DidGrant, Frame, Grant, Mode, Security};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::io::{BufRead, BufReader};

#[derive(Deserialize, Clone)]
#[serde(untagged)]
enum Num {
    F(f64),
    S(String),
}

impl Num {
    fn get(&self) -> f64 {
        match self {
            Num::F(f) => *f,
            Num::S(s) => match s.as_str() {
                "NaN" => f64::NAN,
                "Infinity" => f64::INFINITY,
                "-Infinity" => f64::NEG_INFINITY,
                "-0" => -0.0,
                other => panic!("bad number text {other}"),
            },
        }
    }
}

#[derive(Deserialize)]
struct DidLine {
    did: u16,
    len: usize,
    mask: String,
    saved: String,
}

#[derive(Deserialize)]
struct Line {
    #[serde(rename = "G")]
    grant_id: Option<usize>,
    #[serde(rename = "P")]
    text_id: Option<usize>,
    text: Option<String>,
    target: Option<u16>,
    sec: Option<String>,
    exp: Option<Num>,
    clear: Option<Vec<u16>>,
    dids: Option<Vec<DidLine>>,
    // frame lines
    s: Option<String>,
    t: Option<Num>,
    d: Option<String>,
    g: Option<i64>,
    n: Option<Num>,
    o: Option<u8>,
    r: Option<String>,
    p: Option<usize>,
    c: Option<String>,
    nw: Option<u8>,
}

struct OwnedDid {
    did: u16,
    len: usize,
    mask: Vec<u8>,
    saved: Vec<u8>,
}

struct OwnedGrant {
    target: u16,
    security: Security,
    clear: Option<Vec<u16>>,
    expires_at: f64,
    dids: Vec<OwnedDid>,
}

fn unhex(s: &str) -> Vec<u8> {
    assert!(s.len() % 2 == 0, "odd hex");
    (0..s.len() / 2).map(|i| u8::from_str_radix(&s[2 * i..2 * i + 2], 16).expect("hex")).collect()
}

/// One benchmark frame: target, bytes, its grant (leaked so it can be borrowed for the whole run), the clock.
type Sampled = (f64, Vec<u8>, Option<Grant<'static>>, f64);

#[derive(Default)]
struct Tally {
    frames: u64,
    mismatches: u64,
    accepted: u64,
}

fn main() {
    let mut files: Vec<String> = Vec::new();
    let mut bench: Option<u64> = None;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == "--bench" {
            bench = args.next().and_then(|n| n.parse().ok());
        } else {
            files.push(a);
        }
    }
    // For --bench: every 8th frame, with its grant leaked so it can be borrowed for the whole run (test tool only).
    let mut sample: Vec<Sampled> = Vec::new();
    let mut seen_frames = 0u64;
    if files.is_empty() {
        eprintln!("usage: diff <frames.jsonl> [more.jsonl ...]");
        std::process::exit(2);
    }
    let mut grants: BTreeMap<usize, OwnedGrant> = BTreeMap::new();
    let mut texts: BTreeMap<usize, String> = BTreeMap::new();
    let mut per: BTreeMap<String, Tally> = BTreeMap::new();
    let mut shown = 0;
    let mut by_kind: BTreeMap<String, u64> = BTreeMap::new();
    let mut plain = String::new();
    for path in &files {
        // Each file defines its own grant and sentence tables.
        grants.clear();
        texts.clear();
        let f = std::fs::File::open(path).unwrap_or_else(|e| panic!("{path}: {e}"));
        for (ln, line) in BufReader::with_capacity(1 << 20, f).lines().enumerate() {
            let line = line.expect("read");
            if line.is_empty() {
                continue;
            }
            let l: Line = serde_json::from_str(&line).unwrap_or_else(|e| panic!("{path}:{}: {e}", ln + 1));
            if let Some(id) = l.grant_id {
                let security = match l.sec.as_deref() {
                    Some("none") => Security::None,
                    Some("seed") => Security::Seed,
                    Some("sim-key") => Security::SimKey,
                    other => panic!("bad security {other:?}"),
                };
                let dids =
                    l.dids.unwrap_or_default().into_iter().map(|d| OwnedDid { did: d.did, len: d.len, mask: unhex(&d.mask), saved: unhex(&d.saved) }).collect();
                grants.insert(id, OwnedGrant { target: l.target.expect("target"), security, clear: l.clear, expires_at: l.exp.expect("exp").get(), dids });
                continue;
            }
            if let Some(id) = l.text_id {
                texts.insert(id, l.text.expect("text"));
                continue;
            }
            let data = unhex(l.d.as_deref().expect("d"));
            let target = l.t.as_ref().expect("t").get();
            let now = l.n.as_ref().map(|n| n.get()).unwrap_or(0.0);
            let gid = l.g.unwrap_or(-1);
            let dids_view: Vec<DidGrant<'_>>;
            let mode = if gid < 0 {
                Mode::Safe
            } else {
                let g = grants.get(&(gid as usize)).unwrap_or_else(|| panic!("{path}:{}: unknown grant {gid}", ln + 1));
                dids_view = g.dids.iter().map(|d| DidGrant { did: d.did, len: d.len, mask: &d.mask, saved: &d.saved }).collect();
                Mode::Armed {
                    grant: Grant { target: g.target, dids: &dids_view, security: g.security, clear: g.clear.as_deref(), expires_at: g.expires_at },
                    now,
                }
            };
            let got = decide(Frame { target, data: &data }, &mode);
            if bench.is_some() {
                seen_frames += 1;
                if seen_frames % 8 == 0 {
                    let prepared = if gid < 0 {
                        None
                    } else {
                        let g = grants.get(&(gid as usize)).expect("grant");
                        let leaked_dids: &'static [DidGrant<'static>] = Box::leak(
                            g.dids
                                .iter()
                                .map(|d| DidGrant { did: d.did, len: d.len, mask: &*Vec::leak(d.mask.clone()), saved: &*Vec::leak(d.saved.clone()) })
                                .collect::<Vec<_>>()
                                .into_boxed_slice(),
                        );
                        let clear: Option<&'static [u16]> = g.clear.as_ref().map(|c| &*Vec::leak(c.clone()));
                        Some(Grant { target: g.target, dids: leaked_dids, security: g.security, clear, expires_at: g.expires_at })
                    };
                    sample.push((target, data.clone(), prepared, now));
                }
            }
            let want_ok = l.o == Some(1);
            let want_reason = l.r.as_deref();
            let want_plain = l.p.map(|p| texts.get(&p).unwrap_or_else(|| panic!("unknown text {p}")).as_str());
            let mut problems: Vec<String> = Vec::new();
            match got {
                Decision::Accept => {
                    if !want_ok {
                        problems.push(format!("rust accepts, ts refused ({})", want_reason.unwrap_or("?")));
                    }
                }
                Decision::Refuse(r) => {
                    if want_ok {
                        problems.push(format!("rust refuses ({}), ts accepted", r.reason.as_str()));
                    } else {
                        if want_reason != Some(r.reason.as_str()) {
                            problems.push(format!("reason: rust {} ts {}", r.reason.as_str(), want_reason.unwrap_or("?")));
                        }
                        plain.clear();
                        r.write_plain(&mut plain).expect("write");
                        if want_plain != Some(plain.as_str()) {
                            problems.push(format!("plain: rust {:?} ts {:?}", plain, want_plain));
                        }
                    }
                }
            }
            if let Some(c) = l.c.as_deref() {
                let fc = frame_class(&data);
                let mut s = String::new();
                write!(s, "{fc}").expect("write");
                if s != c {
                    problems.push(format!("class: rust {s} ts {c}"));
                }
                if let Some(nw) = l.nw {
                    if is_never_on_wire(fc) != (nw == 1) {
                        problems.push(format!("never-on-wire: rust {} ts {}", is_never_on_wire(fc), nw == 1));
                    }
                }
            }
            let t = per.entry(l.s.clone().unwrap_or_default()).or_default();
            t.frames += 1;
            if got.is_accept() {
                t.accepted += 1;
            }
            if !problems.is_empty() {
                t.mismatches += 1;
                for p in &problems {
                    *by_kind.entry(p.split(':').next().unwrap_or("").to_string()).or_default() += 1;
                }
                if shown < 10 {
                    shown += 1;
                    println!(
                        "MISMATCH {path}:{} scenario={} target={:?} data={} grant={} : {}",
                        ln + 1,
                        l.s.unwrap_or_default(),
                        target,
                        l.d.unwrap_or_default(),
                        gid,
                        problems.join("; ")
                    );
                }
            }
        }
    }
    if let Some(n) = bench {
        let mut runs = Vec::new();
        let mut accepted = 0u64;
        for _ in 0..5 {
            let t0 = std::time::Instant::now();
            accepted = 0;
            for i in 0..n as usize {
                let (target, data, g, now) = &sample[i % sample.len()];
                let mode = match g {
                    None => Mode::Safe,
                    Some(grant) => Mode::Armed { grant: *grant, now: *now },
                };
                if std::hint::black_box(decide(Frame { target: *target, data }, &mode)).is_accept() {
                    accepted += 1;
                }
            }
            runs.push(t0.elapsed().as_nanos() as f64);
        }
        runs.sort_by(|a, b| a.partial_cmp(b).expect("no NaN"));
        let med = runs[2];
        println!(
            "native bench: {n} calls per run, median of 5 runs, {} sampled frames: {:.1} ms total, {:.1} ns per call (accepted {accepted})",
            sample.len(),
            med / 1e6,
            med / n as f64
        );
    }
    let frames: u64 = per.values().map(|t| t.frames).sum();
    let mism: u64 = per.values().map(|t| t.mismatches).sum();
    let acc: u64 = per.values().map(|t| t.accepted).sum();
    println!("frames compared: {frames}  rust accepted: {acc}  refused: {}  mismatches: {mism}  scenarios/groups: {}", frames - acc, per.len());
    for (k, v) in &by_kind {
        println!("  mismatch kind {k}: {v}");
    }
    std::process::exit(if mism == 0 && frames > 0 { 0 } else { 1 });
}
