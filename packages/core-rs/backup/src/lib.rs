//! The encrypted backup file and the car-history hash chain, ported from TypeScript (`packages/core/src/pro/backup-archive.ts`,
//! `history-store.ts`). SHADOW ONLY: TypeScript stays the reference and the only writer used by the app; nothing about files on disk changes.
//!
//! No IO, no clock, no logging. Randomness comes from the operating system, only inside [`archive::seal`]. Design and limits:
//! `docs/design/rust-core-backup.md`. Dependencies and why: `docs/ops/rust-tools.md`.
#![forbid(unsafe_code)]

pub mod archive;
pub mod history;
pub mod json;
pub mod layout;
pub mod passphrase;
#[cfg(kani)]
mod proofs;
