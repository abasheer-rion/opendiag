# Car history, coding markers, and sensor logging

Design note. Docs only: nothing here is built. It says what the code does today (with file names under `packages/`), what is proposed, and how sure we are.

Written 2026-12-24. No real car has been used for anything in this note. "Simulator" means `core/src/sim.ts`, `core/src/demo-car.ts` and `core/src/pro/sim-car.ts`.

Confidence tags used below:

- **[standard]** in a public standard (ISO 14229, SAE J1979, ISO 15765). We know the number and meaning from public summaries. Whether a given BMW answers is still unproven.
- **[lore]** community reports of BMW behaviour. Not in any standard. Treat as a lead to test on a car, never as a fact.
- **[ours]** our own choice. No maker source.
- **[unknown]** we found nothing public, or sources conflict.

## 0. Hard limits this design keeps

- Read only. Nothing here sends a write, clear, routine, security-access, flash or programming request. Every read passes the existing allowlist (`site/src/coder/car/gate.ts`, `core/src/pro/gate.ts`).
- Mileage is never written. Not by any feature, pack option or recovery path. Today's guard is a word list: `core/src/pack-policy.ts` and `lab/src/policy.ts` refuse pack options whose text mentions odometer or mileage. That is not a block on a mileage data identifier, and the hard ceiling still lets a granted 0x2E write through. Every mileage value in this design is something we read or the owner typed. The `write-ref` mileage field and the owner note are records, never a request to the car. Before slice 2 ships, add a test that a pack entry naming a cluster mileage block with innocent words is still refused (not built; open item).
- Emissions codes are never hidden, filtered or down-ranked in history, charts or exports. Nor are airbag, ABS, steering or immobiliser codes. See 1.10 for how this is kept true.
- Airbag, ABS, steering and immobiliser modules are read only. Reading their faults into history is allowed and wanted.
- The raw VIN never leaves the computer, and nothing in history (mileage, faults, markers, scans, logs) syncs to an account or any server. See 1.4.
- No flashing, bootloader or programming support. We read markers that others left. We never create them.

## 1. Part A: car history, always stored

### 1.1 What exists today

| Piece | Where | What it does | Gap for history |
|---|---|---|---|
| Backup vault | `core/src/pro/vault.ts` | One JSON file per entry, hash-chained, read back after save. Kinds include `fault-snapshot`, `srs-snapshot`, `coding-change`. Stores the raw VIN locally. | Written only when a Pro job runs. A plain scan saves nothing. |
| Coding backup store | `core/src/store.ts` | Per-module backups under a one-way car id. Index with check codes. | Coding bytes only. |
| Fault rows | `core/src/pro/faults.ts` | Keeps code, status byte, raw 0x19 reply, snapshot hex, extended hex. | Returned to the caller, not kept. |
| Car state | `core/src/car-state.ts` | In-memory, never touches disk, VIN in a private field. | By design forgets everything. |
| Live recording | `core/src/recording.ts` | In-memory, 7,200 rows, CSV out. | Lost when the app closes. |
| Write journal | `lab/src/journal.ts` | Append-only NDJSON, hash-chained, fsynced. | Lab only, and only writes. |
| Scan diff | `core/src/diff.ts` | Compares coding bytes only. | No fault or identity diff (said in `pro-journey-v2.md`, stop 7). |
| Odometer decode | `core/src/sensors.ts` | Decodes J1979 PID 0xA6 (0.1 km steps). Also PIDs 0x21, 0x31, 0x4E, 0x30. | Never read on purpose or saved. |

Not verified: whether the Mac app saves anything automatically after a scan (reading `desktop/src/pro` found no scan save). The only `vault.save` calls found are in Pro coding (`desktop/src/pro/coding.ts`). The phone/web app is barred from file access by `app/test/no-store.test.ts`, so history lives in desktop and command line first.

### 1.2 Where it is stored

Proposal: plain files, same pattern as the vault and journal. No new database dependency in v1 (owner decision if SQLite is wanted later; it would be a rebuildable index, never the source of truth).

```
<data dir>/history/v1/<car-id>/
  car.json              mode 600. Raw VIN, make, model, owner nickname. Local only.
  log-000001.ndjson     append-only, one record per line, hash-chained
  log-000002.ndjson     next segment (rotates at 8 MB)
  index.json            derived, safe to delete, rebuilt from the logs
  checkpoints.json      periodic chain-head hashes, see 1.6
```

- `car-id` is a random UUID made on first scan. It is not derived from the VIN, so a path cannot be guessed back to a car.
- Writes use the existing `atomicWrite` and fsync pattern (`store.ts`, `journal.ts`). A torn last line is ignored, as `journal.ts` does.
- A scan record is saved the moment the scan ends, even if the owner closes the window. No "save" button. A scan the link dropped part-way is saved too, marked `complete: false`, because a lost link must not turn into "no faults" (rule R5/R7 in `read-and-write-rules.md`).
- Backups of this folder belong to the local-backup design, not this note. History is included in whatever that design copies.

### 1.3 Records

Every line has `{ v, seq, kind, t, prev, sha, body }`. `sha` is SHA-256 of the line without `sha`. `prev` is the previous line's `sha` (zeros for the first). Same shape as `journal.ts` and `vault.ts`, so one verifier can serve all three.

Kinds:

- `scan`: one snapshot of the car (below).
- `owner-note`: owner-typed mileage from the dashboard, a repair they did, a free note. Tagged `source: "owner"`.
- `write-ref`: a pointer to a change we made: journal id, vault entry id, module, DID, hash before, hash after, mileage at the time. Copied in from the lab/Pro journal when a write finishes, so the timeline needs only this one folder.
- `checkpoint`: chain-head hash written on a schedule (1.6).

A `scan` body (field names are proposals):

```json
{
  "scan_id": "uuid",
  "complete": true,
  "adapter": { "kind": "enet|elm327|sim", "transport": "hsfz|doip|isotp", "model_text": "as reported", "firmware_text": "as reported" },
  "car_key": "hmac-hex",               // 1.4. Never the VIN.
  "tool": { "app": "0.0.0", "pack": "bmw 2026.11.0", "schema": 1 },
  "ignition": { "state": "off|on|running|unknown", "source": "pid|owner|inferred" },
  "battery_v": { "value": 12.6, "source": "pid0x42|adapter|unknown", "at": "t" },
  "odometer": [ { "km": 84213.4, "source": "obd-a6|snapshot|cluster-did|owner", "confidence": "standard|lore|owner", "module": "0x12", "raw_hex": "..." } ],
  "since_clear": { "km": 312, "minutes": 9120, "warmups": 41, "source": "pid 0x31/0x4E/0x30" },
  "readiness": { "raw_hex": "...", "monitors": [ ... ] },
  "modules": [
    {
      "address": "0x12", "answered": true, "answered_in_ms": 41,
      "ident": { "F187": "hex", "F18C": "hex", "F191": "hex", "F195": "hex", "F189": "hex", "F19D": "hex" },
      "ident_sha": "hex",
      "faults_raw_hex": "59 02 ... exactly as received",
      "availability": "0xFF",
      "faults": [ { "code": "0x...", "code_text": "P0420 or hex", "status": "0x2F", "raw": "hex", "snapshot_hex": "...", "extended_hex": "...", "class": "emissions|safety|comfort|network|unknown" } ]
    }
  ],
  "not_read": [ { "address": "0x40", "why": "no answer|link lost|not allowed" } ]
}
```

Rules for the body:

- Raw first. We store the exact bytes (`faults_raw_hex`, `raw`, `snapshot_hex`, `extended_hex`) and decode on display. A better decoder later can re-read old scans. `core/src/pro/faults.ts` already keeps these fields.
- "Did not answer" is a value (`answered: false`), never an empty list. A module that did not answer in a scan is "unknown" for that scan.
- Unknown stays unknown: fields we could not read are absent, not zero.
- Version: `schema` in the body and `v` on the line. A reader that sees a newer `v` refuses to guess (`store.ts` does the same for `STORE_LAYOUT`). Old versions are read by small upgrade functions, never rewritten in place.

### 1.4 The car's identity and the VIN

Today `store.ts` `vehicleHash` is `SHA-256("opendiag-vehicle-v1\0" + VIN)` cut to 16 hex. Anyone can compute that for a guessed VIN, and VINs are low-entropy (maker and model fixed, a short serial). It is fine for a local path, not for anything that leaves the machine.

Proposal for anything synced or exported:

- `car_key = HMAC-SHA256(device_secret, VIN)`. The secret is a 32-byte random value kept in the macOS Keychain (dev-box rule: no secrets in files). How the Electron app reaches the Keychain is not decided and not checked (Electron `safeStorage` or the `security` command are the options; neither is used in the repo today, unverified). If the secret is lost, old exports can no longer be matched to new scans, but the local history still works through `car-id`. Same car on another computer gets a different key unless the owner links them. That is acceptable; it also means no third party can match cars across owners.
- Raw VIN lives only in `car.json` and in the existing vault entries on this machine. Exports drop it unless the owner ticks "include VIN" for one file.
- Existing fact to review: Supabase `vehicles.vin` (`supabase/migrations/20261213000000_vehicles.sql`) can hold a raw VIN for a signed-in user, protected by row-level security. That is the account's own vehicle list, not history. History sync, if built, must not copy it. Whether to keep raw VINs in that table is an open decision for the auth/data note.

### 1.5 Mileage: what we can read and what we cannot

| Source | Tag | Notes |
|---|---|---|
| OBD mode 01 PID 0xA6, odometer, 4 bytes, 0.1 km | [standard] SAE J1979 | Decoder exists (`sensors.ts`). Only newer cars list it in their supported-PID map (PID 0xA0 bitmap). Whether a 2017 F30 reports it: [unknown]. We ask the car for the support bitmap first and do not assume. |
| Mode 01 PID 0x31 (km since codes cleared), 0x21 (km with warning light on), 0x4E (min since clear), 0x30 (warm-ups since clear) | [standard] | Decoders exist. Two bytes, so 0x31 tops out at 65,535 km. This is not the odometer. It is a reliable marker of "codes were cleared about this long ago", and a mileage stand-in for deltas. |
| Mileage inside a fault's snapshot or extended record | [standard] service, [unknown] content | ISO 14229 gives the service. What a BMW module stores in the record is maker-defined (`research/srs-fault-investigation.md` says "a guess until seen on a real car"). Show only if a pack entry says which bytes, tagged by pack confidence. |
| A dedicated odometer DID on the instrument cluster or central gateway | [unknown] | ISO 14229 defines no odometer DID. BMW lore says the cluster owns the master value and other modules hold copies, but no public DID or address was found and we do not guess one. |
| Owner types the dashboard reading | [ours] | Always allowed. Stored as `source: "owner"`. Compared against what the car says, never overwritten by it. |

What we cannot do: read a trusted odometer on every car, prove a mileage is genuine, or know which module is the master. If no source answers we store `odometer: []` and the chart falls back to scan date. We never fill a gap with the last value.

Mileage regress check (read only, advisory): if a later scan reports a lower mileage than an earlier one from the same source, show "mileage went down between these scans" with both readings. We state the fact. We do not say why. A different source, a cluster swap and a typing slip all look the same from here.

### 1.6 Integrity, honestly

- The hash chain detects accidents and casual edits: a changed, dropped or reordered line breaks the chain from that line on. `Vault` and `Journal` already behave this way.
- It is not a signature. Someone who can write the folder can rebuild the whole chain. Same limit `store.ts` and `frame-log.ts` state.
- Optional strengthening (proposal, Keychain access unverified as above): a `checkpoint` record every N scans holding the chain head, signed with an Ed25519 key kept in the Keychain, and the head hash shown to the owner so they can note or print it. This makes later tampering detectable by anyone holding an old checkpoint. It still proves nothing about the car itself.
- Verify on open and before every export. A bad chain is shown as "history damaged from record N", the good part stays readable, and no new record is appended until the owner chooses "start a new segment" (the vault refuses saves while a damaged file exists, and we copy that rule).

### 1.7 Size and retention

Estimates, not measurements. Assumes an F-series car with about 25 answering modules.

- One scan, raw JSON: about 25 modules x 0.6 KB identity + about 40 faults x 0.4 KB = roughly 30 KB. Compressed: roughly 6 to 10 KB.
- A scan twice a week for 10 years is about 1,000 scans: about 30 MB raw, 10 MB compressed.
- One hour of sensor log: see 3.5. A few MB per hour. Logs are separate files, not in the history chain; the chain holds only a pointer and hash.

Retention:

- Scans are never deleted by the app. Disk is the only limit; at these sizes it is not one.
- Compaction (optional, later): a scan that is byte-identical to the previous one in every module except timestamp becomes a short `same-as` record. Identification blocks dedupe by `ident_sha`. Nothing with a fault in it is compacted.
- Deleting a car's history is a whole-folder action behind a typed confirmation, and the folder is moved, not erased (matches the dev-box `_to_delete` habit). There is no "delete one scan", because that would break the chain on purpose. The owner can still remove the whole history of their own car; that is their data. The app never offers a way to delete only the fault records, and a new owner or inspector who sees a car with an empty or newly started history is told so in the report ("history starts <date>").

### 1.8 Timeline, chart, compare, export

Derived from the logs, never stored as truth (rebuildable from `index.json` or from scratch).

- **Fault episodes.** Key = module address + 3-byte code (+ failure-type byte). Built from every stored fault, with no filter by class, module, mute or hide rule. An episode starts at the first scan where the fault is present and the module answered. It ends at the first later scan where the module answered and the fault is absent. A scan where the module did not answer neither starts nor ends anything, it shows as a grey gap.
- **Per fault:** first seen by us (date, km), last seen, episodes, scans present / scans where the module answered, current state, status-byte changes (stored to active and back).
- **What "first seen" means:** first seen by OpenDiag. The car may have held it longer. If a pack tells us a field in the car's own record holds a first-occurrence mileage, we show that too, labelled "car says".
- **Gone vs fixed:** "absent" after a clear we or the owner issued (a `write-ref` or clear report exists) is shown as "cleared on <date>", not "went away". A clear done by someone else shows up as: faults vanished, and `since_clear.km` is small. We say "codes were probably cleared around <km>", tagged [standard].
- **Returned and how often:** episode count and gaps. We never say "intermittent" as a diagnosis, only "seen 3 times in 5 scans".
- **Fault-by-mileage chart:** x = odometer km (source shown; falls back to date), one row per fault, filled bar while present, hollow where the module did not answer. Second line: fault count against km. Emissions rows are drawn like every other row.
- **Compare any two scans:** per module and fault: new, gone, still there, status changed; identification and software differences; readiness changes; mileage and voltage deltas. This is the diff `pro-journey-v2.md` stop 7 says is missing.
- **Export:**
  - JSON: the raw records, schema-versioned, no raw VIN by default. Mileage is included (it is the point of the history) and the confirm step says so, because a mileage trail plus a car identity is personal data.
  - CSV: one row per fault per scan, for a spreadsheet.
  - Printable report: reuse `core/src/report.ts` style. Includes the integrity line (chain verified, head hash).

### 1.9 How it feeds investigation and proof of fix

- The investigation input (`pro-journey-v2.md` section 3.1) gains a "history of this fault" block: first seen, episodes, km at each, whether it ever cleared and came back. A fault that returns shortly after a clear is ranked differently in advice, never hidden.
- The "before" scan in the before/after report is a history record id, not a one-off snapshot.
- Proof levels, written in the report in plain words:
  1. Absent in one re-scan after the repair. Weak. Says "not present now".
  2. Absent in a re-scan after N km or M days since the last clear, module answered, readiness complete for the related monitor. Better.
  3. Absent across several scans spread over time with no clear between them. Strongest we can claim. Still "no recurrence seen", not "fixed".
- Never count a scan as clean when the module did not answer or readiness shows "not complete" for the matching monitor.
- Mileage and since-clear values come from 1.5 and carry their source into the report.

### 1.10 Can history ever hide a stored fault? (rules, and the gaps found in review)

Rules the design must keep:

1. **Capture before filter.** A scan record stores every fault of every answering module as received. No hide, mute, skip or ignore rule, class or setting is applied on the way in. Views may hide; the record may not.
2. **No class gets thinner records.** Emissions, airbag, ABS, steering and immobiliser faults are stored as full raw rows like any other. Compaction never touches a scan that holds a fault.
3. **Silence is shown.** A module that did not answer, or that the owner's skip rule left unread, is stored as "not read" with the reason, never as zero faults.
4. **Clears are recorded with what they cleared.** Any clear (ours, or seen from `since_clear` dropping) stores the full pre-clear fault list as a record. A clear of "every stored code of one module" can erase stored emissions codes from the car (see [stack-auth-data.md](stack-auth-data.md) item 13), so the history copy is the only place they survive.
5. **Exports and reports include everything.** No export option drops a class of fault.
6. **Whole-history removal is the owner's act** and is stated in the report (1.7).

Gaps found in code (not fixed here, this is a docs-only change):

- The Expert rules file (`desktop/pro-ui/src/expert/rules-rules.ts`) refuses rules naming the airbag module (0x01) and the emissions modules, but **ABS, steering and every other module can be skipped**, and skipped modules are not asked at all by that window's reads. History capture must not use those reads or must override the skip. Today there is no history capture, so nothing is lost yet, but a naive implementation that reused the Expert scan would hide a stored ABS or steering fault.
- [fault-handling.md](fault-handling.md) section 6 allows "mute in OpenDiag" for emissions and safety faults "with limits". The history must ignore mute. The two documents should be made to agree (open question for the owner).
- The browser scan list keeps only 20 scans and drops the oldest (`car/history.ts`). That is the one place today where a stored fault can disappear silently.
- Address-based protection of the airbag module assumes 0x01; a car that puts the airbag module elsewhere is unprotected. Unverified for non-F-series.

### 1.11 Tests (Part A)

- Chain: tamper with a byte, drop a line, swap two lines, tear the last line; verifier reports the right record and the good prefix stays readable.
- Round trip: scan to record to display; raw bytes unchanged.
- "Did not answer" never becomes zero faults (module gap rendered as gap).
- Episode logic on a scripted car (5 to 10 scans) for: appears, stays, clears, returns, status change, module silent for one scan, cleared-by-us, vanished-with-small-since-clear.
- Mileage: A6 decode vector, PID 0x31 cap at 65,535, regress warning, owner entry never overwritten, no source gives empty list.
- Schema: unknown newer `v` refused; older `v` upgraded without rewriting.
- Privacy: raw VIN absent from exports by default and from any record marked for sync; grep test over a full history folder except `car.json`. No network call from history code (same style as `app/test/no-store.test.ts`).
- Hidden-fault guard: with a skip rule on ABS, a mute on an emissions fault and a hide on a steering fault, a scan record still holds all three, and a module under a skip rule shows as "not read", not "no faults". A clear stores its pre-clear list. A scan holding a fault is never compacted.
- Disk full or read-only: scan still shown, "could not save" says so, nothing half written.
- UI: timeline, chart and compare screens render from fixtures and from an empty history; follow the existing UI test setup under `packages/*/test` (`node --test`). Which screen tests run in CI today is not verified here.

## 2. Part B: coding markers (when was a module last coded or programmed)

Read only. Everything here is a UDS 0x22 read in the default session, inside the existing allowlist. No 0x31 routine (even "check memory" is a routine, and routines are refused by the lab write door and the web gate), so no software-integrity routines.

### 2.1 What can be read, by confidence

Marker reads cover every answering module, including airbag, ABS, steering and the key and immobiliser modules, but only the standard identification items below. We do not read key, security or learned-value blocks of the immobiliser, and we read nothing from them that a plain identification read does not return. Read-only on all of them.

Standard identification DIDs, ISO 14229-1 annex of data identifiers. Numbers and names come from public summaries of the standard; `research/expert-bare-level.md` lists several. Whether a given BMW module answers each is [unknown] until read from a car.

| DID | Meaning | Tag | Use for markers |
|---|---|---|---|
| F180 / F181 / F182 | Boot software / application software / application data identification | [standard] | Software and data version. A change means reprogramming happened. |
| F183 / F184 / F185 | Boot / application software / application data **fingerprint** | [standard] | The standard's place for "who and when last programmed". Content layout is maker-defined. Many makers store tester id and date here. BMW: [unknown]. |
| F186 | Active diagnostic session | [standard] | Context only. |
| F187, F188, F189 | Spare part number, ECU software number, ECU software version | [standard] | Identity. We already use F187/F189 (`backup.ts`, `srs-read.ts`). |
| F18B | ECU manufacturing date | [standard] | Age of hardware. |
| F18C | ECU serial number | [standard] | Detects a replaced module. Already read. |
| F190 | VIN | [standard] | Module holds the car's VIN. Mismatch between modules is a marker (replaced or swapped part). Already read. |
| F191-F195 | Hardware number and version, supplier software number and version | [standard] | Already read. |
| F198 | Repair shop code or tester serial number | [standard] | "Who last programmed" if the maker fills it. BMW: [unknown]. |
| F199 | Programming date | [standard] | The direct answer to "when was it last programmed", if filled. Encoding is usually BCD year/month/day, but the layout is maker-defined. BMW: [unknown]. |
| F19A / F19B | Calibration repair shop code / calibration date | [standard] | Same idea for calibration. |
| F19D | ECU installation date | [standard] | When the module was fitted. Listed in `expert-bare-level.md`. |
| F19E | ODX file identifier | [standard] | Names the data file the module was built from. |

Number ranges: ISO reserves F180-F19F for these identification items and leaves other F1xx ranges to the maker or supplier. We state that from memory of public summaries, medium confidence, and the pack must record a source for each DID we actually use.

Other standard read sources:

- OBD mode 09 [standard] SAE J1979: calibration ID (0x04), calibration verification number (0x06), ECU name (0x0A), in-use performance tracking (0x08). CVN changes when emissions software changes. Strong, standard marker for "engine software was changed" on the engine computer. Mode 09 is already on the allowlist (R1).
- Mode 01 PIDs 0x30, 0x31, 0x4E: "since codes cleared" counters, see 1.5. Marker for "codes cleared recently".
- UDS 0x19 fault and extended data: counters and timestamps are maker-defined [unknown].

BMW-specific, community lore (leads only):

- A software version key list per module (BMW calls it SVK) with entries for boot loader, flash software, coding data and hardware, each with an id and version. `research/bmw-ista-architecture.md` already marks the wire format and the DID that returns it as "unverified; no public specification found". Community write-ups point to DIDs in the F10x range for current, last-installed and factory lists. We do not ship a number for this until it is captured from the owner's own car and written into a pack with that provenance.
- The coding-data entry in that list carries a version of the coding file, not the coding values.
- The vehicle order (BMW calls it FA) is kept in the car and read by community tools. `core/src/vehicle-order.ts` exists but needs a given address and identifier; it does not know where the order lives.
- "Coding date", "coded by", "tester serial": ISTA shows such fields. Which DIDs back them is [unknown]. If F199/F198/F183-F185 are filled on the F30, the owner's car will tell us in Slice 3.

Flash counters, number of programming cycles, "dealer-visible" programming history: [unknown]. The research on tuning platforms found no public flash-count source (`research/deep/bootmod3-platform.md`). We do not claim any.

### 2.2 What our own history adds

This is the only fully reliable marker we have, because we wrote it.

- Every coding write we make lands in the lab/Pro journal and the vault (`coding-change`, `coding-backup`). History copies a `write-ref` per change: date, module, option, hash of the block before and after, mileage reading at that time (source tagged), the backup id.
- Every scan stores a hash of each readable coding block a pack knows about (the same blocks `backup.ts` reads) and the `ident_sha`.
- From these, for each module:

| Situation | We show | Honest wording |
|---|---|---|
| Never scanned before | "Unknown" | "First time we looked: <date>. This is our baseline, not the factory state." |
| Block equals the hash after our last write | "Last coded by OpenDiag" | "OpenDiag changed this on <date> at <km>. Nothing has changed since." |
| Block differs from the hash after our last write | "Changed since we coded it" | "Changed after our last change. By whom: unknown." |
| Block equals baseline and we never wrote | "Unchanged since first seen" | "Same as when we first read it on <date>. Not a statement about before that." |
| Block differs from baseline, no write by us | "Changed, not by OpenDiag" | "Changed between <date> and <date>. By whom: unknown. Some modules also adapt on their own." |
| Software or hardware identity changed (F187-F195, F18C) | "Reprogrammed or replaced" | "Software/serial differs from <date>." |
| Module did not answer | "Not readable" | Never "unchanged". |
| Marker DID (F199 etc.) answered | The car's own value | Shown with its tag: "car says programmed <date>" and the DID. The raw bytes are kept; the decoded date is shown only if a pack entry gives the layout. |

- "Last coded by us / someone else / unknown" is derived like this: by us = matches our last write; someone else = differs and we can show the interval it happened in; unknown = anything else. We never name a person or shop.
- The words "by someone else" are used only when the block differs from our own record and the car also gave no reason (no module reset we know of). The adaptations some modules make on their own are listed as a caveat on the line, not hidden.

### 2.3 Coding versus the vehicle order

"Is this coding different from what the order says" cannot be answered in general. Doing it needs the maker's coding data files and mapping, which we must not ship (`data-schema.md` rule 3: no CAFD, SGBD or PSdZData). What we can say:

- For options a pack declares as order-derived, with the bytes and the rule written by contributors in their own words: compare and show "matches / differs".
- For everything else: "Cannot compare. We hold no order data for this module."
- Between scans: always possible (1.8 compare).

### 2.4 Tests (Part B)

- Table-driven test of every row in 2.2 on a scripted history.
- Marker DIDs: NRC 0x31 (not supported), no answer, all-zero and all-FF values (common "never set" fill) shown as "not set", not as a date.
- Raw bytes kept even when the layout is unknown.
- A write we made, then an outside change, then a second scan: label moves from "last coded by OpenDiag" to "changed since".
- Read-only guard: a test sends the whole marker pass through a link wrapper that fails the run on any service other than 0x22, 0x19, 0x10 01, 0x3E and mode 01/09 requests.
- Simulator: extend the sim car with F18B, F198, F199, F19D and CVN so each state above can be driven. A sim answer proves the code, not what a BMW stores.

## 3. Part C: advanced sensor logging and testing

### 3.1 Safe polling

Rules, all [ours] unless marked:

- Default session only. Logging sends mode 01 / mode 02 / mode 09 and UDS 0x22 reads. No session change, no routine, no actuator control (0x2F), no write.
- The diagnostic session comes first. Logging yields to anything else on the link: fault reads, scans, Pro jobs. While a job holds the per-car lock (`core/src/pro/lock.ts`), logging pauses and says so. It never takes the lock itself.
- A request budget per transport, enforced by one scheduler that owns the link while logging:
  - ELM-class adapter over Bluetooth or Wi-Fi: at most 8 requests per second in total. Adapter round trips of 30 to 100 ms dominate; bus time is not the limit.
  - ENET: at most 25 requests per second in total.
  - Bus load check: a single-PID request and reply is two CAN frames, about 0.5 ms of bus time at 500 kbit/s [standard arithmetic, 8-byte frame is about 111 bit times]. 25 requests per second is about 1.3 percent of a 500 kbit/s bus. The budget is set by adapter and ECU patience, not raw bus load.
  - These numbers are starting values. Slice 4 measures on the real car and the budget drops if replies slow or time out.
- Slow-down rule: if the median reply time doubles, or two requests in a row time out, halve the rate. After 3 timeouts in a row, stop and show "logging stopped, the car stopped answering". Never retry in a tight loop.
- TesterPresent (0x3E) is sent only when a non-default session is open, which logging does not do, so there is nothing to starve. The 5 s default session timeout is [standard], noted for jobs that share the link.
- Ask the car what it supports first (PID bitmaps 0x00/0x20/0x40/0x60/0x80/0xA0). Unsupported channels are greyed, not polled.
- Several PIDs in one mode 01 request are allowed by J1979 on CAN [standard]; support varies. Try once, fall back to single requests if the reply is wrong.
- Logging stops on: link lost, owner pressing stop, ignition off, or the duration cap (default 60 minutes, matching `MAX_ROWS` at 2 rows/s).

### 3.2 Profiles per sensor family

Rates are starting points per channel, inside the total budget above. "Source" says what actually answers. Bands are in 3.4.

| Family | Source | Rate | Notes |
|---|---|---|---|
| Fuel trims (short/long, bank 1 and 2) | mode 01 PID 0x06-0x09 [standard] | 1 Hz | Slow signals. Long trim moves over minutes. |
| O2 / lambda (wide-band equivalent ratio, narrow-band voltage) | PIDs 0x14-0x1B, 0x24-0x2B [standard] | 5 Hz | Switching rate needs 5 Hz or better. `sensors.ts` decodes the named ones; unnamed ones stay raw. |
| MAF, MAP | PIDs 0x10, 0x0B [standard] | 5 Hz | |
| Coolant, intake air, oil temperature | PIDs 0x05, 0x0F, 0x5C [standard] | 0.2 Hz | Oil temperature PID is only on cars that list it. |
| Boost (turbo) | PID 0x70 and MAP [standard] | 5 Hz while logging | Event capture wants faster. Higher rates only on ENET and only inside the budget. |
| Misfire counters | Mode 06 test results [standard] | 0.1 Hz | Mode 06 is **not** on today's allowlist (R1 lists 01, 02, 03, 07, 09, 0A). Adding it is a read-only decision for the owner and the safety review. Until then this profile is greyed out. |
| Battery / charging voltage | PID 0x42 control module voltage [standard] | 1 Hz | This is the engine computer's supply, close to but not exactly battery voltage. Already in `LIVE_PIDS`. |
| Vehicle speed | PID 0x0D [standard] | 2 Hz | 1 km/h steps. |
| Wheel speeds, steering angle, tyre pressures | maker-specific UDS DIDs in the brake, steering and tyre modules | 1 to 2 Hz | [unknown]. No public DID list in our research. Reads of these modules are allowed (read only), but there is no profile until a pack entry exists with provenance. Until then the UI says "this car's module answers are not mapped yet" and offers raw DID watch (3.6). |
| Engine speed, load, throttle | PIDs 0x0C, 0x04, 0x11 [standard] | 5 Hz | Used as context channel for every other profile. |

A profile is data (pack entry), not code: channel list, rate, source, decode, unit, band references. Pack entries are data files (see `data-schema.md`; I did not re-check that the schema forbids code, so treat that as unverified).

### 3.3 Record and replay

File: `*.odlog`, our own, versioned, one file per session. Line oriented so a crash loses at most the last line.

```
line 1  header   { "format": "opendiag.log/1", "started_utc", "car_key", "tool": {...},
                   "profile": "id@version", "transport", "budget": {...},
                   "channels": [ { "id": "pid:0x06", "name", "unit", "source", "rate_hz" } ] }
line n  sample   { "ms": 1234, "ch": 0, "v": 3.1, "st": "ok" }      (ms = monotonic since start)
              or { "ms": 1300, "ch": 2, "st": "no-answer" }          never a repeated old value
              or { "ms": 4000, "ev": "marker", "text": "..." }       owner marks / trigger events
last    footer   { "rows": N, "sha256": "hash of all lines above", "ended_utc", "stop_reason" }
```

- Raw reply bytes are kept per sample for unknown decodes (`raw`), so a better decoder can re-read old files.
- No raw VIN. `car_key` only. The history chain stores the file name and footer hash.
- Replay: a `ReplayTransport` answers the same requests from the file, in order, so the whole analysis and chart path runs with no car. This is also how we turn one real-car capture into a permanent test fixture, after the owner approves sharing it (strip `car_key`).
- `Recording` (`core/src/recording.ts`) is the in-memory, 7,200-row, CSV-only precursor. The new file format replaces its storage, not its "no answer is marked, never filled" rule.

### 3.4 Analysis

All of it is read of the log. Nothing talks to the car.

- Per channel: count, dropout rate (no-answer share), min, max, mean, median, 5th and 95th percentile, time in each state band.
- Spike detection: rolling median and median absolute deviation. A sample further than k x MAD from the median (k = 6 as a start [ours]) and gone within 3 samples is a spike. Spikes are flagged, not removed.
- Flat-line: a channel that never changes over its expected movement window while its context channels do (for example coolant never moves in a 20 minute drive) is flagged as "stuck or not updating", with the dropout rate shown first to rule out missing data.
- Out-of-range against typical bands. Each band carries a source tag:
  - `physical`: impossible values (for example coolant above 215 C in the PID's own range). [standard]
  - `typical`: community rule-of-thumb for a warm, steady engine (for example fuel trims within about +/-10 percent, coolant 80 to 105 C when fully warm, charging 13.2 to 15 V). These are [lore]/[ours]. The battery band already exists in `core/src/battery.ts` (`BATTERY_LIMITS`), and it is our own choice there too.
  - `learned`: this car's own earlier logs (median and spread at the same rpm and load). Needs at least 3 logs to switch on. Confidence rises with count.
- Output wording is "outside the usual range for a warm engine (typical band, community guidance)", never "faulty". Bands move with engine, climate and load, so every verdict shows the context channels (rpm, load, coolant) beside it.
- Emissions-related readings (trims, lambda, monitors) are shown in full. Nothing is smoothed away or hidden to look better.

### 3.5 Triggers, size, export

- **Pre/post roll:** always keep the last 30 s in a ring buffer while logging. On a trigger, write the 30 s before and 60 s after into the log with a marker. Defaults are [ours].
- **Triggers:** owner presses "mark"; a channel crosses a threshold the owner sets; a new fault code appears in the engine computer's list (polled with mode 03/07 every 10 s, inside the budget) or in any other module's list (UDS 0x19, same read-only rule); battery drops under a set voltage; link drops (marker only).
- **We log around what we observed.** The car's own freeze frame time may be earlier; the log says "trigger seen at <time>", not "fault happened at".
- **Size:** about 10 channels at 5 Hz, about 50 samples per second, about 60 bytes per line = 3 KB/s, about 11 MB per hour raw, about 2 MB compressed. Estimate. The 60 minute cap keeps a file under about 12 MB.
- **CSV export:** one row per time step, "no answer" in its own status column as `recording.ts` does today. Plus a second CSV with the summary stats.
- **Graphs:** line chart per channel with the trigger markers; overlay two logs (before and after a repair); band shading from 3.4 with its source label.

### 3.6 Read-only component tests

Each guide is data plus text. Each one only observes while the owner does a physical thing. None commands the car. A guide has: what you need, steps for the owner, what we watch, what a normal result looks like (with tag), what this cannot prove, and when to stop.

Starter guides, all [ours] and checked against public general knowledge only:

1. **Battery and charging.** Key on, engine off: rested voltage. Start: note the dip. Idle, then 2,500 rpm: charging band. Result is a band check against `battery.ts`. Cannot prove: battery capacity or alternator output under load.
2. **Warm-up and thermostat.** Cold start, drive or idle until warm; watch coolant against time. Normal: rises and settles in a band and stays. Flags: never reaches the band, or overshoots and swings. Cannot prove: which part is at fault.
3. **Fuel trim idle vs 2,500 rpm.** Hold each state 60 s once warm. Compare trims. Large idle-only trim that falls at 2,500 rpm is a classic hint of an air leak, [lore]. Shown as a hint with that tag.
4. **O2 sensor response.** Warm engine, steady 2,500 rpm: measure switching rate and amplitude on narrow-band sensors; lambda stability on wide-band. Cannot prove: sensor vs exhaust leak.
5. **MAF / MAP sanity.** Key on engine off: MAP near barometric. Idle: MAF within a band that scales with engine size (the owner enters displacement). Rule-of-thumb band, [lore].
6. **Throttle / pedal sweep.** Owner presses pedal slowly: pedal channels and throttle channel should rise smoothly and agree. Observation only.
7. **Wheel speed comparison, tyre pressures.** Only when a pack maps the modules. Otherwise not offered.

A test never triggers anything on the car: no output tests, no actuators, no adaptation resets. If a guide would need that, it is not written.

### 3.7 Simulator and real car

| | Simulator | Real car |
|---|---|---|
| Source | Scripted channel generators in the sim car (steady, ramp, noise, spike, flat-line, drop-outs, slow replies, NRC on one PID) | The same code over ENET or an adapter |
| Mileage / ageing | A sim car that ages: odometer rises each "visit", faults appear, clear, return | Real use over weeks |
| Proves | Logic, file format, analysis, budget enforcement, triggers, UI | Which PIDs and DIDs a BMW really answers, real reply times, real bus behaviour, real bands |
| Cannot prove | Any BMW answer. A sim reply is what we wrote | n/a |

### 3.8 Tests (Part C)

- Budget: scheduler never exceeds the rate per transport (fake clock), halves on slow replies, stops after 3 timeouts, pauses while the car lock is held, never sends anything outside the allowlist.
- Capability: unsupported PIDs are not polled.
- File: round trip, torn tail line, footer hash mismatch, newer `format` refused, no raw VIN, "no answer" never becomes a number.
- Analysis vectors: known min/max/mean/median/percentiles; spike with and without neighbours; flat-line vs dropout; learned band needs 3 logs.
- Triggers: pre-roll content is right at the trigger moment; two triggers inside one post-roll window merge.
- Replay: a recorded log replays to the same stats and same chart data.
- Component guides: each guide's result on a scripted good run and a scripted bad run; none sends anything but reads.
- UI: gauge and graph screens, CSV download, empty and "stopped" states; run with the existing `node --test` setup.

## 4. Build plan

Each slice ends with merged code, tests on the simulator, and a short owner-facing doc update. Existing CI gates for critical paths apply to anything near `gate.ts`, `lock.ts`, `journal.ts`.

| # | Slice | Contents | Needs from a real car |
|---|---|---|---|
| 1 | History store and verifier | Record format, `car.json`, append, chain check, torn-tail rule, atomic writes, disk-full behaviour, raw-VIN-out guard, car key (HMAC, Keychain). A scan saves itself on the desktop and the command line. | Nothing. |
| 2 | Scan snapshot capture | Gather all of 1.3 on each scan: identity block, every module's raw fault reply, snapshot and extended bytes, readiness, battery, mode 01 PIDs 0xA6/0x31/0x21/0x4E/0x30 if supported, mode 09 CAL ID and CVN, support bitmaps. Owner-typed mileage note. | One ENET scan of the owner's F30, ignition on and off variants. We record which PIDs and DIDs answered, which returned NRC, and how long each took. Confirms or removes every [unknown] in 1.5. |
| 3 | Marker reads | Read F180-F19F identification set on every answering module, store raw, show states from 2.2 (our write journal added through `write-ref`). Pack entries for any DID layout we can verify. | Same car. Which of F183-F185, F198, F199, F19B, F19D are filled and what the bytes look like. Capture twice on different days for stability. If the owner has coding done by a shop or by us on a bench-tested module, compare before and after. |
| 4 | Timeline, chart, compare, export | Episode logic, fault timeline, fault-by-mileage chart, two-scan compare, JSON/CSV/print export, history feeds investigation and proof-of-fix input. | Several scans over weeks, at least one with a fault present, ideally one clear-and-return. Real mileage readings to check chart axes and the regress warning. |
| 5 | Logging core | Scheduler and budget, capability probe, `.odlog` format, replay transport, ring buffer and triggers, CSV. Simulator ageing and fault injection. | Reply-time and timeout measurements per transport (ELM-class and ENET) at rising request rates. Confirms or lowers the budget in 3.1. |
| 6 | Analysis, bands, graphs, guides | Stats, spike and flat-line, typical and learned bands, graphs and overlays, the six starter component guides, UI tests. | Logs from a cold start to warm, idle vs 2,500 rpm, a charging check, a pedal sweep. Used to tune bands and prove the guides read sensibly. |
| 7 | Mapped modules and Mode 06 (only if the owner approves) | Pack entries for wheel speed, steering angle, tyre pressure and misfire counters with provenance; add mode 06 to the read allowlist through the safety review. | Captures from the brake, steering and tyre modules read only, plus the owner's go-ahead for mode 06. Without these this slice does not start. |

Open decisions for the owner:

1. Files only, or a rebuildable SQLite index later.
2. Signed checkpoints with a Keychain key (1.6), yes or no.
3. Mode 06 on the read allowlist (slice 7).
4. Keep raw VINs in the account vehicle list (`vehicles.vin`), or store only the keyed hash.
5. Retention default: never delete (proposed) versus an owner-set cap.

## 5. Sources inside this repo

`docs/research/protocols.md`, `expert-bare-level.md`, `srs-fault-investigation.md`, `bmw-ista-architecture.md`, `deep/bootmod3-platform.md`, `open-source-landscape-and-legal.md`; `docs/design/read-and-write-rules.md`, `pro-journey-v2.md`, `data-schema.md`, `failsafe-coding-spec.md`. External standards (ISO 14229-1, ISO 15765-2, SAE J1979) are paid documents; this note restates public summaries only and copies no standard text.
