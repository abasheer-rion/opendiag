//! Properties of the Rust vault on its own. None of them shows it equals the TypeScript; `differential.rs` does that.

use opendiag_vault::js::{parse, stringify, stringify_pretty};
use opendiag_vault::{check_saved, list, load, plan_save, File, SaveRequest, VaultError};
use proptest::prelude::*;

fn request<'a>(payload: &'a str, label: &'a [u16], id: &'a str) -> SaveRequest<'a> {
    SaveRequest { kind: "coding-backup", label, vin: None, payload: Some(payload), id, created: "2026-01-02T03:04:05.000Z" }
}

fn folder(n: usize, payload: &str) -> Vec<File> {
    let mut files = Vec::new();
    for i in 0..n {
        let id = format!("id-{i}");
        let p = plan_save(&files, &request(payload, &[0x78], &id)).expect("a clean folder");
        files.push(File { name: p.name.clone(), text: Some(p.text.clone()) });
        check_saved(&files, &p).expect("what was written passes");
    }
    files
}

const JSON_LEAF: &str = r#"(null|true|-?[1-9][0-9]{0,18}|0\.[0-9]{1,12}|"[a-z é]{0,8}")"#;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn writing_what_was_read_is_stable(a in JSON_LEAF, b in JSON_LEAF, k in "[a-z0-9]{0,4}") {
        let text = format!("{{\"{k}\":{a},\"z\":[{b},{{}}],\"7\":[]}}");
        let v = parse(&text).expect("json");
        let once = stringify(&v);
        prop_assert_eq!(&stringify(&parse(&once).expect("json")), &once);
        prop_assert_eq!(&stringify(&parse(&stringify_pretty(&v)).expect("json")), &once);
    }

    #[test]
    fn any_one_changed_byte_is_never_loaded_as_something_else(n in 1usize..4, which in any::<prop::sample::Index>(), at in any::<prop::sample::Index>(), to in 0x20u8..0x7f) {
        let mut files = folder(n, r#"{"did":61840,"hex":"0A1B"}"#);
        let w = which.index(n);
        let before = load(&files, &format!("id-{w}")).expect("loads");
        let mut bytes = files[w].text.clone().expect("text").into_bytes();
        let i = at.index(bytes.len());
        bytes[i] = to;
        files[w].text = String::from_utf8(bytes).ok();
        if let Ok(after) = load(&files, &format!("id-{w}")) {
            prop_assert_eq!(stringify(&after), stringify(&before));
        }
    }

    #[test]
    fn a_damaged_folder_takes_no_new_file(junk in "\\PC{0,40}") {
        let mut files = folder(1, "1");
        files.push(File { name: "000009-note.json".into(), text: Some(junk) });
        prop_assert!(matches!(plan_save(&files, &request("1", &[0x79], "new")), Err(VaultError::Vault(_))));
    }

    #[test]
    fn any_files_are_listed_without_a_panic(texts in prop::collection::vec("\\PC{0,60}", 0..5)) {
        let files: Vec<File> = texts.into_iter().enumerate().map(|(i, t)| File { name: format!("{i:06}-note.json"), text: Some(t) }).collect();
        let listed = stringify(&list(&files));
        prop_assert!(parse(&listed).is_some());
    }
}
