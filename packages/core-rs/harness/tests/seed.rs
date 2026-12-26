//! The small committed set of recorded TypeScript decisions (`harness/testdata`) must replay with zero mismatches.
//! CI also regenerates the full fixed-seed corpus with `scripts/rs-record.ts` and runs the same `diff` binary on it.
#![forbid(unsafe_code)]

use std::process::Command;

#[test]
fn committed_seed_frames_replay_with_zero_mismatches() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/testdata");
    let out = Command::new(env!("CARGO_BIN_EXE_diff"))
        .args([format!("{dir}/seed-frames.jsonl"), format!("{dir}/seed-frames-sim.jsonl")])
        .output()
        .expect("run the diff binary");
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(out.status.success(), "diff failed: {text} {}", String::from_utf8_lossy(&out.stderr));
    assert!(text.contains("mismatches: 0"), "{text}");
    let frames: u64 = text.split("frames compared: ").nth(1).and_then(|r| r.split_whitespace().next()).and_then(|n| n.parse().ok()).expect("a frame count");
    assert!(frames >= 500, "the seed set must hold real frames, found {frames}");
}
