//! Replays answers recorded from the TypeScript (`scripts/rs-backup-diff.ts`, second argument) through the test tool, so `cargo test` compares
//! the port with its reference without Node. The full differential run is larger and runs in the Rust CI job.
use std::io::Write;
use std::process::{Command, Stdio};

const VECTORS: &str = include_str!("../testdata/vectors.tsv");

#[test]
fn rust_answers_what_typescript_answered() {
    let cases: Vec<(&str, &str)> = VECTORS.lines().map(|l| l.split_once('\t').expect("a tab")).collect();
    let mut child = Command::new(env!("CARGO_BIN_EXE_odbk_diff")).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().expect("start the test tool");
    let mut stdin = child.stdin.take().expect("stdin");
    let input: String = cases.iter().map(|(c, _)| format!("{c}\n")).collect();
    let writer = std::thread::spawn(move || stdin.write_all(input.as_bytes()).expect("write"));
    let out = child.wait_with_output().expect("run");
    writer.join().expect("writer");
    assert!(out.status.success());
    let got: Vec<&str> = std::str::from_utf8(&out.stdout).expect("utf-8").lines().collect();
    assert_eq!(got.len(), cases.len());
    // A file that shrank must fail, not pass with less.
    assert!(cases.len() >= 600, "only {} vectors", cases.len());
    for kind in ["canon ", "recsha ", "pass ", "vinhash ", "verify ", "folder ", "peek ", "open "] {
        assert!(cases.iter().any(|(c, _)| c.starts_with(kind)), "no {kind}vector");
    }
    for ((cmd, want), have) in cases.iter().zip(got) {
        assert_eq!(&have, want, "{}", &cmd[..cmd.len().min(400)]);
    }
}
