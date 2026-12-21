# Pro safe mode: how the app avoids damaging the car

Design note, 2026-12-18. Owner goal, verbatim: "the first thing we need to secure is anti-bricking, I don't want you to destroy my car, it needs to be in an isolated safe mode, any type of strategy or system architecture to do this."

Clean-room: ideas only, in our own words, from public descriptions. No vendor data, no vendor procedure text, no key material, no copied code. **No real car or adapter has been tried.** Every number here is a starting guess. Owner's car: 2017 BMW F30 320i, body module FEM (0x40), ENET.

Binding rules that stay in force: `read-and-write-rules.md`, `failsafe-coding-spec.md`, `pro-checks.md`, `pro-coder-architecture.md`. This page adds layers under them. Where this page is stricter, this page applies.

## 1. The one idea

"Bricking" means a module that no longer starts or answers. On a car the realistic ways to get there are, in order of how often they happen:

1. Reprogramming (flashing) that is cut off half way. Power loss, bus drop, wrong software.
2. A bad value written into a block the module needs to boot (coding block, adaptation, security data) with no way back.
3. A write that lands while the module is in a state we did not expect (wrong session, reset in progress, another tester talking).
4. Security access abuse: too many wrong keys and the module locks us out.

Pro's answer is: **make the dangerous things impossible, not just checked.** Checks can have bugs. A door that does not exist cannot be opened by a bug. So the design has three kinds of protection, strongest first:

- **Impossible** (the code path does not exist): flashing, programming session, key guessing, routines.
- **Unreachable by default** (a separate object that only exists while armed): any write at all.
- **Checked and recoverable** (the rest of the pipeline): backup, dry run, one small write, read back, put back.

## 2. What other people do (research, ideas only)

Searched 2026-12-18 with public pages. Most sources are forum posts and vendor help pages, so read them as practice, not rule. Where a licence is mentioned, it is the licence of the page or project as we understood it; **we did not verify licences and copied nothing**.

| Idea | Where it comes from | What we take |
|---|---|---|
| Coding data is not firmware | BMW E-Sys guides: FDL coding changes stored values, flashing replaces software. Guides warn against "Code Default Values" because it overwrites customisations ([E-Sys coding manual on SlideShare](https://www.slideshare.net/slideshow/e-sys-coding-user-manual-v14/47066046), [Bimmerpost F30 coding thread](https://f30.bimmerpost.com/forums/showthread.php?p=28240340)) | Pro never flashes. It writes one named value in one coding block. It never offers "reset everything to default" |
| Save the car's own description before touching it | Same guides: save the vehicle order (FA) and the module list (SVT) first; keep the old coding files so you can put them back | Our backup already saves the block. Add the FA and module list to the saved copy when we can read them (later) |
| Stable supply | Shop articles and bulletins on voltage during programming, already used in `pro-checks.md` | Voltage floor, steady-voltage check, charger check (built). Add a live floor during the write itself (section 4, layer 7) |
| Backup is manual and per module | OBDeleven and VCDS help pages and forums: restore means pasting the saved coding back; there is no one-click full restore; a backup only covers what was read ([OBDeleven backup help](https://support.obdeleven.com/en/articles/5608806-backup), [VCDS backup how-to](https://www.vag-coding.net/tutorials-information/vcds-how-do-i-make-a-backup-before-coding/)) | We do better by making the restore automatic, journaled and proven, and by saying exactly what the backup does not cover |
| Security access lockout | UDS community docs: wrong key counts as an attempt; too many gives "too many attempts" (0x36) and then "wait, time not over" (0x37); the wait can be hours on some modules ([UDS diagnostic message](https://uds.readthedocs.io/en/latest/pages/knowledge_base/diagnostic_message.html), [security access](https://pyudskit.readthedocs.io/en/latest/concepts/security-access/)) | Never guess keys. Never send a key at all unless a module's own key is known and the job is on an allowlist. Remember a refusal for the rest of the connection |
| Programming session is a separate mode | UDS session control: default, programming, extended. Programming (0x10 0x02) is what flashing tools use. Our searches did not return the standard's own text on it | Treat 0x10 0x02 as never allowed. Allow only default (0x01) and extended (0x03) |
| A/B slots | Android A/B updates write the new image to the idle slot and only switch after it checks out ([Android A/B OTA](https://source.android.com/docs/core/ota/ab)) | We cannot make a second slot in a module. We copy the idea as: **never change the only copy without a second one saved on disk** and **switch over only after the new value is read back and proven** |
| Write-ahead log | Databases write the intent to a log and flush it before changing data, then replay or undo after a crash ([SQLite WAL](https://www.sqlite.org/wal.html)) | Already built: journal before every write, hash-chained (`lab/src/journal.ts`, rule W15) |
| Two-phase commit | Prepare everywhere, then commit. Abort if any prepare fails | Our "plan" and "apply" are the two phases. The in-flight checklist is the prepare vote, run right before the first write |
| Dry run, shadow mode, digital twin | Software and control-system practice: run the exact operation against a model and compare to what you expect | Build a twin from the verified backup, replay the exact frames, diff (layer 3) |
| Canary | Release practice: change a small part first and watch | Write the smallest field first, read back, then the rest (layer 5) |
| Watchdog and dead-man switch | Embedded and rail practice: if the operator or the keep-alive stops, the system falls to its safe state | Arming expires on its own; a silent link or a lost lock disarms and stops the write (layer 2) |
| Interlocks | Medical and aviation designs after past accidents: the dangerous capability is physically absent unless a separate step turns it on, and software-only checks are not trusted alone (Therac-25 is the textbook case) | The read-only link is a separate object. The write link is built only when armed |
| Bus-load limiting | Diagnostic practice: keep one tester on the bus, do not flood, respect the module's own timing (P2 and P2*) | Rate limits, gaps, one request at a time per module (layer 8) |

## 3. The layers, ranked

Value is how much damage the layer prevents. Effort is rough size of the change. "Built" means in the repo and tested on the simulator only.

| # | Layer | Value | Effort | State |
|---|---|---|---|---|
| 1 | Hard ceiling at the link: service and identifier allowlist that cannot be switched off | Highest | Small | **Partly built, with gaps** |
| 2 | Isolated safe mode: read-only by default, a separate write object only while armed, time-boxed | Highest | Medium | **Partly built** (read-only wrapper and Real car mode exist; no time box, no separate write object) |
| 3 | Dry run against a digital twin of the saved copy | High | Medium | Not built (the sim does a dry run of the whole job, not a frame-by-frame diff) |
| 4 | Verified backup and a rehearsed restore | Highest | Small | **Mostly built**; restore rehearsal is not a gate |
| 5 | Canary and smallest write | High | Small | Partly (one option per job; whole block is rewritten) |
| 6 | Write-ahead journal and automatic put-back, bounded | Highest | Done | **Built** |
| 7 | Power, bus and tester supervision during the write | High | Medium | Checks before, in and after; nothing watches during the write |
| 8 | One at a time, gaps, read-back after each write | Medium | Small | Mostly built; no enforced gap |
| 9 | Kill switch that works mid-job | High | Done | **Built** (Cancel job; put-back cannot be stopped on purpose) |
| 10 | The list of what cannot be undone, and who is told | Medium | Small | Partly (clear report says it; no single list) |

### Layer 1: hard ceiling at the link (last choke point)

**What it is.** A filter that sits on the one object every request passes through, so no job, feature or bug can go around it. It is not a setting. There is no flag, environment variable, owner switch or pack that loosens it.

**Never sent, whatever the job says:**

- Session control to anything but default (0x01) and extended (0x03). In particular 0x10 0x02 (programming) and every manufacturer session.
- Anything that moves memory or software: 0x34, 0x35, 0x36, 0x37, 0x38, 0x3D (request download, upload, transfer data, exit, file transfer, write memory by address).
- Routine control (0x31) except an allowlist that is empty today. Flash erase and checksum routines live here.
- Security access (0x27) key sends (odd/even sub-function that sends a key). Seed requests only for modules and jobs on an allowlist, and none are on it today. Module reset (0x11) except "soft reset" (0x03) in a recovery step that names the module.
- Communication control, control of DTC setting, link control, access timing parameters (0x28, 0x85, 0x87, 0x83) and the writes that silence other modules.
- Write by identifier (0x2E) except an exact allowlist: module address, identifier, and the byte range that may differ from the saved copy.
- Anything not on the list. The ceiling is a list of what is allowed, not a list of what is banned.

**Built today.**

- `readOnly` and `readOnlyExcept` in `packages/core/src/transport.ts` refuse every service that is not a read. Used by the read paths and the clear path (0x14 only).
- `WriteTransport` in `packages/lab/src/write-transport.ts` allows 0x10, 0x11, 0x27 and 0x2E. That is **wider than needed**: any session type (so 0x10 0x02 would pass), any reset type, any security access sub-function, any identifier on any module. The engine and the policy limit the real traffic (`LabEngine.unlock` only sends 0x10 0x03 and a seed request, and sends no key unless a key provider exists, which only the simulator has), but the door itself does not enforce it. That is exactly what a bug upstream could exploit. Rule W3 already notes this.
- Module protection (`protectionOf` in `packages/core/src/pro/gate.ts`) is by module address and runs in the job, not at the link.

**Missing.**

- A frame-level allowlist (`packages/core/src/pro/ceiling.ts`, new): `checkFrame(target, bytes, grant)` returns allowed or a plain reason. Pure function, tested with a sweep over all 256 service ids and all session and reset sub-functions.
- Per-module identifier and byte-range allowlist built from the pack and the saved copy. For 0x2E the ceiling compares the bytes about to go out with the saved copy and refuses if any byte outside the allowed range differs.
- A ceiling test that fails the build if `WriteTransport` or any new write door lets a ceiling service through.

**Value highest, effort small.** This is the first thing to build.

### Layer 2: isolated safe mode (default), armed writes (deliberate)

**What it is.** Two separate objects. Safe mode is the default and it only holds the read link. The write link does not exist until the owner arms it, and it stops existing again on its own.

- **Safe link** (`SafeLink`, new, in `packages/core/src/pro/safe-link.ts`): wraps the raw link with `readOnly`. Its type has no `writeDid`, no `sessionControl`, no `unlock`. A bug upstream that wants to write has nothing to call. Every read, scan, fault list, check and plan uses only this.
- **Armed link** (`ArmedLink`, new, same file): built by `arm()` only. Wraps the same raw link, then the ceiling (layer 1), then a rate limiter (layer 8). It carries: the car (number and adapter fingerprint), the one job it was armed for, the one module, the exact identifier and byte range, and an expiry.

**Arming is** a deliberate step with these properties:

- Per car: tied to the car's number and the adapter and connection fingerprint (the same fingerprint the checklists use).
- Per job: the grant names one feature, one module, one saved copy hash, one set of intended bytes. A second job needs a second arming.
- Time-boxed: expires after a short time (starting guess 10 minutes, and a hard 2 minutes after the in-flight checklist passes). The expiry is read on every request.
- Needs the existing owner yes: Real car mode switch, F-series tick, body module answer, and the per-feature acknowledgement. Arming is what turns those into a capability, instead of a flag a function reads.
- **Auto-disarm** on: timeout, link drop, connection change, lock lost, Real car mode off, any negative answer that is not on the expected list, any frame the ceiling refused, battery under floor, a second tester seen, Cancel.
- Disarm is idempotent and always allowed. After a disarm the armed object is dead; the put-back (recovery) needs its own grant, created from the open journal entry, so a failed job can still go back to the saved copy without the owner having to arm again.

**Built today.** `GuardedLink` and `readOnly` for reads. Real car mode (`ProSession.setRealCar`, `assertWritesEnabled` in `gate.ts`) is a boolean the guard reads live. The write engine builds its own `WriteTransport` over whatever link it is given (`packages/desktop/src/pro/coding.ts` `engineFor`).

**Missing.** No time box. The same `this.wire` link is handed to both the reader and the writer, so safe mode is a rule, not a separate object. Arming and the grant are new.

**Value highest, effort medium.**

### Layer 3: dry run and digital twin

**What it is.** Before the first real write, build a twin of the module from the verified saved copy (all its blocks, same length, same checksum rule), then replay the exact frames the job will send against the twin and compare the result with what we meant.

- The twin is the simulator ECU already in `packages/core/src/sim.ts` and `packages/lab/src/sim-lab.ts`, loaded with the saved copy instead of the demo values.
- The twin answers with the standard positive answers and applies the checksum rule. If the twin ends up with different bytes than intended, or any frame is refused by the ceiling, the job stops with nothing sent to the car.
- It also checks the put-back: run the restore frames against the twin that now holds the new value and prove it lands on the saved copy byte for byte.
- It proves our code, not the module. A real module can still disagree. That is why layers 5 and 6 exist.

**Built today.** The simulator job dry run and `pro-checks` after-the-write comparisons. **Missing:** `twin.ts` (new), `dryRunFrames(plan, backup)`.

**Value high, effort medium.** Second wave.

### Layer 4: verified backup and a rehearsed restore

**Built today.** Backup read twice and compared, hashed, saved to the vault, re-read from disk, plus a plain export (`packages/core/src/backup.ts`, `packages/core/src/pro/vault.ts`, rules W9 to W11, checklist vault check). Restore on any mismatch with the restore file left in the vault.

**Missing.**

- A restore rehearsal as a gate: build the restore plan from the saved copy, run it against the twin (layer 3), and refuse the write if it does not come back to the saved bytes. Today the restore is only proven in tests (rule W20).
- A **copy outside the vault**: a plain file in a second folder the owner chooses, so a damaged vault does not take the only copy with it (rule W22).
- Say in plain words what the backup does not cover (adaptations, learned values, the module's software, other modules).

**Value highest, effort small.**

### Layer 5: canary and smallest write

**What it is.** The write that goes out is the smallest one that does the job.

- Write only the bytes that differ. Never rewrite untouched bytes. Today a coding job writes the whole 32-byte block (`CAR_DRL_BLOCK_LEN`), which includes bytes we did not mean to change.
- A module's coding block is written as one frame, so "write fewer bytes" often is not possible on the wire. In that case the canary is a **no-change write**: first write back the bytes the module already holds (same value, same checksum), read back, and only then send the changed block. If the module rejects or alters a no-change write, we found out before any real change.
- Canary rule: the first write of a job is the no-change write; the second is the real one. Between them: read back, compare, check the module still answers and no new fault appeared.
- A feature may only add bits inside its own allowed mask (`allowed_mask`, new field in the pack option). Bits outside the mask must equal the saved copy.

**Value high, effort small.** First wave, together with the ceiling's byte-range check.

### Layer 6: write-ahead journal, put-back, bounded

**Built today** (`packages/lab/src/journal.ts`, `LabEngine.apply`, `rollback`, `recover`, `RestoreStopped`, `RollbackFailed`; the per-car lock in `packages/core/src/pro/lock.ts`; stopped put-back state shown on the Coding page).

- The journal is flushed before the bytes are sent. If it cannot be written, nothing is sent.
- Any mismatch, error or lost link puts the saved copy back and checks it.
- Bounded: one put-back attempt per cause; a put-back that cannot run stops with "stopped, here is the saved copy" and every later write stays blocked until the owner closes it.

**Missing.** A hard cap on put-back attempts per connection (starting guess 2) and a plain "stopped" state that names the saved copy file. Restore has no voltage re-check between blocks (rule W19).

### Layer 7: power, bus and tester supervision during the write

**Built today** (`pro-checks.md`): ignition and engine, battery at its floor and steady, charger, link steady, session margin, module answers "still here", car number from several modules, adapter fingerprint, clock. Run before the job and again right before the first write, then after.

**Missing.**

- Nothing watches while the write is going. Add a **supervisor** (`supervisor.ts`, new) that runs for the whole armed period: reads battery every 2 s, and on a dip under the floor, a lost module, a new tester on the bus (an unexpected source address in any frame), or a missed keep-alive, it disarms and stops the job at the next step. A write already on the wire finishes; the put-back follows.
- A **tester-present on the adapter path** (open item, section 6).
- Bus load: a ceiling on requests per second to the whole car (starting guess 20 per second, 4 per second to a module in a write phase).

**Value high, effort medium.**

### Layer 8: one at a time, rate limited, read-back after each

**Built today.** One job per car (lock), one request in flight per module (`EnetLink` queue), no write retried by a rule (`nrc.ts`, `GuardedLink`), read-back after the write.

**Missing.** An enforced gap: after a write, wait for the module's own settle time (starting guess 300 ms, longer after a reset) before the read-back; at least one read-back between any two writes; at most one write frame in flight on the whole car (not just per module). The rate limiter lives in the armed link, so it cannot be skipped.

### Layer 9: kill switch

**Built today.** **Cancel job** (`ProSession.cancel`). Before the first write it stops with nothing changed. After it, it puts the saved copy back. It cannot stop a put-back that has started, on purpose.

**Missing.** A kill that works when the screen is gone or stuck: closing the window or quitting the app while armed must disarm and, if a write was in flight, leave the journal open so recovery runs at next start (it does). Add a **hard disarm** that does not wait for the next step: the armed link refuses every new frame immediately, and the job ends at its next step. Also a keyboard shortcut for Cancel is already in the UI contract; keep it.

### Layer 10: what cannot be undone, and who is told

A single list, shown before arming and written in the job report. The owner is the only one told (Pro is a local app; nothing is sent anywhere).

| Cannot be undone | Why | When the owner is told |
|---|---|---|
| Fault codes cleared | The module forgets them. Our saved snapshot is a copy, not a put-back | At the clear review, and again in the result |
| Freeze frames and history counters cleared by a hard clear | Same | Same |
| Adaptations reset by a clear | Learned values come back only by driving; a snapshot is saved only where we could read it | At the review: "learned values are not saved for this module" |
| A module reset during a write | The module restarted; its volatile state is gone | In the result |
| A write that landed and whose put-back also failed | The module may hold a value this app cannot prove | Immediately, in the stopped state, with the saved copy named |
| Security lockout (if it ever happens) | Time-based, module's own rule | Immediately; the job stops and says it will not try again this connection |
| Anything a module does with a changed value before we read it back (a light that was on for a minute) | Physical effect | The review says the car is parked and what the feature does |

## 4. What is already built (cited) and what is missing

| Area | Built, simulator only (cite) | Missing |
|---|---|---|
| Read-only link | `readOnly`, `readOnlyExcept` in `packages/core/src/transport.ts`; used by `ProSession.reader` in `packages/desktop/src/pro/session.ts` | A separate safe-link type with no write methods; today the same link feeds both |
| Write door | `WriteTransport` in `packages/lab/src/write-transport.ts` | Too wide: any session sub-function, any reset, any security sub-function, any identifier, any module |
| Owner switch | `assertWritesEnabled`, `WriteMode` in `packages/core/src/pro/gate.ts`; `ProSession.setRealCar`, `guard` | No time box, no per-job grant, no auto-disarm on drift |
| Module protection | `protectionOf` in `gate.ts` | Runs in the job, not at the link |
| Checks | `checklist.ts`, `checks-lib.ts`, `lists.ts`, `nrc.ts` (`GuardedLink`, `changesCar`, `answers`) | Nothing watches during the write |
| Backup and journal | `packages/core/src/backup.ts`, `vault.ts`, `lab/src/journal.ts`, `engine.ts` | Restore rehearsal gate; copy outside the vault |
| Put-back | `engine.ts` rollback and recover, `coding.ts` `stoppedWrites`, `leaveStoppedWrites`, `recoverCoding` | Attempt cap; voltage re-check in restore |
| Lock | `packages/core/src/pro/lock.ts` | none for this topic |
| Cancel | `JobRunner` signal, `ProSession.cancel` | Hard disarm |
| Tests | `packages/core/test/pro-*.test.ts`, `packages/desktop/test/pro-*.test.ts`, `packages/lab/test/*.test.ts`, `packages/sim/src/check-scenarios.ts` | A bypass test for the ceiling over every service id |

## 5. Ordered build plan

**Build now (one change).** The highest value pieces that fit one change, and that remove the biggest gap (the write door is wider than the engine uses):

1. `packages/core/src/pro/ceiling.ts` (new). `export type Grant = { target: number; dids: ReadonlyMap<number, { len: number; mask: Uint8Array; saved: Uint8Array }>; sessions: readonly number[]; expiresAt: number }`. `export function checkFrame(target: number, data: Bytes, grant: Grant | undefined, now: number): { ok: true } | { ok: false; reason: string; plain: string }`. Allowlist of services; refuses 0x10 other than 0x01 and 0x03; refuses 0x11 other than 0x03; refuses 0x27 key sends always and seed requests unless the grant says otherwise (none today); refuses 0x31, 0x34 to 0x38, 0x3D, 0x28, 0x83, 0x85, 0x87 always; 0x2E only if the grant lists that target and identifier, the length matches, and every byte outside the mask equals the saved copy. No grant means no write of any kind.
2. `packages/core/src/pro/safe-link.ts` (new). `class SafeLink implements DiagTransport` (built on `readOnly`, no other methods) and `class ArmedLink implements DiagTransport` built only by `arm(raw, grant, opts)`. `ArmedLink.request` calls `checkFrame` for every frame, checks expiry and `disarmed`, enforces one write frame in flight, a minimum gap after a write and a read between writes, and disarms (and throws `Disarmed`) on any refused frame. `disarm(reason)` is idempotent and immediate. Export `SAFE_MODE_TEXT`.
3. Change `packages/lab/src/write-transport.ts` so `WriteTransport.open` takes an `ArmedLink` only (type-level), keeping `WRITE_SIDS` removed. The lab command line (simulator) arms its own link for the simulator car. A test in `packages/lab/test/bypass.test.ts` that no `WriteTransport` can be built from a plain link.
4. `ProSession` (`packages/desktop/src/pro/session.ts`): `reader` stays on `SafeLink`; `codingDeps().link` becomes an `ArmedLink` built per job after the in-flight checklist passes, expires in 2 minutes, and is disarmed in the `finally` of `withLease`. Auto-disarm on `guard` failure, Cancel, link state change, and lock loss. Show "Safe mode" and "Armed for N s" in the status (`status().armed`).
5. Canary: `applyCoding` in `packages/desktop/src/pro/coding.ts` sends a no-change write first, reads back, then the real write, inside the same armed grant. New journal events `canary_ok`.
6. Tests: a sweep in `packages/core/test/pro-ceiling.test.ts` that sends every service id 0x00 to 0xFF, every session and reset sub-function, and a 0x2E to an unlisted identifier through `ArmedLink`, and fails on any that reaches the inner link; a test that an expired, disarmed or wrong-car grant refuses; a test that a bug-simulating call path (calling the raw link directly from a job) is blocked by types (compile-only check) and by `lab/test/isolation.test.ts`; simulator scenarios in `packages/sim/src/check-scenarios.ts` for "grant expires mid-job", "extra frame refused disarms", "no-change write rejected by the module".
7. The three open items below.

**Build next.**

- `twin.ts` dry run and restore rehearsal gate (layers 3 and 4).
- `supervisor.ts` live battery, module and second-tester watch while armed (layer 7).
- Copy outside the vault; attempt cap on put-back; voltage re-check between restore blocks.
- Save the car's order and module list with the backup.
- A visible "Safe mode" tile on the Pro screens (always dark, plain; green for safe mode on, yellow for armed, red for stopped) using existing tokens.

**Later.** Bench module testing; learned-value backups on a real car; a hardware battery supply that the app can read; per-module identifier packs built from captured traffic.

## 6. The three open items

### 6.1 Tester-present on the adapter path

**Finding.** `EnetLink` (`packages/core/src/link.ts`) sends a tester present (`0x3E 0x80`, no reply) every 2 s to any module it has an open non-default session with (it learns this from positive answers to 0x10 in `finished`). It skips a module whose request is in flight. Nothing does this for the ELM327 and Bluetooth paths (`packages/core/src/elm327.ts`, `ble.ts`), and `GuardedLink` and the session checks do not ask; they only compare the 2 s figure with the module's 5 s patience. Writes are never allowed on those adapters, so this matters for ENET and for later DoIP.

**Plan.**

- Keep the keep-alive in the link, not in the job: a job that is slow must not let the module fall back.
- Move the keep-alive's start and stop into the armed link: while armed, `ArmedLink` asks the raw link to keep the session alive for the one module in the grant and stops on disarm. When disarmed nothing is sent.
- Treat a missed keep-alive as an anomaly: if the module does not answer the next real request or a "still here" read within its patience, disarm and stop.
- Do not add a keep-alive for adapters that never write. A read-only job in the default session needs none.
- Test: simulated module with a 5 s patience and a job step that takes 8 s; the session must still be open after.

### 6.2 Closing a stopped put-back when its saved copy is missing from the vault

**Finding.** `ProSession.leaveStopped` builds the set `known` from the saved copies in the vault and then closes a stopped write when `!known.has(w.backupSha256) || mine.has(w.backupSha256)`. So a stopped write whose saved copy is **not in the vault is closed** like any other, and for any car. That is the case where the owner has the least to go on.

**Decision.** Yes: refuse unless there is a second, separate confirmation.

- `leaveStopped` takes a third answer, `copyMissingUnderstood`. If any stopped write that would be closed has no saved copy in the vault, and that answer is not true, nothing is closed and the reply says in plain words: "The saved copy for the module is not in the vault. Closing this means nothing can put the module back, and the module may hold a value this app did not write. Check the car with another tool first."
- The Coding page shows the missing-copy case in red (failed), with its own tickbox and the module name. The first tick (understood) and the second tick (no saved copy) are separate. Real car mode goes off, as today.
- The journal line `closed_by_owner` records `copy_missing: true` and which transactions.
- Still sends nothing to the car. A closed stopped put-back with a missing copy is also listed in the "cannot be undone" list (layer 10).
- Tests: closing with the copy present needs two answers (as today); closing with the copy missing and one answer is refused; with both it closes; for a copy that belongs to another car, it is left open (unchanged).

### 6.3 A very slow adapter reply making later replies off by one

**Finding.** `EnetLink.exchange` (`packages/core/src/link.ts`) and `GuardedLink` (`packages/core/src/pro/nrc.ts`) match a reply to a request by service and, for a few services, by identifier (`answers`). HSFZ has no per-request number. If a module's reply to request A arrives after A timed out, and the next request B is the same kind of request to the same module (same service, same identifier, or any 0x2E, since `answers` in `link.ts` returns true for it), A's late reply is accepted as B's answer, and B's real reply then sits in the queue and answers C. Every answer from then on is off by one. `GuardedLink` makes it likelier: it retries a timed-out read at once (`lostTries`), so the retry can take the late first answer. `answers` in `nrc.ts` is stricter than the one in `link.ts` (no identifier check for 0x2E in the link's copy), and the two differ.

**Plan: correlation by quarantine, since the wire has no number.**

- After a timeout, mark that module **tainted** in the link. A tainted module accepts no new request until a **drain window** has passed with no frame from it (starting guess 6 s: a little over the module's P2* of 5 s), then discards every frame that arrived from it during the window. An answer that arrives in the window is counted as `lateReplies`, dropped, and logged.
- A retry after a timeout waits out the drain window. The "ask again once" in `GuardedLink` therefore waits (or is skipped for a write path, where it is already never used).
- After a timeout on a write: the module is tainted and the job stops (read-back decides, as today). No further write goes out until the drain window ends and a fresh read confirms the state.
- Make correlation stricter where we can: one `answers` function (move it to `packages/core/src/uds.ts` and use it in both links); for 0x2E check the identifier; for 0x31, 0x14, 0x22 and 0x19 check the echoed id and sub-function; for 0x27 check the sub-function.
- A second signal: an unexpected second answer with no request in flight is counted (`strayReplies`). More than one stray in a connection is an anomaly: disarm, and say "the adapter is answering out of step".
- A test with a scripted slow adapter (reply to A arrives after B was sent) in `packages/core/test/transports.test.ts` and a scenario in `packages/sim/src/check-scenarios.ts`. The expectation: B gets B's reply or a timeout, never A's.

## 7. What this does not do

- It does not prove the module will accept the write. Only a car does that. Until a real F30 has been tried, every real-car path is a guess, and the body module's coding block layout in `PRO_CAR_PACK` is itself a guess.
- It does not protect against another tester that writes to the car at the same time, only detects it (layer 7).
- It does not protect a module whose own boot data is damaged by something other than this app.
- The ceiling cannot be proven complete by tests alone. It is a list of what is allowed, which fails closed, and it is reviewed like any safety list.

## 8. Status: what is built and what is not

Built on the `pro-safemode` branch. Nothing here has run on a real car or a real adapter. Every time, size and limit below is a guess.

Built:

- **Hard ceiling** (`core/src/pro/ceiling.ts`). One function, a list of what may pass, everything else refused. A test sends all 256 service ids with and without permission.
- **Read-only link by default** (`SafeLink`). Same ceiling with no permission, so no write, no extended session, no unlock can leave.
- **Armed link** (`ArmedLink`, built only by `arm()` or `armRestore()`). One module, listed blocks and bits, 120 s, one frame at a time, a read-back between writes, a 300 ms gap after each write. Switches itself off on: time, a refused frame, connection or lock change, Real car mode off, adapter answering out of step, a missed keep-alive, Stop, Cancel. After a switch-off only the saved copy, byte for byte, can still go back (up to 10 more minutes).
- **Write door takes only an armed link** (`WriteTransport`, checked in the types and at run time). The planner holds a read-only link.
- **Dry run on a copy** (`lab/src/twin.ts`). The real engine writes then puts back on a pretend module built from the saved copy, under the same permission. A mismatch stops the job before the car is touched. Undo rehearses its put-back.
- **No-change write first** (canary), read back, before the real write.
- **Open item 6.1**: keep-alive every 2 s while the module is in the extended session. A miss switches writing off.
- **Open item 6.2**: closing a stopped put-back whose saved copy is not in the vault is refused until a separate second answer is given. The journal records it.
- **Open item 6.3**: after a timeout the module is left alone until it has been quiet for 6 s (3 windows at most). Late and stray replies are dropped and counted. One strict reply check is shared by both links. More than one stray after arming switches writing off.
- **Screen**: strip on every page. Green "Read-only safe mode", yellow "Armed for writing — expires in m:ss", red when stopped. Stop is a real button, also Alt+Shift+S, and works during a job.
- **Tests**: ceiling sweep, armed link rules, engine and dry run, canary, keep-alive, slow reply, the channel, the screen rules, and two simulator scenarios (Stop at every request, permission runs out at each write).

Differences from the design above:

- A real-car grant uses `security: "none"`: no unlock frame is ever sent, not even the seed. A module that wants an unlock stops the write. Only the simulator may send keys.
- Crash recovery puts the saved copy back under a restore-only permission and skips the dry run.

Closed on the `pro-mvp` branch (all still guesses until a real car runs them):

- **Clearing codes goes through the same gate as writes.** Service 0x14 is built only by `armClear()`, under its own allowlist (`clearSpec`): never a module that is read only or unknown, never a safety module, never emissions-hidden. A saved list of the faults is read twice, compared, saved, loaded back, compared again, and copied outside the vault before anything is cleared. The plain words "This cannot be undone" are in the plan and in the arm step. The permission has a time limit, one clear per module, and ends with the job. The old read-only-except-clear link is gone.
- **Checklists hold a guarded read-only link** (`GuardedReadLink`), enforced by the types. A plain guarded link is a compile error where the job environment asks for the read-only one.
- **Sim-key arming is decided by what the link is**, not its name. A real adapter can never be armed with a simulator key, and a simulator link can never be armed as a real one. A test names a real adapter "simulator" and it is still refused.
- **Live battery watch while armed.** Read before every write and on every tick between writes. A battery under the floor or sagging switches writing off, and the saved copy can still go back. Two misses in a row stop writing; one does not.
- **Copy outside the vault** (`BackupMirror`): written whole, read back, never overwritten. A bad copy is a plain refusal before the write. Stored in "OpenDiag backup copies" in Documents.
- **Cap on put-back attempts**, counted across runs. After the cap it stops, stays open, and waits for the owner.
- **Car order and module list saved** with the backup when the feature needs the order.
- **Screen reader countdown** speaks only at 60, 30 and 10 seconds, on arming and when writing goes off. The drawn countdown still moves every second but is not read out.

Not built:

- Any real-car timing. 6 s drain, 2 s keep-alive, 300 ms gap, 120 s limit, battery floor and sag figures are all guesses.
- The copy outside the vault is on the same disk. It protects against a vault problem, not a dead disk.
- The strip and countdown have not been checked in a browser.

## 9. Adversarial review (second pass)

Found and fixed:

- **Check, then wait, then send.** The armed link checked a write, then waited out the settle time, then sent it. Stop, a lost lock or the time limit arriving during that wait did not stop the write. Now it waits first and checks after, with nothing awaited between the last check and the send. Test: `pro-adversarial.test.ts`.
- **No way out after an unverified write.** A write whose read-back failed blocked the put-back too (the rule "read back before the next write"). Writing the saved copy itself is now always allowed.
- **Permission could be widened after arming** by changing the maps the caller passed in. The link now holds its own copy.
- **Limits were options.** A NaN, negative or huge time limit, or a clock that stopped being a number, meant "never expires". Limits can now only be shortened, and a clock that is not a number counts as run out.
- **The read-only link exposed the link underneath** as a public field. Now private.
- **Recovery, undo, a new connection or Real car mode could start while a job was running** in the same window (the car's lock lets the same window in twice). One operation at a time now. Recovery also re-checks Real car mode and the lock for every module.
- **Switching Real car mode off** now switches writing off at once, not at the next frame or keep-alive.

Tests added: write fuzz (random service bytes, targets and lengths through the read-only link, the armed link, the put-back link, a disarmed one and an expired one, asserting only an independent allow-list reaches the wire), and a source scan that fails if a new file starts calling a link's `request`.

Still open:

- The first four items that were open here (clear path, checklist link type, sim-key by name, countdown read out every second) are closed in section 8.
- The strip was not checked in a browser or at narrow width. No real car or adapter has run any of this.
