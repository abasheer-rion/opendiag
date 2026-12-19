# OpenDiag

A free, open-source alternative to paywalled car diagnostic and coding tools.

OpenDiag aims to read faults, show live sensor data, run service resets and (later, behind strict safety checks) change coding options on BMW, Mercedes-Benz and Toyota/Lexus vehicles, using affordable OBD-II, ENET and DoIP adapters.

> **Status: Phase 0.** Read-only diagnostics work against a built-in simulator and are unit-tested over ELM327, BMW ENET (HSFZ) and DoIP. Not yet verified on a real car. Read-only coding backup, inspect and diff exist; no vehicle-writing code exists. See [docs/]().

## Try it

Needs Node 22.18+ and pnpm.

```bash
pnpm install
pnpm cli dtc                              # simulated car
pnpm cli live --count 3
pnpm cli vin --adapter elm:192.168.0.10:35000      # WiFi ELM327
pnpm cli ble-scan                                  # list nearby Bluetooth LE devices (needs the optional @stoprocent/noble)
pnpm cli vin --adapter "ble:OBDLink CX"             # OBDLink CX over BLE. UNTESTED on real hardware, see docs/research/sprint/rd12-ble-obdlink.md
pnpm cli dtc --adapter enet:169.254.1.1 --target 0x12   # BMW ENET cable
pnpm cli scan --adapter enet:169.254.1.1                     # all module addresses (--quick: 0x10-0x7f)
pnpm cli find                              # look for an ENET adapter (unverified on hardware)
pnpm cli doctor --adapter enet:auto        # check the connection and say what to fix
```

ENET in the browser (Windows PC, Mac or Linux), through the local helper:

```bash
pnpm helper               # binds 127.0.0.1:17321 only, prints a fresh pairing code
pnpm app:dev              # or open the hosted app, choose ENET, paste the pairing code
```

Browsers cannot open ENET's TCP/UDP sockets, so the helper runs on the same PC
and bridges the page to the adapter over HSFZ. It only answers the fixed
read-only calls, only for allow-listed origins, and only with the pairing code
it printed (a new one every run, never in a URL). Keep its window open while
reading; Ctrl+C stops it and frees the adapter. Self-hosting the web app on
another origin: `pnpm cli helper --origin https://your-origin.example`.
Details and threat model: [browser-enet-helper.md](browser-enet-helper.md).

Desktop app (Windows PC, Mac or Linux), real ENET access with a simulated fallback:

```bash
pnpm desktop:dev          # build and open the app
pnpm desktop:build:win    # unsigned Windows pack in packages/desktop/release/
pnpm desktop:build        # unsigned pack for this computer's platform
```

In the app, plug the ENET cable between the computer and the car (or join the ENET
adapter's WiFi), switch the ignition on, close other diagnostic apps, then press
**Find and connect**: the app sends the UDP discovery message, connects to the one
adapter that answers over HSFZ (TCP 6801), and scan, faults, live data and Doctor run
over that link, read-only. If you know the adapter's address you can type it instead.
The demo cars are labelled **SIMULATED** everywhere and never touch a car. ENET
discovery and framing follow public sources and are not yet verified on a real car.

Which car is this (the VIN is read, never written):

```bash
pnpm cli vehicle                              # reads the VIN, decodes it offline
pnpm cli vehicle --vin WBAZZZZZ0LZ000000      # no car needed (made-up VIN)
pnpm cli vehicle --online                     # opt-in: also ask NHTSA for model and engine
```

Offline it gives the maker (short list), the possible model years and the check digit. It does not give the chassis code. `--online` prints the exact web address first and sends only characters 1-8 and 10-11 of the VIN, never the serial number. Nothing is cached. NHTSA's data mostly covers cars sold in the US. Details: [docs/research/sprint/rd9-vin-decoding.md](research/sprint/rd9-vin-decoding.md).

Vehicle order (the list of options the car was built with), read-only and **method unconfirmed**:

```bash
pnpm cli order --text 'F30 #0415 $255 $258'                 # decode a text offline, no car needed
pnpm cli order --adapter sim                                # practice read with a made-up order
pnpm cli order --adapter enet:169.254.1.1 --target 0x40 --did 0xNNNN --out DIR   # saves DIR/order.json
```

No public source gives the identifier, the module for every generation or the text layout, so the real read needs `--target` and `--did` from the owner's own lawful capture. Nothing is guessed or swept, and only read requests can be sent. Unknown entries are kept as read. Codes have a name only where a public page gives one (three so far, low confidence). The chassis comes only from a chassis code written in the text, never from the type key. Output contains the VIN: keep it local. Details: [docs/research/sprint/rd11-vehicle-order.md](research/sprint/rd11-vehicle-order.md).

`scan`, `dtc` and `session` show module names from our table when using `enet` or `sim`. Add `--family E`, `F` or `G` (your car's generation) to narrow them. Without it every candidate is listed. Names come from public pages and are not verified on a car.

Fault codes, exactly as the car says them (reads only):

```bash
pnpm cli dtc                      # per fault: code, hex bytes as received, status flags, meaning with source and confidence, module
pnpm cli dtc --freeze             # freeze frame (OBD-II mode 02) or snapshot and extended data (UDS 0x19 04 / 06)
pnpm cli dtc --readiness          # readiness monitors, information only
pnpm cli dtc --explain P0301      # offline lookup, no car needed; also takes 0301 or 030100
pnpm lint:dtc                     # checks the fault text data in packages/core/data/dtc
```

BMW control-unit names, offline, from public pages and not yet checked on a car ([sources and gaps](research/sprint/rd10-bmw-modules.md)):

```bash
pnpm cli modules --family F --address 0x29
```

Fault meanings are our own words where we have them. The rest are imported from MIT-licensed projects ([notices](../THIRD_PARTY_NOTICES.md)), marked with their source and low or medium confidence. All are `reviewed: false` until a person checks them. Maker meanings (BMW, Toyota, Mercedes) show in the command line only. A code with no line of its own gets a basic description from its shape. Manufacturer-specific codes we do not know say so and show the raw code. This project does not build features that hide faults or switch off the warning lamp or any emissions check. The text linter and the policy tests reject them. Clearing stored codes stays behind the existing `clear` gates.

Read-only coding tools (these refuse to send any write, by construction):

```bash
pnpm cli probe  --adapter enet:169.254.1.1 --target 0x12          # which data identifiers answer
pnpm cli backup --adapter enet:169.254.1.1 --target 0x12 --did 0x3000:64   # hashed, double-read backup
pnpm cli inspect backup.json --pack my-pack.json                  # decode options + checksum status
pnpm cli diff before.json after.json --suggest --ignore 62,63     # change ONE setting in the car's menu between backups
```

Research capture session (reads only, plus an optional one-time clear that refuses unless every safety check passes). Steps for the owner are in [docs/research/sprint/session-runbook.md](research/sprint/session-runbook.md):

```bash
pnpm cli session --adapter enet:HOST --out ~/private/capA --idle 300 --backup
pnpm cli session --adapter enet:HOST --out ~/private/capA-clear --clear-target 0x12 --battery-volts 12.6 --yes-clear   # asks you to type CLEAR
```

`--pack demo` and `--adapter sim:ambient=2` let you try the whole flow on the simulator.

### Demo car (simulator only)

A made-up F-series style BMW for demos. Everything about it is invented: the VIN (`WBA000A05F0000001`, zeros and a serial of 1), the vehicle order text, the fault list and the coding block. Nothing came from a real car or a vendor database.

- 15 modules on real F-series addresses, names from our own module table.
- 6 faults in 4 modules (engine, stability control, steering, head unit), worded from our own fault data. One is only pending.
- A freeze frame for the engine fault, readiness monitors (some unfinished), and a coding backup you can verify.
- Live rpm, speed, coolant and voltage that move smoothly over time.

```bash
pnpm app:dev                                  # browser app, http://127.0.0.1:5173, pick "Simulator"
pnpm cli scan --adapter sim:car --family F    # same car from the command line (reads only)
pnpm cli live --adapter sim:car
```

The app shows the vehicle (VIN, maker and year decode, chassis candidate, order summary), every module with its fault count, fault detail with plain text and freeze frame, readiness, live data with chosen gauges and CSV recording, a health report to save as text or a web page (VIN hidden by default), and backups with verify and compare. It is read-only: no clear and no coding write exist in it. Code is in `packages/core/src/demo-car.ts`.

### Backups you can trust

Every `backup` is saved in a private folder (`~/.opendiag/backups`, or `--store DIR`). Folders are mode 700, files 600, nothing is ever overwritten, and every read checks the file against an index. The car's VIN is never used in a file name.

```bash
pnpm cli backups list
pnpm cli backups verify [ID]                       # checks every file; exit code 1 if anything was changed or damaged
pnpm cli backups show ID
pnpm cli backups export ID --out share.json        # safe to share: VIN replaced by a hash, serial numbers removed
pnpm cli backups restore-plan ID [--current ID2]   # DRY RUN: shows what a restore would write. Writes nothing.
```

The check codes catch damage and accidental edits. They are not a signature: someone who can write to your folder could rewrite both. Keep the folder private.

### Writing coding packs

```bash
pnpm cli diff a.json b.json --json > diff.json                  # change ONE setting between two backups
pnpm cli pack init --from-diff diff.json --ignore 62,63 --out my-pack.json
pnpm cli pack lint my-pack.json
```

`pack lint` requires a source, a confidence level, test results and a licence (CC0-1.0 or CC-BY-4.0; CC-BY-SA-4.0 only in `packs/share-alike/`). It also rejects any option about emissions or the check-engine lamp, airbags, brakes, steering, keys or immobilisers, mileage, or speed limiters, and such packs cannot be loaded anywhere. See [docs/design/pack-authoring.md](design/pack-authoring.md).

ENET and DoIP framing follow public sources and still need confirming against a real capture. Please report results (never post VINs).

## Tested with

**Not tested on a real adapter or a real car yet.** Everything runs against a simulator, fake gateways and recorded bytes. Per feature: [docs/tested.md](tested.md).

Tried OpenDiag on your car? Send the adapter, the car and what happened (never the VIN). Examples we compare ourselves against: [docs/research/examples.md](research/examples.md).

## What this is, and is not

- **Is:** an original, clean-room implementation built from public standards (SAE J1979, ISO 15765, ISO 14229, ISO 13400), public documentation and community-contributed data.
- **Is not:** a copy of ISTA, XENTRY, Techstream, BimmerLink or similar. We do not use leaked software, leaked data files or keygens, and we do not accept contributions that do.
- **Is not** affiliated with BMW, Mercedes-Benz, Toyota or Lexus. Brand names are used only to describe compatibility.

## Goals

1. Generic OBD-II: codes, freeze frame, live data, readiness. Works on any car.
2. Brand-level diagnostics: all modules, fault descriptions, service resets.
3. Read-only coding inspection and full backups.
4. Coding writes, gated by a failsafe pipeline (backup, diff, voltage check, verify, rollback).
5. Open community data packs with provenance and review.

## Safety policy

Some things are blocked by design: airbag/restraint disabling, immobilizer or key bypass, odometer changes, and hiding emissions faults inside the ECU. See [SAFETY.md](../SAFETY.md).

## Layout

| Path | Purpose |
|---|---|
| `docs/research/` | Research on protocols, hardware, incumbent tools, security, law |
| `docs/design/` | Architecture, failsafe spec, data schema, roadmap |
| `packages/site/` | Project website (React, built with Vite, hosted on Cloudflare Pages). See [docs/ops/website.md](ops/website.md) |
| `.github/workflows/` | CI |

## Contributing

See [CONTRIBUTING.md](../CONTRIBUTING.md). Licensed under [Apache-2.0](../LICENSE).
