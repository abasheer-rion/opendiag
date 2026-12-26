//! The refusal reasons must not drift from the TypeScript `CeilingReason` list, and their one-byte codes must be stable.
//! The WASM wrapper hands the code to JavaScript, and the check script maps it back by position (1 = the first reason).
#![forbid(unsafe_code)]

use opendiag_ceiling::Reason;

/// The reason names, in the order of the TypeScript union in `packages/core/src/pro/ceiling.ts`.
fn typescript_reasons() -> Vec<String> {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../core/src/pro/ceiling.ts");
    let src = std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let start = src.find("export type CeilingReason =").expect("CeilingReason type");
    let rest = &src[start..];
    let end = rest.find(";\n").expect("end of the union");
    rest[..end].split('"').skip(1).step_by(2).map(str::to_string).collect()
}

#[test]
fn codes_are_one_to_n_in_the_typescript_order_and_round_trip() {
    let ts = typescript_reasons();
    assert!(ts.len() >= 25, "read {} reasons from ceiling.ts", ts.len());
    for (i, name) in ts.iter().enumerate() {
        let code = (i + 1) as u8;
        let r = Reason::from_code(code).unwrap_or_else(|| panic!("no Rust reason for code {code} ({name})"));
        assert_eq!(r.as_str(), name, "code {code}");
        assert_eq!(r.code(), code, "{name}");
    }
    // Nothing beyond the TypeScript list, and 0 is "accepted", never a reason.
    assert!(Reason::from_code(0).is_none());
    for code in (ts.len() + 1)..=255 {
        assert!(Reason::from_code(code as u8).is_none(), "code {code} must not be a reason");
    }
}
