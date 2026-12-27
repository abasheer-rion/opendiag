//! Any bytes as the files of a vault folder. Nothing panics; what is written always reads back as JSON; a save that is planned on a
//! folder, once written, passes its own check.
#![no_main]

use libfuzzer_sys::fuzz_target;
use opendiag_vault::js::{parse, stringify, Value};
use opendiag_vault::{assert_backup_shape, check_saved, health, list, plan_save, verify_backup_hash, File, SaveRequest};

fuzz_target!(|data: &[u8]| {
    let all = String::from_utf8_lossy(data);
    if let Some(v) = parse(&all) {
        let once = stringify(&v);
        assert_eq!(stringify(&parse(&once).expect("own output")), once);
        let _ = assert_backup_shape(&v);
        if matches!(v.get("dids"), Some(Value::Arr(_))) {
            let _ = verify_backup_hash(&v);
        }
    }
    let mut files: Vec<File> = all.split('|').take(4).enumerate().map(|(i, t)| File { name: format!("{i:06}-note.json"), text: Some(t.to_string()) }).collect();
    assert!(parse(&stringify(&list(&files))).is_some());
    let _ = health(&files);
    let request =
        SaveRequest { kind: "note", label: &[0x78, 0xd800], vin: None, payload: Some("[1,{\"a\":\"b\"}]"), id: "fuzz", created: "2026-01-01T00:00:00.000Z" };
    let Ok(p) = plan_save(&files, &request) else { return };
    let taken = files.iter().any(|f| f.name == p.name);
    assert!(!taken, "a file is never overwritten");
    files.push(File { name: p.name.clone(), text: Some(p.text.clone()) });
    files.sort_by(|a, b| a.name.cmp(&b.name));
    // Past 999999, or after a hand-made entry whose number is not a whole one (the name is then "000NaN-note.json" or the like, as the
    // TypeScript writes it), the folder is not read by that name. And another file may hold the same id.
    let read_again = p.name.len() == "000000-note.json".len() && p.name.bytes().take(6).all(|b| b.is_ascii_digit());
    if read_again && !all.contains("fuzz") {
        check_saved(&files, &p).expect("what was planned passes");
    }
});
