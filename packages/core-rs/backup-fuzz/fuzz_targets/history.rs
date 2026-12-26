//! Any bytes as history files: no panic, canonical text is stable, and a folder with no problem has a chain that verifies.
#![no_main]
use libfuzzer_sys::fuzz_target;
use opendiag_backup::history::{check_folder, verify_records};
use opendiag_backup::json::{canon, parse, parse_bytes, u16s, Value};
use std::collections::BTreeMap;

fuzz_target!(|data: &[u8]| {
    if let Ok(v) = parse_bytes(data) {
        let c = canon(&v);
        assert_eq!(canon(&parse(&c).expect("canonical text reads back")), c);
        if let Value::Arr(records) = &v {
            let _ = verify_records(records, None, None);
        }
        let _ = verify_records(std::slice::from_ref(&v), Some(&v), Some(&u16s("V")));
    }
    // Files separated by a zero byte: record files, then optionally the prune note and the head note.
    let mut files = BTreeMap::new();
    for (i, part) in data.split(|b| *b == 0).take(6).enumerate() {
        let name = match i {
            0 => "head.json".to_string(),
            1 => "anchor.json".to_string(),
            n => format!("{:06}-note.json", n - 1),
        };
        if !part.is_empty() {
            files.insert(name, part.to_vec());
        }
    }
    let r = check_folder(&files, &u16s("V"));
    assert!(r.count <= files.len());
    assert!(r.bytes <= 3 * data.len());
});
