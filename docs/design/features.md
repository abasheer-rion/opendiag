# Feature list: what a diagnostics and coding tool can have

Checked against the code at commit `9885b24` (2026-12-13). **Nothing has been tried on a real car or adapter** (`docs/tested.md`).

## How to read it

| Status | Meaning |
|---|---|
| done | The code exists where "Where" says, and runs against our simulator or fake adapters only |
| next | The current focus: read-only, website first |
| later | Wanted, but needs data, hardware, research or an owner decision |
| never | Will not be built |

"Done" says nothing about the other places. A feature done on the command line may still be missing from the website.

| Where | Meaning |
|---|---|
| Web | The web coder (`packages/site/src/coder`), real adapter path |
| Demo | The web coder's demo car. Values are made up. Not counted as done |
| Mac | Desktop app (`packages/app`, `packages/desktop`) |
| CLI | Command line (`packages/cli`) |
| Lab | Bench write tool (`packages/lab`), simulator only |

| Adapter | Meaning | Usable from |
|---|---|---|
| USB | ELM327/STN over USB, or classic Bluetooth paired as a serial port | Web (browser with Web Serial) |
| BLE | Bluetooth LE ELM327/STN, for example OBDLink CX | Web (browser with Web Bluetooth), CLI |
| Wi-Fi | ELM327 over Wi-Fi (TCP) | CLI |
| ENET | BMW Ethernet cable or Wi-Fi ENET (HSFZ) | Mac, CLI. **Not possible from a web page** |
| DoIP | ISO 13400 | CLI |
| Any | Any of the above | |

**The limit that matters most for the website.** Generic OBD-II over an ELM327/STN adapter reaches the emissions computers (engine, sometimes transmission). The website also asks the other BMW modules using extended CAN addressing; this is built and tested only against the simulator, with no capture from a real car yet. A browser cannot open an ENET connection.

## 1. Connect

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Pick and open a USB or serial adapter, trying several speeds | done | Web | USB |
| Pick and open a Bluetooth LE adapter | done | Web, CLI | BLE |
| Wi-Fi ELM327 | done | CLI | Wi-Fi |
| ENET, with adapter search | done | Mac, CLI | ENET |
| DoIP | done | CLI | DoIP |
| Step-by-step connection check | done | Mac, CLI | ENET |
| Plain failure messages: no adapter, ignition off, no VIN, unplugged, cancel | done | Web | USB, BLE |
| Stay connected between pages | built on the website, tested only against the simulator | | USB, BLE |
| Reconnect after a dropped link | done for ENET; next for Web | Mac, CLI | ENET |
| Adapter identity, link quality, battery voltage on every connect | next | | Any |
| Read every BMW module over USB or BLE (extended CAN addressing) | built on the website, tested only against the simulator; needs a capture | | USB, BLE |
| Local helper so the website can use ENET | later, owner decision | | ENET |

## 2. Identify and scan the car

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Read the VIN | done | Web, Mac, CLI | Any |
| Decode the VIN offline (maker, year) | done | Web, Mac, CLI | none |
| Online VIN lookup (NHTSA, serial number not sent) | done | CLI | none |
| Recall list by model and year | done | Web | none |
| Mileage, shown read-only, only if the car reports the standard value (mode 01 PID A6) | built on the website, tested only against the simulator | Mac, CLI live data | Any |
| Mileage from BMW modules | later. No identifier is known, so "not reported" | | |
| Find modules that answer (address scan) | done | Mac, CLI | ENET |
| Same scan on the website | built on the website, tested only against the simulator | | USB, BLE (see limit above) |
| Module names by address, with confidence shown (`packages/core/data/vehicles/bmw-modules.json`) | done | Mac, CLI | ENET |
| Module identity: part, software, hardware numbers (standard 0xF1xx) | done | CLI | ENET, DoIP |
| Vehicle order (factory options) | later. The real read method is unconfirmed (`research/sprint/rd11-vehicle-order.md`); decoding typed text is done in CLI | CLI, Mac (simulator) | ENET |
| Software level (I-level) | later, no confirmed public read | | ENET |
| One-button full scan: VIN, mileage, modules, faults, in one run with progress | built on the website, tested only against the simulator | | Any |
| Remember the car's modules and scan them first | done | Mac | ENET |
| Troubleshoot a silent module (retry, say why, keep "did not answer" apart from "no faults") | next. Partly done: silent and unreadable are already kept apart | Mac, Web counts | Any |

## 3. Faults

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Count stored and pending engine codes | done | Web | USB, BLE |
| List stored, pending, permanent engine codes (modes 03, 07, 0A) | built on the website, tested only against the simulator | CLI, Mac (permanent: simulator only) | Any |
| Faults from every module (UDS 0x19) with raw bytes and status flags | done | Mac, CLI | ENET, DoIP |
| Same on the website | built on the website, tested only against the simulator | | USB, BLE (see limit above) |
| Freeze frame (OBD mode 02) | built on the website, tested only against the simulator | Mac, CLI | Any |
| Snapshot and extended data per fault (UDS 0x19) | built on the website, tested only against the simulator. Values with unknown layout stay as raw bytes | CLI | ENET, DoIP |
| Same in Mac and Web | next | | |
| Plain meaning with its source and confidence, or "not known" | done | Mac, CLI | none |
| Look up a typed code offline | done | CLI | none |
| Readiness monitors (information only) | built on the website, tested only against the simulator | CLI, Mac simulator screen | Any |
| Faults by module view, search and filter | next | Mac has by-module | |
| Compare two scans: new, gone, still there | next | | none |
| Repair notes per code, own words, sourced | later | | none |
| Guided test plans | later, needs our own content | | |
| Hide a code in our own screen only | later (`design/fault-handling.md`) | | none |
| Clear codes | done in CLI only (`clear --yes`, `session --yes-clear`). Never on the website | CLI | Any |
| Clear or hide emissions faults or the check-engine lamp to avoid a repair | never | | |

## 4. Live data and sensors

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Ask the car which standard sensors it has | done | Mac, CLI | Any |
| Live standard sensor values (SAE J1979), unknown ones shown raw | built on the website, tested only against the simulator | Mac, CLI | Any |
| Sensors page: choose which to watch | built on the website, tested only against the simulator | Mac, Demo | Any |
| Lowest and highest seen per sensor | built on the website, tested only against the simulator | Demo (recorded log) | Any |
| Reset button for low/high (clears our record only, nothing is sent to the car) | built on the website, tested only against the simulator | | none |
| Stale-value label when a sensor stops answering | built on the website, tested only against the simulator | Mac | Any |
| Gauges | done; next for Web | Mac, Demo | Any |
| Units (km/miles, C/F, bar/psi/kPa) | done | Web | none |
| Saved sensor sets | later | | none |
| Warning limits set by the user | later | | none |
| BMW maker-specific values | later. No identifiers in the repo; they need a sourced, licensed pack or our own captures | | ENET |

## 5. Logging

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Record live values | built on the website, tested only against the simulator | Mac, CLI, Demo | Any |
| Save as CSV | done | Mac, CLI, Demo | none |
| Chart, table and saved-log list | done with made-up values; next with real | Demo, Mac | none |
| Session trace for bug reports and replay | done | CLI `session` | ENET |
| Triggered logging (start at a value) | later | | |
| Compare two logs | later | | none |

## 6. Service functions

All of these write to the car. None can be run on a real car today.

| Feature | Status | Where |
|---|---|---|
| Show service items and what is due (made-up counters) | demo only | Demo |
| Your own service log and documents | done | Web |
| Read the car's real service counters | later, no identifiers known | |
| Oil, filter, plug, inspection and brake-fluid date resets | later | Demo pretends |
| Brake pad service counter reset (counter only; if it needs the brake module, never) | later, owner decision | Demo pretends |
| Battery registration | later | |
| Transmission adaptation reset, steering angle or sensor calibration | later; anything in brake or steering modules is never | |
| Component activation tests (UDS 0x2F, 0x31) | later, not on the website | |
| Forced particulate filter regeneration | later, owner decision (emissions equipment) | |
| Electric parking brake service mode, brake bleeding | never (brakes) | |

## 7. Battery

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Type in the battery's label details; show general healthy limits | done | Web | none |
| Live voltage (standard PID 0x42, or the adapter's own reading) | next for Web | Mac and CLI live data (PID 0x42) | Any |
| Low and high voltage, engine off and running | next | | Any |
| Battery registered in the car (type, capacity, date) | later, no identifiers known | | ENET |
| Register a new battery | later (a write) | | ENET |
| Test under cranking load | later | | |

## 8. Reports, backups and records

| Feature | Status | Where | Adapter |
|---|---|---|---|
| Car report from saved details (no live readings yet) | done | Web | none |
| Health report: faults per module and readiness, VIN hidden unless asked | done; next for Web | CLI, Mac | Any |
| Full scan report with every parameter read | next | | Any |
| Documents vault, export and erase of data on this device | done | Web | none |
| Account and car registration | done | Web | none |
| Read-only coding backup, read twice and hashed | done | CLI; Mac simulator only | ENET, DoIP |
| Verify, export with VIN removed, dry-run restore plan | done | CLI | none |
| Compare two backups, name options from a pack | done | CLI; Mac simulator only | none |

## 9. Coding

Writing is not offered anywhere for a real car. Rules: `read-and-write-rules.md`.

| Feature | Status | Where |
|---|---|---|
| Browse options that owners ask for, marked not possible yet | done | Web |
| Pretend changes with review, backup and restore | demo only | Demo |
| Pack format, loader and linter with blocked topics | done | CLI |
| Guarded write engine with journal and rollback | done on the simulator only | Lab |
| Coding options for the F30 with real addresses | later. None are known or in the repo |  |
| Read current option values from the real car | later, needs a verified pack |  |
| Write on a bench module | later | |
| Write on a real car | later, needs a new owner decision | |
| Advanced coding view (every block, raw and named, diff editor) | later, after the read side | |
| Retrofit helpers | later | |

## 10. Programming (software flashing)

| Feature | Status |
|---|---|
| Flash module software, any brand | later at the earliest. Off in v1 (`failsafe-coding-spec.md` section 12) |
| Engine tuning, emissions map changes, defeats | never |

## 11. Brands

| Brand | Feature | Status |
|---|---|---|
| Any | Generic OBD-II codes, sensors, readiness | done (CLI, Mac); next (Web) |
| BMW F, G, I | Identity, module scan, faults over ENET | done (Mac, CLI), untried |
| BMW F30 | Website full scan, faults, live data | **built on the website, tested only against the simulator; the focus** |
| BMW E-series | K-line and D-CAN | later |
| Lexus and Toyota | Offline maker code meanings | done (CLI, data only) |
| Lexus and Toyota | Module scan, maker live data, hybrid battery | later (`research/toyota-lexus-techstream.md`) |
| Lexus and Toyota | Immobiliser, key registration | never |
| Lexus and Toyota | Signed reflash | later at the earliest, needs maker authorisation |
| Mercedes-Benz | Offline maker code meanings | done (CLI, data only) |
| Mercedes-Benz | Module scan and faults over DoIP or CAN | later (`research/mercedes-xentry-das.md`) |
| Mercedes-Benz | Online-authorised coding | later, only through an official route; never by bypass |

## Never

- Hiding or defeating emissions faults or the check-engine lamp.
- Anything that writes to airbag or restraint systems.
- Anything that writes to ABS, stability control, brakes or steering.
- Immobiliser, key and anti-theft functions.
- Changing mileage.
- Vendor databases, leaked keys, algorithms or software.
- Video for the driver while moving, and turning off driver warnings (as the web coder already states).

Sources: the code paths named above, `docs/tested.md`, `SAFETY.md`, `docs/research/`.
