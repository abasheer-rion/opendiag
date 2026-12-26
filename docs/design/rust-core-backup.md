# Backup file and car history in Rust (shadow only)

Part of phase 2 of [rust-core.md](rust-core.md). The TypeScript stays the reference and the only code the app runs. Nothing about files on disk changes. There is no switch in the app: nothing in any package refers to the Rust (a test holds that). The comparison runs in the Rust CI job and on demand.

## What is ported

| Rust (`packages/core-rs/backup/src`) | TypeScript |
|---|---|
| `archive.rs`, `layout.rs`: read and write the encrypted file `ODBK` v1 | `pro/backup-archive.ts` |
| `passphrase.rs`: accept or refuse a passphrase | `pro/passphrase.ts` (the strength label stays in TypeScript) |
| `history.rs`: the hash chain, the prune note, the head note, the folder check | `verifyRecords`, `recordSha`, `canonJson`, `load` in `pro/history-store.ts` |
| `json.rs`: `JSON.parse` and canonical text as JavaScript does them | |

Not ported: writing history, pruning, importing, the size limits and the screen line of the history, and the restore rules of `backup-bundle.ts`.

## Where Rust differs, on purpose

All differences are on files only someone editing by hand (or holding the passphrase) could make. Rust never accepts what TypeScript refuses.

- A history that is `0`, `false`, `""` or has no list of records inside a backup file: TypeScript throws a plain error, or in one case (`records` as text) reads its length. Rust refuses with the label message.
- A head note whose number is not a number: Rust says it cannot be read; TypeScript converts it first.
- A record or label nested more than 128 deep: Rust refuses it.
- A gzip header inside the file with a name or comment over 65,535 bytes: Rust refuses it.
- A history folder already judged damaged, where a record's number is not a number: TypeScript reports that stored value as the bad record, Rust reports none or a later one. The verdict and the words are the same.
- "Distinct characters" in a passphrase uses a different Unicode table version for lower-casing.
- Rust's `seal` also refuses a label that does not describe the content, so it cannot make a file that would not open.
- Files Rust writes are not byte-equal to TypeScript's: the gzip compressor differs. Header, label and content are equal, and each reads the other's files.

## Mirrored TypeScript quirks, worth fixing in TypeScript first

Found by the comparison. Neither lets a changed file open.

1. The magic "ODBK" is compared after dropping the top bit of each byte (Node's "ascii" decoding). A file with that bit changed passes the format check and `peek`; opening still fails on the tag.
2. A record whose `sha` or `prev` has non-ASCII characters of the right length makes the history check throw, not report a damaged record. Rust reports it as damaged. In the head and prune notes TypeScript catches the throw and says "cannot be read"; Rust says the same.
3. A backup file whose `history` has no `records` makes `openArchive` throw a plain `TypeError`.

## Results (2026-12-26, this Mac)

| Check | Result |
|---|---|
| Differential, TypeScript against Rust | 22,685 comparisons, 0 differences. 14 of them are inputs where TypeScript throws (quirks 2 and 3); Rust refused all 14. |
| Of which | 4,860 history folders, 3,661 chains, 4,452 flipped bytes, 1,258 cuts, 638 size edits, all 256 version bytes, both directions of file exchange (44 files each way, four at the app's real or floor key settings) |
| Rust tests | 49 (unit, edge, property, replayed TypeScript answers) |
| cargo-mutants 27.1.0 | 551 mutants, 0 missed. The rest were caught, did not compile, or timed out (a loop that never ends); the split of the last three varies with machine load (independent review: 525, 20, 6) |
| cargo-fuzz | `archive` 6.7 million runs, `history` 2.5 million, 76 s each, address sanitizer, 0 crashes |
| Kani 0.69.0 | 1 proof verified, 3 of 3 cover checks met: for any file up to 88 bytes with any two length fields, the size check does not panic or overflow and an accepted layout adds up. Nothing else (no crypto, no JSON) is model-checked. |
| cargo-deny, cargo-audit | clean |

## What this does not show

It shows Rust equals TypeScript on generated and tampered inputs, not that either is right. The fuzzer cannot forge a tag, so code after decryption is reached by the tests, not by fuzzing. Memory wiping is best effort: copies the crates make inside are not all wiped. No real car is involved.
