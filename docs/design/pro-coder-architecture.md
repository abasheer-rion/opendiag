# OpenDiag Pro: the advanced coding and diagnosis app

Design for a separate downloadable product. Written 2026-12-17. This page is mostly a plan. Nothing here has been tried on a real car.

Binding rules come first and win over this page: `read-and-write-rules.md` (what is enforced today), `failsafe-coding-spec.md` (the write pipeline), `features.md` (what exists). Where this page is stricter, this page applies. Where it is looser, it is wrong.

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

| Question | Answer |
|---|---|
| Name (working) | **OpenDiag Pro** |
| Is it the website? | No. The website stays the free, read-only coder in a browser. Pro is a different product you download. |
| Why a download? | A browser cannot open an ENET cable, cannot keep a long job safe if the tab closes, and cannot store backups safely on disk. A desktop app can. |
| Who is it for? | Owners who want more than BimmerLink-style apps give: full fault control, deep clearing, coding with proof it worked. Heavy, but explained in plain words. |
| How it feels | Dark, plain, Tailscale-like. Rounded rectangles, widget tiles, few words, an info button for every explanation. Motion follows the `/animations` rules. |
| Licence | Apache-2.0, like the rest. Clean-room: no ISTA, E-Sys, BimmerCode or BimmerLink data or text, ever. |
| Stage today | A simulator slice plus an opt-in Real car mode for ENET cars is built (see Status). No real car has been tried. |

### How it differs from what we already have

| Product | What it does | Writes? |
|---|---|---|
| Web coder (`site/src/coder`) | Scan, faults, live data, logs in a browser. USB and Bluetooth only | Never |
| Mac app (`app`, `desktop`) | Same read-only screens over ENET. Fixed list of 12 read calls | Never (`desktop/src/contract.ts`) |
| CLI (`cli`) | Reads, backups, one clear command | Clear only, by name |
| Lab (`lab`) | Guarded write engine with journal and rollback | Simulator only |
| **Pro (this page)** | One app that uses all of the above as parts, with a real job engine and a backup vault | Staged: simulator, then bench, then car (section 9) |

Pro does not replace the Mac app on day one. The Mac app is the read-only shell. Pro grows from it and may absorb it later (section 14, step 2).

## 2. What the owner asked for, and our answer

| Wish | Answer | Notes |
|---|---|---|
| Remove any fault code | **Yes for most modules, with a saved copy first.** Every clear shows what is stored, saves it, clears, reads again, and says what came back. | Emissions: clearing after a repair is allowed. Hiding, masking, or switching off a check is never offered. Airbag, ABS, steering, immobiliser modules: read only in stage 1. Owner to decide later (section 11) |
| Change DRL dimming at night | **Yes, as a coding option** once a verified entry exists for the car. | Lighting is the middle risk tier (AMBER). Needs charger, per-module opt-in, two-step confirm. Local lighting law is the owner's job and the app says so |
| Better clearing than BimmerLink ("hard clear") | **Yes. See section 6.** | Fault memory, history counters, pending, freeze frames, and per-module adaptation reset where known. Always with before and after |
| Anything advanced on the car | **Only what passes the pipeline** and has a verified entry. | No entry, no write. The app says "not known yet" |
| Easy to understand but heavy | Plain tile screens on top, full raw detail one tap down | "Advanced view" is the same data, not a different tool |

## 3. Architecture

### 3.1 The pieces

```
 Window (React, sandboxed, no car access)
        |  fixed list of typed calls (IPC contract)
 Main process (job engine, vault, policy, audit log)
        |  in-process calls, no network from the window
 Core (ECU, transport, UDS, BMW layer)   Lab engine (write pipeline)
        |
 Adapter layer: ENET | USB K+DCAN | Bluetooth | Wi-Fi | Simulator
        |
 Car (or simulated car)
```

### 3.2 Process split

| Process | Job | Can touch car? | Network? |
|---|---|---|---|
| Window (renderer) | Draws screens, collects clicks | No | None (strict CSP like `desktop/src/security.ts`) |
| Main | Owns the adapter, runs jobs, keeps the vault and log, applies policy | Yes, only through the job engine | Only for update check and optional pack download, both signed, both off by default for jobs |
| Worker (per job) | Runs one job on its own thread so a stuck car cannot freeze the window | Yes, through main's link | None |

Rules carried over from the Mac app: window loads only our own scheme, sandbox on, context isolation on, no node in the window, every argument checked in main before anything touches an adapter.

**What changes.** The Mac app has no write call by design, and a test bans write words in channel names. Pro needs write calls, so Pro gets its own contract, not a loosened copy of the old one:

- Read calls: same shape as today.
- Job calls: `job.plan`, `job.confirm`, `job.cancel`, `job.status`. There is no "send raw bytes" call and no "write" call. The window can only ask for a **named job** from the catalogue. Main turns a job into bytes.
- Every job call carries a job id that main created. A forged id is refused.
- A test lists every channel and fails if a new one is not on the reviewed list.

### 3.3 Layers in core

Reuse what exists. New work in bold.

| Layer | Exists in `core/src` | New for Pro |
|---|---|---|
| Transport (send a frame, get a reply, `readOnly` wrapper) | `transport.ts`, `link.ts` (ENET with reconnect), `elm327.ts`, `ble.ts`, `tcp.ts` | **K+DCAN serial transport** (section 4) |
| Frames | `hsfz.ts`, `doip.ts`, `isotp.ts` | none |
| UDS | `uds.ts` | **session control, tester present loop, routine control, security access hooks** (used only by lab-level code) |
| OBD | `obd.ts`, `sensors.ts`, `readiness.ts`, `freeze.ts` | none |
| BMW layer | `module-names.ts`, `vehicle-order.ts`, `data/vehicles/bmw-modules.json` | **module tree builder, identity reader for every ECU, address-to-name with confidence** |
| Faults | `dtc.ts`, `dtc-detail.ts`, `dtc-text.ts`, `scan.ts` | **fault snapshot store, before and after compare** |
| Backup | `backup.ts`, `backup-export.ts`, `diff.ts` | **disk vault (section 5.3)** |
| Coding data | `pack.ts`, `pack-load.ts`, `pack-lint.ts`, `pack-policy.ts` | **data packs with tested-version lists (section 7)** |
| Simulator | `sim.ts`, `sim-net.ts`, `car-state.ts`, `demo-car.ts` | **richer simulated car, with fault injection and failure injection (section 8)** |
| Writes | `lab/src/engine.ts`, `plan.ts`, `policy.ts`, `journal.ts`, `write-transport.ts` | **promoted to a shared package the app can load, still behind the gates (section 5)** |

The isolation test in `lab/test/isolation.test.ts` says no app or default command may load the lab. Pro is the first product allowed to, so that test is rewritten to say: *only Pro's main process may load the write engine, and only through the job engine.* The website, Mac app and CLI stay banned.

### 3.4 Job and transaction engine

Everything that talks to the car for more than one request is a **job**. Jobs make the app safe, resumable and honest.

| Property | Meaning |
|---|---|
| Named | A job comes from a fixed catalogue: `scan`, `read-faults`, `clear-faults`, `deep-clear`, `read-coding`, `backup`, `code-option`, `restore`, `live-log`. No free text |
| Planned first | `plan` is always read-only. It returns what will happen, the risk, and what is needed |
| One at a time per car | A lease file per car in the vault folder (`core/src/pro/lock.ts`). See "Car lock" below. A second window is refused in plain words |
| Journalled | Every step is written and flushed to disk before it is sent (rule W15). Hash-chained records |
| Resumable | After a crash, the next start shows "unfinished job" and blocks every new write until recovery has run (rule W16), across all journal files, not one |
| Cancellable | Cancel works until the first write. After that, cancel means "roll back". The window has a Cancel job button; see "Cancel and stopped put-backs" below |
| Timed | Every step has a deadline. A silent car ends the job, it does not hang |
| Recorded | Result, bytes, hashes and times go into the history screen and an export file |

States follow `failsafe-coding-spec.md` section 5: PLAN, IDENTIFY, BACKUP, DIFF, CONSENT, PREFLIGHT, DRYRUN, JOURNAL_OPEN, SESSION, APPLY, VERIFY, ROLLBACK, RECOVERY. Read-only jobs only use the first few.

## 4. Adapter layer

One interface, many adapters, ranked by how much we trust them for writing.

| Adapter | Cars | Link | Use in Pro | Writes allowed? |
|---|---|---|---|---|
| ENET cable (Ethernet to OBD) | F, G, I series | HSFZ over TCP (`link.ts`) | **Main path.** Fast, stable, needs no battery trick | Yes, when stage allows |
| Wi-Fi ENET | F, G, I | Same, over Wi-Fi | Read, and bench only | Bench only (Wi-Fi drops) |
| USB K+DCAN cable | E-series, early F | Serial, BMW framing | **Later.** Needs a new transport | Bench only at first |
| Bluetooth LE ELM327/STN | Any | `ble.ts` | Read and live data | **Never** |
| Classic Bluetooth / ELM327 Wi-Fi | Any | `elm327.ts`, `tcp.ts` | Read and live data | **Never** |
| DoIP | Newer G, I | `doip.ts` | Read first, later write | Later |
| Simulator | Any | `sim-net.ts` | Development, tests, demos | Yes (it is fake) |

Rules for writing, enforced in one place (the adapter gate, built like `site/src/coder/car/gate.ts` but for Pro):

- An adapter has a **write grade**: `none`, `bench`, `car`. Cheap and wireless adapters are `none`. A write is refused if the grade is too low for the stage.
- Each adapter reports identity, link quality and battery voltage on connect. No voltage reading means no write (rule W7).
- The adapter layer never retries a write on its own. Reads may retry, writes never.
- One Pro job holds the adapter. Tester present is sent by the job engine, not by the screen.

## 5. The write pipeline

This is the heart of the product. It is `failsafe-coding-spec.md` in plain steps. A job that writes cannot skip a step. The steps are code, not a checklist for a person.

### 5.1 The nine steps

| # | Step | What happens | What stops it |
|---|---|---|---|
| 1 | **Read** | Identify the car (VIN, confirmed from a second module) and the module (part, software, hardware). Read the current values | VIN mismatch, module did not answer, unknown software version (no tested entry) |
| 2 | **Backup** | Read every block that will be touched, twice, same bytes. Save to the vault on disk, then read it back from disk | Two reads differ, disk full, hash mismatch |
| 3 | **Verify backup** | Hash it, re-open the saved file, compare. Also make a plain export file a person can restore from without this app | Any difference |
| 4 | **Dry run** | Build the exact new bytes, fix the checksum, show them. Run the whole job against the simulator and a copy of the backup first. On the car, do everything except the final write | Checksum rule fails, change touches more than one option, option on the blocked list |
| 5 | **Confirm** | Plain-language screen: what will change, what could go wrong, what we will do if it does. Risk colour. Charger and ignition checks. Higher risk needs two taps and a typed word | User cancels |
| 6 | **Write** | Journal first, then one write per block, nothing else between | Voltage drops, link lost, any error reply |
| 7 | **Read back** | Read every written block again. Compare with what we meant to write. After a module reset, read again and compare faults before and after | Any difference, new faults |
| 8 | **Verify** | The whole backed-up state compared: only the chosen option changed | Anything else changed |
| 9 | **Rollback** | On any failure in 6 to 8: put the backup back, verify it, tell the user plainly. If restore fails, the job stays open and says so | n/a (this is the safety net) |

### 5.2 Before any write: the gates

All of these must be code that refuses, with tests. Items marked "open" are not enforced today (`read-and-write-rules.md`) and **block every real-car write until they are**.

| Gate | Rule | Today |
|---|---|---|
| Car identity | VIN matches the chosen car, confirmed from a second module | Open (W5) |
| Tested version | Software and hardware versions are in the pack's tested list | Open (W6) |
| Battery | At least 12.5 V and steady, charger for higher risk, ignition on, engine off, car stopped | Part (W7), rest open (W8) |
| Backup on disk | Saved and re-read before the first write | Open (W11) |
| One change | One option, one module, one job | Open (W14) |
| After-reset check | Verify again after reset, compare faults | Open (W18) |
| Restore proven | Restore path tested on this module family on a bench | Open (W20) |
| Restore file | A failed write leaves a file a person can restore from | Open (W22) |
| Safety modules | Module addresses flagged safety-critical are refused whatever the option is called | Open (B2) |
| Restore obeys the block list | Restore and recovery also refuse blocked areas | Open (B3) |

### 5.3 Backup vault

| Item | Design |
|---|---|
| Where | One folder per car under the user's app data, mode 700. Never in a shared or synced folder by default |
| What | Raw blocks, hash, read time, module identity, software and hardware versions, adapter identity, battery voltage |
| Format | Plain JSON plus hex, hash-chained, so a person can read and restore it by hand |
| Never stored | Passwords, tokens, vendor keys. VIN stored locally, removed or hashed in anything exported (like `backup-export.ts`) |
| Retention | Never deleted by the app. "Move to trash" only, with a plain warning that this is the way back |
| Check | On open, every file is re-hashed. A bad file is shown, not hidden |
| Restore | Always available from the Backups screen, runs the same pipeline backwards (identity, dry run, confirm, write, read back) |

### 5.4 Risk levels

From `failsafe-coding-spec.md` section 4, in plain words.

| Level | Colour (soft tile) | Examples | Needs |
|---|---|---|---|
| Green | Calm green | Welcome light colour, mirror fold on lock | Base pipeline |
| Amber | Warm amber | Daytime running light mode and dimming, display options | Charger, per-module switch on, two-step confirm, pair-change shown |
| Red | Soft red | Body or gateway behaviour | Off in stage 1 and 2. Typed phrase, second backup, ENET only, when ever enabled |
| Refused | Grey, locked | Section 10 | Never |

DRL dimming sits in **Amber**: it changes lamp behaviour other road users see. The info button says so and says local law may limit it.

## 6. Clearing faults: normal and "hard"

BimmerLink-style apps clear the fault list. Pro does more, always with proof.

| Mode | What it does | When to use | Limits |
|---|---|---|---|
| **Clear one fault** | Removes one stored fault in one module | You fixed one thing | Same as below |
| **Clear module** | Clears the stored faults of one module | After a repair | Saved copy first |
| **Clear all** | Goes through every module that answered, one at a time | After a battery or a big repair | Each module reported separately: cleared, still there, did not answer |
| **Hard clear** | Clear plus: reset the history counters, pending state and freeze frames that the module allows, then read until the module is quiet for a set time | Faults keep coming back "ghost" | Only steps the car itself offers. Never changes a stored emissions state in a way meant to avoid a check |
| **Adaptation reset** | Resets learned values for modules where a verified entry exists (for example battery registration or a throttle or gearbox learn) | After a part swap | Pack entry needed, backed up first, Amber or higher |

### Every clear works the same way

1. Read all faults, with raw bytes and status flags. Save them as a **fault snapshot** (stored in history).
2. Show the user what will be cleared, in plain words, with module name and confidence.
3. Clear. Wait. Read again.
4. Show a three-way result per module: **cleared / came back / did not answer**. "Did not answer" is never shown as clean (rule R5).
5. Offer "compare with before" and export the snapshot.

### What clearing will not do

- It will not hide or mask emissions faults, will not switch off a check, will not touch the check-engine lamp logic. Clearing after a real repair is fine and the screen says the car will re-test and the codes return if the cause remains.
- It will not clear permanent emissions codes (the car clears these itself, mode 0A) and says so.
- It will not claim readiness is "ready" after a clear. Readiness shows as not ready until the car finishes its own tests.
- Airbag, brake and stability, steering and immobiliser modules: **read only in stages 1 to 3**. See open question 1.
- It will not run on a wireless adapter without a plain warning, and never hides a failed clear.

This follows `fault-handling.md`: hiding a code in Pro's own screens is allowed with limits, but stopping the car from recording or showing it is refused.

## 7. Coding data: packs with proof

No vendor database is used. Coding knowledge comes from our own captures and from open, community-checked data, in the existing pack format (`pack-authoring.md`, `data-schema.md`).

### 7.1 What a pack entry carries

| Field | Meaning |
|---|---|
| id, label, category | What it is, in our own words |
| module, block, field | Where it lives: module address, data identifier, byte, bit, length |
| values | Each allowed value with a plain label |
| default | The factory value we saw |
| checksum | The rule that must verify before and after |
| risk tier | Green, Amber, Red |
| **tested_on** | List of dated pass or fail results: chassis, module, software version, hardware version, who |
| **provenance** | Where it came from: `owner_capture`, `community_report`, `public_standard`, `vendor_public_doc`, `maintainer_lab` |
| **confidence** | Low, medium, high. High needs two different people with passing tests |
| license | CC0-1.0 or CC-BY-4.0 |

### 7.2 Confidence decides what you can do

| Confidence | What Pro allows |
|---|---|
| None / no entry | Read raw only. "Not known yet" |
| Low | Read and show named value. **No write** |
| Medium | Bench module only |
| High, and tested on your exact software and hardware version | Write allowed, if the stage allows |

This closes today's gap (rule W6): without a matching tested-version list, no write, whatever the confidence.

### 7.3 Format and handling

- **Data pack** = a folder of JSON files plus a manifest with version, licence, signature and a list of included modules. Loaded read-only. No code inside a pack, ever.
- The linter (`core/src/pack-lint.ts`) runs at build time **and** at load time. A pack that fails lint is refused by the app, not just by CI.
- Blocked topics are checked by id, label, category and **module address** (closing rule B2). Share-alike data lives in its own namespace.
- Packs are signed by us. The app shows pack name, version, who signed, and when. An unsigned pack can be loaded only in "developer" mode on the simulator.
- A user can write their own pack for their own car and use it **on the simulator and for reads**. Writing with a personal, unreviewed pack on a real car is refused.
- **Capture helper (later):** the app guides the "change one setting, back up twice, diff" method so owners can contribute entries, with the VIN stripped before sharing.

### 7.4 Where the first entries come from

| Source | Use | Trust |
|---|---|---|
| Owner's own F30, one setting at a time, diffed | First entries | Medium until a second car agrees |
| Community reports with captures and a pull request | More entries | Low until verified by a second person |
| Public standards (ISO 14229, J1979) | Generic services | High |
| Anything from ISTA, E-Sys, BimmerCode, BimmerLink, leaked files | **Never** | n/a |

## 8. Simulator for development

Everything is built and proven against a fake car first.

| Need | Design |
|---|---|
| A car that behaves | `sim.ts` and `car-state.ts` grown into a full F30-like model: module tree, identities, fault memory, coding blocks with checksums |
| Failure injection | Drop the link mid-write, return wrong bytes, return "busy" forever, sag the voltage, return a bad checksum, return success but change nothing |
| Repeatable | Every failure scenario is a test. A scenario that finds a bug stays in the suite |
| Fake bench module | A second simulator profile that behaves like a lone module on a bench supply, to rehearse stage 2 |
| Demo mode | The shipped app has a "Demo car" so anyone can try every screen with no hardware |
| Capture replay | Real captures (stripped of VIN) can be replayed to test our reads. Needed before any trust in the BMW layer |

The test matrix in `failsafe-coding-spec.md` section 11 is the minimum. Pro adds: crash at every journal step, power cut during rollback, two apps on one adapter, and a pack with a lying checksum.

## 9. Stages: simulator, bench, car

Each stage ends with named tests and a fresh owner decision. Nothing skips ahead.

| Stage | What is allowed | Exit test | Owner decision |
|---|---|---|---|
| **0. Read only** | All read screens on the real car over ENET. No writes of any kind, no clear | Reads match a second tool on the owner's F30. No crashes in a 1-hour session | Move on |
| **1. Simulator writes** | Full pipeline against the simulator. Fault clear against the simulator | Whole failure matrix passes. Every open gate in 5.2 is code with tests | Move on |
| **2. Bench module** | Writes on a spare module on a bench supply, with a verified backup. Coding options marked Green only | Write, read back, restore, repeated on the same module 10 times with no data loss. Restore proven per module family (W20) | Move on |
| **3. Car: clear faults** | Clear and hard clear on the owner's own F30, non-safety modules only | Before and after snapshots match what the car reports. No new faults from clearing | Move on |
| **4. Car: Green and Amber coding** | Coding on the owner's F30 with high-confidence entries for its exact versions. DRL dimming lives here | Full pipeline on car, charger connected, backup restored once on purpose to prove it | Per option |
| **5. Wider cars** | Other people's cars, other chassis | Entries with two independent passing tests | Per chassis |
| **Later** | Programming (flashing), Red options | Separate design and separate owner decision. Off in v1 | Separate |

Where the owner's own car sits: the 2017 F30 is the first real test car, and stage 0 starts there. No writes touch it before stage 2 is done.

## 10. Refused and out of scope

### 10.1 Refused in code (never, whatever the user says)

| Refused | Why |
|---|---|
| Hiding, masking or defeating emissions faults, the check-engine lamp, readiness, DPF, catalyst, EGR, EVAP, O2 | Law and owner rule. Clean Air Act and the like |
| Writing to airbag or restraint modules | Safety |
| Writing to ABS, stability, brakes, steering | Safety |
| Immobiliser, keys, transponders, key learning, car access system | Anti-theft, owner rule |
| Mileage and odometer changes | Fraud |
| Speed limiter removal, driver-assist and radar changes | Safety |
| Gateway security, secure-gateway bypass | Security |
| Seed-key algorithms or maker keys in the repo | Clean room |
| Engine tuning and maps | Emissions and warranty law |
| Programming (flashing) in v1 | Needs bench power, no-abort handling, signed images |

### 10.2 Out of scope for Pro

- Repair manuals, wiring diagrams and guided repair steps (our own short fault notes only, in our own words).
- OEM online authorisation (Mercedes-style, Toyota signed calibrations). No bypass, a plain message and stop.
- Anything that copies a competitor's screens, data, wording or branding.
- Video for the driver while moving, and turning off driver warnings.
- Cloud accounts for the app to work. Pro works offline; online parts are optional.

## 11. Open questions for the owner

1. **Clearing airbag, ABS and steering fault memory.** Reading is always fine. Clearing is not changing coding, but a cleared safety fault can hide a real problem. Pro refuses in stages 1 to 3. Allow later with a stronger warning, or never?
2. **Clear after repair for emissions faults.** Pro allows it with the plain warning. Confirm this line is where you want it.
3. **Pro name.** "OpenDiag Pro" is a placeholder.
4. **Pricing.** Free and open-source, or a paid build with the same code? Affects signing and update costs.
5. **Local-helper path for the website.** Do we ever let the web coder use Pro as a helper for ENET reads? Not designed here.

## 12. Screen map

All screens: dark, widget tiles, rounded rectangles, few words, an info (i) button on each tile that opens a short plain explanation. Every screen has the same top bar: car name, adapter state, battery voltage.

| Screen | What it shows | Tiles on the home grid |
|---|---|---|
| **Vehicle** | Car name, VIN (hidden by default), factory options when readable, adapter, voltage, link quality | Vehicle |
| **ECU tree** | Every module that answered, grouped (engine, body, comfort, lights...). Each shows name, address, confidence in the name, software and hardware. "Did not answer" is its own state | Modules |
| **Faults** | All faults, by module or all together, plain meaning with source and confidence, raw bytes one tap down. Buttons: Clear, Hard clear, Compare, Export | Faults |
| **Live** | Standard sensors now, BMW values when a pack knows them. Record and chart | Live |
| **Coding** | Browse options by area (lights, comfort, display). Each option shows the current value, risk colour, confidence and "tested on your software? yes or no". Select, then Review. Advanced view: every block raw and named, diff editor | Coding |
| **Programming** (later) | Greyed placeholder only. Off in v1 | Not shown |
| **Backups** | Vault list per module, hash status, Restore, Export, Compare two backups | Backups |
| **Jobs and history** | Every job ever run: plan, result, journal, fault snapshots, export | History |
| **Settings** | Adapter, units, packs (name, version, signer), developer mode (simulator only), export logs | (gear) |

### The coding review screen

The one screen that must be perfect. Layout, top to bottom:

1. What you are changing, in one sentence ("Daytime lights: dim at night").
2. A before and after tile, with plain values.
3. Risk tile in the risk colour, and an info button.
4. A short checklist that fills itself: car matches, backup saved, backup verified, battery good, charger connected, ignition on.
5. "What happens if it goes wrong": one line, "We put your backup back".
6. The big button: Write. It is disabled until every check is green. Amber: tap, then tap again after a pause. Red: typed phrase (not offered in v1).
7. During the job: a progress tile with the nine steps. No other screen can start a job while this runs.

### First-run

A short screen set: what Pro is, what it will never do (the refused list in plain words), pick adapter, try Demo car. A "read-only mode" toggle is on until the user turns writing on per car, per session, not forever.

## 13. Distribution, signing and updates

| Item | Plan |
|---|---|
| Platforms | macOS first (Electron shell, existing `desktop` build scripts). Windows next (most K+DCAN users). Linux later |
| Download | From the OpenDiag site, with a plain page: what it is, what it will not do, checksums. Never bundled with a pack that has not been signed |
| Signing | macOS: Developer ID signing and notarisation. Windows: code-signing certificate. Cost and identity need an owner decision (open question 4) |
| Reproducible build | Build from tagged source in CI. Publish SHA-256 and a software bill of materials next to each download. `THIRD_PARTY_NOTICES.md` updated per release |
| Updates | App checks a signed manifest (version, hash, release notes) only when the user allows. **Never auto-updates while a job is running or unfinished.** Downgrade is refused. A release that changes write rules says so in plain words |
| Pack updates | Separate from app updates. Signed, versioned, with a changelog. Rollback to the previous pack is one click. The Backups and Jobs screens record which pack version each job used |
| Telemetry | None by default. Optional crash report with the VIN and any bytes stripped, off until the user turns it on |
| Hosting | Static files behind Cloudflare Pages or Releases, per `DEVBOX_SECURITY.md`: each public service on its own subdomain, a log, and a cap |
| Support | Export bundle (job journal, versions, stripped capture) is the one thing a user attaches to a bug report |

### Security of the app itself

- Same sandbox rules as today. CSP denies all network from the window.
- The job engine accepts only catalogue jobs. A test fails if a new job or a new IPC channel appears without a reviewed entry.
- No secrets in the repo, no maker keys, no access tokens. Rule W21 stays: one unlock attempt, no retry, wait out a lockout. Unlock providers are interfaces; none ship (spec section 12).
- Every job log is hash-chained and exportable. Turning the log off is not possible.

## 14. Build order

| Step | Work | Needs |
|---|---|---|
| 1 | This page reviewed by the owner. Answer section 11 | Owner |
| 2 | Pro shell: copy the Mac app's window and security, add the new contract and job engine skeleton with read jobs only | Existing `desktop` |
| 3 | Fault snapshots, clear and hard clear against the simulator, with the three-way result | `sim.ts` upgrades |
| 4 | Vault on disk (closes W11, W22) and compare screens | `backup.ts` |
| 5 | Close the open gates in 5.2 one by one, each with failure-injection tests | `lab` promoted |
| 6 | Pack format v2 with tested-version lists (closes W6) and module-address blocklist (closes B2, B3) | `pack-lint.ts`, `bmw-modules.json` |
| 7 | Stage 0 on the owner's F30: reads only, compared with a second tool | A cable and car |
| 8 | Bench rig and stage 2 | A spare module, a bench supply |
| 9 | Stages 3 and 4 | Owner decisions |
| 10 | Signed Mac build, download page, update manifest | Signing identity |

Order of work stays as the owner set it: website scanning first, then coding (this product), then other brands.

## 15. Sources

`docs/design/read-and-write-rules.md`, `features.md`, `failsafe-coding-spec.md`, `fault-handling.md`, `pack-authoring.md`, `data-schema.md`, `product-matrix.md`, `roadmap.md`; code in `desktop/src/contract.ts`, `desktop/src/security.ts`, `lab/src/policy.ts`, `lab/src/engine.ts`, `core/src/link.ts`, `core/src/transport.ts`, `core/src/pack.ts`.

## Car lock

Two Pro windows on one car must not both change it, or one window's rollback can undo the other's finished write.

- **Where.** `lock-<VIN>.lease` in the vault folder, so it works across processes and across Pro windows on one computer. It is named by the car's number, so the same car through a second adapter finds the same file. The vault ignores it.
- **What it holds.** A random session id, the process id, the start time, the adapter and an end time. Created whole and exclusive (written private, then linked into place), mode 600.
- **Held for.** Every job that writes: coding apply, undo, clear, and recovery (only when there is something unfinished). Taken before the job, refreshed by a timer while it runs (30 s lease, refreshed every 10 s), checked again before every step, released on every way out: done, failed, rolled back, recovery, window close and app quit.
- **Read-only jobs** do not take it. The status line carries a plain state (`free`, `mine`, `other`, `waiting`), and the window shows "Another Pro window is changing this car" and disables the write buttons.
- **Taking over.** Only when the holder's process is gone AND the end time has passed. A live process is never pushed out, however old the lease or odd the clock. A lease dated in the future (clock moved back) is not believed and not taken. A damaged or half-written file is waited out for one lease length, then moved aside (kept as `.damaged-<time>`), never read as free. A short guard file lets only one of two racing windows take over. A takeover is written to the job log.
- **Compare and restore.** A put-back (the engine's own rollback, the undo step, and crash recovery) first checks the lock is still held, then that the module still holds a value this write left: the value before, the value meant, what was read back, or a half-written mix of the two. Anything else means another tool or window changed it. Nothing is written, the job ends "needs attention" with a plain sentence, and the unfinished write stays open.
- **Not covered.** Another tool (not OpenDiag) writing at the same time cannot be locked out, only noticed at a put-back. The lab command line takes no lock. An unfinished write whose module value now belongs to someone else stays open and blocks further writes until the owner checks the car by hand and closes it with the Close stopped put-back button (`leaveStopped`, channel `pro:leave-stopped`; see "Cancel and stopped put-backs" below). That closes only writes whose put-back was stopped, takes the lock, and sends nothing. A lease from before the computer last restarted counts as dead, so a reused process number cannot hold a car for good. Nothing here has run on a real car.

## Cancel and stopped put-backs

The window's Cancel button, the way out of a stopped put-back, and the compare on Undo. Simulator only so far. Nothing here has run on a real car.

**What the window can see.** `status.job` is null, or `{ kind, phase, cancelling, canCancel, cancelWarning }`. `phase` is `checking` (nothing sent), `writing`, `written` or `putting-back`. It is fed by the job's own journal lines (`step_start` of a write step, `step_ok`, `undo_start`) and by the write journal (`rollback_start` with no end yet), so it follows what the runner really does. The window asks every 400 ms while its own call is pending.

**Cancel (`pro:cancel`).** Takes no arguments. Replies `{ ok, stopping, message }`. It is a safety action, so the server never makes it harder: it needs no confirm.
- Nothing running: `stopping` false, "Nothing is running."
- `checking`: accepted. The job stops at its next step and nothing was sent.
- `writing` or `written`: accepted. The write step in flight finishes, then the saved copy is put back and checked. A clear cannot be put back: the modules left are skipped, the ones done stay cleared.
- `putting-back`: refused with a reason. A put-back is never stopped half way, because that leaves the module between two values. The same goes for Undo once its write has started (`finishOnceWriting`) and for recovery.
- Cancel is honoured only between steps (and between modules in a clear). Pressing it at the very end of a job that then finishes is reported as `cancelIgnored`, not as stopped.

**What the result says.** `JobReport.cancelled` and `JobReport.reason` are set from how the job ended: "Stopped by you. Nothing was written to the car." (aborted), "...after the change was written. The saved copy was put back and checked." (rolled back), "...the saved copy did not go back..." (needs attention), or "What was already sent (...) stays on the car and cannot be put back by this job." (clear). A write step that stopped before sending anything (`NothingSent`) counts as nothing changed.

**When the window asks first.** Cancel is one click while `cancelWarning` is empty, which is while the phase is `checking`. Once a write is in flight or done, the window asks ("Stop and put the copy back" or "Stop clearing" against "Keep going"), because stopping then undoes the owner's change or leaves a clear half done. The safe answer has focus, and Escape means keep going. The window looks again right before deciding, so a job that reached its write a moment ago is still asked about. The dialog cannot be closed by Escape or a click outside while a job runs.

**Stopped put-back.** When the engine's own put-back stops on purpose (lock lost, or the module holds a value this window did not write), the write stays open in the write journal with `rollback_stopped` and blocks every later write. `status.stoppedWrites` lists them. The Coding page shows a panel with the module and the engine's reason, and a Close stopped put-back button. It opens a confirm that says what closing means (nothing is sent, the module may hold a value this app did not write, check the car first) and asks for a tick on that sentence. The channel needs both `confirm: true` and `understood: true`. Closing:
- sends nothing, takes the car's lock, and only closes writes whose saved copy belongs to this car (a write for another car, found by its saved copy, is left; one whose saved copy cannot be found is closed, since nothing says it is another car's);
- ends the write as `ABANDONED` with `confirmed: true` and the session id, and adds a `closed_by_owner` line to the job log;
- on a real car, switches Real car mode off and drops the F-series answer, so the next write needs the owner's switch, the F-series tick, the body module answer and all three checklists again; a review made before it is refused until then;
- refuses on a real car that is not connected, and while a job runs.

**Undo compares first.** Undo of any saved copy first reads the module and compares with what that copy's own change last left. Each change record now stores `wroteHex`, the block read back right after the write; an undo record counts as leaving the saved copy. The compare runs as a visible step after the pre-flight list and again right before the write, under the lock. It refuses, with nothing sent, when the module holds something else (another change, another tool), when it already holds the saved copy, or when no change used that copy. Records from before this change have no `wroteHex`; the intended value is worked out again from the recorded value, and if that fails the undo is refused rather than guessed. A half-written block is not accepted here: that is recovery's job.
