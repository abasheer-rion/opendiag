# Rust shadow of the vault

`packages/core-rs/vault`. Shadow only: the TypeScript (`pro/vault.ts`, `backup.ts`) stays authoritative and nothing ships the Rust. Scope and rules: [rust-core.md](rust-core.md).

## Ported

- `Vault`: entry checks, hash chain, list, health (file part), load, and save in two halves (`plan_save`, then `check_saved` on the folder read again). The host owns storage, the clock and the ids.
- `backup.ts` checksum: `canonicalBytes`, `hashDids`, `verifyBackupHash`, `assertBackupShape`.

Not ported: `createBackup` (it talks to a car), storage and its probe (room, writable).

## How it is held to the TypeScript

`packages/core/test/rs-vault-record.ts` records what the TypeScript was given and answered, honest and damaged folders, all made up. `vault/tests/differential.rs` replays it; `rust-vault.test.ts` fails if the TypeScript drifts or the file stops reaching a verdict. The Rust must write the same bytes, so what it writes is what the TypeScript opens. A larger run: `node packages/core/test/rs-vault-record.ts --seed 7 --vault 30000 --backup 30000 --out FILE` (outside the repo, about 90 MB), then `OPENDIAG_VAULT_SCENARIOS=FILE cargo test --release -p opendiag-vault --test differential`.

## Known differences

- JSON nested deeper than 512 is unreadable to the Rust. The TypeScript reads further.
- Where the TypeScript throws a `TypeError`, only the kind is compared, not the engine's wording.
- `verifyBackupHash` on a backup whose `dids` is not an array is a `TypeError` to the Rust. The TypeScript walks a text as characters, so `""` hashes as no DIDs. `assertBackupShape` refuses both first.
- The host's strings are UTF-8, as a disk gives them. Only labels and car numbers to be saved are UTF-16.

## Copied as is, not fixed

- A zero-length DID makes `assertBackupShape` throw a `RangeError`.
- `canonicalBytes` takes the length from `len` without comparing it to the bytes in `hex`.
- After 999999 files, `save` writes a file the vault does not read, then reports it has no such backup.
- The same happens after a hand-made entry whose `seq` is not a whole number (the name is `000NaN-...` or the like). The fuzz target found this.
