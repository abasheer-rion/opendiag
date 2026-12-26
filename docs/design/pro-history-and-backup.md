# Car history and the encrypted backup file

Status: built on branch `pro-history-backup`. Local only: no network, no cloud, no new packages (`node:crypto` only).

## What this does

- Keeps a local history of each car: every scan, with the codes as the modules gave them, the mileage the car reported, who last coded each module, and a snapshot just before and just after any clear or coding job.
- Makes one passphrase-locked backup file from the saved coding copies (and the history if the owner ticks it) that can be kept somewhere else.
- Takes a read-only backup of the coding data the car will give, the first time a real car connects in a run.

It never writes to a car. Clearing codes stays allowed, and the history keeps the list from before the clear. The mileage is only read and written down. Nothing here changes it, hides a drop in it, or fills a gap in it.

## What is stored, and where

All under the Pro data folder (`<dir>`), nothing else on disk.

| What | Where |
| --- | --- |
| History records | `<dir>/history/<car folder>/NNNNNN-<kind>.json`, one file per record. The car folder is the first 16 hex characters of SHA-256 of a fixed prefix and the VIN. |
| Chain head note | `head.json` in the car folder. It may lag by one record after a crash; that is not damage. |
| Prune note | `anchor.json`, only after the owner pruned. |
| Moved-aside records | `pruned-NNNNNN-<kind>.json`, renamed, never deleted. |
| Saved copies | The existing vault and its second copy, unchanged. |

A record holds: time, the car number (raw, local only), app version, mode (practice or real car), the safety state at that moment (state, Real car mode, writes enabled, link, ceiling), the previous record's hash and its own hash.

Record kinds:

- `scan` (see "How a code is read" below): time, mileage (value, module and source, or `unknown` with a reason), every module (address, name, identifiers F187/F189/F191/F195, fault codes with the raw bytes, status byte and flags), the modules that were not read and why, and a SHA-256 of each known coding block.
- `clear`: the job, scope, reason, end state, and the codes that were there just before.
- `coding`: the job, feature, module, block, whether it read back as asked, and the block hash before and after.
- `backup`: what the connect backup or a manual backup did.
- `note`: plain text, for example that a put-back ran.

## How a code is read

The status byte is the one the module gave in its 0x19 reply, decoded with the ISO 14229 bits: 0 testFailed, 1 testFailedThisOperationCycle, 2 pending, 3 confirmed, 4 testNotCompletedSinceLastClear, 5 testFailedSinceLastClear, 6 testNotCompletedThisOperationCycle, 7 warningIndicatorRequested. Bits 4 and 6 are "not completed", so a set bit means the check has not finished.

On the History screen a code that is listed is shown by its latest status, worst first: **Failing now** (bit 0), **Warning lamp requested** (bit 7), **Failed, not failing right now** (bit 1 or 5), **Stored, not failing now** (bit 3 with bits 4 and 6 clear, and only when the module says it reports bit 0), **Pending, not confirmed** (bit 2 without bit 3), **Not re-checked yet** (bit 4 or 6 set) and **Listed, status not conclusive** (no bits, or a module that does not report bit 0). Only failing now and lamp requested are red. Nothing failing, lamp-requested or unfinished is shown as merely stored (property test over all 256 values). The raw three bytes (for example 480D01 on a BMW) are shown next to the letter code, because BMW workshop lookups use that form. A request for the warning lamp (bit 7) and the status byte are printed with the code. Source: `faultTimeline` in `history-view.ts`.

## Restore and the history

The saved copies are added to the vault on any computer. The car history is added only when that computer has no history for the car. After a car has been connected on a computer, it has a history, so a restore there leaves the file's history out. The preview and the result say so in plain words, and nothing is merged or overwritten. Restore on a new computer before connecting the car there.

## Chain

Each record carries the SHA-256 of the one before it, and its own hash is over the canonical JSON of the record without that field. A changed, dropped, swapped, unreadable or foreign (another car's) record shows as a broken chain from that point. A broken chain is reported on the History screen in red. New records are refused while it is broken. It is never repaired by the app. Backup export refuses a broken history.

Writes are temp file, flush, rename, then read back and compared. A crash leaves either the old state or the whole new record.

## Size cap

64 MiB of live records. A warning shows at 80 percent. At the cap new records are refused with a plain message. Nothing is deleted to make room. Only the owner can move old records aside (Pro: History, prune). That needs an explicit yes, a passphrase, and a backup file that was written, read back and opened again with the head hash equal to the live head. The files are then renamed, not deleted.

## Backup file format ("ODBK" version 1)

All numbers are big endian.

| Bytes | Field |
| --- | --- |
| 4 | magic `ODBK` |
| 1 | version, 1 |
| 1 | flags, 0 |
| 1 | key function, 1 = scrypt |
| 1 | log2 N, 17 by default (accepted 15 to 18) |
| 1 | r, 8 |
| 1 | p, 1 |
| 2 | zero |
| 16 | random salt, new for every file |
| 12 | random nonce, new for every file |
| 4 | label length M |
| M | label JSON: format, version, VIN hash, a short owner label, counts, app version, created time |
| 4 | ciphertext length |
| n | ciphertext: AES-256-GCM of gzip of the JSON body |
| 16 | GCM tag |

The whole header, label included, is the GCM additional data, so any edit to it fails the seal. The exact total length is enforced, so a cut file and a file with extra bytes are both refused. A file that asks for fewer key iterations than the minimum is refused before any key work. The body holds the car number, the saved copies (re-verified), and optionally the history chain.

The passphrase is normalised (NFKC), turned into a 32 byte key by scrypt, used once, and the key, the passphrase bytes and the plain body are zeroed after use. Hash and tag compares are constant time.

Wrong passphrase, a changed bit anywhere, and truncation all give the same message, so the file does not say which. Nothing is imported in any of those cases.

## Passphrase

At least 12 characters. The Backup file screen shows a strength bar and a plain hint before export. The passphrase is never stored, logged, sent, or put in a message. The window sends it once to the main process and empties the boxes when the file is made.

## Export

1. Check the passphrase twice.
2. Collect the copies for the one car. Refuse if any vault file or the history chain is damaged. Re-verify each copy (fingerprint, car number, coding checksum).
3. The owner picks the place in the system save dialog. The window never names a path. A place inside the app's own folders (or through a link into them) is refused, and so is an existing file.
4. Seal, write whole, read back, open again with the passphrase, compare.

## Restore

1. The owner picks the file in the system open dialog and types the passphrase.
2. Open and verify. Check the car number against the label, then each copy's fingerprint and car number, and each coding backup's checksum. Any failure refuses the whole file.
3. Add only copies that are not already there (same kind, car and contents). Never overwrite. A copy that is added is labelled as coming from a backup file.
4. The history is put in only when this car has none.
5. Restore needs an explicit yes. It writes to the local vault folder only and never sends the car anything. A restored coding copy is still compared with the connected car when it is used for an undo.

## Backup at connect

When a real car connects, before anything else, the app reads each readable coding block twice through the read-only link, checks that both reads match, saves the copy, reads it back from the vault, and records the result in the history. Once per car per run, and not if a copy newer than 24 hours exists. If the car gives no coding data the message says so and nothing is claimed saved.

## Channels

Ten new channels, all in `docs/safety/channels.json`:

- read: `pro:history-scan`, `pro:backup-now` (read-only link, look gate)
- look-only: `pro:history-status`, `pro:history-view`, `pro:history-compare`, `pro:backup-list`
- file-dialog: `pro:history-prune`, `pro:backup-export`, `pro:backup-preview`, and later `pro:history-report` ([car report](car-report.md))
- write-local: `pro:backup-import`

None takes a path, a frame or a mileage. The safety gate checks that none of their session methods reaches arming code.

## Threat model

Protected against:

- Someone who gets the file but not the passphrase: AES-256-GCM, scrypt with a per-file salt.
- Accidental damage and casual edits to the file or to the history folder.
- A file for another car, an edited copy inside a file, and a repeated import.
- A wrong or cut file being partly restored.

Not protected, and said plainly:

- A weak passphrase can be guessed. The app asks for 12 characters and shows a hint. It cannot stop a bad choice.
- A lost passphrase is a lost file. There is no recovery and no copy of the passphrase.
- The history chain is not a signature. Someone who can write the history folder can rebuild a whole chain. It finds accidents and casual edits only.
- The history and the vault are plain files on this computer. Disk encryption is the operating system's job.
- A car that reports a wrong mileage is shown as it reported.
- The label (counts, app version, time and a hash of the car number) is readable without the passphrase. The hash of a car number can be tested against a guessed number.

## Open items

Listed with severity in `docs/research/history-backup-domain-review.md`: the mileage source for an F30, a label on the backup file, and the strength of the key settings. The printable report is done: [car report](car-report.md).

## Tests and checks

- core: `packages/core/test/pro-history.test.ts` (round trip, known answer, bit flip at every byte, truncation, trailing bytes, weak key settings, wrong car, changed copy, duplicate, crash in a write, size cap, prune rules, mileage, timeline, compare, markers, property test).
- desktop: `packages/desktop/test/pro-history.test.ts`, `pro-history-ui.test.ts`.
- sim: `historyLinkSweep`, `historyMileageStaysTrue`, `historyBackupRoundTrip` in `packages/sim/src/history-scenarios.ts`, in the smoke run and the golden-wire record (reads only).
- Safety register: hazards H-050 to H-056, requirements SR-110 to SR-119, mutants M-098 to M-107.
