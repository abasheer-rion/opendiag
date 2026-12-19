# Pro Expert mode: the design

Written 2026-12-18. Docs only. Nothing here is built. Synthesis of `docs/research/expert-navigation.md`, `expert-bare-level.md` and `expert-connections.md`. Binding rules stay in `read-and-write-rules.md`, `failsafe-coding-spec.md`, `pro-checks.md`. Where this page is looser than those, this page is wrong.

Clean-room: ideas from public descriptions, redrawn and reworded by us. No text, screenshots, icons, data files or code from BMW, ISTA, E-Sys, INPA, NCS Expert or any GPL source. URLs and licences are in the three research docs. Tool names appear here for comparison only, never in public site copy. Public copy bans safe, safely, brick, guarantee and competitor names.

Owner car for every example: 2017 BMW F30 320i, ENET. Body module FEM at 0x40 is the only coded module today.

## 1. Product principle

Expert is a different product feel, inside Pro. Same family (always dark, plain, rounded rectangles) but nothing like the marketing site or the friendly Simple screens.

- Dense, terse, hex first. Raw code first, gloss second.
- German and English terms side by side. The original string is the stable key and is never discarded.
- No marketing, no hand-holding, no empty-state sales copy. One fact, then the next key to press.
- Deep on purpose: car, module, service, record, byte, bit. Hard to navigate because the work is.
- Icon tiles only where they help (link list, strip). Small glyphs elsewhere.
- Test for "not a repackage": a new user sees three panes, a tree to expand, and hex. First useful action takes a few keystrokes and the app says which.

Expert is a switch in Pro, default on once flipped. Simple screens stay (owner question 1).

## 2. Safety rule: more visibility, not more write power

Expert adds eyes. It adds no new way to change a car.

- Every change still passes: car lock (`packages/core/src/pro/lock.ts`), pre/in/post checklists (`checklist.ts`, `checks-lib.ts`, `lists.ts`), safe mode and Real car mode (`gate.ts`, plus the `pro-safemode` branch), verified backup (`vault.ts`), guarded link (`nrc.ts`), job runner (`jobs.ts`).
- No raw write, no free "send bytes". `packages/desktop/src/pro/contract.ts` bans channel names that sound raw (`PRO_FORBIDDEN_WORDS`). New channels are look-only and must pass that test. Edit screens only produce a plan request.
- Protected modules (airbag, brakes and stability, steering, driver assist, car access, immobiliser) stay read only. Tree shows them `[X]`. FEM is lighting only (`LIGHTING_ONLY_MODULES`).
- Emissions codes cannot be hidden by a filter or rule.
- "Ignore" has four kinds: A hide in our screens (allowed), B clear (existing job), C suspend recording 0x85 (only as a step of a published job, never a button), D stop the car recording a fault (refused). See bare-level section 6.
- UI state is convenience. The refusal in main is the rule.
- Refused in v1: security access 0x27 (we hold no keys), raw write, 0x10 03 in the console.

## 3. Information architecture

Five always-on parts plus a palette.

```
STATUS  car VIN  link ENET 169.254.x.x:6801  bat 12.6V  KL15  job -  RO  lock -
TREE            | WORKSPACE (tabs, splits)           | INSPECTOR
Link/Car/       |  [0x40 FEM > Faults] [DID F190]    |  gloss, raw, source,
Modules/Work    |  table / hex grid / bit view       |  confidence, what writes it
LOG  hh:mm:ss.mmm TX 6F 40 22 F1 90  RX 6F 40 62 F1 90 ...
F1 help F2 link F3 scan F4 faults F5 live F6 code F7 log F9 raw
```

Tree roots:

| Root | German | Holds |
|---|---|---|
| Link | Verbindung | Profiles, discovery, timing, trace |
| Car | Fahrzeug | VIN, order codes, module list, buses |
| Modules | Steuergeräte | One node per module: Identity, Faults, Live, Actuators, Coding, Services, Raw |
| Work | Arbeit | Jobs, backups, journal, rules, sources, exports |

Cross links: fault to module, module to faults, coding block to its backup, log line to the pane that sent it. A "by function" filter on Modules, no separate function tree in v1.

## 4. Depth model

| Level | Object | Shown |
|---|---|---|
| L0 | Car | identity, module list |
| L1 | Module (address) | identity, session, services answered |
| L2 | DID, DTC record, routine, coding block | name, raw, decoded, confidence |
| L3 | Bytes | hex grid, offsets, ASCII, per-byte tags, diff vs any backup |
| L4 | Bits | eight cells, named where a pack knows them, `bit n unknown` otherwise |

Unknown bytes show as unknown, never guessed. Checksum ranges are tagged and locked. A **Reader view** (byte order, sign, scale, offset, unit, bit labels) changes display only, never what is sent, saved per module and software version. This is the answer to "how it reads things".

## 5. Navigation model

Keyboard first, mouse works.

| Key | Action |
|---|---|
| `Ctrl+K` or `:` | Palette. Prefix types: `0x40` module, `F190` DID, `9C4A` or `P0420` fault, verbs |
| `/` | Filter current table or tree |
| `g` then address | Jump to module (`g 40`) |
| `Enter` / `Esc` | Drill in / up one level |
| `Space` | Preview in inspector |
| `Tab` | Move focus to inspector |
| `Ctrl+1..9`, `Ctrl+W`, `Ctrl+Tab` | Tabs |
| `Ctrl+\` | Split pane |
| `Ctrl+J` | Toggle log pane. `Ctrl+F` searches it |
| `Ctrl+L` | Focus status strip |
| `L` | Cycle language: Original, English, Both |
| `F1`-`F12` | Footer actions for the current pane |
| `?` | One-screen key help |

Palette verbs: `connect scan open read diff export filter ignore backup restore clear code`. The last four only open a job review. They never act directly.

Style: monospace for all numbers, about 22 px rows, 3 to 8 columns, sticky header, no zebra. Status words `OK WARN FAIL SKIP WAIT PEND`. Risk tags `[R]` read, `[W]` stored option, `[B]` needs backup, `[X]` refused. Red failed, amber warn or pending, green passed, one neutral accent, almost no yellow. Empty state is a fact plus a key: `no scan yet  F3 to scan`. Every value shows its age and source.

## 6. Screens: exact contents and data sources

Source column cites what exists in this repo today. "NEW" means a look-only reader or channel to be added; the contract and the guarded link stay the only door.

| # | Screen | Contents | Data source |
|---|---|---|---|
| 1 | Link (Verbindung) | Profile table, discovery results, timing editor, live link numbers, handshake trace | `packages/core/src/discovery.ts`, `hsfz.ts`, `doip.ts`, `elm327.ts`, `link.ts`, `trace.ts`; contract `connect`, `status` in `packages/desktop/src/pro/contract.ts`; link counters NEW |
| 2 | Car (Fahrzeug) | VIN, order codes with text, series, module count, last scan and age | `vin.ts`, `vehicle-order.ts`, `vehicles.ts`; channel `vehicle`; handler `packages/desktop/src/pro/session.ts` |
| 3 | Scan (Verbau) | Address, short and long name, answered or not, SW/HW, expected-from-order, answer time, `SKIP` rows | `scan.ts`, `module-names.ts`; scan inside `session.ts`; per-row timing NEW |
| 4 | Module (Steuergerät) | Header (address, name, part, SW, HW, serial) and subtabs | composed from 3, 5, 6, 8, 9, 10 |
| 5 | Faults (Fehlerspeicher) | Code hex and text, German original, English gloss, status byte as 8 bit cells, count, first/last seen, fault context on expand, raw 0x19 reply | `packages/core/src/pro/faults.ts`, `dtc.ts`, `dtc-detail.ts`, `dtc-text.ts`, `freeze.ts`; channel `faults`; raw record added to result NEW |
| 6 | Live (Istwerte) | Name, DID or PID, raw bytes, decoded, unit, age; pin, record | `sensors.ts`, `obd.ts`, `recording.ts`; sim values `sim-car.ts` |
| 7 | Actuators (Stellglieder) | List with risk tag, exact request preview, read-only in v1 | catalogue only; no send path. Shows `[X]` |
| 8 | Coding (Codierung) | Blocks per module, current value, backup it came from; hex and bit view; draft; diff | `packages/core/src/pro/features.ts`, `packages/desktop/src/pro/coding.ts`, channel `codingList`, `codingPlan`; `diff.ts`; `vault.ts` |
| 9 | Services (Dienste) | UDS services the module answered, session needed, NRCs seen | `uds.ts`, `nrc.ts` (`nrcName`, `nrcPolicy`); gathered from the frame log NEW |
| 10 | Raw (Rohdaten) | Frame console: time, dir, layer, src, tgt, hex, decode, reply time. Compose for look services only (0x19, 0x22, 0x3E, 0x23, OBD 01 02 03 07 09 0A, 0x10 01). Changing frames cannot be composed | `GuardedLink` and `changesCar` in `nrc.ts`; log tap NEW |
| 11 | Jobs (Aufträge) | State, per-step result, checklist colours, frame list with "what will be sent" and frame-list hash | `jobs.ts`, `checklist.ts`, `lists.ts`; channels `checks`, `checkResults`, `cancel`, `leaveStopped`; preview NEW, built by the same step builder the runner uses |
| 12 | Backups (Sicherung) | Car, module, block, hash, age, verified; byte diff of two | `vault.ts`; channel `vault`, `recover`; screen `Backups` in `packages/desktop/pro-ui/src/screens.tsx` |
| 13 | Journal (Diagnoseprotokoll) | Append-only action record, export | job journal in `jobs.ts`; `report.ts`; disk in `packages/desktop/src/pro/disk.ts` |
| 14 | Rules (Ignorieren) | View filters (A) and read-skip rules. No write ignore. Match counts, export | NEW local settings file, per car |
| 15 | Sources (Datenquellen) | Pack, version, licence, confidence per name | `pack.ts`, `pack-load.ts`, `pack-policy.ts` |
| 16 | Network (Netzwerk) | Sockets, bytes, RTT histogram, drops, reconnects | `link.ts` counters, `net.ts`, `tcp.ts`; NEW exposure |

Existing Simple screens (`Car`, `Faults`, `Coding`, `Backups` in `screens.tsx`) stay as they are. Expert screens are new files, not edits to those.

## 7. Connection screen spec

From expert-connections section 5. Three columns plus a collapsible console.

- **Left, adapter list ranked:** ENET HSFZ, ENET DoIP, serial STN/ELM, Wi-Fi ELM, BLE, SocketCAN, J2534, K-line, remote agent, simulator last and labelled SIM. Row: icon tile, name, link dot, transport tag, address, warning tag. Scan for adapters adds rows. Nothing auto-connects.
- **Middle, profile:** host, port, tester address (hex), gateway address (hex). Presets fill, never lock: ENET 169.254.x.x:6801, DoIP :13400, Wi-Fi ELM 192.168.0.10:35000. One-line validation reason. Local addresses only (`isLocalIpv4` in `packages/desktop/src/contract.ts`). Profiles per car, exportable, no secrets.
- **Timing editor:** tester present 2000 ms, P2 50, P2* 5000, S3 5000, ack wait, ISO-TP block size and separation, reconnect back-off 250/500/1000/2000/4000, response-pending limit, request deadline. Dry run shows measured values. Out of range goes amber, never blocked, applies to this connection unless saved.
- **Right, live link:** state and time in state, counters, errors with gateway code and name, latency last/min/mean/max and histogram, 60 s strip chart, per-layer line, verdict such as `LINK OK / TRANSPORT OK / DIAG NO-ANSWER 0x10`. Updates about twice a second.
- **Discovery:** interface table, results table (host, source, address, MAC or EID, time seen). VIN column hidden by default, never saved. Passive DoIP listen. "Why nothing?" checklist.
- **Read-only per connection**, resets on every open and reconnect. Writes still need Real car mode, F-series ack, battery read, and the existing gates. Remote connections can never be switched to write from the app end.
- **Console:** hex composer with decode, look services only. Scripts run only in the connection's mode.
- **Server:** off by default, loopback only. Minimum is a read-only log viewer. Public path only through the owner's tunnel setup, never opened by Pro.

## 8. German and English terms

| German | English gloss | Where |
|---|---|---|
| Verbindung | link | Link |
| Fahrzeug | car | Car |
| Fahrzeugauftrag (FA) | vehicle order | Car |
| Verbau | what is fitted | Scan |
| Steuergerät | module | Modules |
| Fehlerspeicher | fault memory | Faults |
| Umweltbedingungen | fault context | Faults |
| Istwerte | live values | Live |
| Stellglieder | actuators | Actuators |
| Codierung | coding | Coding |
| Dienste | services | Services |
| Rohdaten | raw | Raw |
| Aufträge | jobs | Jobs |
| Sicherung | backup | Backups |
| Diagnoseprotokoll | diagnosis log | Journal |
| Ignorieren | ignore | Rules |
| Datenquellen | data sources | Sources |
| Netzwerk | network | Network |
| Prüfplan | test plan | not built |
| Servicefunktionen | service jobs | via Jobs only |
| Funktionsstruktur | function tree | filter only |

Language toggle: Original, English, Both (default Both, owner question 3). Search matches either.

## 9. Build plan

Eight slices. Each ships alone, simulator first, with its own tests and sim scenarios. Nothing touches a real car beyond today's per-connection switch.

1. **Shell, tree, status strip, log pane.** New Expert window area, tab store, tree with four roots, strip fed by existing `status`, log pane fed by the existing frame log. Switch Simple/Expert. Tests: tab and tree reducers, strip formatting, contract test unchanged. Sim: open sim car, tree shows FEM.
2. **Connection screen and link diagnostics.** Profiles, discovery, timing editor, counters, verdict line. Tests: validators (hex, port, local address), verdict mapper, no new channel names raw. Sim: sim link latency, drop, reconnect.
3. **Module tree and Verbau scan.** Scan table with answered, expected, `SKIP`, timing; Module header. Tests: scan row builder vs order. Sim: missing module, silent module.
4. **DTC bare table.** Hex and text, language toggle, status byte bit cells, raw 0x19 reply, fault context. Tests: status decoder for all 256 bytes, emissions never hidden. Sim: stored, pending, confirmed, came-back-after-clear.
5. **DID browser.** Tree by module, decoder pipeline, source toggle live/backup, confidence tag. 0x22 only. Tests: decoder, unknown-stays-unknown. Sim: F190 and a missing DID, NRC 0x31.
6. **Raw frame console.** Log with filters, frame detail, look-only compose, frame-hash chain and export. Tests: compose refuses every `changesCar` service, redaction. Sim: negative replies, pending 0x78.
7. **Coding hex and bit view, read only, with diff.** Grid, bit overlay, checksum panel, diff against any backup, draft in memory only. Edit stays off. Tests: diff, checksum self-test, draft never reaches a channel. Sim: backup vs live vs pack default.
8. **Palette, keyboard map, function footer, Rules and Sources.** Prefix parsing, `g`, `/`, `L`, F-keys, `?`. Rules file for view filters and read-skip. Tests: palette parser, rule matcher, A-only enforcement. Sim: scripted keyboard walk-through.

Later, not in the eight: "Make job from draft" (one pack option only, exact-frame preview with frame-list hash tied to Arm), server option, DoIP, serial transports.

## 10. Dependency on `pro-safemode`

- Slice 1 and 8 touch the Pro shell and `App.tsx`. Wait for the merge.
- Slices 2 to 7 are mostly new files, but they read the write-mode state (safe mode, Real car) to show `RO`/`RW` and to disable controls. They need its final names from `gate.ts` and the contract.
- Do not start any slice before `pro-safemode` merges. Rebase, then build from slice 1.
- Slice 7's disabled-edit reasons list (safe mode on, Real car off, entry read only, no proven checksum rule, protected module, lock held elsewhere) must use the merged gate wording.

## 11. Open owner questions

1. Expert as a switch inside Pro, or replacing Simple? We recommend a switch.
2. Language default: Original, English or Both? We recommend Both.
3. Function-key footer, or palette only?
4. How far "server" goes: local log viewer only, or remote session? We recommend viewer only.
5. Expert raw write later, with full pipeline: design it or never?
6. Allow 0x10 03 in the console in Real car mode?
7. Hide-in-Pro per car or per code globally? Default per car.
8. Real blocks needed before a checksum rule may write? Proposal: seven of seven.
9. Which F30 modules after FEM matter for byte-level work first?
10. Does the F30 gateway answer DoIP, HSFZ or both? Needs a capture on the owner car.

Everything about real-car behaviour is unverified until a capture on the F30.
