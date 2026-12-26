//! Proof harnesses for the ceiling, run by Kani (`cargo kani -p opendiag-proofs`). Empty in every other build.
//! What each one proves, and the bounds, is in `docs/design/rust-tools-report.md`. In short: for EVERY frame of up to
//! `MAX_FRAME` bytes and EVERY mode (read-only, or armed with any grant of the bounded shape below), the property holds.
//! Not proved: longer frames (covered by the fuzzer and the property tests), the plain sentence, and the TypeScript.
#![forbid(unsafe_code)]

#[cfg(not(kani))]
use opendiag_ceiling as _; // used only by the proofs, which exist only under Kani

#[cfg(kani)]
mod proofs;
