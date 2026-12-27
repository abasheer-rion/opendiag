#!/usr/bin/env bash
# The stages of the Rust job in .github/workflows/ci.yml, one per workflow step, so each shows on its own in the run.
#
#   bash scripts/rust-ci.sh setup|fmt|clippy|test|differential|deny|audit
#
# Everything is project-local (under .local-rust, see docs/ops/rust-tools.md). The toolchain version comes from
# packages/core-rs/rust-toolchain.toml; rustup itself is downloaded and its sha256 checked by scripts/rust-tools-install.sh.
# Any failing command fails the stage (set -e). Nothing here is allowed to pass on an empty result.
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
LOCAL="$REPO/.local-rust"
export RUSTUP_HOME="$LOCAL/rustup" CARGO_HOME="$LOCAL/cargo" KANI_HOME="$LOCAL/kani"
export PATH="$LOCAL/tools/bin:$CARGO_HOME/bin:$PATH"
export CARGO_TERM_COLOR=never CARGO_INCREMENTAL=0
cd "$REPO/packages/core-rs"

stage="${1:-}"
case "$stage" in
  setup)
    bash "$REPO/scripts/rust-tools-install.sh" ci
    ;;
  fmt)
    cargo fmt --all -- --check
    # The fuzz sources are outside the workspace (they build on the nightly only): format-check them on their own.
    rustfmt --edition 2021 --config-path . --check fuzz/fuzz_targets/*.rs fuzz/src_shared.rs
    rustfmt --edition 2021 --config-path . --check backup-fuzz/fuzz_targets/*.rs
    rustfmt --edition 2021 --config-path . --check link/fuzz/fuzz_targets/*.rs
    rustfmt --edition 2021 --config-path . --check job/fuzz/fuzz_targets/*.rs
    rustfmt --edition 2021 --config-path . --check vault/fuzz/fuzz_targets/*.rs
    ;;
  clippy)
    cargo clippy --workspace --all-targets --locked -- -D warnings
    ;;
  test)
    # Unit, property, exhaustive, oracle and committed-seed differential tests. Case counts are the defaults in the test files.
    cargo test --workspace --locked
    ;;
  differential)
    # The full fixed-seed hostile corpus, regenerated from the TypeScript ceiling by the recorder (same code, same seeds, same file),
    # then replayed against the Rust ceiling. Decision, reason code and plain sentence must match on every frame. The simulator scenario
    # recording (about 4 minutes, 370,000 frames) is NOT run here: only the corpus is. See docs/design/rust-tools-report.md.
    # The recorder refuses an output folder inside the repository, so it goes to the runner's temp folder (or OPENDIAG_FRAMES_DIR on a dev box).
    # Always a fresh folder made here, inside the base folder: only that new folder is removed at the end, so a base folder that holds other files is safe.
    out="$(mktemp -d "${OPENDIAG_FRAMES_DIR:-${RUNNER_TEMP:-/tmp}}/opendiag-frames.XXXXXX")"
    case "$(basename "$out")" in opendiag-frames.??????) trap 'rm -rf -- "$out"' EXIT ;; *) echo "unexpected folder $out" >&2; exit 1 ;; esac
    (cd "$REPO" && node --expose-gc scripts/rs-record.ts corpus --out "$out" --manifest "$out/manifest.json")
    # A corpus that shrank (a recorder that stopped early, a case count cut) must fail, not pass with less. The real file has 1,694,184 frames
    # plus a few thousand grant and sentence lines. Lowering this number is a visible change to a class A file.
    lines="$(wc -l < "$out/corpus-frames.jsonl" | tr -d ' ')"
    if [ "$lines" -lt 1600000 ]; then echo "the corpus has only $lines lines (expected 1,694,000 or more): the recorder stopped early or the corpus shrank" >&2; exit 1; fi
    cargo run --release --locked -p opendiag-harness --bin diff -- "$out/corpus-frames.jsonl" harness/testdata/seed-frames-sim.jsonl
    # Backup file and history chain: the TypeScript and the Rust port answer the same generated and tampered cases (no file is written).
    cargo build --release --locked -p opendiag-backup
    (cd "$REPO" && node scripts/rs-backup-diff.ts "$REPO/packages/core-rs/target/release/odbk_diff")
    # Phase 1 shadow check: the WASM build beside the TypeScript checkFrame, over the same corpus, random grant builders, every simulator
    # scenario and the assisted-job soak (10 clean, 20 with trouble here; the phase exit counts of 100 and 200 are run by hand). Any difference fails.
    cargo build --release --locked -p opendiag-ceiling-wasm --target wasm32-unknown-unknown
    wasm-bindgen --target nodejs --out-dir "$out/wasm" "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/opendiag_ceiling_wasm.wasm"
    (cd "$REPO" && node --expose-gc scripts/rs-shadow.ts --wasm "$out/wasm" --frames "$out/corpus-frames.jsonl" --specs 100000 --sim --soak 10 20)
    ;;
  deny)
    cargo deny --manifest-path Cargo.toml check
    cargo deny --manifest-path fuzz/Cargo.toml --config deny.toml check
    cargo deny --manifest-path backup-fuzz/Cargo.toml --config deny.toml check
    cargo deny --manifest-path link/fuzz/Cargo.toml --config deny.toml check
    cargo deny --manifest-path job/fuzz/Cargo.toml --config deny.toml check
    cargo deny --manifest-path vault/fuzz/Cargo.toml --config deny.toml check
    ;;
  audit)
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file Cargo.lock
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file fuzz/Cargo.lock
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file backup-fuzz/Cargo.lock
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file link/fuzz/Cargo.lock
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file job/fuzz/Cargo.lock
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file vault/fuzz/Cargo.lock
    ;;
  *)
    echo "usage: $0 setup|fmt|clippy|test|differential|deny|audit" >&2
    exit 2
    ;;
esac
