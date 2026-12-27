//! Property and tamper tests of the file format, the size rules and the chain, all inside Rust. Every passphrase here is obviously fake.
use opendiag_backup::archive::{self, Code, OpenOptions, SealOptions, OPEN_FAILED};
use opendiag_backup::history::{anchor_sha, check_folder, record_sha, verify_records, HISTORY_GENESIS};
use opendiag_backup::json::{self, canon, u16s, Value};
use opendiag_backup::layout::{layout, LayoutError, FIXED, MAX_ARCHIVE_BYTES, TAG};
use proptest::prelude::*;
use std::collections::BTreeMap;

const PASS: &str = "fake-test-passphrase not a secret";
const VIN: &str = "WBATESTVIN0000001";
const CHEAP: OpenOptions = OpenOptions { min_log_n: 1 };

fn meta(vin: &str, backups: usize, history: usize) -> String {
    let hash = archive::vin_hash(&u16s(vin));
    format!(
        r#"{{"format":"opendiag-backup","version":1,"vinHash":"{hash}","label":"l","backups":{backups},"historyRecords":{history},"appVersion":"t","created":"t"}}"#
    )
}
fn plain(entries: usize, history: Option<usize>) -> String {
    let e = vec!["{\"id\":1}"; entries].join(",");
    let h = history.map_or(String::new(), |n| format!(",\"history\":{{\"records\":[{}]}}", vec!["{}"; n].join(",")));
    format!(r#"{{"schema":1,"vin":"{VIN}","entries":[{e}]{h}}}"#)
}
fn file(entries: usize, history: Option<usize>) -> Vec<u8> {
    let m = meta(VIN, entries, history.unwrap_or(0));
    archive::seal_with_random(plain(entries, history).as_bytes(), m.as_bytes(), PASS, SealOptions { log_n: 2 }, &mut |b| b.fill(7)).expect("seal")
}

#[test]
fn what_is_sealed_opens() {
    for (n, h) in [(0, None), (2, Some(0)), (1, Some(3))] {
        let f = file(n, h);
        let o = archive::open(&f, PASS, CHEAP).expect("open");
        assert_eq!(canon(&o.plain), canon(&json::parse(&plain(n, h)).unwrap()));
        assert_eq!(f[5], u8::from(h.is_some()), "flag bit");
        assert_eq!(o.meta.backups, n as f64);
        assert_eq!(o.meta.history_records, h.unwrap_or(0) as f64);
        assert_eq!(archive::peek(&f).unwrap(), o.meta);
    }
}

#[test]
fn salt_and_nonce_go_where_the_format_says_and_differ_between_files() {
    let mut n = 0u8;
    let m = meta(VIN, 0, 0);
    let f = archive::seal_with_random(plain(0, None).as_bytes(), m.as_bytes(), PASS, SealOptions { log_n: 2 }, &mut |b| {
        for x in b.iter_mut() {
            n += 1;
            *x = n;
        }
    })
    .unwrap();
    assert_eq!(f[12..40], (1..=28).collect::<Vec<u8>>()[..]);
    // The public `seal` takes them from the operating system.
    let a = archive::seal(plain(0, None).as_bytes(), m.as_bytes(), PASS, SealOptions { log_n: 2 }).unwrap();
    let b = archive::seal(plain(0, None).as_bytes(), m.as_bytes(), PASS, SealOptions { log_n: 2 }).unwrap();
    assert_ne!(a[12..28], b[12..28]);
    assert_ne!(a[28..40], b[28..40]);
    assert!(a[12..28].iter().any(|x| *x != 0));
    archive::open(&a, PASS, CHEAP).unwrap();
}

#[test]
fn defaults_are_the_apps_real_settings() {
    assert_eq!(SealOptions::default().log_n, 17);
    assert_eq!(OpenOptions::default().min_log_n, 15);
    assert_eq!(archive::open(&file(0, None), PASS, OpenOptions::default()).unwrap_err().code, Code::Limits);
}

#[test]
fn every_byte_changed_is_refused() {
    let f = file(2, Some(2));
    for at in 0..f.len() {
        for mask in [1u8, 0x80, 0xff] {
            let mut t = f.clone();
            t[at] ^= mask;
            assert!(archive::open(&t, PASS, CHEAP).is_err(), "byte {at} ^ {mask} opened");
        }
    }
}

#[test]
fn every_cut_and_extension_is_refused() {
    let f = file(1, None);
    for n in 0..f.len() {
        assert_eq!(archive::open(&f[..n], PASS, CHEAP).unwrap_err().code, Code::Format, "cut to {n}");
    }
    let mut longer = f.clone();
    longer.push(0);
    assert!(archive::open(&longer, PASS, CHEAP).unwrap_err().message.contains("extra bytes"));
}

#[test]
fn every_other_version_is_refused_by_number() {
    let f = file(0, None);
    for v in (0..=255u8).filter(|v| *v != 1) {
        let mut t = f.clone();
        t[4] = v;
        let e = archive::open(&t, PASS, CHEAP).unwrap_err();
        assert_eq!((e.code, e.message.contains(&format!("version {v}."))), (Code::Version, true));
    }
}

#[test]
fn wrong_and_oversized_passphrases_say_the_one_thing() {
    let f = file(0, None);
    for p in ["another-fake-passphrase", "", &"x".repeat(1024), &"x".repeat(1025)] {
        let e = archive::open(&f, p, CHEAP).unwrap_err();
        assert_eq!((e.code, e.message.as_str()), (Code::Open, OPEN_FAILED), "{} characters", p.len());
    }
}

#[test]
fn a_weak_passphrase_or_bad_setting_makes_no_file() {
    let (p, m) = (plain(0, None), meta(VIN, 0, 0));
    let seal = |p: &str, m: &str, pass: &str, n: u8| archive::seal(p.as_bytes(), m.as_bytes(), pass, SealOptions { log_n: n }).map(|_| ()).map_err(|e| e.code);
    assert_eq!(seal(&p, &m, "short", 2), Err(Code::Weak));
    assert_eq!(seal(&p, &m, PASS, 0), Err(Code::Limits));
    assert_eq!(seal(&p, &m, PASS, 19), Err(Code::Limits));
    assert_eq!(seal(&p, &m, PASS, 1), Ok(()));
    // The label must describe the content.
    assert_eq!(seal(&p, &meta(VIN, 1, 0), PASS, 2), Err(Code::Content));
    assert_eq!(seal(&p, &meta("OTHER", 0, 0), PASS, 2), Err(Code::Content));
    assert_eq!(seal(&plain(0, Some(1)), &m, PASS, 2), Err(Code::Content));
    assert_eq!(seal("{", &m, PASS, 2), Err(Code::Content));
    assert_eq!(seal(&p, "{}", PASS, 2), Err(Code::Format));
    let pad = |n: usize| {
        let base = meta(VIN, 0, 0);
        format!("{base}{}", " ".repeat(n - base.len()))
    };
    assert_eq!(seal(&p, &pad(4096), PASS, 2), Ok(()));
    assert_eq!(seal(&p, &pad(4097), PASS, 2), Err(Code::Limits));
}

#[test]
fn a_file_over_the_size_limit_is_refused_before_anything_else() {
    let big = vec![0u8; MAX_ARCHIVE_BYTES + 1];
    assert_eq!(MAX_ARCHIVE_BYTES, 268_435_456);
    assert_eq!(archive::peek(&big).unwrap_err().code, Code::Limits);
    assert_eq!(layout(&big), Err(LayoutError::TooLarge));
    // Exactly the limit gets as far as reading the sizes.
    assert_eq!(layout(&big[..MAX_ARCHIVE_BYTES]), Err(LayoutError::ExtraBytes));
    assert_eq!(archive::peek(&big[..MAX_ARCHIVE_BYTES]).unwrap_err().code, Code::Format);
}

fn record(seq: f64, prev: &str, vin: &str) -> Value {
    let text = format!(r#"{{"schema":1,"seq":{seq},"kind":"note","t":"t","vin":"{vin}","safety":{{}},"body":{{"text":"n"}},"prev":"{prev}","sha":""}}"#);
    let Value::Obj(mut m) = json::parse(&text).unwrap() else { unreachable!() };
    let sha = record_sha(&Value::Obj(m.clone()));
    m.insert(u16s("sha"), Value::Str(u16s(&sha)));
    Value::Obj(m)
}
fn text(v: &Value, k: &str) -> String {
    String::from_utf16_lossy(v.get(k).and_then(Value::as_str16).unwrap())
}
fn chain(n: usize) -> Vec<Value> {
    let mut prev = HISTORY_GENESIS.to_string();
    (1..=n)
        .map(|i| {
            let r = record(i as f64, &prev, VIN);
            prev = text(&r, "sha");
            r
        })
        .collect()
}
fn folder(n: usize) -> BTreeMap<String, Vec<u8>> {
    let c = chain(n);
    let mut f: BTreeMap<String, Vec<u8>> = c.iter().enumerate().map(|(i, r)| (format!("{:06}-note.json", i + 1), canon(r).into_bytes())).collect();
    if let Some(last) = c.last() {
        f.insert("head.json".into(), format!(r#"{{"seq":{n},"sha":"{}"}}"#, text(last, "sha")).into_bytes());
    }
    f
}

#[test]
fn a_built_chain_checks_out_and_a_changed_one_does_not() {
    let c = chain(5);
    let vin = u16s(VIN);
    assert!(verify_records(&c, None, Some(&vin)).ok);
    assert!(verify_records(&[], None, None).ok);
    assert!(!verify_records(&c, None, Some(&u16s("OTHER"))).ok);
    for skip in 0..4 {
        let mut d = c.clone();
        d.remove(skip);
        let r = verify_records(&d, None, None);
        assert_eq!((r.ok, r.bad_seq), (false, Some(skip as f64 + 2.0)));
    }
    let ok = check_folder(&folder(3), &vin);
    assert_eq!((ok.problem, ok.count, ok.head_seq), (None, 3, 3.0));
    assert_eq!(ok.head, c[2].get("sha").and_then(Value::as_str16).unwrap().to_vec());
    assert_eq!(ok.bytes, folder(3).iter().filter(|(n, _)| n.ends_with("-note.json")).map(|(_, b)| b.len()).sum::<usize>());
    let empty = check_folder(&BTreeMap::new(), &vin);
    assert_eq!((empty.problem, empty.head_seq, empty.head), (None, 0.0, u16s(HISTORY_GENESIS)));
    // The prune note: the rest still checks, and the note itself is checked.
    let mut pruned = folder(3);
    pruned.remove("000001-note.json");
    assert!(check_folder(&pruned, &vin).problem.is_some());
    let note = format!(r#"{{"schema":1,"firstSeq":2,"prevSha":"{}","prunedCount":1,"sha":""}}"#, text(&c[0], "sha"));
    let sha = anchor_sha(&json::parse(&note).unwrap());
    pruned.insert("anchor.json".into(), note.replace(r#""sha":"""#, &format!(r#""sha":"{sha}""#)).into_bytes());
    assert_eq!(check_folder(&pruned, &vin).problem, None);
    // A left-over file the note covers is skipped, not counted.
    let mut left = pruned.clone();
    left.insert("000001-note.json".into(), canon(&c[0]).into_bytes());
    let l = check_folder(&left, &vin);
    assert_eq!((l.problem, l.count), (None, 2));
}

#[test]
fn any_one_byte_change_to_a_record_file_is_seen_or_changes_nothing() {
    let base = folder(3);
    let vin = u16s(VIN);
    let good = check_folder(&base, &vin);
    let name = "000002-note.json";
    for at in 0..base[name].len() {
        let mut f = base.clone();
        f.get_mut(name).unwrap()[at] ^= 1;
        let c = check_folder(&f, &vin);
        assert!(c.problem.is_some() || c.head == good.head, "byte {at}");
        assert!(c.problem.is_some(), "byte {at} of a canonical record changed and nothing was said");
    }
}

fn any_json() -> impl Strategy<Value = String> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::Bool),
        any::<f64>().prop_filter("finite", |f| f.is_finite()).prop_map(Value::Num),
        proptest::collection::vec(any::<u16>(), 0..6).prop_map(Value::Str)
    ];
    leaf.prop_recursive(3, 24, 4, |inner| {
        prop_oneof![
            proptest::collection::vec(inner.clone(), 0..4).prop_map(Value::Arr),
            proptest::collection::btree_map(proptest::collection::vec(any::<u16>(), 0..4), inner, 0..4).prop_map(Value::Obj)
        ]
    })
    .prop_map(|v| canon(&v))
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    #[test]
    fn canonical_text_reads_back_to_itself(t in any_json()) {
        prop_assert_eq!(canon(&json::parse(&t).unwrap()), t);
    }

    #[test]
    fn every_finite_number_survives(bits in any::<u64>()) {
        let n = f64::from_bits(bits);
        prop_assume!(n.is_finite() && n != 0.0);
        prop_assert_eq!(json::js_number(n).parse::<f64>().unwrap().to_bits(), bits);
    }

    #[test]
    fn no_bytes_make_the_readers_panic(b in proptest::collection::vec(any::<u8>(), 0..300)) {
        let _ = archive::peek(&b);
        let _ = json::parse_bytes(&b);
    }

    #[test]
    fn accepted_sizes_add_up(m in 0usize..5000, c in 0usize..600, extra in -3i64..4) {
        let total = FIXED + m + 4 + c + TAG;
        let len = (total as i64 + extra) as usize;
        let mut b = vec![0u8; len.max(total)];
        b[40..44].copy_from_slice(&(m as u32).to_be_bytes());
        b[FIXED + m..FIXED + m + 4].copy_from_slice(&(c as u32).to_be_bytes());
        b.truncate(len);
        let got = layout(&b);
        match got {
            Ok(l) => prop_assert!(extra == 0 && m <= 4096 && l.head_end == FIXED + m + 4 && l.ct_end == l.head_end + c && l.total == len),
            Err(_) => prop_assert!(extra != 0 || m > 4096),
        }
    }
}
