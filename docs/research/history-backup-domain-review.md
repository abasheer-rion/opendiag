# Domain review: car history and the encrypted backup

Date: 25 December 2026. Branch `domain-review`. Scope: `packages/core/src/pro` history and backup code, `docs/design/pro-history-and-backup.md`, the History and Backup file screens in `packages/desktop/pro-ui`.

Method: read the code and ran it. Nothing here was checked on a real car or a real adapter. Where a claim about a BMW comes from general knowledge and not from this repo, it is labelled **unverified**. Severity: S1 wrong in a way that could mislead a customer or lose data, S2 misleading or a real gap, S3 polish or a choice to revisit.

## 1. BMW F-series diagnostic specialist

| # | Finding | Severity | Status |
|---|---|---|---|
| 1.1 | Status byte bits are decoded correctly (ISO 14229-1: bit 0 testFailed, 1 failed this cycle, 2 pending, 3 confirmed, 4 not completed since clear, 5 failed since clear, 6 not completed this cycle, 7 warning lamp). Bits 4 and 6 are "not completed", and the plain lines say so. Evidence: `STATUS_BITS` in `dtc.ts`, `STATUS_TABLE` in `dtc-detail.ts`. | n/a | correct |
| 1.2 | The History screen called every listed code "Present" in red and counted it under "Codes now". A code that is only stored (status 0x08, confirmed, check not failing) is not failing now. A mechanic reading "Present" would treat history as a live fault. | S2 | **fixed**: each code now carries Failing now (bit 0), Pending, not confirmed (bit 2 without 3) or Stored, not failing now. Only a failing code is red. Two tiles: Codes in memory and Failing now. The latest status byte and a lamp request (bit 7) print with the code. Test: `[SR-119] a code in memory is not called failing...` |
| 1.3 | BMW lookups (ISTA and parts catalogues) use the three code bytes in hex, for example 480D01. The history showed only the SAE-style letter code made from the first two bytes, which is not the BMW number. The bytes were stored but not shown. | S2 | **fixed**: the raw bytes print under the code. |
| 1.4 | The module's status availability mask is stored per module but not used. A bit the module does not support reads as "not set", which is not the same as "false". | S3 | open. Needs a rule per module. Not guessed. |
| 1.5 | Compare shows a status change as two hex bytes only (`0x2F to 0x08`). A mechanic has to decode it by hand. | S3 | open |
| 1.6 | Odometer source is SAE mode 01 value A6 asked of the engine computer (address 0x12 in `docs/research/deep/bmw-modules-dtcs-and-addressing.md`). The decode is right: four bytes, 0.1 km steps, always kilometres (`sensors.ts`). Evidence of reach: this value is a recent addition to the standard, and an F30 is unlikely to list it (**unverified**). The likely result is "Unknown" on most F30 scans, so the mileage panel and the drop notice will often be empty. | S2 | open |
| 1.7 | Best source on an F30 is the instrument cluster (KOMBI, address 0x60 in the same research table), because it holds the figure the customer sees. The front electronics module (FEM) and the engine computer hold copies that arrive over the bus and may lag by a few kilometres (**unverified**). The data identifier for the cluster's figure is not in this repo and is not guessed here. It needs a read-only survey on the owner's F30, then a reviewed addition to the read list (class A: a new read DID). Until then, the history should keep naming the module that answered, which it does. | S2 | open, needs the car |
| 1.8 | How a mileage figure can legitimately fall or differ: a different module answered than last time; the cluster, FEM or engine computer was replaced or recoded and its figure was set again; one reading was miles and the other kilometres (the standard value is kilometres, a cluster may show miles); a partial or failed read. The code already says "different sources" when module or source differ, and says it does not know why. | S3 | **documented** in the guide, not turned into a verdict |
| 1.9 | Body module coding on an F30 is the FEM (body part at 0x40, gateway part 0x10, same table). Coding data is held as per-module blocks (CAFD files in coding tools). The vehicle order (FA, the option list) and its checksum-like profile (FP) are separate from them. The history keeps a SHA-256 of each coding block and says "coding differs" without saying what. It does not record the vehicle order or the software integration level. | S3 | open. A fingerprint proves change, not content. The saved copies in the vault hold the bytes. |
| 1.10 | What a mechanic needs from a service history: car number, date and time, mileage with its source, codes with their status and first and last seen, what was cleared and the list from before, what was coded and read back, who coded last. All present. Missing: workshop name and job number on a record, and a printable form. | S2 | printable form open, see 2.1 |

## 2. Independent-shop service manager

| # | Finding | Severity | Status |
|---|---|---|---|
| 2.1 | There is no printable customer report in the app. The History screen is for the workshop. The existing health report (`report.ts`) is a different thing: no mileage, no history, no status. A shop has to copy by hand. | S2 | done 2026-12-26. Pro and the web app save a printable car report as one web page: see [car report](../design/car-report.md). The guide now describes it. |
| 2.2 | Times print as UTC (`whenText`). A customer reads local time. | S3 | open. The guide says to print local time. |
| 2.3 | Mileage is in kilometres only. UK and US customers read miles. | S3 | open |
| 2.4 | The mileage drop notice is red, with "This is what the car reported. We do not say why." The wording is neutral and does not accuse. Red is right for the workshop, but a copy to the customer should use the same neutral line without the alarm colour. | S3 | open |
| 2.5 | Wording check of the screens: no promise, no "fine to drive", no "fixed". A cleared code is shown as "Cleared by OpenDiag", never as repaired. A silent module is "not in the latest scan", never "no codes". Nothing in the app edits or offers to edit mileage. | n/a | correct |
| 2.6 | What a report must hold, must not hold, and the liability line are in the site guide (`packages/site/src/coder/library/guides.ts`, "History and backup"): record not diagnosis, a cleared code can return, no promise a repair will last, no word that the car is fine to drive, no "no faults" for a module that was not read, no mileage other than the one the car reported. | n/a | **written** |

## 3. Data-protection and backup engineer

| # | Finding | Severity | Status |
|---|---|---|---|
| 3.1 | Key settings: scrypt N=2^17, r=8, p=1, 16 byte salt, 12 byte nonce, AES-256-GCM, the whole header as additional data. Timed here on Apple silicon: 0.24 s at 2^17, 0.44 s at 2^18 (measured with `node:crypto`). 2^17 meets the usual floor for scrypt. 2^18 is affordable on a Mac laptop and the reader already accepts it. A 12 character minimum passphrase is the weaker link, not the key work. | S3 | open: consider 2^18 for the next file version |
| 3.2 | Passphrase handling: normalised (NFKC), never trimmed or case-folded, zeroed after use, never stored or logged. Nothing told the owner that spaces and capitals count. | S3 | **fixed**: the Backup file help says so. |
| 3.3 | The strength bar is a guess from length and variety. A 24 character run such as a keyboard row scores "strong". The text already says it is a guess. | S3 | open |
| 3.4 | Lost passphrase: the screen, the success message and the design page all say nobody can open the file and there is no recovery. That is honest and should stay. What is left to the owner: rescan the car, and the copies and history still on the computer are not affected. | n/a | correct |
| 3.5 | Restore: copies are added only when new, never overwritten, each re-verified. The car history is added only when the computer has none for the car. The preview and the result did not say when the history was left out, so a mechanic who connected the car on the new Mac first would lose the history without a word. | S2 | **fixed**: preview and result now say the history was NOT added, why, and that nothing was merged. The help tells owners to restore before connecting. Test: `[SR-112] a restore says plainly...` |
| 3.6 | File format versioning: magic ODBK, version byte, key method byte, reserved flag bits and padding refused, exact length enforced. A newer version gives "This backup file is version N. This app opens version 1." That is a clean refusal. Rule for later: a changed layout gets a new version byte and the old reader refuses it. | n/a | correct |
| 3.7 | Where to keep the file: away from the computer, one on a USB drive and one in a cloud folder, passphrase kept elsewhere. A cloud copy is fine because the file is sealed. The default file name has only the date, no car number. | S3 | **documented** in the Backup file help and the guide |
| 3.8 | A shop with many cars gets many files named `OpenDiag-backup-<date>.odbk`, and no way to tell them apart without the passphrase. The label block can hold a short owner label but the screen has no field for it, and the label is readable without the passphrase, so a car number or customer name would leak. | S3 | open. The guide says to rename the file with the job number. |
| 3.9 | Stolen laptop: the backup file stays locked. The vault and the history on the laptop are plain files (the design page says so). Disk encryption is the only protection for those, and the app does not check or warn. | S2 | open. A check would need a system call from the main process (class A). The help and the guide tell owners to turn on FileVault. |
| 3.10 | The unencrypted label shows file date, counts, app version and a 16 hex digit hash of the car number. A person who already has a candidate car number can test it. Documented already. | S3 | accepted, documented |
| 3.11 | The write path is sound: private temp file, flush, link into place so an existing file is never replaced, read back, open again, compare, and a file that fails is renamed `.failed-check`, not left looking good. | n/a | correct |

## Changes made

- `packages/core/src/pro/history-view.ts`: code kind from the status byte, raw bytes, last status, lamp request (class B).
- `packages/desktop/src/pro/history-session.ts`: plain note on what a restore did with the history (class B).
- `packages/desktop/pro-ui/src/History.tsx`, `history-rules.ts`, `BackupFile.tsx`: words and tiles (class C).
- Tests: `packages/core/test/pro-history.test.ts`, `packages/desktop/test/pro-history.test.ts` (class B, `pro-*` name), `packages/site/test/library.test.ts`.
- Site: guide "History and backup" with a report layout, `parts` support in the Library entry page, patch note in `CHANGELOG.md` and `packages/site/src/legal/changelog.ts`.
- Docs: `docs/design/pro-history-and-backup.md`.

No class A file was touched. No safety register was edited, so no new frame, channel, write or arming path exists. Class B files need the independent review the protocol asks for.

## Open for the owner and lead

1. Survey the F30 cluster's mileage read on the real car, then add it as the first source (S2, class A change).
2. ~~Build the printable report in the app (S2).~~ Done 2026-12-26.
3. Decide on the 2^18 key setting for the next file version (S3).
4. An owner label field on export, with a warning that it is readable without the passphrase (S3).
5. A FileVault warning (S2, class A).
