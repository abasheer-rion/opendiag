//! The committed seed of TypeScript framing cases must replay with no difference.
//! Regenerate with `node scripts/rs-record-framing.ts --profile seed --out packages/core-rs/framing-diff/testdata/seed-framing.jsonl`.
use opendiag_framing_diff::{replay_text, Report};

#[test]
fn committed_seed_cases_match_typescript() {
    let text = include_str!("../testdata/seed-framing.jsonl");
    let mut r = Report::default();
    replay_text(text, &mut r);
    assert!(r.cases >= 12_000, "the seed shrank: {} cases", r.cases);
    assert_eq!(r.per_op.len(), 23, "a whole kind of case went missing: {:?}", r.per_op.keys().collect::<Vec<_>>());
    assert_eq!(r.mismatches, 0, "{:#?}", r.first);
}

#[test]
fn a_wrong_expectation_is_counted() {
    let mut r = Report::default();
    replay_text("{\"op\":\"stmin\",\"raw\":5,\"o\":{\"ok\":6}}\nnot json\n\n{\"op\":\"stmin\",\"raw\":5,\"o\":{\"ok\":5.0}}\n", &mut r);
    assert_eq!((r.cases, r.mismatches), (3, 2));
}
