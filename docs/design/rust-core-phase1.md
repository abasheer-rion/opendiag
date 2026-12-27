# Rust core, phase 1: the ceiling in shadow

Status: built on branch `rust-core-phase1b`, not merged. Reviewed: docs/safety/reviews/rust-core-phase1b.json. Plan: [rust-core.md](rust-core.md) section 9.

## In plain words

A second copy of the "may this go to the car" check, written in Rust, now answers the same questions as the current one in tests and in the simulated car. The current TypeScript check still decides everything. Nothing the car sees changes. If the two ever answer differently, the test run fails.

## What changed

- The Rust crate can now build its own permissions (change, clear, put-back) as well as judge single requests.
- A shadow switch that is off unless a test script turns it on. No setting or environment variable reaches it.
- The CI `rust` job now builds the web (WASM) form and compares it with the live TypeScript check.
- New hazard H-080, requirements SR-139 and SR-140, three mutants. Rust files are now guard code (class A).
- A third fuzz target for the permission builders.

## Results (this Mac, 2026-12-26)

| Check | Result |
|---|---|
| Recorded corpus through the live check with shadow on | 1,694,184 frames, 0 differences |
| Recorded corpus, native Rust replay | 1,694,220 frames, 0 differences |
| Permission builders, random | 125,540 built and 74,460 refused by both, 0 differences |
| Frame classes, random | 100,000, 0 differences |
| Simulator scenarios | 190,176 frames, 0 differences |
| Assisted job soak, 100 clean and 200 with trouble | 30,800 and 54,880 frames, 0 differences |
| Planted bug (expiry off by one) | caught: 14,946 differences |
| cargo test | 30 passed |
| cargo-mutants (ceiling crate) | 149: 135 caught, 14 did not compile, 0 survived |
| Refusal-to-accept mutants | 37 of 37 caught |
| Fuzz, 71 s each | 50.3 M, 37.3 M and 8.0 M runs, no crash |
| Kani | 8 of 8 proved, none vacuous. No new proof for the builders |
| cargo-audit, cargo-deny | clean |
| pnpm typecheck | passed |
| pnpm test | 2,125 passed, 0 failed (after review) |
| golden wire, safety trace | passed (740 cited tests) |
| TypeScript quick mutants | 213 of 213 caught, the three new ones included |
| pnpm safety | fails only on the missing review record and its three named loosenings |

CI runs a smaller soak (10 and 20). The 100 and 200 counts above were run by hand.

## Not done

- Not wired into Practice mode or the command line, which section 9 also names. That means shipping WASM inside the app.
- The website and web app do not load any Rust.
- The crate keeps its spike name and folder (`packages/core-rs`), not the `rust/` layout of section 4.
- The `--sim` run uses the golden-wire scenario list only.
- No real car has run either check.

## Open owner questions before phase 2

- Question 5: are the Rust encryption libraries acceptable, or does sealing backups stay in TypeScript?
- Question 6: does the backup file format stay frozen?
- Question 2: who reviews the Rust?
