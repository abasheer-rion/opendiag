//! Replays the cases recorded by `scripts/rs-record-framing.ts` (the TypeScript output) against the Rust framing crate.
//! A case passes when the Rust result equals the recorded one, error class and message included.
#![forbid(unsafe_code)]

use opendiag_framing::doip;
use opendiag_framing::hsfz;
use opendiag_framing::isotp::{self, Feed, FlowControlFrame, FlowStatus, Reassembler, SendStep};
use opendiag_framing::uds;
use opendiag_framing::FramingError;
use serde_json::{json, Map, Value};

pub fn to_hex(b: &[u8]) -> String {
    const D: &[u8; 16] = b"0123456789abcdef";
    let mut s = String::with_capacity(b.len() * 2);
    for &x in b {
        s.push(D[(x >> 4) as usize] as char);
        s.push(D[(x & 15) as usize] as char);
    }
    s
}

pub fn from_hex(s: &str) -> Vec<u8> {
    let b = s.as_bytes();
    let v = |c: u8| match c {
        b'0'..=b'9' => c - b'0',
        b'a'..=b'f' => c - b'a' + 10,
        b'A'..=b'F' => c - b'A' + 10,
        _ => panic!("bad hex"),
    };
    b.chunks(2).map(|p| (v(p[0]) << 4) | v(p[1])).collect()
}

fn err(e: FramingError) -> Value {
    json!({ "err": format!("{}: {}", e.class(), e) })
}

fn ok(v: Value) -> Value {
    json!({ "ok": v })
}

fn res<T>(r: Result<T, FramingError>, f: impl FnOnce(T) -> Value) -> Value {
    match r {
        Ok(v) => ok(f(v)),
        Err(e) => err(e),
    }
}

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v[k].as_str().unwrap_or_else(|| panic!("missing text field {k}"))
}

fn n(v: &Value, k: &str) -> u64 {
    v[k].as_u64().unwrap_or_else(|| panic!("missing whole number field {k}"))
}

fn hex_field(v: &Value, k: &str) -> Vec<u8> {
    from_hex(s(v, k))
}

fn status_of(name: &str) -> FlowStatus {
    match name {
        "continue" => FlowStatus::Continue,
        "wait" => FlowStatus::Wait,
        "overflow" => FlowStatus::Overflow,
        other => panic!("bad status {other}"),
    }
}

fn reasm_case(steps: &[Value]) -> Value {
    let mut r = Reassembler::new();
    let mut out = Vec::new();
    for st in steps {
        let res = match s(st, "k") {
            "feed" => match r.feed(&hex_field(st, "f"), n(st, "now")) {
                Ok(Feed::Payload(p)) => json!({ "p": to_hex(&p) }),
                Ok(Feed::SendFlowControl) => json!({ "fc": true }),
                Ok(Feed::Nothing) => json!({ "none": true }),
                Err(e) => json!({ "err": format!("{}: {}", e.class(), e) }),
            },
            "stalled" => json!({ "stalled": r.stalled(n(st, "now"), n(st, "limit")) }),
            "abort" => {
                r.abort();
                json!({ "aborted": true })
            }
            other => panic!("bad step {other}"),
        };
        out.push(json!({ "res": res, "rx": r.receiving() }));
    }
    ok(Value::Array(out))
}

fn stream_case(op: &str, chunks: &[Value]) -> Value {
    let mut hs = hsfz::Decoder::new();
    let mut dd = doip::Decoder::new();
    let mut out = Vec::new();
    for c in chunks {
        let bytes = from_hex(c.as_str().expect("chunk text"));
        let r = if op == "hsfzDec" {
            hs.push(&bytes).map(|v| v.into_iter().map(|f| json!({ "c": f.control, "p": to_hex(&f.payload) })).collect::<Vec<_>>())
        } else {
            dd.push(&bytes).map(|v| v.into_iter().map(|f| json!({ "c": f.kind, "p": to_hex(&f.payload) })).collect::<Vec<_>>())
        };
        out.push(match r {
            Ok(frames) => json!({ "frames": frames }),
            Err(e) => json!({ "err": format!("{}: {}", e.class(), e) }),
        });
    }
    ok(Value::Array(out))
}

/// What the Rust crate answers for one recorded case, in the same JSON shape the recorder writes.
pub fn rust_result(v: &Value) -> Value {
    match s(v, "op") {
        "segment" => res(isotp::segment(&hex_field(v, "p")), |fr| Value::Array(fr.iter().map(|f| Value::String(to_hex(f))).collect())),
        "flowControl" => ok(Value::String(to_hex(&isotp::flow_control(n(v, "st") as u8)))),
        "stmin" => ok(json!(isotp::decode_st_min(n(v, "raw") as u8))),
        "parseFc" => res(isotp::parse_flow_control(&hex_field(v, "f")), |r| json!({ "status": r.status.as_str(), "bs": r.block_size, "st": r.st_min_ms })),
        "nextStep" => {
            let fc = FlowControlFrame { status: status_of(s(v, "status")), block_size: n(v, "bs") as u8, st_min_ms: isotp::decode_st_min(n(v, "st") as u8) };
            res(isotp::next_send_step(&fc, n(v, "remaining") as usize, n(v, "waits") as u32, n(v, "max") as u32), |r| match r {
                SendStep::Send { count, gap_ms } => json!({ "action": "send", "count": count, "gapMs": gap_ms }),
                SendStep::Wait => json!({ "action": "wait" }),
            })
        }
        "reasm" => reasm_case(v["steps"].as_array().expect("steps")),
        "hsfzEnc" => res(hsfz::encode(n(v, "c") as u16, &hex_field(v, "p")), |b| Value::String(to_hex(&b))),
        "doipEnc" => res(doip::encode(n(v, "t") as u16, &hex_field(v, "p")), |b| Value::String(to_hex(&b))),
        "hsfzDiag" => res(hsfz::diag_frame(n(v, "s") as u8, n(v, "t") as u8, &hex_field(v, "u")), |b| Value::String(to_hex(&b))),
        "doipDiag" => res(doip::diag_message(n(v, "s") as u16, n(v, "t") as u16, &hex_field(v, "u")), |b| Value::String(to_hex(&b))),
        "doipRa" => res(doip::routing_activation_request(n(v, "s") as u16, n(v, "a") as u8), |b| Value::String(to_hex(&b))),
        "hsfzParse" => {
            let p = hex_field(v, "p");
            res(hsfz::parse_diag_payload(&p), |r| json!({ "s": r.source, "t": r.target, "u": to_hex(r.uds) }))
        }
        "doipParse" => {
            let p = hex_field(v, "p");
            res(doip::parse_diag_message(&p), |r| json!({ "s": r.source, "t": r.target, "u": to_hex(r.uds) }))
        }
        op @ ("hsfzDec" | "doipDec") => stream_case(op, v["chunks"].as_array().expect("chunks")),
        "readDid" => ok(Value::String(to_hex(&uds::read_did(n(v, "did") as u16)))),
        "sessionControl" => ok(Value::String(to_hex(&uds::session_control(n(v, "t") as u8)))),
        "readDtc" => ok(Value::String(to_hex(&uds::read_dtc_by_status_mask(n(v, "mask") as u8)))),
        "testerPresent" => ok(Value::String(to_hex(&uds::tester_present(v["b"].as_bool().expect("bool"))))),
        "clearDtc" => ok(Value::String(to_hex(&uds::clear_dtc(n(v, "g") as u32)))),
        "answers" => ok(Value::Bool(uds::answers(&hex_field(v, "req"), &hex_field(v, "resp")))),
        "expectPositive" => {
            let resp = hex_field(v, "resp");
            res(uds::expect_positive(n(v, "sid") as u8, &resp), |b| Value::String(to_hex(b)))
        }
        "pending" => ok(Value::Bool(uds::is_response_pending(&hex_field(v, "resp")))),
        other => panic!("unknown op {other}"),
    }
}

/// Numbers compare as numbers: 5 and 5.0 are the same, as in JavaScript.
pub fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, p)| y.get(k).is_some_and(|q| same(p, q))),
        _ => a == b,
    }
}

#[derive(Default, Debug)]
pub struct Report {
    pub cases: usize,
    pub mismatches: usize,
    pub per_op: std::collections::BTreeMap<String, (usize, usize)>,
    pub first: Vec<String>,
}

/// Replay every line of a recorded file. A line that is not JSON counts as a mismatch.
pub fn replay_text(text: &str, report: &mut Report) {
    for (i, line) in text.lines().enumerate() {
        if line.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            report.cases += 1;
            report.mismatches += 1;
            report.first.push(format!("line {}: not JSON", i + 1));
            continue;
        };
        let op = v["op"].as_str().unwrap_or("?").to_string();
        let got = rust_result(&v);
        let good = same(&got, &v["o"]);
        report.cases += 1;
        let e = report.per_op.entry(op.clone()).or_default();
        e.0 += 1;
        if !good {
            e.1 += 1;
            report.mismatches += 1;
            if report.first.len() < 10 {
                let mut short = Map::new();
                short.insert("expected".into(), v["o"].clone());
                short.insert("got".into(), got);
                let t = Value::Object(short).to_string();
                report.first.push(format!("line {} op {op}: {}", i + 1, &t[..t.len().min(400)]));
            }
        }
    }
}
