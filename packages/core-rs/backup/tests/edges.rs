//! The edges of every rule, one at a time. Written from what cargo-mutants showed the other tests did not notice.
use opendiag_backup::archive::{self, Code, OpenOptions, SealOptions};
use opendiag_backup::history::{anchor_sha, check_folder, parse_name, record_sha, verify_records, ChainResult, HISTORY_GENESIS};
use opendiag_backup::json::{self, canon, js_number, u16s, Value};
use opendiag_backup::passphrase::first_problem;
use std::collections::BTreeMap;
use unicode_normalization::UnicodeNormalization;

fn v(s: &str) -> Value {
    json::parse(s).unwrap_or_else(|_| panic!("{s}"))
}
/// The record with its real hash put in.
fn sealed(mut r: Value) -> Value {
    let sha = record_sha(&r);
    if let Value::Obj(m) = &mut r {
        m.insert(u16s("sha"), Value::Str(u16s(&sha)));
    }
    r
}
fn set(r: &Value, key: &str, val: Option<&str>) -> Value {
    let mut r = r.clone();
    if let Value::Obj(m) = &mut r {
        match val {
            Some(t) => m.insert(u16s(key), v(t)),
            None => m.remove(&u16s(key)),
        };
    }
    r
}
fn record(kind: &str, body: &str) -> Value {
    v(&format!(r#"{{"schema":1,"seq":1,"kind":"{kind}","t":"t","vin":"V","safety":{{}},"body":{body},"prev":"{HISTORY_GENESIS}","sha":""}}"#))
}
fn verdict(r: Value) -> ChainResult {
    verify_records(&[sealed(r)], None, None)
}
const LAYOUT: &str = "a record body has a layout this version does not know";

const POINTER: &str = r#"{"file":"log-a_1.b-c.odlog","head":"h","rows":1,"profile":"p","profileName":"P","durationMs":1,"stop":"s"}"#;

#[test]
fn each_member_a_body_needs_is_needed_and_typed() {
    let kinds: [(&str, &str); 5] = [
        ("scan", r#"{"modules":[{"faults":[],"ident":{}}],"coding":[],"notRead":[],"codingUnread":[],"odometer":{}}"#),
        ("clear", r#"{"before":[],"beforeScanId":"a","jobId":"j"}"#),
        ("coding", r#"{"jobId":"j","address":1,"did":2}"#),
        ("backup", r#"{"state":"s","message":"m"}"#),
        ("note", r#"{"text":"t"}"#),
    ];
    for (kind, body) in kinds {
        let good = v(body);
        assert!(verdict(record(kind, body)).ok, "{kind}");
        let Value::Obj(m) = &good else { unreachable!() };
        for key in m.keys() {
            let key = String::from_utf16_lossy(key);
            for wrong in [None, Some("null"), Some("true")] {
                let b = canon(&set(&good, &key, wrong));
                assert_eq!(verdict(record(kind, &b)).problem.as_deref(), Some(LAYOUT), "{kind} without a proper {key}: {b}");
            }
        }
        for k in ["body", "safety"] {
            for wrong in [None, Some("5"), Some("[]")] {
                assert_eq!(verdict(set(&record(kind, body), k, wrong)).problem.as_deref(), Some(LAYOUT), "{kind} {k}");
            }
        }
    }
    let module = v(r#"{"faults":[],"ident":{}}"#);
    for (key, wrong) in [("faults", None), ("faults", Some("{}")), ("ident", None), ("ident", Some("[]"))] {
        let body = format!(r#"{{"modules":[{}],"coding":[],"notRead":[],"codingUnread":[],"odometer":{{}}}}"#, canon(&set(&module, key, wrong)));
        assert!(!verdict(record("scan", &body)).ok, "module {key}");
    }
    assert!(!verdict(record("scan", r#"{"modules":[5],"coding":[],"notRead":[],"codingUnread":[],"odometer":{}}"#)).ok);
}

#[test]
fn a_log_pointer_is_checked_member_by_member() {
    let note = |p: &str| verdict(record("note", &format!(r#"{{"text":"t","log":{p}}}"#))).ok;
    assert!(note(POINTER));
    for key in ["file", "head", "rows", "profile", "profileName", "durationMs", "stop"] {
        for wrong in [None, Some("null"), Some("true")] {
            assert!(!note(&canon(&set(&v(POINTER), key, wrong))), "{key}");
        }
    }
    for f in ["log-.odlog", "log-a..b.odlog", "log-a b.odlog", "log-é.odlog", "a.odlog", "log-a.txt", "xlog-a.odlog"] {
        assert!(!note(&canon(&set(&v(POINTER), "file", Some(&format!("\"{f}\""))))), "{f}");
    }
    assert!(!note("null"));
    assert!(!note("5"));
}

#[test]
fn each_record_member_is_needed_and_numbers_stay_in_range() {
    let good = record("note", r#"{"text":"t"}"#);
    let problem = |r: Value| verify_records(&[r], None, None).problem.unwrap_or_default();
    for key in ["kind", "t", "vin", "sha", "prev"] {
        for wrong in [None, Some("1")] {
            assert_eq!(problem(set(&sealed(good.clone()), key, wrong)), "a record is missing a field", "{key}");
        }
    }
    assert_eq!(problem(set(&good, "kind", Some("\"other\""))), "a record is missing a field");
    for wrong in [None, Some("2"), Some("\"1\"")] {
        assert_eq!(problem(set(&good, "schema", wrong)), "a record has a layout this version does not know");
    }
    for n in ["1.5", "0", "-1", "1000000", "\"1\""] {
        assert_eq!(problem(set(&good, "seq", Some(n))), "a record has a number outside the allowed range", "{n}");
    }
    assert_eq!(problem(sealed(set(&good, "seq", Some("2")))), "a record is missing before number 2");
    assert_eq!(problem(sealed(set(&good, "seq", Some("999999")))), "a record is missing before number 999999");
    let two = [sealed(good.clone()), sealed(good.clone())];
    assert_eq!(verify_records(&two, None, None).problem.as_deref(), Some("records are out of order"));
    assert_eq!(problem(sealed(set(&good, "prev", Some("\"x\"")))), "a record does not follow the one before it");
    assert_eq!(problem(set(&sealed(good), "t", Some("\"later\""))), "a record was changed after it was saved");
}

#[test]
fn the_record_count_limit_is_exact() {
    let at = vec![Value::Null; 999_999];
    assert_eq!(verify_records(&at, None, None).problem.as_deref(), Some("a record has a layout this version does not know"));
    let over = vec![Value::Null; 1_000_000];
    let r = verify_records(&over, None, None);
    assert_eq!((r.problem.as_deref(), r.bad_seq), (Some("there are more records than the file names can number"), Some(999_999.0)));
}

#[test]
fn the_prune_note_shape() {
    let good = v(&format!(r#"{{"schema":1,"firstSeq":2,"prevSha":"{HISTORY_GENESIS}","prunedCount":1,"sha":"x"}}"#));
    let ok = |a: &Value| verify_records(&[], Some(a), None).ok;
    assert!(ok(&good));
    assert!(ok(&set(&good, "firstSeq", Some("999999"))));
    let upper = format!("\"{}\"", "A".repeat(64));
    let short = format!("\"{}\"", "0".repeat(63));
    for (k, wrong) in [
        ("schema", Some("2")),
        ("firstSeq", Some("1")),
        ("firstSeq", Some("2.5")),
        ("firstSeq", Some("1000000")),
        ("firstSeq", None),
        ("prunedCount", Some("0")),
        ("prunedCount", Some("1.5")),
        ("prunedCount", Some("\"1\"")),
        ("prevSha", Some(upper.as_str())),
        ("prevSha", Some(short.as_str())),
        ("prevSha", Some("5")),
        ("sha", Some("5")),
        ("sha", None),
    ] {
        assert!(!ok(&set(&good, k, wrong)), "{k} {wrong:?}");
    }
}

#[test]
fn file_names() {
    assert_eq!(parse_name("000012-note.json"), Some((12.0, "note")));
    for bad in
        ["00012-note.json", "0000012-note.json", "00001a-note.json", "000012-Note.json", "000012-.json", "000012-note.txt", "000012.json", "000012-no1.json"]
    {
        assert_eq!(parse_name(bad), None, "{bad}");
    }
}

fn one_file(records: usize) -> (BTreeMap<String, Vec<u8>>, String) {
    let mut prev = HISTORY_GENESIS.to_string();
    let mut f = BTreeMap::new();
    for i in 1..=records {
        let r = sealed(set(&set(&record("note", r#"{"text":"t"}"#), "seq", Some(&i.to_string())), "prev", Some(&format!("\"{prev}\""))));
        prev = String::from_utf16_lossy(r.get("sha").and_then(Value::as_str16).unwrap_or_default());
        f.insert(format!("{i:06}-note.json"), canon(&r).into_bytes());
    }
    (f, prev)
}
fn with(f: &BTreeMap<String, Vec<u8>>, name: &str, text: &str) -> (Option<String>, Option<f64>) {
    let mut f = f.clone();
    f.insert(name.into(), text.as_bytes().to_vec());
    let c = check_folder(&f, &u16s("V"));
    (c.problem, c.bad_seq)
}

#[test]
fn the_head_note_at_each_distance() {
    let (f, head) = one_file(4);
    let note = |seq: i32, sha: &str| with(&f, "head.json", &format!(r#"{{"seq":{seq},"sha":"{sha}"}}"#));
    let is = |p: &str| (Some(p.to_string()), Some(4.0));
    assert_eq!(note(4, &head), (None, None));
    assert_eq!(note(3, "anything"), (None, None), "one behind is allowed");
    assert_eq!(note(2, &head), is("the head note is behind the records"));
    assert_eq!(note(5, &head), is("the newest records are missing"));
    assert_eq!(note(4, &"0".repeat(64)), is("the head note does not match the newest record"));
    // Same number of characters, not ASCII: TypeScript's comparison throws inside its `try`.
    let odd = format!("é{}", &head[1..]);
    let unreadable = (Some("the head note cannot be read".to_string()), None);
    assert_eq!(note(4, &odd), unreadable);
    assert_eq!(note(3, &odd), (None, None));
    assert_eq!(note(2, &odd), is("the head note is behind the records"));
    for bad in ["null", "{", r#"{"seq":"4"}"#] {
        assert_eq!(with(&f, "head.json", bad), unreadable, "{bad}");
    }
    assert_eq!(with(&f, "head.json", "{}"), (None, None));
    assert_eq!(with(&f, "head.json", "5"), (None, None));
    assert_eq!(check_folder(&f, &u16s("V")).problem.as_deref(), Some("the head note is missing"));
    assert_eq!(check_folder(&one_file(1).0, &u16s("V")).problem, None, "one record may lack its note");
}

#[test]
fn record_files_that_cannot_be_used() {
    let (f, _) = one_file(1);
    assert_eq!(with(&f, "000002-note.json", "null"), (Some("file 000002-note.json cannot be read".into()), Some(2.0)));
    assert_eq!(with(&f, "000002-note.json", "{"), (Some("file 000002-note.json cannot be read".into()), Some(2.0)));
    assert_eq!(with(&f, "000002-note.json", "5"), (Some("file 000002-note.json does not match its own number or kind".into()), None));
}

#[test]
fn the_prune_note_file() {
    let (mut f, _) = one_file(2);
    let first = json::parse_bytes(&f.remove("000001-note.json").unwrap()).unwrap();
    let sha1 = String::from_utf16_lossy(first.get("sha").and_then(Value::as_str16).unwrap());
    let body = format!(r#"{{"schema":1,"firstSeq":2,"prevSha":"{sha1}","prunedCount":1,"sha":""}}"#);
    let good = anchor_sha(&v(&body));
    let note = |sha: &str| with(&f, "anchor.json", &body.replace(r#""sha":"""#, &format!(r#""sha":"{sha}""#))).0;
    assert_eq!(note(&good), None);
    assert_eq!(note(&"0".repeat(64)).as_deref(), Some("the prune note was changed after it was saved"));
    assert_eq!(note(&format!("é{}", &good[1..])).as_deref(), Some("the prune note cannot be read"));
    assert_eq!(note(&format!("é{}", &good[2..])).as_deref(), Some("the prune note was changed after it was saved"));
    for bad in ["null", "{"] {
        assert_eq!(with(&f, "anchor.json", bad).0.as_deref(), Some("the prune note cannot be read"));
    }
}

#[test]
fn every_escape_and_hex_digit() {
    let s = v(r#""\b\f\n\r\t\/\"\\""#);
    assert_eq!(s, Value::Str(vec![8, 12, 10, 13, 9, 47, 34, 92]));
    assert_eq!(canon(&s), r#""\b\f\n\r\t/\"\\""#);
    assert_eq!(v(r#""\u0123\u4567\u89ab\ucdef\uABCD\uEF09""#), Value::Str(vec![0x0123, 0x4567, 0x89ab, 0xcdef, 0xabcd, 0xef09]));
    for bad in [r#""\u12g4""#, r#""\uG000""#] {
        assert!(json::parse(bad).is_err());
    }
}

#[test]
fn nesting_is_capped_at_exactly_128_in_lists_and_objects() {
    for (open, close) in [("[", "]"), ("{\"a\":", "}")] {
        let nest = |n: usize| format!("{}1{}", open.repeat(n), close.repeat(n));
        assert!(json::parse(&nest(128)).is_ok(), "{open}");
        assert!(json::parse(&nest(129)).is_err(), "{open}");
    }
}

#[test]
fn number_forms_at_each_boundary() {
    for (n, want) in [
        (12.5, "12.5"),
        (0.5, "0.5"),
        (123.456, "123.456"),
        (1.5e21, "1.5e+21"),
        (1.5e20, "150000000000000000000"),
        (1.5e-6, "0.0000015"),
        (1.5e-7, "1.5e-7"),
        (5.0, "5"),
        (-0.05, "-0.05"),
    ] {
        assert_eq!(js_number(n), want);
    }
    assert_eq!(js_number(f64::NAN), "NaN");
    assert_eq!(js_number(f64::NEG_INFINITY), "-Infinity");
}

#[test]
fn passphrase_length_limits_are_exact() {
    let of = |n: usize| "abcde".chars().cycle().take(n).collect::<String>();
    assert_eq!(first_problem(&of(256)), None);
    assert!(first_problem(&of(257)).is_some());
}

fn sealed_file(pass: &str) -> Vec<u8> {
    let hash = archive::vin_hash(&u16s("V"));
    let meta = format!(r#"{{"format":"opendiag-backup","version":1,"vinHash":"{hash}","backups":0,"historyRecords":0}}"#);
    archive::seal_with_random(br#"{"schema":1,"vin":"V","entries":[]}"#, meta.as_bytes(), pass, SealOptions { log_n: 2 }, &mut |b| b.fill(3)).unwrap()
}

#[test]
fn a_passphrase_of_exactly_1024_units_that_composes_to_256_characters_opens() {
    let composed: String = "\u{1f82}\u{1f83}\u{1f84}\u{1f85}\u{1f86}".chars().cycle().take(256).collect();
    let typed: String = composed.nfd().collect();
    assert_eq!(typed.encode_utf16().count(), 1024);
    let f = sealed_file(&composed);
    assert!(archive::open(&f, &typed, OpenOptions { min_log_n: 1 }).is_ok());
}

#[test]
fn each_fixed_header_byte_is_checked_and_the_shortest_file_reaches_the_label() {
    let good = sealed_file("fake-test-passphrase not a secret");
    for (at, val) in [(5usize, 2u8), (5, 0x80), (8, 9), (9, 2), (10, 1), (11, 1)] {
        let mut t = good.clone();
        t[at] = val;
        let e = archive::peek(&t).unwrap_err();
        assert_eq!((e.code, e.message.contains("or it is damaged")), (Code::Format, true), "byte {at}");
    }
    let mut short = good[..44].to_vec();
    short[40..44].fill(0);
    short.resize(64, 0);
    assert_eq!(archive::peek(&short).unwrap_err().message, "The label block of this backup file is damaged.");
    assert_eq!(archive::peek(&short[..63]).unwrap_err().message, "This is not an OpenDiag backup file.");
}
