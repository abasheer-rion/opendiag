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
    out="${OPENDIAG_FRAMES_DIR:-$(mktemp -d "${RUNNER_TEMP:-/tmp}/opendiag-frames.XXXXXX")}"
    rm -rf "$out"
    mkdir -p "$out"
    (cd "$REPO" && node --expose-gc scripts/rs-record.ts corpus --out "$out" --manifest "$out/manifest.json")
    test -s "$out/corpus-frames.jsonl"
    cargo run --release --locked -p opendiag-harness --bin diff -- "$out/corpus-frames.jsonl" harness/testdata/seed-frames-sim.jsonl
    ;;
  deny)
    cargo deny --manifest-path Cargo.toml check
    cargo deny --manifest-path fuzz/Cargo.toml --config deny.toml check
    ;;
  audit)
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file Cargo.lock
    cargo audit --db "$LOCAL/advisory-db" --no-fetch --deny warnings --file fuzz/Cargo.lock
    ;;
  *)
    echo "usage: $0 setup|fmt|clippy|test|differential|deny|audit" >&2
    exit 2
    ;;
esac
