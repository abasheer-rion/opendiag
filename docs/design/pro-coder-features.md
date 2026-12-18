# Pro coder: the advanced desktop product

Design note, 2026-12-17. Mostly a plan. Nothing has been tried on a real car. It extends `features.md` (section 9) and obeys `read-and-write-rules.md` and `failsafe-coding-spec.md`. Where they disagree with this page, they win.

## Status (read this first)

Updated 2026-12-18. The simulator slice is joined by a **Real car mode** for ENET cars. **No real car has been tried.** Everything below about a real car is built and tested against the simulator only.

- Enabled now: connect a real car over ENET (local network addresses only), read its number and find its modules, read and clear fault codes, and write the unverified coding entries. Writes to a real car are off until the owner switches **Real car mode** on for that connection. It starts off, and goes off again on every new connection.
- F-series only: module names and the safety list are worked out for F-series cars. Real car mode refuses unless the owner ticks "This car is an F-series BMW (F30, F10, ...)" and the body module (FEM, 0x40) answered the scan. It is checked again before each clear or write job, and switching Real car mode off in the middle of a job stops that job's remaining steps (anything already written is put back). Tested against the simulator only; E and G cars are not supported.
- Checklists (simulator only): every clear and every coding job now runs a pre-flight list, an in-flight list right before the first write, and a post-flight list, each shown green, yellow or red and saved to a vault of its own. A blocking fail before the first write stops the job with nothing sent. Refused writes are never sent again by a rule, and a reply that does not match its request is never trusted. See `pro-checks.md`. The numbers (12.5 V floor, loss and latency limits, 5 s patience) are guesses from public descriptions and have not been measured on a car.
- Still enforced on a real car: verified backup on disk before any write, battery, ignition, engine and parked checks, right car by number from two modules, one change per job, read-back after the write, automatic restore on a mismatch with the restore file left in the vault, recovery for an unfinished write. Airbag, brakes and stability, steering, driver assist, car access and the immobiliser stay read only. The body module (FEM) may be coded for lighting only. Emissions codes are never hidden. No mileage changes.
- Confidence: the simulated entry stays "simulated" and is never written to a real car. The only real-car entry (daytime lights at night, on the body module) is "unverified": its identifier, offsets and checksum are a guess. It needs the owner to tick "I will test this on my car" at the review and again at the write. On a car where the guess is wrong, the module does not give the block and the job stops at the read step with nothing changed.
- Not known: real F-series coding byte layouts, whether the body module answers the way the guess assumes, security access for real modules (no key is known, so a module that wants an unlock is not written), whether the engine computer answers the battery and ignition reads the way the checks assume, and how long the full module scan takes on a real adapter.
- Not built: bench-module testing, a charger that is required (the check exists and only warns until a high-risk feature does), learned-value backups for a real car (only the fault snapshot is saved before a clear), loading our own captured entries, the Electron window is untested, and `.app` packaging.
- The rest of this page is still the plan. Where it says a rule or feature exists, read "designed, simulator slice plus unverified real-car mode at most".

## 1. What it is

A separate desktop product from the web coder. The web coder stays read-only and free. The pro coder is a downloadable app for people who want to go further: clear fault memory properly, adapt and reset things, and change car settings such as how dim the daytime lights go at night.

It talks to the car over ENET (a browser cannot), so it can reach every module.

Promise to the user: heavy underneath, easy on top. Every action shows what it changes, why it is safe, how to undo it, and what it will not do.

## 2. Owner decisions that bind this page

- Writes to a real car were changed by the owner on 2026-12-18 ("make real coding allowed; we will test a car"). They are now allowed behind a per-connection Real car mode switch, only for entries marked unverified or better, and always with the full backup, read-back and restore path. This overrides the earlier "bench first" stage order for the owner's own car. The other rules in `read-and-write-rules.md` and `failsafe-coding-spec.md` still apply.
- Never help hide emissions faults. Never change airbag, ABS, stability, brakes, steering, immobiliser, keys or mileage.
- Clean room. No vendor databases, no leaked data, no text or tables from ISTA, E-Sys, BimmerCode or BimmerLink. Our data comes from our own captures, our own documented tests, and sources the community can check. Every entry carries a confidence level (section 9).
- App look: always dark, plain, rounded rectangles, widget tiles, few words, an info button for explanations. Motion follows the `/animations` rules.
- Replies to the owner are short and plain.

## 3. Risk tiers used on this page

Mapped to `failsafe-coding-spec.md` section 4.

| Tier | Plain meaning | Spec tier |
|---|---|---|
| Read-only | Nothing is sent that changes the car | T0 |
| Reversible setting | A stored option. Putting the old bytes back undoes it fully | GREEN |
| Needs backup | Changes learned values, counters, or other modules. Full backup first, charger, two-step consent | AMBER |
| Expert | Hard to undo or affects drivability. Off in v1 | RED |
| Refused | Never offered, whatever the user says | BLOCKED |

A fault clear is its own case (section 5): it is not a stored option, so it cannot be rolled back. It is tiered "Needs backup" because the snapshot is the safety net, and it is always preceded by a saved snapshot.

## 4. Checks before anything that writes

Shown as a tile row on the review screen. Any red tile blocks the action.

| Check | Rule | Plain label |
|---|---|---|
| Battery voltage | At least 12.5 V and stable over 30 s. Charger attached for Needs backup and above. Unreadable means stop | Battery |
| Ignition | On (KL15), engine off, as read from the car | Ignition |
| Engine | Not running (speed 0 rpm). Exception: items that need a running engine say so and must pass their own rule | Engine |
| Car still | Speed 0 | Parked |
| Link | Wired ENET, no dropped frames in the last minute | Cable |
| Car identity | VIN read from two modules and equal to the car the user chose | Right car |
| Module identity | Address, part, software and hardware numbers equal to the backup and to a tested pack entry | Right module |
| Backup | Full, read twice identical, saved to disk, re-read from disk, under 1 hour old | Backup |
| Data entry | Pack entry exists for this software, confidence at least "bench-proven" for writes. Owner exception 2026-12-18: an "unverified" entry may be written to the owner's own car with Real car mode on and the "I will test this on my car" agreement. Simulated never | Known |
| Nothing open | No unfinished write in the journal | Clean |

Since 2026-12-18 the simulator slice runs these as the pre-flight, in-flight and post-flight lists described in `pro-checks.md` (battery steady under load, link steadiness, car number from several modules, module and block checks, codes before and after). Simulator only. Several of these are "not yet enforced" on a real car today (W5, W6, W8, W11, W14, W18, W20, W22). The pro coder cannot ship any write before those are enforced and bench-proven, except the owner-approved unverified path in the Status section, which keeps the backup, read-back and restore checks that are enforced today.

## 5. Clearing faults

### 5.1 Levels

The user picks a level per module, or for the whole car. The default is the gentlest one.

| Level | Plain name | What it does | Tier |
|---|---|---|---|
| 1 | Clear codes | Standard clear of stored fault codes in a module. Same as a generic scan tool | Needs backup (snapshot) |
| 2 | Clear everything in memory | Level 1 plus the module's information memory, history entries, ageing counters and attached freeze frames and snapshots, as the module allows | Needs backup (snapshot) |
| 3 | Reset learned values | Level 2 plus resetting adaptations for that module, only from the legitimate list in section 5.4 | Needs backup |
| 4 | Whole car | Runs level 1 or 2 across every module that answers, one at a time, with progress and a per-module result | Needs backup |

What "hard clear" means here: levels 2 and 3. It reaches what a phone-sized tool usually leaves: information memory and history entries, per module and per car. It does not reach what the module's maker keeps out of reach (permanent codes, below).

Which service does what is confirmed per module by our own tests and recorded in the pack. We do not assume that every module honours the same request. If a module refuses, we say so and stop.

### 5.2 The flow

1. Read first. Full fault read of the target (or all modules for level 4), including freeze frames, snapshots, extended data, readiness. Saved to a local snapshot file with a hash.
2. Show it. Tiles per module: count, and a plain line per code. Nothing is hidden at this point.
3. Ask why. One tap: "repair done", "testing", "other". The answer goes in the log. Not a blocker. See 5.5.
4. Check section 4 (battery, ignition, engine off, link).
5. Explain. Info button text: what is erased, that the warning light goes off until the fault is detected again, that readiness tests restart, and that a fault with a live cause comes back.
6. Confirm the exact scope (modules and level), by name.
7. Send the clear, per module, one at a time. Respect "response pending" waits. One attempt per module, no blind retry.
8. Verify (5.3).
9. Report: what came back and why (5.6).

### 5.3 Verify after

- Re-read each module's fault memory. Show: cleared, still there, or came back.
- Compare against the saved snapshot code by code. A code that survives is shown as "survived", not as an error in our tool.
- Compare module identity before and after, to catch an unexpected reset.
- Read battery voltage again.
- "Did not answer" is never shown as "cleared" (R5).
- For level 3, re-read the adaptation values we reset and show old and new side by side.

### 5.4 Adaptations and learned values we may reset

Allowed only where a service-reset is a normal, documented repair step and the pack entry is at least bench-proven. All are "Needs backup".

| Plain name | Why a person would do it | Notes |
|---|---|---|
| Fuel trim learning | After a repair of a leak or sensor | The engine relearns. Idle and economy may be off for a while. Shown in the info text |
| Throttle body relearn | After cleaning or replacing it | Needs engine off or idle per pack. Not "fixes" a fault, it relearns a position |
| Transmission adaptation | After a fluid change or valve-body repair | Shift quality varies while it relearns |
| Particulate filter ash or soot counters | After a new filter fitted | Only with the repair noted. See 6.9 |
| Battery registration | After a new battery | Needs the battery's label data. Section 6.4 |
| Service counters | Oil, brake fluid, spark plugs | Section 6.3 |
| Window and sunroof initialisation | After battery disconnect | Comfort modules only |

### 5.5 Intent, limit, and the line we hold

- The clear is allowed. Its purpose is not our decision, but we do not help hiding.
- More than 3 clears in 24 hours on one car shows a warning that repeated clearing resets the readiness tests. The log shows the count.
- We never schedule a clear, never clear on a timer, and never offer "clear before inspection".
- The log (append-only, hash-chained like the write journal) records time, car, module list, level, reason tap, and result. It stays on the user's machine.

### 5.6 What comes back and why

After the verify step, each returned or surviving code gets a short card:

- "Back straight away": the cause is still there. Shows the plain meaning (from our own meanings, or "not known"), whether it was active, and the saved freeze frame from before the clear.
- "Back after a drive": shown on the next scan, matched against the snapshot.
- "Was never going to clear": permanent or protected. See 5.7.
- One info button per card: why codes return (a sensor still out of range, a wire still open, a module that re-tests on start).
- A "what to check" line only where we have sourced our own notes; otherwise "not known". We never guess.

### 5.7 What is never cleared, hidden or faked

- Permanent emissions codes (OBD mode 0A). They clear only when the car's own tests pass again. We show them, say so, and never try to remove them.
- Readiness. We show "not ready" and why. We never edit, set or fake readiness bits.
- Emissions or check-engine behaviour changes of any kind.
- Airbag, restraint, belt and crash-sensor faults. View and export only.
- ABS, stability, brake and steering faults. View and export only.
- Immobiliser and key faults.
- Faults in a module whose pack tier is Refused.
- "Mute" or "hide" a code inside the car. Our own screens may hide a code locally (see `fault-handling.md`); that never touches the car and still shows in reports.

If the user asks for any of these the app says one plain line and an info button, and does nothing.

## 6. Feature catalogue

Each entry: plain name, what it changes, modules, tier, checks, how verified, how undone.

Check key: B = battery, I = ignition on, E = engine off, P = parked, C = charger, K = backup, S = snapshot. Section 4 defines them. All writes need the pack confidence shown in section 9, or the item shows "not known yet" and stays read-only.

Module names below are plain roles. Real addresses come only from our own captures, never from this page.

### 6.1 Lighting, including the example from the owner

DRL dimming at night is the model feature. Its exact stored option and bytes are not known and are not in the repo. It stays "not known yet" until we capture and document it ourselves, then sourced and tested on a bench module.

| Plain name | What it changes | Modules | Tier | Checks | Verified by | Undo |
|---|---|---|---|---|---|---|
| Daytime lights dimmer at night | The brightness the daytime lights drop to when the car decides it is dark (stored brightness percent, if the car has the option) | Light or body controller (role) | Reversible setting | B I E P K | Read back the named option, plus before/after of the whole block | Restore the backup bytes. The old value shown on the review screen |
| Dim-on-dark light level | The light-sensor level at which the car counts as "dark" for the above | Same, and the rain-light sensor reading (read-only) | Reversible setting | As above | Read back. Live sensor value shown beside it so the user sees the threshold in context | As above |
| Daytime lights on or off at night with sidelights | Whether daytime lights give way to dipped or side lights | Same | Reversible setting | As above. Region note shown | Read back | As above |
| Indicators as daytime lights (where the lamp supports it) | Indicator lamps run dimmed as daytime lights and flash when needed | Same, and lamp hardware must support it | Needs backup | As above plus C. Depends on lamp type: shown first | Read back, plus a visible lamp test if the pack allows a bench activation | Restore backup |
| Welcome and goodbye light time | How long the lights stay on when locking or unlocking | Same | Reversible setting | As above | Read back | As above |
| Follow-me-home time | Delay of the lights after leaving | Same | Reversible setting | As above | Read back | As above |
| Corner or cornering light use | Whether the fog light helps in a turn | Same | Needs backup | As above plus C | Read back | As above |
| Ambient colour and brightness | Interior accent light colour and level | Body or interior (role) | Reversible setting | As above | Read back | As above |
| Auto high beam default | Default state of the automatic high-beam helper | Camera or light (role). Driver-assist-adjacent. Needs maintainer sign-off | Expert | Off in v1 | Not offered | Not offered |
| Regional lighting rules | Changing legally set lighting behaviour for a region | Light module | Refused as a free choice. Where it is an offered option it carries a legal note and Expert tier | | | |

Rules for lighting: we show a "check your local rules" info line and do not claim a setting is legal anywhere. We do not touch brake lights, hazard logic, or anything tied to crash detection.

### 6.2 Comfort and convenience (reversible settings)

All tier Reversible setting unless noted. Checks B I E P K. Verified by named read-back. Undone by backup restore.

| Plain name | What it changes | Modules |
|---|---|---|
| Mirror fold on lock | Folds mirrors when locking | Body, mirror modules |
| Mirror tilt in reverse | Tilts passenger mirror down | Body |
| Auto lock when driving | Locks doors above a speed | Body |
| Unlock on engine off | Unlocks when parking | Body |
| Window open with key | Windows open or close on a held key press | Body |
| Seat or mirror memory link | Memory recall with the key | Body, seat |
| Wiper behaviour | Rear wiper on reverse, rain sensor sensitivity | Body, rain sensor |
| Acoustic confirmation | Lock beep and horn chirp | Body |
| Display options | Clock, units, startup picture | Instrument cluster or head unit. Cluster settings stay display-only. Not mileage |
| Gear indicator and shift hints | What the cluster shows | Cluster |
| Auto start-stop default | Default state at start | Engine or body (role). Tier Needs backup; not emissions by itself, but sign-off first |
| Seat belt chime and other warning sounds | Refused. It turns off a driver warning | |

### 6.3 Service resets

Each is a write to a counter, not to a setting. Tier Needs backup. Checks B I E P C S (snapshot of the counters before).

| Plain name | What it changes | Modules | Verified by | Undone by |
|---|---|---|---|---|
| Oil service reset | Resets oil interval counter | Engine, cluster | Re-read counter, show before/after | Write the old counter back, if the module accepts it. If not, say so first |
| Inspection reset | Resets inspection date or distance | Cluster, body | Re-read | Same |
| Brake fluid reset | Resets fluid-date reminder | Cluster | Re-read | Same |
| Spark plug or filter reset | Resets those reminders | Engine | Re-read | Same |
| Brake pad counter reset | Counter only. If the reset needs the brake module itself, Refused | Cluster only | Re-read | Same |
| Coolant, air filter reminders | Reminder dates | Cluster | Re-read | Same |

We state in the info text that a reset does not do the service. A reset is never offered without an "I did the service" tap, logged.

### 6.4 Battery registration

| Item | Detail |
|---|---|
| Plain name | Tell the car about a new battery |
| What it changes | Stored battery type, capacity, date and charge-history values the car uses to manage charging |
| Modules | Power or battery management (role) |
| Tier | Needs backup |
| Checks | B I E P C S. Battery label values entered by the user, checked against sane ranges. Wrong type is refused, not guessed |
| Verified by | Read back the registered values. Show the car's own reading of the battery |
| Undone by | Write back the old registered values from the snapshot. The old battery's history is kept in the snapshot file |

Also: read-only battery health from the car (state of charge, resting voltage, registered values) as its own tile.

### 6.5 Particulate filter, fuel and transmission adaptations

All Needs backup. We do not offer anything that changes how the engine meets its emissions rules. A reset after a legitimate repair is allowed. Forcing the car to ignore a failed part is not.

| Plain name | What it changes | Modules | Verified by | Undone by |
|---|---|---|---|---|
| Filter regeneration status | Read-only: soot load, last regen, distance since | Engine | Read | n/a |
| Filter new-part reset | Resets ash and soot counters after a new filter fitted | Engine | Re-read, before/after | Snapshot of old counters. If the car cannot accept the old values back, the info text says so first |
| Forced filter regeneration | Starts a regen via activation routine. Owner decision needed | Engine | Live temperature and status | Stop the routine. Aborts if the checks fail |
| Fuel trim and learned-value reset | Clears short and long-term learning | Engine | Re-read | Snapshot of the old values. Note: learning restarts |
| Injector or quantity adaptation | Writes new injector codes after replacement | Engine | Read back | Snapshot. Needs the code printed on the part, typed by the user, never guessed. Off until pack confidence is verified |
| Throttle body relearn | See 5.4 | Engine | Re-read | Snapshot |
| Transmission adaptation reset | Clears shift learning | Transmission | Re-read | Snapshot. Shift feel changes for a while |
| Transmission oil temperature wait | Read-only helper for fluid-level checks | Transmission | Read | n/a |

### 6.6 Parameters (reading and editing)

| Plain name | What it changes | Tier |
|---|---|---|
| Module info | Read part, software, hardware, serial where the module reports it | Read-only |
| Parameter list | Read every named option from a module, with plain text per value (from the pack), raw bytes beside it | Read-only |
| Edit one parameter | Change one named option to another allowed value | Reversible setting |
| Edit several at once | More than one parameter in one module, in one go | Needs backup |
| Raw byte editor | Edit bytes without names, non-blocked, pack-covered blocks only | Expert (off in v1) |
| Cross-module paired change | A parameter that must change in two modules together | Needs backup, with per-module backups and a paired-change plan |

Rules (from the failsafe spec): one change at a time per module. Unknown bytes are never written. A checksum rule must verify before and after.

### 6.7 Backups

| Plain name | What it does | Tier |
|---|---|---|
| Back up one module | Reads every block twice, hashes, saves to disk, re-reads from disk | Read-only |
| Back up the whole car | Same for every module that answers, with progress and a per-module result | Read-only |
| Verify a backup | Re-hash and compare | Read-only |
| Export a backup | With the VIN removed, if the user wants to share | Read-only |
| Restore a backup | Puts one module back to a saved state, on a bench module only in this stage | Needs backup (a fresh backup is made first) |
| Restore plan (dry run) | Shows exactly what would change, sends nothing | Read-only |

### 6.8 Compare two backups

- Pick any two backups of the same module (or two cars of the same model, VIN hidden).
- Differences listed by named option first, then raw bytes for anything unnamed.
- Colour tiles: changed, same, unknown. Info button explains unknown bytes.
- Output: a plain list the user can save, and a "make this the plan" button that turns the differences into a restore plan (dry run first).
- Compare also works with "before and after" of any change, which is what the verify step uses.

### 6.9 Logging and recording

| Plain name | What it does |
|---|---|
| Record live values | Standard and (where we have our own captured entries) maker-specific values to a file |
| Triggered recording | Starts when a value crosses a limit, keeps a short history before it |
| Compare two logs | Overlay, difference |
| Session trace | Every message sent and received, for bug reports and replay, VIN hidden by default |
| Fault history timeline | Snapshots over time, per car, showing what appeared and went |
| Export | CSV and a plain report |

### 6.10 ECU info and car info

| Plain name | What it does |
|---|---|
| Car card | VIN decoded, mileage if the car reports it, read-only, never writable |
| Module map | Every module that answered, with name, confidence, software |
| Software level | The car's integration level, if a confirmed public read exists. Otherwise "not known" |
| Vehicle order | Factory options, if a confirmed method exists. Otherwise typed-in text only |
| Voltage and temperature tiles | Live, read-only |
| Component test | Run a test on a part that supports it (for example a lamp). Tier Needs backup. Never brakes, steering, restraints |

## 7. Refused items, plainly

These are not offered. The app says one line and an info button. No "expert unlock" exists for any of them.

| Item | Why |
|---|---|
| Clearing, hiding or masking emissions faults or the check-engine lamp | Hides a fault. Clean Air Act risk. Owner rule |
| Faking or editing readiness status | Same |
| Permanent emissions codes | They are the car's own record |
| Any emissions map, engine tune, or defeat | Owner rule |
| Airbag, restraint, belt, crash-sensor coding or clearing | Safety. Owner rule |
| ABS, stability, brake or steering coding or clearing | Safety. Owner rule |
| Brake service mode, brake bleed activation | Safety |
| Immobiliser, keys, anti-theft, remote key matching | Theft risk. Owner rule |
| Mileage, odometer, service-history edits to look better | Fraud. Owner rule |
| Gateway security, bypassing authentication, unlocking protected modules without the maker's route | Legal and safety |
| Speed limiter, driver-assist behaviour changes | Safety |
| Turning off driver warnings, belt chime, lamp-out checks | Safety |
| Flash programming (module software) | Off in v1. Later at the earliest |
| Using vendor files, leaked keys, algorithms or databases | Clean room |
| Any write to a real car in this stage | Owner decision |

## 8. Screens (sketch)

Few words, tiles, info buttons. Dark, rounded rectangles, plain.

- Home: car tile (photo, name, VIN hidden), battery tile, link tile, then rows: Faults, Settings, Reset, Backup, Log.
- Faults: a tile per module with a count and a colour. Tap a module to see codes. One button "Clear..." which opens the level picker (5.1). The info button explains each level in two lines.
- Clear review: the checks as a tile row (section 4), the scope in plain words, the "why" tap, then Confirm.
- Result: per module row with a tick, a count that came back, and a card per surviving code (5.6).
- Settings: list of named options per module with the current value, the new value, an info button. Lighting is the first group.
- Review change: before and after in two tiles, the checks, the backup tile, what it will not touch, and how to undo.
- Backups: list with date, module, hash tick, compare button.
- Refused: a plain tile with one line and an info button.

Motion follows the `/animations` rules: short, eased, tiles that press, no decoration.

## 9. Data pack entry (TypeScript sketch)

This describes one coding entry in our own data pack. It extends the pack format in `pack-authoring.md` and `data-schema.md`. A pack is signed. A pack without provenance and test vectors fails lint.

```ts
type Confidence =
  | "unverified"      // idea only, not usable. Never writable
  | "community"       // reported by independent people, not tested by us
  | "captured"        // seen in our own capture, mapping understood
  | "bench-proven"    // applied, read back, restored on a bench module
  | "car-proven";     // applied and restored on a real car (not allowed in this stage)

type RiskTier = "read-only" | "reversible" | "needs-backup" | "expert" | "refused";

type Source =
  | { kind: "own-capture"; captureId: string; date: string; module: string }
  | { kind: "own-bench-test"; testId: string; date: string; bench: string }
  | { kind: "community"; description: string; url?: string; retrieved: string; licence: string }
  | { kind: "public-standard"; document: string; section: string };
  // Never allowed: vendor database, leaked data, paid tool output. Lint rejects them.

interface Provenance {
  sources: Source[];            // at least one
  author: string;
  reviewedBy: string[];         // at least one for writable entries
  licence: "Apache-2.0" | "CC0-1.0" | "CC-BY-4.0";
  derivedFromVendor: false;     // literal. Lint fails on anything else
  notes?: string;
}

interface ModuleMatch {
  role: string;                 // "light module", plain text
  address: string;              // from our own capture, hex
  family?: string;
  hardware: { equals?: string[]; range?: [string, string] };
  software: { equals?: string[]; range?: [string, string] };
  identityDids: Record<string, string>;   // identifier -> expected value
}

interface Precondition {
  kind:
    | "voltage-min" | "voltage-stable" | "charger" | "ignition-on" | "engine-off"
    | "parked" | "link-wired" | "backup-fresh" | "vin-two-modules"
    | "module-identity" | "no-open-journal" | "option-present";
  value?: number | string;
  message: string;              // plain words, shown on the tile
}

interface BitMapping {
  block: string;                // data identifier, hex
  byteOffset: number;
  bitOffset?: number;           // 0 to 7, from the low bit
  bitLength?: number;           // default 8
  endian?: "big" | "little";
  type: "uint" | "enum" | "flag" | "percent" | "seconds" | "raw";
  scale?: number;               // value = raw * scale + offset
  offset?: number;
  min?: number;
  max?: number;
}

interface ChecksumRule {
  kind: "none" | "crc16" | "crc32" | "sum8" | "xor8";
  params?: Record<string, string | number>;  // our own documented params
  covers: { block: string; from: number; to: number };
  storedAt: { block: string; offset: number; length: number };
}

interface ValueChoice {
  raw: number;
  label: string;                // plain text
  safe: boolean;                // false means not offered in the UI
}

interface TestVector {
  id: string;
  description: string;
  blockBefore: string;          // hex
  changeTo: number | string;    // raw or choice label
  blockAfter: string;           // hex expected
  checksumAfter?: string;
  expectOutcome: "ok" | "refused";
  refusedBecause?: string;
  from: "own-capture" | "own-bench-test" | "synthetic";
}

interface Verification {
  readBack: boolean;            // must be true for any write
  compareFullBlock: boolean;
  compareFaultsBefore: boolean;
  visibleCheck?: string;        // "lamp dims", plain text, for a bench activation
}

interface Undo {
  method: "restore-backup" | "write-old-value" | "none-possible";
  oneWayParts?: string[];       // learned values or counters that do not come back
  note: string;                 // shown before the change if method is not restore-backup
}

interface CodingPackEntry {
  id: string;                   // stable, lowercase, e.g. "light.drl.night-dim"
  version: number;
  plainName: string;            // what the user sees
  plainEffect: string;          // one sentence
  info: string;                 // text for the info button
  group: "lighting" | "comfort" | "service" | "adaptation" | "battery" | "parameter";
  tier: RiskTier;
  confidence: Confidence;
  provenance: Provenance;
  modules: ModuleMatch[];
  preconditions: Precondition[];
  read: {
    service: "read-by-identifier" | "other";
    identifier: string;         // hex
    repeats: number;            // at least 2 for backups
  };
  write?: {                     // absent means read-only
    service: "write-by-identifier";
    identifier: string;
    session: string;            // our own value, the minimum needed
    unlock: "none" | "own-test-key" | "refused";  // never a maker key or algorithm
    mapping: BitMapping;
    choices?: ValueChoice[];
    checksum?: ChecksumRule;
    sideEffects: string[];
    pairedChanges?: string[];   // other entry ids that must change with it
    legalNote?: string;
  };
  verification: Verification;
  undo: Undo;
  blockedCheck: {
    touchesEmissions: false;
    touchesSafetySystems: false;
    touchesImmobiliser: false;
    touchesMileage: false;
  };                            // literals. Lint fails on true
  testVectors: TestVector[];    // at least 3, including one refusal
  testedOn: Array<{
    module: string;
    hardware: string;
    software: string;
    bench: boolean;
    date: string;
    result: "restored-ok" | "failed";
  }>;
  deprecated?: { since: string; replacedBy?: string };
}

interface ClearPlanEntry {       // for fault clearing, separate from options
  id: string;
  module: ModuleMatch;
  levels: Array<1 | 2 | 3>;
  clearRequest: { service: string; groupOrScope: string };
  infoMemory?: { service: string; note: string };
  adaptationsAllowed?: string[]; // entry ids from section 5.4
  protectedCodes: string[];      // never cleared or reported as cleared
  provenance: Provenance;
  confidence: Confidence;
  testVectors: TestVector[];
}
```

Lint rules for a pack entry:

- Writable means `write` present. It needs `confidence` of bench-proven or better, at least one `reviewedBy`, one `testedOn` bench result, and at least 3 test vectors with one refusal.
- Any `touches*` flag set true, or any blocked word in the id, label, group or tags, fails lint.
- A `module` of a Refused class (section 7) fails lint, even with a harmless name.
- `unlock: "refused"` or no write block means read-only.
- Missing `provenance.sources`, or `derivedFromVendor` not false, fails lint.
- A `community` or lower entry may be shown as "not known yet" but is never writable.

## 10. Delivery and order

Order follows the owner's list: website scanning first, then coding, then other brands.

1. Read side in the desktop app: module info, parameter list, backup, compare, log, battery and ECU tiles. Read-only. No new rules needed beyond what is enforced.
2. Capture our own data for the example features on the owner's car, read-only. Fill packs at "captured".
3. Clear flow on the simulator, then the real car if the owner decides it. A clear is a write, so it needs a fresh owner decision for the real car.
4. Close the open rules (W5, W6, W8, W11, W14, W18, W20, W22, B2, B3).
5. Bench module proof: write, read back, restore, per option. Packs move to "bench-proven".
6. Owner decides on a real car write. Only then does the first Reversible setting (a lighting option) go to a real car.
7. Needs backup items, then Expert. Expert stays off in v1.

## 11. Open questions for the owner

- Should the clear flow on a real car come before the rest of coding? It writes, but it is the thing you asked for first, and it is the lowest risk of the writes.
- Do we offer forced filter regeneration at all (emissions equipment)?
- Which bench module do we use first, and which owner-car lighting module is the first capture target?
- Does the pro coder need a licence or a login, or is it simply free and Apache-2.0?
