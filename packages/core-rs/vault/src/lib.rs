//! The backup vault, ported from `packages/core/src/pro/vault.ts`, and the coding-backup checksum from `packages/core/src/backup.ts`
//! (`canonicalBytes`, `hashDids`, `verifyBackupHash`, `assertBackupShape`). `createBackup` stays TypeScript: it talks to a car.
//!
//! Sans-IO. The host lists and reads the files, gives the id and the time, and writes. The core never trusts the write: the host reads
//! the folder again and asks [`check_saved`].
//!
//! Shadow only: the TypeScript stays authoritative, and nothing ships this. Where the two differ the TypeScript wins until it is changed
//! first. Error wording is the TypeScript's, byte for byte.
#![forbid(unsafe_code)]

pub mod checksum;
pub mod js;
pub mod vault;

pub use checksum::{assert_backup_shape, canonical_bytes, hash_dids, verify_backup_hash, ShapeError};
pub use vault::{check_saved, health, list, load, plan_save, File, Planned, SaveRequest, VaultError};

#[cfg(kani)]
mod proofs;
