//! `diff-framing <cases.jsonl> [more.jsonl ...]`: replays recorded TypeScript framing cases; exit 1 on any mismatch or if nothing was replayed.
#![forbid(unsafe_code)]

use opendiag_framing_diff::{replay_text, Report};

fn main() {
    let files: Vec<String> = std::env::args().skip(1).collect();
    if files.is_empty() {
        eprintln!("usage: diff-framing <cases.jsonl> [more.jsonl ...]");
        std::process::exit(2);
    }
    let mut report = Report::default();
    for f in &files {
        let text = std::fs::read_to_string(f).unwrap_or_else(|e| panic!("cannot read {f}: {e}"));
        replay_text(&text, &mut report);
    }
    for (op, (n, bad)) in &report.per_op {
        println!("{op:16} {n:8} cases {bad:6} mismatches");
    }
    for m in &report.first {
        println!("MISMATCH {m}");
    }
    println!("total {} cases, {} mismatches", report.cases, report.mismatches);
    if report.cases == 0 || report.mismatches != 0 {
        std::process::exit(1);
    }
}
