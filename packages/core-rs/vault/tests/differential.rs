//! Replays what the TypeScript was given and answered (`packages/core/test/rs-vault-record.ts`) and demands the same answers.
//! A larger run: set `OPENDIAG_VAULT_SCENARIOS` to a file the recorder wrote.

use opendiag_vault::js::{self, stringify, Value};
use opendiag_vault::{assert_backup_shape, check_saved, health, list, load, plan_save, verify_backup_hash, File, SaveRequest, ShapeError, VaultError};

/// The recording holds lone surrogates, which serde_json cannot keep, so it is read with the crate's own reader.
fn line(text: &str) -> Value {
    js::parse(text).expect("a recorded line")
}
fn at<'a>(v: &'a Value, k: &str) -> &'a Value {
    v.get(k).unwrap_or_else(|| panic!("no {k}"))
}
fn arr(v: &Value) -> &[Value] {
    match v {
        Value::Arr(a) => a,
        _ => panic!("not an array"),
    }
}
/// The UTF-16 units of a recorded string.
fn units(v: &Value) -> Option<&[u16]> {
    match v {
        Value::Str(s) => Some(s),
        _ => None,
    }
}
/// Text of a recorded string.
fn text(v: &Value) -> Option<String> {
    match v {
        Value::Str(s) => String::from_utf16(s).ok(),
        _ => None,
    }
}
fn ok(json: &str) -> Value {
    Value::Obj(vec![(js::u16s("ok"), Value::str(json))])
}
fn err(name: &str, message: Option<&str>) -> Value {
    Value::Obj(vec![(js::u16s("err"), Value::str(name)), (js::u16s("message"), message.map_or(Value::Null, Value::str))])
}
fn answer(r: Result<Value, VaultError>) -> Value {
    match r {
        Ok(v) => ok(&stringify(&v)),
        Err(VaultError::Vault(m)) => err("VaultError", Some(&m)),
        Err(VaultError::Type) => err("TypeError", None),
    }
}
fn shape(r: Result<bool, ShapeError>) -> Value {
    match r {
        Ok(v) => ok(if v { "true" } else { "false" }),
        Err(e) => {
            let name = match e {
                ShapeError::NotABackup => "BackupError",
                ShapeError::OddHex => "Error",
                ShapeError::Empty => "RangeError",
                ShapeError::Type => "TypeError",
            };
            err(name, e.message())
        }
    }
}

#[derive(Default)]
struct Seen {
    vaults: usize,
    backups: usize,
    saves: usize,
}

fn vault_case(c: &Value, seen: &mut Seen) {
    let seed = stringify(at(c, "seed"));
    let files: Vec<File> = arr(at(c, "files")).iter().map(|f| File { name: text(&arr(f)[0]).expect("a name"), text: text(&arr(f)[1]) }).collect();
    assert_eq!(&Value::str(&stringify(&list(&files))), at(c, "list"), "list, seed {seed}");
    let h = health(&files).map(|(damaged, newest)| {
        let mut m = vec![(js::u16s("damaged"), Value::Num(damaged as f64))];
        m.extend(newest.map(|n| (js::u16s("newest"), n)));
        Value::Obj(m)
    });
    assert_eq!(&answer(h), at(c, "health"), "health, seed {seed}");
    for l in arr(at(c, "loads")) {
        let Some(id) = text(&arr(l)[0]) else { continue };
        assert_eq!(answer(load(&files, &id)), arr(l)[1], "load {id}, seed {seed}");
    }
    seen.vaults += 1;

    let save = at(c, "save");
    let req = at(save, "req");
    let word = |k: &str| text(at(req, k)).expect("text");
    let (kind, id, created, payload) = (word("kind"), word("id"), word("created"), text(at(req, "payload")));
    let request = SaveRequest {
        kind: &kind,
        label: units(at(req, "label")).expect("label"),
        vin: units(at(req, "vin")),
        payload: payload.as_deref(),
        id: &id,
        created: &created,
    };
    let disk = text(at(save, "disk")).expect("disk");
    let out = plan_save(&files, &request).and_then(|p| {
        let wrote = arr(at(save, "wrote"));
        assert_eq!((Value::str(&p.name), Value::str(&p.text)), (wrote[0].clone(), wrote[1].clone()), "written file, seed {seed}");
        let mut after: Vec<File> = files.iter().filter(|f| f.name != p.name).cloned().collect();
        match disk.as_str() {
            "good" => after.push(File { name: p.name.clone(), text: Some(p.text.clone()) }),
            "short" => after.push(File { name: p.name.clone(), text: Some(p.text[..p.text.len() - 1].to_string()) }),
            _ => {}
        }
        // `MemoryStorage.names()` sorts by UTF-16 code units.
        after.sort_by_key(|f| js::u16s(&f.name));
        check_saved(&after, &p)
    });
    assert_eq!(&answer(out), at(save, "out"), "save, seed {seed}");
    seen.saves += 1;
}

fn replay(all: &str) -> Seen {
    let mut seen = Seen::default();
    for l in all.lines() {
        let c = line(l);
        if at(&c, "t").str_is("vault") {
            vault_case(&c, &mut seen);
        } else {
            let seed = stringify(at(&c, "seed"));
            let b = line(&text(at(&c, "text")).expect("text"));
            assert_eq!(&shape(assert_backup_shape(&b).map(|_| true)), at(&c, "shape"), "shape, seed {seed}");
            if *at(&c, "verify") != Value::Null {
                assert_eq!(&shape(verify_backup_hash(&b)), at(&c, "verify"), "verify, seed {seed}");
            }
            seen.backups += 1;
        }
    }
    seen
}

#[test]
fn the_committed_scenarios() {
    let seen = replay(include_str!("../testdata/scenarios.jsonl"));
    // A file that shrank must fail, not pass with less.
    assert!(seen.vaults >= 260 && seen.backups >= 200, "{} vaults, {} backups", seen.vaults, seen.backups);
    assert_eq!(seen.saves, seen.vaults);
}

#[test]
fn a_larger_recording_when_one_is_given() {
    if let Ok(path) = std::env::var("OPENDIAG_VAULT_SCENARIOS") {
        let seen = replay(&std::fs::read_to_string(path).expect("the scenario file"));
        assert!(seen.vaults + seen.backups > 0);
        println!("{} vaults, {} backups, {} saves", seen.vaults, seen.backups, seen.saves);
    }
}
