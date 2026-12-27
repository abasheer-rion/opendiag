# Rust safety tools

Five tools check the Rust ceiling (`packages/core-rs`) beyond what ordinary tests do. Owner approval, given in chat on 2026-12-26: download these five, project-locally only. This note is how they were installed, with what versions and checksums, and how to reinstall from nothing. What they found is in `docs/design/rust-tools-report.md`.

Nothing here touches `~/.cargo`, `~/.rustup`, `~/.kani`, a shell profile or the global PATH. Everything lives in `.local-rust/` inside the repository folder (gitignored, about 3 GB: rustup 1.9 GB, Kani bundle 0.3 GB, cargo registry 0.6 GB, tools 38 MB).

## Reinstall from scratch

```
bash scripts/rust-tools-install.sh            # all of it
bash scripts/rust-tools-install.sh tools      # toolchain, cargo-mutants, cargo-fuzz, cargo-deny, cargo-audit, the fuzz nightly
bash scripts/rust-tools-install.sh kani       # Kani and its bundle
bash scripts/rust-tools-install.sh advisory   # the RustSec advisory database
. .local-rust/env.sh                          # use them in the current shell (this shell only)
```

The script refuses to run if `RUSTUP_HOME`, `CARGO_HOME` or `KANI_HOME` is set to, or would resolve to, anything outside `.local-rust` (relative paths, `..` and a symlink out of the folder count as outside), and if it is not inside the OpenDiag repository (a copy of the script in another folder exits 2 and creates nothing; found and fixed in the independent review). Both refusals have tests in `packages/core/test/rust-tools.test.ts`. All versions and checksums are pinned at the top of the script. Apple silicon and Linux x86_64 are supported; other machines stop with a message.

Tested in the independent review: the `toolchain` step from an empty folder with `env -i` (rustup-init 1.29.4 downloaded, checksum checked, rustc and cargo 1.101.0 installed, 15 s, nothing written to `~/.cargo` or `~/.rustup`), and the same step with one digit of the pin changed (stopped with CHECKSUM MISMATCH before the file was made executable or run). Not tested: a clean run of the `ci` step (the `cargo install` of cargo-deny and cargo-audit, about 10 minutes) and anything on Linux.

## What was downloaded

| What | Version | From | Checked how |
|---|---|---|---|
| rustup-init | 1.29.4 | static.rust-lang.org (archive path of that version) | sha256 pinned in the script: Apple silicon `217d1f33...67796f8`, Linux x86_64 `dd881cd2...a363c13`. Both equal the `.sha256` file next to the binary on the server. |
| Rust toolchain | 1.101.0 (from `packages/core-rs/rust-toolchain.toml`) | rustup, signed manifests | rustup checks each component hash |
| Nightly toolchain, fuzzing only | `nightly-2026-12-20` (rustc 1.103.0-nightly 1e69bab43) | rustup | same |
| cargo-mutants | 27.1.0 | crates.io, `cargo install --locked` | `.crate` sha256 `07072e7b...ae1cf9` (cargo verifies it against the index) |
| cargo-fuzz | 0.13.2 | crates.io | `5acfd019...9400e2` |
| cargo-deny | 0.22.3 | crates.io | `39c10a2c...d6cfd506` |
| cargo-audit | 0.23.0 | crates.io | `956f85ae...c6446` |
| kani-verifier | 0.69.0 | crates.io | `29fd63cf...fcef1c` |
| Kani bundle (CBMC, kani-compiler) | 0.69.0 | GitHub release `kani-0.69.0`, `kani-0.69.0-aarch64-apple-darwin.tar.gz`, 116,732,186 bytes | sha256 `88de8afd40f652852bf5062621d5f0d71a9f2bac3fc70e40a2372ac96ad3eaeb`, the digest GitHub publishes for that asset; checked before `cargo-kani setup --use-local-bundle`. Linux x86_64 pin: `1e1085ea...de23e35` (published digest, not run here). |
| Kani's own Rust toolchain | `beta-2026-12-22` (rustc 1.102.0-beta.1) | rustup, installed by `cargo-kani setup` into the same local rustup | rustup |
| RustSec advisory database | git commit `bc59f0e1a3b483937cc168f612e1fee83e0216ec` (2026-12-24) | `https://github.com/rustsec/advisory-db`, cloned to `.local-rust/advisory-db` | git object hashes |

Also fetched, and noted so nothing is a surprise: the two small `.sha256` text files from static.rust-lang.org used to pin the rustup hashes; the GitHub release metadata (JSON) for the Kani digest; crates.io index and crate files for the tools' dependencies.

The built tool programs have their own hashes, but they differ from machine to machine, so they are not pinned (this Mac: cargo-mutants `802a71dc...`, cargo-fuzz `b19f68ee...`, cargo-deny `e8542551...`, cargo-audit `9bc9ae9b...`).

Two copies of the advisory database exist and both were at the same commit: `.local-rust/advisory-db` (the one `cargo audit` is pointed at with `--db ... --no-fetch`) and `.local-rust/cargo/advisory-dbs/` (the one `cargo deny` fetches and keeps itself; there is no setting to point it at the first). Update with `bash scripts/rust-tools-install.sh advisory` and `cargo deny fetch`.

## Run them

Run from `packages/core-rs` after `. ../../.local-rust/env.sh`.

| Tool | Command |
|---|---|
| tests | `cargo test --workspace --locked` |
| cargo-mutants | `cargo mutants -d . --package opendiag-ceiling --test-workspace=true --output ../../.local-rust/mut -j 3` |
| refusal-to-accept mutants | `python3 -I tools/mutate-accept.py --work DIR --target . --jobs 3` (DIR outside the repo; put a copy of `packages/core/src/pro/ceiling.ts` at `DIR/core/src/pro/ceiling.ts`, one test reads it) |
| cargo-fuzz | `python3 -I tools/fuzz-seed.py unpack fuzz/seed-corpus.jsonl ../../.local-rust/fuzz/seed-corpus` once, then `RUSTUP_TOOLCHAIN=nightly-2026-12-20 cargo fuzz run --fuzz-dir fuzz decide_invariants ../../.local-rust/fuzz/corpus-inv ../../.local-rust/fuzz/seed-corpus -- -max_total_time=660` (same with `decide_vs_oracle`) |
| Kani | `python3 -I tools/kani-check.py` (runs `cargo kani -p opendiag-proofs`, and also fails if a proof is vacuous: Kani itself exits 0 when a cover property is unsatisfied) |
| cargo-deny | `cargo deny --manifest-path Cargo.toml check` and `cargo deny --manifest-path fuzz/Cargo.toml --config deny.toml check` |
| cargo-audit | `cargo audit --db ../../.local-rust/advisory-db --no-fetch --deny warnings --file Cargo.lock` (and `fuzz/Cargo.lock`) |

Set `TMPDIR` to `.local-rust/tmp` when running cargo-mutants and Kani so their scratch copies stay inside the project too.

## In CI

The `rust` job in `.github/workflows/ci.yml` runs `scripts/rust-ci.sh` stages: setup, fmt, clippy, test, differential, deny, audit. It is part of the required `test` check. Not in CI: mutants, fuzz, Kani. They are slow and need the nightly or the Kani bundle; they run here, on demand, and their results are in the report. See `docs/ops/ci-speed.md` for the skip rule.

## Sizes and time

Install times on this Mac under load: cargo-mutants 26 s, cargo-fuzz 11 s, cargo-deny 120 s, cargo-audit 453 s, kani-verifier 22 s, Kani bundle setup 21 s (bundle download 4 s). On a CI runner `cargo install` of deny and audit will take a few minutes each time (no cache is used).

## Side effect on `pnpm safety` here

The safety gate walks every file in the folder, gitignored ones included. With `.local-rust` (about 62,000 files) and `packages/core-rs/target` present, `pnpm safety` took 47 s instead of the usual few seconds, and each red-team attack about 37 s (load average 9 to 10 as well). Nothing is wrong with the result. CI is not affected: the gate job has no `.local-rust`. Teaching the gate to skip those two folders would be a change to `scripts/safety/lib.ts` (class A) and is not made here.

## Backup crate (`packages/core-rs/backup`)

Shadow only. Design, differences from TypeScript and results: `docs/design/rust-core-backup.md`.

### Dependencies, and why each is there

Versions are pinned exactly (`=x.y.z`) and locked. cargo-deny and cargo-audit: clean, no ignores. No crypto is written here.

| Crate | Version | Why | Audit status, said plainly |
|---|---|---|---|
| `aes-gcm` | 0.10.3 | AES-256-GCM, the file's cipher. RustCrypto. | Audited by NCC Group (2020, an earlier release). This version is not itself audited. |
| `scrypt` | 0.11.0 | The file's key method. RustCrypto, pure Rust. | No third-party audit that we know of. Checked here against Node's OpenSSL scrypt by the differential test. |
| `sha2` | 0.10.9 | SHA-256 for the history chain and the car-number hash. RustCrypto. | No dedicated third-party audit that we know of. Checked against Node. |
| `subtle` | 2.6.1 | Constant-time comparison (`sameHex` in TypeScript). BSD-3-Clause: one licence exception in `deny.toml`. | No dedicated audit that we know of. |
| `zeroize` | 1.8.2 | Wipes the passphrase bytes, key and decrypted body, as the TypeScript fills them with zero. | Same. |
| `flate2` | 1.1.9, `rust_backend` only | The content is gzip. Uses `miniz_oxide` (Rust, no C). Not crypto. | Widely used, not audited. |
| `unicode-normalization` | 0.1.25 | The TypeScript normalises the passphrase (NFKC) before deriving the key. Without it a passphrase typed two ways would open in one and not the other. | Widely used, not audited. |

`proptest` is a test-only dependency. There is no `serde`: the history hash is of the exact text JavaScript prints, so the crate has its own small JSON reader and canonical writer (`src/json.rs`), fuzzed and compared with Node. "Audited" in section 6.2 of the design is therefore only partly met; only `aes-gcm` has a published audit we can name. The owner should know that.

### Run its tools

From `packages/core-rs`:

| Tool | Command |
|---|---|
| differential | `cargo build --release -p opendiag-backup`, then `node ../../scripts/rs-backup-diff.ts target/release/odbk_diff` (a second argument rewrites `backup/testdata/vectors.tsv`) |
| cargo-mutants | `cargo mutants -d . --package opendiag-backup --exclude '**/bin/**' --exclude '**/proofs.rs' --output ../../.local-rust/mut-backup -j 3` |
| cargo-fuzz | `RUSTUP_TOOLCHAIN=nightly-2026-12-20 cargo fuzz run --fuzz-dir backup-fuzz archive -- -max_total_time=75` (and `history`) |
| Kani | `cargo kani -p opendiag-backup` |

## Job crate (`packages/core-rs/job`)

Shadow only: the job engine (`jobs.ts`) and the assisted job (`assist.ts`: stage order, stepper, report, the owner's answer). The TypeScript stays authoritative and nothing ships the Rust. Design section 3.2 keeps `assist.ts` in TypeScript in waves 1 and 2, so this copy is checked against it and used by nothing.

`packages/core/test/rs-job-record.ts` writes every host call the TypeScript made and every answer it got; `job/tests/differential.rs` replays them. `rust-job.test.ts` fails if the TypeScript drifts from the committed file, or if the file stops reaching the rare paths it names (the recorder pins a few seeds for those). The time limit given to each step is recorded and compared too. A larger run: `node packages/core/test/rs-job-record.ts --seed 2 --job 20000 --run 5000 --report 2000 --tracker 1000 --out FILE` (outside the repo, about 240 MB), then `OPENDIAG_JOB_SCENARIOS=FILE cargo test --release -p opendiag-job --test differential`.

| Tool | Command, from `packages/core-rs` |
|---|---|
| cargo-mutants | `cargo mutants -d . --package opendiag-job --exclude '**/proofs.rs' --output DIR -j 2` |
| cargo-fuzz | `RUSTUP_TOOLCHAIN=nightly-2026-12-20 cargo fuzz run --fuzz-dir job/fuzz job_machine CORPUS_DIR -- -max_total_time=75` |
| Kani | `cargo kani -p opendiag-job` (two small decisions only, not the machines) |

Known differences: the host must report a step that ran out of time (`TimedOut`, only for a step run; TypeScript puts no limit on an undo); `toLowerCase` follows Rust's Unicode version; the report's window shape (`AssistView`) and the desktop wiring are not ported.

