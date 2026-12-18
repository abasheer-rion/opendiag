# Rules for reading from and writing to a car

Every read, and any future coding, must pass these. Checked against the code at commit `9885b24` (2026-12-13). Nothing has been tried on a real car.

The detailed design is `failsafe-coding-spec.md`; where this page says "not yet enforced", the spec is a plan, not a fact. "Enforced" means code refuses, and only as far as the simulator has shown.

Paths are under `packages/`.

## A. Reading

| # | Rule | Status |
|---|---|---|
| R1 | The web app sends only adapter setup commands, OBD modes 01, 02, 03, 07, 09, 0A and UDS 0x19, 0x22, 0x3E (0x10 only as `10 01`). | **Enforced**: one allowlist, `site/src/coder/car/gate.ts`, used by connect, scan and live values. Tests: `site/test/car.test.ts`, `connect.test.ts`. Also sends `ATAT0`/`ATAT1` (adapter timing). |
| R2 | No web page sends a clear, write, security access, routine or reset. | **Enforced** at the one place the website talks to an adapter (R1). **Not yet enforced** as a repo-wide check on web source: `lab/test/isolation.test.ts` scans the Mac app and CLI only |
| R3 | The Mac app only reads. | **Enforced**: `desktop/src/handlers.ts` wraps the link in `readOnly` |
| R4 | The command line only reads, except fault clearing the owner asks for by name. | **Partly**: `cli/src/main.ts` wraps `did`, `probe`, `backup`, `scan`, `vehicle`, `order`, `live`, `report` and the `dtc` read in `readOnly`; `vin` and `pids` call read functions without the wrapper. `clear --yes` sends a real clear (OBD 04 or UDS 0x14) |
| R5 | "Did not answer" is never shown as "no faults" or zero. | **Enforced** in the web code counts (`session.ts`: `null`) and Mac module rows. No single check across screens |
| R6 | Never guess an identifier, address or code meaning. Show "not reported" or "not known". | **Partly**: unknown sensors stay raw (`core/src/sensors.ts`), unknown codes say so (`core/src/dtc-text.ts`), vehicle order needs a given address and identifier (`core/src/vehicle-order.ts`). Review rule elsewhere |
| R7 | A dropped link stops a scan; it is not reported as absent modules. | **Enforced**: `core/src/scan.ts` `LinkLostError`, `core/src/link.ts` |

## B. Writing (none is offered for a real car)

| # | Rule | Status |
|---|---|---|
| W1 | Only the lab tool can write, and no app or default command can load it. | **Enforced**: `lab/test/isolation.test.ts`. The website is not in that scan |
| W2 | The lab command line writes to the simulator only. | **Enforced**: `lab/src/cli.ts`. The engine itself (`lab/src/engine.ts`) accepts any connection it is given |
| W3 | Only session, reset, security access and write-by-identifier services pass the write door. Routines, clearing and flashing are refused. | **Enforced**: `lab/src/write-transport.ts`. It allows any session type and any reset type, which is wider than needed |
| W4 | Identify the module: its address is allowed and every identity value matches the backup. | **Enforced**: `lab/src/plan.ts` `buildPlan`, `identityProblem` |
| W5 | Identify the car: its VIN matches the car the user chose, confirmed from a second module. | **Not yet enforced.** Only the target module's own identity is compared with the backup |
| W6 | Refuse unknown software or hardware versions: no tested entry, no write. | **Not yet enforced.** Packs carry no tested-version list; a matching backup is enough |
| W7 | Battery at least 12.5 V before planning and before each block. Unreadable means refuse. | **Enforced**: `plan.ts` `readVolts`, `engine.ts` `apply` |
| W8 | Battery stable over time, charger connected for higher risk, ignition on, engine off, car stationary. | **Not yet enforced.** One reading per check. 12.5 V is our own choice with no maker source (spec 6.5) |
| W9 | A full backup of every block to be written exists, with a matching hash, under one hour old, before any write. | **Enforced**: `plan.ts` `buildPlan`. "Full" means the blocks in the backup, not the whole module |
| W10 | The backup was read twice with identical bytes. | **Enforced when made** by `core/src/backup.ts` `createBackup`. The engine trusts the `verified` flag and hash; it reads each block once more and requires it to equal the backup |
| W11 | The backup is saved to disk, and re-read from disk, before the first write. | **Not yet enforced.** The engine never stores it, and `lab/src/cli.ts` keeps it in memory only. A crash would leave recovery without the backup |
| W12 | The user sees the exact change and agrees to those exact bytes, with their name. | **Enforced**: `plan.ts` `consentProblem`, `engine.ts` `apply` |
| W13 | Only known options with an allowed value, a checksum rule that verifies before and after, and tier T1 or lower. | **Enforced**: `plan.ts`, `policy.ts` `tierProblem` |
| W14 | One change at a time: one option, one module, one transaction. | **Partly enforced.** One module per request, but up to 4 blocks and several options. Two Pro windows on one car can no longer run at once: the per-car lock (`core/src/pro/lock.ts`) lets one in and turns the other away. The lab command line has no lock |
| W15 | Write the journal and flush it to disk before the bytes are sent. If the journal fails, send nothing. | **Enforced**: `lab/src/journal.ts` `append`, `engine.ts` `apply`, `writeBlock`. Records are hash-chained |
| W16 | An unfinished write blocks every new one until recovery has run. | **Enforced** per journal file: `engine.ts` `requireRecovered`. A different journal file is not checked |
| W17 | Verify by reading back each block, then the whole backed-up state. | **Enforced**: `engine.ts` `apply` |
| W18 | Also verify after a module reset, and compare fault codes before and after. | **Not yet enforced** |
| W19 | Any mismatch, error or lost link puts the backup back and verifies it; a failed restore stays open and says so. | **Enforced**: `engine.ts` `rollback`, `recover`, `RollbackFailed`. Restore does not re-check voltage between blocks. A put-back in Pro also needs the car's lock and a module value this write left (before, after, what it read back, or a half-written mix of the two), otherwise it stops with nothing written (`RestoreStopped`) |
| W20 | The restore path has been proven before the write. | **Tested on the simulator only** (`lab/test/engine.test.ts`). **Not yet enforced** as a gate per module and software version, and never tried on a bench module |
| W21 | One unlock attempt, no retry, and wait out a lockout. No maker keys or algorithms in the repo. | **Partly**: one attempt per unlock and only a test key; rollback may unlock again, and there is no lockout timer |
| W22 | A failed write produces a file a person can restore from without this tool's memory. | **Not yet enforced** (spec 9.2) |

## C. Blocked systems

| # | Rule | Status |
|---|---|---|
| B1 | Never write: emissions and check-engine behaviour, airbag, brakes and stability, steering, immobiliser and keys, mileage, gateway security, flashing, speed limiter, driver assistance. | **Partly**: `lab/src/policy.ts` `BLOCKED_WORDS` refuses options whose id, label, category, module or tags use those words. It matches words, not module addresses, so a badly labelled option would pass |
| B2 | Module addresses marked safety-critical are refused whatever the option is called. | **Not yet enforced.** Nothing is writable unless listed in `allowedModules`, but the safety flags in `core/data/vehicles/bmw-modules.json` are not consulted |
| B3 | Restore and recovery obey the block list too. | **Not yet enforced.** They rewrite backup bytes without the option checks |
| B4 | No vendor databases, leaked keys or leaked software, in code or data. | **Review rule** (`SAFETY.md`). `core/src/pack-lint.ts` checks source and licence fields, not where the data truly came from |

## Before any real-car write

All of W5, W6, W8, W11, W14, W18, W20, W22, B2 and B3 must be enforced and tested, the path proven on a bench module, and the owner must decide again.
