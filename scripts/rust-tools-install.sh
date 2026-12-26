#!/usr/bin/env bash
# Installs the Rust toolchain and the Rust safety tools, PROJECT-LOCAL ONLY, from nothing.
#
#   bash scripts/rust-tools-install.sh [toolchain|tools|kani|advisory|ci|all]      (default: all)
#
# Everything goes under <repo>/.local-rust (gitignored): rustup, cargo, the tools, Kani's bundle, the advisory database.
# It refuses to run if RUSTUP_HOME, CARGO_HOME or KANI_HOME would resolve outside the repository, and it never edits a shell
# profile or the global PATH. What it downloads, and the checksums it checks, are in docs/ops/rust-tools.md.
# Versions are pinned here and nowhere else. Change a pin only together with docs/ops/rust-tools.md.
set -euo pipefail

# ---- pins ----------------------------------------------------------------------------------------------------------
RUSTUP_VERSION="1.29.4"
RUSTUP_SHA256_aarch64_apple_darwin="217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8"
RUSTUP_SHA256_x86_64_unknown_linux_gnu="dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13"
NIGHTLY="nightly-2026-12-20"                       # used only for cargo-fuzz (sanitizers need nightly)
CARGO_MUTANTS_VERSION="27.1.0"
CARGO_FUZZ_VERSION="0.13.2"
CARGO_DENY_VERSION="0.22.3"
CARGO_AUDIT_VERSION="0.23.0"
WASM_BINDGEN_VERSION="0.2.131"                   # must equal the wasm-bindgen pin in packages/core-rs/wasm/Cargo.toml
KANI_VERSION="0.69.0"
KANI_SHA256_aarch64_apple_darwin="88de8afd40f652852bf5062621d5f0d71a9f2bac3fc70e40a2372ac96ad3eaeb"
KANI_SHA256_x86_64_unknown_linux_gnu="1e1085ea784c153027bc0160b37fc530efbebad31751158f2a8063684de23e35"
ADVISORY_DB_URL="https://github.com/rustsec/advisory-db"
# ---------------------------------------------------------------------------------------------------------------------

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)"
# Refuse to run from anywhere but this repository: a copy of the script elsewhere would create a .local-rust beside it and install there.
for marker in pnpm-workspace.yaml packages/core-rs/rust-toolchain.toml scripts/rust-tools-install.sh; do
  if [ ! -f "$REPO/$marker" ]; then
    echo "refusing to run: $REPO is not the OpenDiag repository (no $marker). This script installs project-locally only." >&2
    exit 2
  fi
done
LOCAL="$REPO/.local-rust"
mkdir -p "$LOCAL"
LOCAL="$(cd "$LOCAL" && pwd -P)"

# Where each variable would point: what the caller set, or our default.
RUSTUP_HOME="${RUSTUP_HOME:-$LOCAL/rustup}"
CARGO_HOME="${CARGO_HOME:-$LOCAL/cargo}"
KANI_HOME="${KANI_HOME:-$LOCAL/kani}"

inside() { # no ".." and no relative path; the deepest existing parent, with symlinks resolved, must be inside .local-rust
  local p="$1" rest="" head
  case "$p" in /*) ;; *) return 1 ;; esac
  case "/$p/" in */../*|*/./*) return 1 ;; esac
  head="$p"
  while [ ! -d "$head" ]; do rest="/$(basename "$head")$rest"; head="$(dirname "$head")"; done
  head="$(cd "$head" && pwd -P)"
  case "$head$rest/" in "$LOCAL/"*) return 0 ;; *) return 1 ;; esac
}
for v in RUSTUP_HOME CARGO_HOME KANI_HOME; do
  if ! inside "${!v}"; then
    echo "refusing to run: $v=${!v} is outside $LOCAL. This script installs project-locally only." >&2
    exit 2
  fi
done
export RUSTUP_HOME CARGO_HOME KANI_HOME
TOOLS="$LOCAL/tools"
export PATH="$TOOLS/bin:$CARGO_HOME/bin:$PATH"
export TMPDIR="$LOCAL/tmp"
mkdir -p "$TOOLS" "$TMPDIR" "$LOCAL/dl"

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64)  TRIPLE="aarch64-apple-darwin" ;;
  Linux-x86_64)  TRIPLE="x86_64-unknown-linux-gnu" ;;
  *) echo "unsupported platform $(uname -s)-$(uname -m): only Apple silicon and Linux x86_64 are pinned" >&2; exit 2 ;;
esac
T="${TRIPLE//-/_}"

sha256_of() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
verify() { # file expected
  local got; got="$(sha256_of "$1")"
  if [ "$got" != "$2" ]; then echo "CHECKSUM MISMATCH for $1: wanted $2, got $got" >&2; exit 3; fi
  echo "checksum ok: $(basename "$1") $got"
}

install_toolchain() {
  if [ ! -x "$CARGO_HOME/bin/rustup" ]; then
    local f="$LOCAL/dl/rustup-init-$RUSTUP_VERSION-$TRIPLE" want="RUSTUP_SHA256_$T"
    curl --proto '=https' --tlsv1.2 -fsSL -o "$f" "https://static.rust-lang.org/rustup/archive/$RUSTUP_VERSION/$TRIPLE/rustup-init"
    verify "$f" "${!want}"
    chmod +x "$f"
    # The toolchain version, components and the wasm target come from packages/core-rs/rust-toolchain.toml.
    "$f" -y --no-modify-path --default-toolchain none --profile minimal
  fi
  (cd "$REPO/packages/core-rs" && rustup show active-toolchain >/dev/null 2>&1 || rustup toolchain install --profile minimal)
  (cd "$REPO/packages/core-rs" && rustc --version && cargo --version)
}

install_nightly() {
  rustup toolchain install "$NIGHTLY" --profile minimal
}

install_tools() {
  local c v
  for c in "cargo-mutants $CARGO_MUTANTS_VERSION" "cargo-fuzz $CARGO_FUZZ_VERSION" "cargo-deny $CARGO_DENY_VERSION" "cargo-audit $CARGO_AUDIT_VERSION" "wasm-bindgen-cli $WASM_BINDGEN_VERSION"; do
    set -- $c; c="$1"; v="$2"
    if grep -q "\"$c $v " "$TOOLS/.crates2.json" 2>/dev/null; then echo "$c $v already installed"; continue; fi
    (cd "$REPO/packages/core-rs" && cargo install --locked --version "$v" --root "$TOOLS" "$c")
  done
  install_nightly
}

# What the CI job needs: cargo-deny, cargo-audit and wasm-bindgen-cli (the shadow check runs the WASM build) only (the other tools are for running on a dev box).
install_ci_tools() {
  local c v
  for c in "cargo-deny $CARGO_DENY_VERSION" "cargo-audit $CARGO_AUDIT_VERSION" "wasm-bindgen-cli $WASM_BINDGEN_VERSION"; do
    set -- $c; c="$1"; v="$2"
    if grep -q "\"$c $v " "$TOOLS/.crates2.json" 2>/dev/null; then echo "$c $v already installed"; continue; fi
    (cd "$REPO/packages/core-rs" && cargo install --locked --version "$v" --root "$TOOLS" "$c")
  done
}

install_kani() {
  (cd "$REPO/packages/core-rs" && cargo install --locked --version "$KANI_VERSION" --root "$TOOLS" kani-verifier)
  local f="$LOCAL/dl/kani-$KANI_VERSION-$TRIPLE.tar.gz" want="KANI_SHA256_$T"
  [ -n "${!want:-}" ] || { echo "no pinned Kani checksum for $TRIPLE" >&2; exit 2; }
  [ -f "$f" ] || curl --proto '=https' --tlsv1.2 -fsSL -o "$f" "https://github.com/model-checking/kani/releases/download/kani-$KANI_VERSION/kani-$KANI_VERSION-$TRIPLE.tar.gz"
  verify "$f" "${!want}"
  # Kani installs its own pinned rust toolchain (a dated beta) into RUSTUP_HOME and its bundle into KANI_HOME. Both are project-local.
  cargo-kani setup --use-local-bundle "$f"
  if [ -e "$HOME/.kani" ]; then echo "note: $HOME/.kani exists (not made by this script)"; fi
}

install_advisory() {
  local d="$LOCAL/advisory-db"
  if [ -d "$d/.git" ]; then git -C "$d" pull --ff-only -q; else git clone -q --depth 1 "$ADVISORY_DB_URL" "$d"; fi
  echo "advisory-db commit: $(git -C "$d" rev-parse HEAD)"
}

what="${1:-all}"
case "$what" in
  toolchain) install_toolchain ;;
  tools)     install_toolchain; install_tools ;;
  kani)      install_toolchain; install_kani ;;
  advisory)  install_advisory ;;
  ci)        install_toolchain; install_ci_tools; install_advisory ;;
  all)       install_toolchain; install_tools; install_kani; install_advisory ;;
  *) echo "usage: $0 [toolchain|tools|kani|advisory|ci|all]" >&2; exit 2 ;;
esac
echo "done: $what. Use it with: . .local-rust/env.sh   (written below if missing)"
if [ ! -f "$LOCAL/env.sh" ]; then
  cat > "$LOCAL/env.sh" <<EOF
R="$LOCAL"
export RUSTUP_HOME="\$R/rustup" CARGO_HOME="\$R/cargo" KANI_HOME="\$R/kani"
export PATH="\$R/tools/bin:\$R/cargo/bin:\$PATH"
EOF
fi
