# Pro Expert mode: the design

Written 2026-12-18. Slices 1 to 8 are built (see section 14); the rest is not. Synthesis of `docs/research/expert-navigation.md`, `expert-bare-level.md` and `expert-connections.md`. Binding rules stay in `read-and-write-rules.md`, `failsafe-coding-spec.md`, `pro-checks.md`. Where this page is looser than those, this page is wrong.

Clean-room: ideas from public descriptions, redrawn and reworded by us. No text, screenshots, icons, data files or code from BMW, ISTA, E-Sys, INPA, NCS Expert or any GPL source. URLs and licences are in the three research docs. Tool names appear here for comparison only, never in public site copy. Public copy bans safe, safely, brick, guarantee and competitor names.

**Precedence.** This page wins over `expert-navigation.md`, `expert-bare-level.md` and `expert-connections.md` wherever they differ. Reviewed adversarially on 2026-12-18; the fixes are folded in below and listed in section 12. Labels used: **(unverified)** means a guess or a public claim we have not seen on the owner's car.

**Clean-room, specifics.** German terms are public vocabulary and used as labels only. Every gloss, fault text, option name and layout here is ours. We never ship BMW fault tables, coding data files or wiring data. Fault and option text comes only from packs we author or from the module's own reply. Example codes and bytes in these docs are made up and say so.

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
- **Critique rules, added 2026-12-18.** Each is enforced in main, not in the UI:
  1. **One door.** Look-only reads, probes, polls and the console go through the same guarded link as jobs, in one queue. While any job holds the car lock or is mid-step, console, probe and poll are off, including `0x10 01` (it would drop the job's extended session). Console may resume after the job ends.
  2. **Rules never touch checks.** Hide rules (A) and read-skip rules affect display and live polling only. Scan used by a checklist, fault snapshots, clear reports, pre/in/post lists and exports ignore them. A skipped module counts as `unknown` to the checklist, never as clean.
  3. **Timing has a hard ceiling.** The timing editor clamps tester-present interval to at most half of S3, and S3, P2 and P2* to a fixed outer range. It is locked while a job runs. Out of standard but inside the clamp is amber (read only connections). Any non-default timing, tester address, gateway address or custom port forces that connection read only. Write needs the default profile, or a profile that has passed the handshake and a dry run.
  4. **Typed hosts.** `isLocalIpv4` accepts loopback, 10/8, 172.16/12, 192.168/16 and link-local, so a typed host can be any device on the LAN, not only a car. A typed host starts read only, must answer a gateway identify (HSFZ or DoIP) before any write mode is offered, and loopback is allowed only for the simulator or the owner's own agent profile.
  5. **No scripting in v1.** No script language, no save-as-script, no scheduled sends. "Replay" means loading a log into the simulator.
  6. **Channel names.** New look-only channels must pass `PRO_FORBIDDEN_WORDS`, which bans `raw`, `bytes`, `send`, `uds`, `command`, `service`, `did`, `key`, `security`, `flash`, `exec`, `shell`, `spawn`. Use names such as `traceRead`, `faultRecord`, `valueRead`, `inventory`, `planPreview`. Screen titles in the UI may still say Raw and Services.
  7. **Draft stays in memory.** A draft is never serialised into any channel. When "Make job from draft" exists, main re-derives the change from the pack option id, not from renderer bytes.
  8. **Import boundary test.** Expert UI files may import only the Pro bridge. A test fails if they import core link, jobs or vault code.
  9. **Look-only is not free.** The look list includes `0x23` (memory read) and probes touch unknown DIDs. Rate limit applies, probes stop on the first `0x21`, `0x78` storm or rising reply time, and a probe is never run in Real car mode against a protected module until we have a bench result for it (unverified that probes are side-effect free on every module).
  10. **Actuators have no send path in v1.** The list is a catalogue.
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
| `Ctrl+K` or `:` | Palette. Prefix types: `0x40` module, `F190` DID, `9C4A` (made-up example) or `P0420` fault, verbs |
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

Palette verbs: `connect scan open read diff export filter ignore backup restore clear code`. `backup restore clear code` only open a job review. `ignore` only creates a type A view rule. None act directly.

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
| 14 | Rules (Ignorieren) | View filters (A) and read-skip rules. No write ignore. Match counts, export. Never applied to checks, snapshots, reports or exports (rule 2) | NEW local settings file, per car |
| 15 | Sources (Datenquellen) | Pack, version, licence, confidence per name | `pack.ts`, `pack-load.ts`, `pack-policy.ts` |
| 16 | Network (Netzwerk) | Sockets, bytes, RTT histogram, drops, reconnects | `link.ts` counters, `net.ts`, `tcp.ts`; NEW exposure |

Existing Simple screens (`Car`, `Faults`, `Coding`, `Backups` in `screens.tsx`) stay as they are. Expert screens are new files, not edits to those.

## 7. Connection screen spec

From expert-connections section 5. Three columns plus a collapsible console.

- **Left, adapter list ranked:** ENET HSFZ, ENET DoIP, ICOM-type box (HSFZ, untested), serial STN/ELM, Wi-Fi ELM, BLE, SocketCAN, J2534, K-line, remote agent, then REPLAY (log file, no car) and the simulator last, both labelled. Only simulator and ENET connect today; the rest are listed greyed with their transport tag. Wireless ENET bridges and USB-to-Ethernet dongles are plain ENET rows with a warning tag (a bridged network extends the car bus, never bridge). Row: icon tile, name, link dot, transport tag, address, warning tag. Scan for adapters adds rows. Nothing auto-connects.
- **Middle, profile:** host, port, tester address (hex), gateway address (hex). Presets fill, never lock: ENET 169.254.x.x:6801, DoIP :13400, Wi-Fi ELM 192.168.0.10:35000. One-line validation reason. Private or link-local addresses only (`isLocalIpv4` in `packages/desktop/src/contract.ts`), see rule 4. Profiles per car, exportable, no secrets.
- **Timing editor:** tester present 2000 ms, P2 50, P2* 5000, S3 5000, ack wait, ISO-TP block size and separation, reconnect back-off 250/500/1000/2000/4000, response-pending limit, request deadline. Dry run shows measured values. Out of the standard range goes amber, inside the hard clamp only (rule 3). Locked during a job. Applies to this connection unless saved.
- **Right, live link:** state and time in state, counters, errors with gateway code and name, latency last/min/mean/max and histogram, 60 s strip chart, per-layer line, verdict such as `LINK OK / TRANSPORT OK / DIAG NO-ANSWER 0x10`. Updates about twice a second.
- **Discovery:** interface table, results table (host, source, address, MAC or EID, time seen). VIN column hidden by default, never saved. Passive DoIP listen. "Why nothing?" checklist.
- **Read-only per connection**, resets on every open and reconnect. Writes still need Real car mode, F-series ack, battery read, and the existing gates. Remote connections can never be switched to write from the app end.
- **Console:** hex composer with decode, look services only, one queue with jobs (rule 1). No scripts (rule 5). Adapter text console (ELM `AT`) is limited to adapter info commands (version, voltage, protocol). It never sets headers or filters on a connection that is in use. Raw CAN frame send does not exist in v1.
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

Eight slices. Each ships alone, simulator first, with its own tests and sim scenarios. Nothing touches a real car beyond today's per-connection switch. Order was revised in critique: the frame logger and the guard tests now come first, because slices 2 to 7 all read from them.

| Slice | Builds | Needs | Tests (must exist before merge) | Sim scenario |
|---|---|---|---|---|
| 1 | Expert shell: tree (four roots), tabs, status strip, log pane, Simple/Expert switch. **Frame logger** in the guarded link (redaction, hash chain, ring). **Minimal keys**: arrows, Enter, Esc, `g`, `/`, `?`. | `pro-safemode` merged | Tab and tree reducers. Strip formatting. Logger: redacts 0x27 data, chain breaks on edit, ring cap. Channel-name test with every new channel. Import boundary test (rule 8). Contract test still green. | Open sim car, tree shows FEM, log shows tx/rx |
| 2 | Connection screen, link counters, verdict line, timing editor with clamp, read-only per connection | 1 | Validators (hex, port, host class). Clamp and lock-during-job (rule 3). Typed host starts read only (rule 4). Verdict mapper for each layer failure. Non-default profile forces read only. | Sim latency, drop, reconnect, gateway-busy |
| 3 | Module tree and Verbau scan table, `SKIP` rows | 1 | Row builder vs order. Skip rule is `unknown` to the checklist (rule 2). | Missing module, silent module |
| 4 | DTC bare table, language toggle, **Sources tab (read only)** because confidence tags need it | 1, 3 | Status decoder for all 256 bytes. Emissions never hidden. Unmapped code never gets a letter. Test not run is not clean. | Stored, pending, confirmed, back-after-clear |
| 5 | DID browser, decoder pipeline, probe, 0x22 only | 1, 4 | Decoder, unknown stays unknown, probe rate limit and stop conditions (rule 9). No write builder reachable. | F190, missing DID, NRC 0x31, NRC 0x21 storm |
| 6 | Raw frame console: filters, detail, look-only compose, export | 1, 5 | Compose refuses every `changesCar` frame including `0x10 03`. Off while a job holds the lock (rule 1). Export redaction. No script entry point. | Negative replies, pending 0x78, job running then console off |
| 7 | Coding hex and bit view, read only, diff, checksum self-test panel, in-memory draft | 1, 4, 5 | Diff. Checksum self-test over stored blocks. Draft never reaches a channel (rule 7). Edit disabled reasons use merged gate wording. | Backup vs live vs pack default |
| 8 | Full palette and F-key footer, Rules screen (A and read-skip) | 1 to 7 | Palette parser. Rule matcher. A-only enforcement. Rules never reach checks (rule 2). Scripted keyboard walk. | Keyboard walk-through |

Screens not in a slice yet: 7 Actuators (catalogue, after slice 5), 9 Services (after slice 6, built from the log), 11 Jobs, 12 Backups, 13 Journal (embed or link the existing Simple screens in slice 1, rebuild dense later), 16 Network (after slice 2).

Later, not in the eight: "Make job from draft" (one pack option only, exact-frame preview with frame-list hash tied to Arm), server option, DoIP, serial transports, remote agent.

Two older build orders in the research notes are superseded by this table.

## 10. Dependency on `pro-safemode`

- Slice 1 and 8 touch the Pro shell and `App.tsx`. Wait for the merge.
- Slices 2 to 7 are mostly new files, but they read the write-mode state (safe mode, Real car) to show `RO`/`RW` and to disable controls. They need its final names from `gate.ts` and the contract.
- Do not start any slice before `pro-safemode` merges. Rebase, then build from slice 1.
- Slice 7's disabled-edit reasons list (safe mode on, Real car off, entry read only, no proven checksum rule, protected module, lock held elsewhere) must use the merged gate wording.

## 11. Is it really an expert tool, or a restyled page? (critique)

Checks that must hold in the first build, or it is a repackage:

- Opens to tree, workspace, inspector and log at once. No landing page, no hero, no cards.
- First useful action from keyboard in under five keys (`g 40`, Enter, F4). Slice 1 ships those keys, not slice 8.
- Every value reachable at three depths: decoded, bytes, bits. Every row has its age and source.
- The log pane moves while you work. Waiting is visible as frames.
- Failures are codes with a layer (`LINK OK / TRANSPORT OK / DIAG NO-ANSWER 0x10`), never "something went wrong".
- Weak spot: slices 4 to 7 on the owner's F30 will mostly show the body module only. The depth will feel thin until real captures give more modules. The simulator should carry at least four modules with distinct DID sets so the tree has width (suggested, unverified need).

## 12. Critique log, 2026-12-18

Fixed in these docs: console, scripts and timing contradictions between the research notes and this page; the "never blocked" timing editor (now clamped and locked); a Raw tab that could send during a job; remote write described two ways (now: none in v1); LAN server option (now loopback only); read-skip rules able to blind a checklist; look-only channel names that would fail the contract word test; build order conflicts; missing connection types (replay, ICOM-type, wireless ENET, USB ethernet); guesses marked unverified; made-up example fault text labelled.

## 13. Open owner questions (ranked, max six need an answer)

1. Expert as a switch inside Pro (recommended), or replacing Simple?
2. Real blocks needed before a checksum rule may write? Proposal: seven of seven.
3. Does the F30 gateway answer DoIP, HSFZ or both? Needs a capture on the owner car.
4. Allow `0x10 03` in the console in Real car mode (idle auto-return to default)? Recommend no for v1.
5. Raw write later with the full pipeline, or never? Recommend never designed until slice 7 is proven.
6. Which F30 modules after FEM matter first for byte-level work, and may we capture them read only on your car?

Default if no answer: language Both, function-key footer on, hide rules per car, server is a local log viewer only.

Everything about real-car behaviour is unverified until a capture on the F30.

## 14. Build log

**Slice 1, built 2026-12-18 on branch `pro-expert`.** Simple/Expert switch in the Pro app (kept in the window only, default Simple). Tree with four roots and, under Modules, one node per module with seven children. Tabs, status strip with the safe-mode segment and its Stop button, inspector, log pane. Keys: arrows, Enter, Esc, `g`, `/`, `?`, plus `F1 F2 F3 F4 F7`, `L`, `Ctrl+1..9`, `Ctrl+W`, `Ctrl+J`. Panes that read real data: Link profile, Link trace, Car identity, Module overview, Module identity, Module faults (bare list), Jobs, Backups. Everything else says `not in this build`.

Frame logger: in the guarded link (`packages/core/src/pro/frame-log.ts`), so jobs, reads and armed writes all land in it. Data of `0x27` and `0x29` exchanges is replaced by a bullet count before storing. Hash chain over every entry. Ring of 4000, with the hash of the last dropped entry kept as the anchor. One new look-only channel, `pro:log-read`, which takes a position and nothing else.

Known gaps, unverified or not done: the first read and scan while an ENET link opens happen before the guarded link exists and are not logged (a note line says so). Frames refused by the read-only link are not logged. The hash chain detects edits in memory and in an export, it is not a signature. Language toggle is in (`L`) but only labels, not search tuning. Ctrl+W and Ctrl+Tab are browser keys in a plain browser tab, so tab closing by keyboard only works in the Electron window (not checked there). No real car has been connected to any of this. The simulator has no module at 0x40; its light module (0x6B) stands in for the body module.

**Slices 2 and 3, built 2026-12-19 on branch `pro-expert`.**

Slice 2, Link screen (`F2`). Three columns that stack when narrow: ways in, profile and timing, live link. New look-only channels: `pro:link-read` (state, counters, verdict inputs), `pro:find-adapters` (UDP identify, local answers only, no VIN read), `pro:profile-list/save/drop` (per-computer file, mode 600, 24 at most, every entry re-checked on read), `pro:scan-read`. Connect now takes tester, gateway and timing as well as host and port. The rules for addresses, the timing clamp, profiles, the verdict line and read-only live in one import-free file, `link-rules.ts`, and main imports that same file, so the window warns and main refuses with one set of rules.

What the rules do. Timing outside the hard range is refused in main, not trimmed. Tester present is held to half of S3. Any non-default port, tester address, gateway address or timing keeps that connection read only for good: Real car mode is refused and the job guard refuses too, and the check is made again on every connect. There is no dry run in this build, so a non-default connection has no way back to write. The timing editor, address fields, search and connect are disabled while a job or a scan holds the car, and main refuses a connect, a search or a scan then.

Ways in. ENET over HSFZ and the simulator connect. DoIP, ICOM-type box, serial, Wi-Fi ELM, BLE, SocketCAN, J2534, K-line, remote agent and replay are listed greyed with the reason. Counters come from the link itself (bytes both ways, last gateway error word, time in state were added to it). The reply-time chart and histogram are made in the window from the frame log.

Slice 3, module tree and Verbau (`F3`, then `s`). `Modules` now starts with the scan table. The scan sends one tester present to every F-series address in our own table plus every address that answered at connect, then reads software and hardware text from the ones that answer. Silent modules sit in a group of their own in the tree. SKIP rows: the broadcast `0xDF` and the tester block `0xF0-0xFF` are listed and never sent to; a read-skip rule (slice 8) will use the same row kind. A silent or skipped row is `unknown` to a check, never clean, and the checklist code does not read this table (a test checks that).

Unverified or not done. The order column says `-`: we do not read the car's order, so FAIL (order says fitted, silent) and WARN (answers, not listed) exist in the row builder and are tested, but cannot appear on a car yet. The "handshake" before write is the first diagnostic read through the gateway, not a UDP identify. Loopback is a warning on the screen, not a refusal (the existing tests and the owner's agent need it). The connect scan on a real ENET link takes about a minute (240 addresses, 300 ms each when silent) and shows only WAIT. Passive DoIP listen, MAC/EID in the discovery table, the 60 s chart as a true time series (it is built from the frame log, so it shows only frames still in the ring), and the Network screen are not built. Nothing here has touched a real car.

**Slices 4 and 5, built 2026-12-20 on branch `pro-expert`.**

Slice 4, Faults (`F4`) and Sources. Dense table per module: code as the three bytes the module sent, an SAE letter only on the engine computer or an emissions entry (an unmapped code never gets a letter), status byte as eight bit cells (bit 7 to 0), one state word (worst first; only 0x00 is PASS, a not-run bit is never a pass), seen-book (first, last, back after clear, using this window's clock), expandable snapshot and extended records as bytes, and the module's raw 0x19 reply split into records. Language toggle `L`. German shows state words only: we hold no German fault text and the cell says so. Emissions rows survive every filter (the filter reports how many it pinned). New look-only channels `pro:fault-record` and `pro:sources-read`; the core now keeps the raw 0x19 reply and availability byte. Sources (Work > Datenquellen) shows counts only: packs, licence, confidence, DTC text by source. Nothing there loads or switches a pack.

Slice 5, Live values (`F5`). 0x22 only. Standard identification identifiers (public UDS list) are named and decoded only when the bytes fit the shape; a mismatch shows no reading; a pack identifier wins and checks length; everything else stays unknown. Views (number, text) are display only. Read list, read one, and a probe of up to 256 identifiers, one every 40 ms. Probe stops on the first 0x21, a pending storm, three silent requests, any refusal other than 0x31 (0x33 is recorded and goes on), slowing replies, 60 s of run time, the owner's stop, or a job wanting the car. A probe is refused on a protected module of a real car, and reads there are limited to the identification list. One door: reads wait for jobs and scans, and jobs and connects wait for reads. New channels `pro:value-read`, `pro:value-probe`, `pro:value-stop`.

Layout: fault and data tables take the inspector's width and scroll sideways when narrow. Not done or unverified: every stop threshold and the 40 ms gap are our guesses, not measured on a car; whether probes are free of side effects on every module is unverified (rule 9); pack DID facts exist for the simulator and the FEM option only; seen times are not module timestamps; no German fault text. Nothing here has touched a real car.

**Slices 6, 7 and 8, built 2026-12-20 on branch `pro-expert`.**

Slice 6, Raw console (`F9`). Table of every frame the log holds, with filters (text, module, direction, errors, changing frames only, slow replies), a detail panel (pieces of the frame, its pair, a hex dump) and a redacted export (`0x27`, `0x29` data is already bullets in the log). One compose line asks one module one frame. New look-only channel `pro:look-frame` (module and one line of hex; nothing else). The compose check is an allowlist, in one import-free file that main also uses: `10 01`, `3E 00` or `80`, `19` (length 2 to 8), `22` (1 to 8 identifiers), the OBD reads `01 02 03 07 09 0A`. Everything else is refused with a named reason, including `10 02`, `10 03` (the extended session is never opened here), `23`, `27`, `2E`, `2F`, `31`, `14`, `11`, `28`, `85`. A test sweeps every service and sub-function (over 300 000 frames): nothing that `changesCar` flags is allowed, and everything allowed also passes the hard ceiling. No lists, no repeat, no script: a line with a newline, `;`, `,` or `|` is refused. The console is off while a job or a scan or another read holds the car, and while another Pro window holds it. One frame every 150 ms at most.

Honest notes. `0x23` (read by address) is in the core's `changesCar` look set, but the hard ceiling refuses it without a grant; the console follows the ceiling (spec item 9 in the rule list is looser than the code, the code wins). The 20-byte frame limit, the 150 ms gap and the strict list for a protected module of a real car (only `19`, `3E`, standard `22`; no `10 01`, no OBD) are our guesses. A `0x78` that never ends comes back as a named refusal (the link's own budget), not a hang.

Slice 7, Coding (`F6`). Look only. Each coding block our packs name for the module is read with `0x22` and shown as hex (16 to a row, ASCII beside it), each byte tagged (setting, covered by the checksum, stored checksum, unknown), and as eight bit cells (a bit is named only where the pack's setting covers it, else `bit n unknown`). Compare against live, the pack default (the live block with only the setting moved and a fresh checksum, labelled as not from any car) or any saved copy of that module in the vault (a copy of another car is labelled). Checksum self-test: five known answers (CRC-16/CCITT-FALSE of `123456789` is `0x29B1`, and others), every stored block that has a checksum, and a count of real-car blocks. A rule counts as proven only when the answers hold, seven real-car blocks pass and none fails. The number seven is our proposal and waits for the owner (open question 2); simulator blocks never count as real. The draft is a list of bytes in the pane's memory: flip a bit (`0` to `7`), type a byte, revert, recompute the checksum. Stored checksum bytes are locked. No call carries bytes: the pane's only calls are `pro:coding-view` (a module number) and the data read of slice 5, and a test checks the bridge types. Below the draft, the reasons it cannot be written use the gates' own words from the status (safe mode line, real car line, lock sentence, the module's protection) plus two of ours: this build has no job from a draft, and no proven checksum rule. New channel `pro:coding-view`.

Slice 8, Palette, footer, Rules (`F8`). Palette on `Ctrl+K`, `:` or `F10`: an address (`40`), an identifier (`F190`), a fault code (`480A01`, `P0420`) or a word: `connect scan open read diff export filter ignore backup restore clear code`. Up, Down, Tab, Enter, Esc. `backup`, `restore`, `clear` and `code` only open the Simple screen of that name; they do nothing themselves. `ignore` only ever adds a hide rule (A). The palette is a plain div, and while it (or the `g` and `/` prompts) is open the window's key handler runs first and stops the panes' own letter keys. Footer: ten keys, the ones that need a chosen module are dimmed, and one line of keys for the open pane. Keys added: `F6 F8 F9 F10`.

Rules screen (Ignorieren): two kinds only. **Hide (A)** leaves a module, a fault code (of one module) or an identifier out of a view in this window; the data is still read, and each place says how many it hid. **Skip** does not ask for a module, or an identifier, in the reads this window starts (the scan, the data browser and probe, the console, the coding view). A fault code cannot be skipped. Emissions are never hidden or skipped: a rule naming the engine computer or an OBD address is refused, a letter code (`P0420`) is refused, and the matchers answer no for them even if a hand-edited file holds one. Rules are stored per car in `rules-<VIN>.json` (mode 600, written whole, every entry re-checked on read, 64 at most). New channels `pro:rules-read` and `pro:rules-save`. Rules reach only `scanRead`, `valueRead`, `valueProbe`, `lookFrame` and `codingView` in main and the tree, fault table and data table in the window; they do not reach the checks, Simple faults, the vehicle list, a clear, a snapshot, a report or an export (tests compare each with and without rules, and a static test lists the five methods).

Not done or unverified. The browser check ran against the simulator only (1280 and 700 wide; keys, no layout jump, footer fits). Escape in the palette, Tab focus order and screen readers were not checked beyond roles and labels. The rules list shows match counts only for things the window has already read. No raw write setting exists, not even a disabled placeholder (the owner allowed one; leaving it out was simpler and safer). Nothing here has touched a real car.

**Adversarial review, 2026-12-20, on branch `pro-expert`.**

Found and fixed. (1) Only the console refused while another Pro window held the car; the scan, data reads, probe, fault records and coding view did not. All look-only calls now share one gate (`lookGate`, plus the scan) that also checks the lock held by another window. (2) The browser preview helper (`pro.ts --web`) only checked `Host`, so a page from another site in the same browser could post to it. It now also refuses a foreign `Origin` or `Sec-Fetch-Site` (`web-guard.ts`). (3) The mode switch could be pressed in the middle of a job, taking the job's progress and Cancel button off screen; it is now off while a job runs, and the palette's Simple route obeys the same rule. (4) `DIAG NEG 0x31` (a module saying "out of range" to a look at an unknown identifier) was amber on the Link screen. Routine refusals (0x11, 0x12, 0x13, 0x31, 0x7E, 0x7F) are now neutral. Busy, conditions-not-correct and the like are still amber. (5) The console's refusal and answer lines sat below the fold; they now scroll into view while composing. (6) `3E 80` gets no answer by design; the reading says so and it is not drawn as a failure. (7) Double spaces in labels (a key hint after a label) were collapsed by the browser, so lines ran together; the window now keeps spaces. (8) An empty workspace now says what to press. (9) Example fault code `480A01` is labelled made up where it is shown as a hint.

New tests (`pro-expert-fuzz.test.ts`). A recording transport sits under the guarded link and the hard ceiling; seeded fuzz drives every channel with hostile arguments, hostile order, concurrent calls, two windows on one folder, a read-only connection, Real car mode on, reconnects in every order, and asserts that only reads, `3E 00/80` and `10 01` ever arrive, and that no simulated module counted a write, session change, unlock or clear. A property test runs 60,000 pasted or typed frames and 330,000 service and sub-function pairs through the console's check and requires the hard ceiling to agree on everything the console allows. A window-level fuzz runs 30,000 random key presses, typed and pasted text, and 20,000 palette phrases, and requires every result to be a place, a hide rule that passes the form's own check, or a Simple screen. Mutation check (each guard removed by hand, tests rerun): console 10 03, job gate, other-window gate, read-only connection guard (two places), timing refusal, emissions never hidden, probe on a protected module, scan during a job, rule list re-check, rate limit, busy stop, redaction of unlock data, newline in a frame, hostile host, read-skip rule, hash chain. All were caught by a test that fails for the stated reason. Two first attempts (renaming a function) failed on an import error, not on the behaviour; they were redone as behaviour changes.

Open. Loopback (`127.0.0.1`) is still allowed for a real connection with Real car mode: tests of the earlier slice rely on it, and the spec's "only for the simulator or the owner's own agent" has no profile to attach to yet (warning on screen only). Probes and 0x22 reads of unknown identifiers on a car are still unverified as side-effect free; they are refused on protected modules of a real car. The Simple status poll keeps running under Expert and adds a fault read of the body module to the log every few seconds. Screen readers and Tab order were not checked. Nothing was run on a real car.

**Tab bar and plain labels, built 2026-12-21 on branch `pro-expert-tabs`.** Owner feedback: less obtuse, our own look, real tabs instead of the F-key footer.

What changed in the window only. The F-key footer is gone. A tab bar under the status strip has seven fixed tabs: Faults, Live values, Coding, Raw frames, Scan, Link, Rules (plain name first, German term small under it and in the tooltip). The first four act on the chosen module and are dimmed with a reason until one is chosen; a chip under the bar names that module. Other open screens (identity, jobs, backups, sources, trace) sit after the seven as closable tabs. Real `tablist`, `tab`, `tabpanel`; Left, Right, Home and End move focus along the bar, Enter or Space opens; Ctrl+1 to Ctrl+7 open the seven. The F keys (F2 to F10), Ctrl+K and the rest are still bound and silent; the help screen lists them second. The Ctrl+1..9 keys used to mean "tab n of the open list" and now mean the seven tabs.

Plainer words: the tree and the strip say English first with German small beside it (`L` still switches); the inspector is called Details and uses words (Name, German, Address, Access, Screen); the risk letters are shown as words only when not plain look-only (protected, option) with the letter text in the tooltip; the strip says "Writing off, read only", "Car lock free" and so on (the short codes stay in the data). A one-line first-run hint sits beside the module chip and goes away when a tab opens or it is closed. The empty screen is three starting cards (Connect, Scan, Pick a module). Details and the frame log fold with a button each (`i` and Ctrl+J).

Look: one shape for icons (rounded square tile), one accent (the blue focus colour) for the open tab and focus rings, chrome in the text face and data in mono, 14 px chrome and 13 px data, tree 280 px wide at every pane so nothing jumps. Simple: the Assisted job brightness choice lost its default fieldset frame and now matches the other cards. No behaviour, channel or guard changed; tests: new tab-bar, key and label tests in `pro-expert.test.ts` and `pro-expert-rules.test.ts`.

Not done or unverified: Ctrl+Tab is a browser key and is not bound. Checked in a browser at 1280 and 700 wide against the simulator (tab keys, focus ring, no horizontal overflow); the Electron window and screen readers were not checked. Nothing here has touched a real car.
