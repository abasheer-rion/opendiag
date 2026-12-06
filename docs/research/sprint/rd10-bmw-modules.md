# RD-10: BMW and MINI chassis and control-unit tables

Written 2026-12-05. Research only: nothing was sent to a car. Data: `packages/core/data/vehicles/`. Lookup: `opendiag modules [--family E|F|G] [--address 0x12]`.

## What is in the tables

| Table | Rows | Single-source | Note |
|---|---|---|---|
| `bmw-chassis.json` | 124 (20 MINI) | 43 | years, model names, engine families where sourced, publicly reported Ethernet transport |
| `bmw-modules.json` | 50 | 33 | E 10 rows; the rest F and G. 33 rows are low confidence |

No row has been checked on a car by this project. All function text is our own wording.

## Rules applied

- **Years** are the widest span any source gives, so a borderline car still lists every candidate. Disagreement is noted on the row.
- **No share-alike data** in the main files. Wikipedia and wikis were not used for any row.
- **No row rests on a GPL source alone.** The GPL community list is cited only where an MIT or public source says the same thing.
- **Module family** is set only for BMW E, F and G cars. MINI, U, I and F74 get none, so a lookup cannot borrow BMW names for them.
- **Transport** is `unknown` unless a page reports it. Every reported value is low confidence.
- **Safety class:** `safety-critical` (airbag, brakes and stability, steering, parking brake, car access and immobiliser, driver-assist camera, high-voltage battery, light module on E), `caution`, `standard`. The class describes risk, it never permits anything.

## Sources read

| Source | Licence or terms | Used for |
|---|---|---|
| https://github.com/Unblonded/bmwGxx (README, LICENSE, `GDiag/Bmw/EcuCatalog.cs`) | MIT | 25 F/G addresses; HSFZ/DoIP remarks. Tested on one 2025 G20 |
| https://github.com/tooming/garagediag (README, LICENSE) | MIT | 10 E addresses seen on one 2005 car over K-line |
| https://github.com/packetpilot/bmw-f (README, licence) | GPL-3.0 | agreement check for F rows only |
| https://github.com/jokinawa/bmw-f | GPL-3.0, fork of the above | not independent, not cited |
| https://thesecretingredient.neocities.org/bmw | all rights reserved | DME 0x12 on a G29 |
| https://quantexlab.com/en/develop/elm327_hsfz.html | vendor page | 0x12 engine, 0x10 gateway (no generation named) |
| https://burgertuning.com/pages/chassis-codes | commercial page | chassis years |
| https://www.bimmerworld.com/About-Us/BMW-Chassis-Engine-Codes/ | commercial page | chassis years, engine families |
| https://www.bimmerworld.com/About-Us/MINI-Chassis-Engine-Codes/ | commercial page | MINI years, engine families |
| https://www.bmwblog.com/2024/02/22/the-history-of-the-bmw-1-series/ | commercial page | E81 to E88, F20, F21, F40, F45, F46 |
| https://www.motoringfile.com/2026/06/22/every-mini-cooper-has-a-code-heres-what-it-reveals/ | commercial page | F65, F66, F67, J01, U25 |
| https://germanconnect.store/en/blogs/actualites/cable-obd-bmw-serie-e-f-g | vendor page (read through a page summariser) | F as Ethernet; G60, G70, iX as DoIP |
| https://github.com/damienheiser/BMWi3net (read through a page summariser) | no open licence | i3 talks HSFZ. Its address table was not used |
| https://github.com/piersholt/wilhelm-docs (start of README) | GPL-3.0 | background only: older I/K-bus, a different address space |

Read but not used: https://munich.dissec.to/kb/chapters/doip/doip.html, https://github.com/freebeamer/core/pull/4, https://www.bmwblog.com/2022/10/28/next-gen-mini-chassis-codes/. Earlier background: `docs/research/deep/bmw-modules-dtcs-and-addressing.md`, `rd3-newer-cars.md`.

Deliberately not opened: sites and databases that appear to be built from vendor diagnostic files (search results offered `gediz/bmw-unified-db` and `bimmer.studio`). The `garagediag` project also bundles fault text taken from vendor job documentation; only its README and licence were opened, and none of that text is here. Where `bmwGxx` and `garagediag` got their address names is not stated.

## Disagreements

| Topic | Claims | What the table does |
|---|---|---|
| 0x72 | E: light module (garagediag). F: rear electronics (GPL list). F/G: headlight electronics (bmwGxx) | E and G rows; F is unknown |
| Fuel pump controller | F: 0x17 (GPL list). F/G: 0x38 (bmwGxx) | 0x38 on G only; F has neither |
| 0x40 | CAS on E, FEM on F, BDC on G (bmwGxx treats FEM as the old name of BDC) | one row per family |
| G09 | X5 facelift (Burger Tuning) or XM (BimmerWorld) | XM |
| E52 Z8 years | BimmerWorld heading 2020-2025, its rows 1999-2004 | rows |
| F96 X6 M | BimmerWorld gives 2014-2019, which repeats F86 | left out |
| i4 code | G26 (BimmerWorld), I50 (Burger Tuning) | G26 only |
| MINI F60 start | 2015 or 2017 | 2015, noted |
| U25 start | 2024 or 2025 | 2024, noted |
| G45 start | 2024 or 2025 (two tables on the BimmerWorld page) | 2024, noted |
| HSFZ or DoIP on new cars | one author: most G still HSFZ, newest DoIP; vendor: G60, G70, i4, iX DoIP | G60, G70, iX `doip`; G05, G06, G07, G26, G45 and others `unknown` |
| DS2 on E39 | 0x60 is a parking unit on one E39, the cluster on the E-series K-line map | E39 DS2 addresses not included |

## Gaps

- No module rows for MINI, I or U cars. No address table for them that we could use.
- E rows come from one car. Older E chassis (E36, E38, E39, E46) use other protocols and addresses, so the E rows may be wrong for them.
- F rows have no F-car tester behind them except the GPL list's 2016 car.
- F rows noted "Not independently confirmed on an F car" rest on one MIT list tested on a G20.
- Amplifier 0x37, headlight units 0x41 to 0x44, fuel pump 0x17 and others appear only in the GPL list and are left out.
- Engine families lean to US-market cars and often miss diesels. Many touring body codes have none.
- Missing chassis: E30 and older, E67, E68, E72, F18, F35, F52, F70, G31, G61, G90, U06, U10, J05 and others with no years in what was read.
- No forum threads were read.

## Owner decisions and next step

1. **Your chassis and year.** Then check that car's rows against a read-only module scan.
2. **GPL community list.** About 14 addresses appear only there. Keeping them out is our cautious choice; a separate share-alike file is possible.
3. A capture would upgrade rows from "reported" to "seen" and settle HSFZ or DoIP for that car.

## Update 2026-12-05: GPL F-series list removed

`packetpilot/bmw-f` was dropped from the module table. Its readme requires E-Sys and uses E-Sys-style names, so it may derive from vendor tool data (not proven). Rows that relied on it as a second source are now low confidence and single source. Statements above that cite it are not used by the data.
