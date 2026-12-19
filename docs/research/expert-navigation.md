# Expert navigation: how workshop suites are laid out, and our clean-room equivalent

Written 2026-12-18. Research and design note for the "expert" shape of OpenDiag Pro. Docs only. No code, no Pro screen has been changed.

Owner brief (paraphrased): Pro is a different product from the website. Same family feel, far less marketing and hand-holding. Terse. Real codes, German or not. How to change what a module reads, how to ignore things, how to connect by wire, by IP, by server. "ISTA: the way it feels and how deep it goes." It should feel hard to navigate, because the work is.

**Precedence:** `docs/design/pro-expert-mode.md` wins on any conflict. Reviewed 2026-12-18; where this note says the Raw tab can send during a job, edit mode exists in v1, a server may listen on a LAN address or icon tiles are dropped, those lines were wrong and are corrected below.

## Clean-room statement

- Sources: public descriptions, training material summaries, forum documentation, standards, open-source READMEs, and general knowledge of how these tools look.
- Nothing is copied: no text, screenshots, icons, data files, fault tables or code from BMW, ISTA, E-Sys, INPA, NCS Expert, WinKFP, Bosch ESI, Autel, Launch or any GPL source.
- Every layout idea below is described in our own words and redrawn from scratch.
- Not done in this pass: no live web fetch was made. The sources list below is carried from `bmw-ista-architecture.md` and common public references. Claims marked (unverified) must be checked against a public source or a real trace before we rely on them.
- Competitor names appear here for comparison only. They never appear in public site copy.

## 1. What the professional suites have in common

Every workshop suite is a stack of five ideas. The layout differs, the ideas do not.

| Idea | What it means | Why it is hard to read |
|---|---|---|
| Car first | Nothing works until the car has an identity: VIN, build date, order (FA), installed modules (SVT) | Many screens are empty or greyed until a long identify step finishes |
| Tree of control units | Every module is a node. Under it: faults, live values, actuators, coding, info | Depth is 4 to 6 clicks. The same module appears in several trees |
| Guided plan vs raw job | A friendly "test plan" on top, a raw "call this job with these arguments" underneath | Two vocabularies for the same action |
| Everything is a log | Each action writes a line: request, reply, time, result | The log is the truth, the screens are a summary |
| Data is the product | Thousands of per-module descriptions keyed by software version | You see names that exist only because a data file says so |

## 2. ISTA / ISTA+ ("Rheingold") workflow

Public descriptions (see sources) agree on this order. Terminology in German first, English gloss second.

1. **Fahrzeugidentifikation** (vehicle identification). Read the VIN over the cable, or type it, or pick a model. The tool reads the vehicle order and decides the "Baureihe" (series) and model year. Until this passes, most of the app is unavailable.
2. **Fahrzeugauftrag (FA)** (vehicle order). The list of option codes the car was built with. Shown as a flat table of short codes with text. Used to decide which modules should exist.
3. **Verbau** / **Steuergeräteliste** (installed module list). The tool asks the gateway which modules answer and compares with the order. Output is a list: address, short name, long name, and a status: answered, did not answer, expected but missing.
4. **Fehlerspeicher** (fault memory). Per module and for the whole car. Rows hold a numeric code, a text, a count of how often, a "present now" or "stored" flag, and an environment block (**Umweltbedingungen**: mileage, voltage, temperature at the time).
5. **Funktionsstruktur** (function structure). A tree of the car by function (lights, climate, drive), not by module. Click down to a function, the tool tells you which module serves it and which tests exist.
6. **Prüfplan** / test plan. A scripted guided flow, linked from a fault code. Steps, questions, measurements, "replace part" outcome. This is the part most like a wizard.
7. **Servicefunktionen** (service functions). Actions that change the car: reset adaptations, register a battery, bleed brakes, initialise a sensor. Each is a named job with a pre-check.
8. **Istwerte** (actual values, live data) and **Stellglieder** (actuators, component tests). Per module lists of readings, and switches that drive an output on the car.
9. **Messtechnik** (measurement). Multimeter and oscilloscope panes using a separate hardware module. Out of scope for us.
10. **Dokumentation**: wiring diagrams, repair instructions, technical data, bulletins. Out of scope for us. We can link, not mirror.
11. **Diagnoseprotokoll** (diagnosis log / report). A saved record of what was read and done. This is the audit trail, and it is the part we should copy in spirit.

How it feels (from public screenshots and descriptions, no copy):

- A narrow left column of steps, a large middle work area, a bar of icon buttons on top.
- Dense tables with small text, grey headers, many columns, few colours except red and amber for status.
- A "wait" state is common: a spinner with a module name while it reads.
- Terms stay in the language of the data file. Many fault texts and module names are German or short German-style abbreviations, even on English installs (unverified for the exact mix).
- Sections 2 to 4 describe what public write-ups say, from memory of those descriptions. The step order and the claims about how each tool feels are (unverified) until a public page is recorded for each. Nothing in our screens reproduces their layout; the German words are vocabulary only.
- Two ways to do one thing: the guided test plan and the module-level list. Experts use the latter.

## 3. E-Sys workflow

E-Sys is a developer tool, not a guided one. Public coding guides describe it as a short strict sequence.

1. **Connect.** Choose an interface profile (ENET cable, IP address of the gateway, port, a "target selector" naming the series). One connect button. A status line shows connected, plus the gateway address.
2. **Read SVT** (**Soll-Verbau-Tabelle** / installed software table, "actual" vs "target"). Shows every module with its software parts (SWE) and versions. Read it before anything else.
3. **Read FA.** Vehicle order, as a tree of option codes. Can be edited and written back only for coding purposes, and mistakes here lock the car out of consistent coding (public warnings are common).
4. **Coding view.** Pick a module, open its **CAFD** (coding data file for that function group). The tool shows a tree of named parameters (**FDL**, function data list). Each leaf has a name, a current value, an allowed list of values. Expert mode shows the underlying bytes.
5. **Write the change.** The tool writes the coding data (**NCD**, a coded data file for a module) after the FA is consistent.
6. **TAL** (**Transaktionsliste** / transaction list). A computed plan of what must be flashed or coded to get from the current state to a target. Run it with a progress bar. Failure leaves a log, and sometimes a module in a half-flashed state.

How it feels:

- A tree on the left (modules and their coding groups), a detail panel on the right, a console at the bottom that streams every request and reply.
- Almost no help text. Names are terse parameter names, often German, with an English meaning only in community lists.
- The risk is visible and unexplained. The tool does not stop you.

Takeaway for us: tree plus detail plus streaming console is the right skeleton. We add the guard rails E-Sys lacks, without hiding the structure.

## 4. INPA, NCS Expert, WinKFP, Tool32

These are the older engineer tools, still the clearest "feel".

| Tool | Shape | What the user sees |
|---|---|---|
| INPA | Scripted menus per car family | A text-mode style grid: a list of modules (function keys F1 to F10 across the bottom), then a screen of live values per module, plain green or red fields, fault list in a box |
| NCS Expert | Coding by file | Profile, vehicle order file, choose "process ECU", pick modules, a long text trace of what was read and changed, a separate window to edit values by name |
| WinKFP | Flash programming | Pick a module and a data set, a single big progress bar, a log line per block |
| Tool32 | Raw job runner (EDIABAS) | Pick a module description file, pick a job from a list, give arguments as text, press run, read result sets as name/value lines |

Common traits (unverified for exact keys, true as a pattern in public descriptions):

- Function-key footer: the bottom bar names F1 to F10 for the current screen.
- No mouse needed. Arrow keys move through lists, Enter drills, Esc goes up one level.
- Result sets: a job returns a table of named results (name, type, value), not a pretty page.
- The log of the last job stays on screen until the next one.

## 5. Other professional tools (for contrast)

| Tool family | Shape | What to learn |
|---|---|---|
| Bosch ESI-style suites | Vehicle selector, then system list, then per-system faults and live values, plus repair database | A catalogue-first flow. Fault code leads to a repair article. We do not do repair articles |
| Autel / Launch pro scanners | Big tiles: Diagnosis, Special functions, Coding, Live data, Report | Shallow tiles on top, but a very long tree of special functions under them. The tile level is the "friendly" part we deliberately drop |
| Open-source readers (ediabaslib based apps) | Plain lists, a log, a raw job box | Closest to what we want: terse, honest, searchable |
| Hex/data tools (generic) | Byte grid, cursor, selection, diff | The model for our deepest level (byte, bit) |

## 6. Why they feel hard to navigate

These are the real sources of "woah, this is deep". Some are friction we should copy, some are friction we should not.

| Cause | Keep? | Notes |
|---|---|---|
| Depth: module > group > block > byte > bit | Keep | It is the true shape of the data. Hiding it is the "repackaged website" the owner does not want |
| Two vocabularies (German original, English gloss) | Keep, with a toggle | The raw term is the stable key. English helps |
| Identify-first gating | Keep, softened | We still need a car identity, but we show which gate is blocking and why |
| Slow reads with no feedback | Drop | We show a live request log so waiting is visible work |
| Same thing in several trees | Keep one, add jump links | A module reachable by address, by function, by fault |
| Unexplained danger | Drop | Terse does not mean silent. Risk is a one-line tag next to the action |
| No search | Drop | A command palette finds anything by code, name, address or DID |
| Mouse-only deep screens | Drop | Every pane is keyboard reachable |
| Stale data presented as live | Drop | Each value carries an age and a source |

## 7. Our clean-room equivalent

Working name for this mode: **Expert** (a mode of Pro, not a new product). The friendly screens stay in Pro as the "Simple" mode. Expert is the default for anyone who flips the switch, and the owner has asked for it to be the main feel.

### 7.1 Navigation model: five parts, always on screen

```
+---------------------------------------------------------------------------+
| STATUS STRIP  car VIN..  link ENET 192.168.x.x  bat 12.6V  KL15  job -  rw  |
+----------+------------------------------------------------+---------------+
| TREE     | WORKSPACE (tabs, split panes)                  | INSPECTOR     |
| car      |  [0x40 FEM > faults] [0x12 DME > DID F190] [..]|  selection    |
|  bus     |                                                |  details,     |
|   module |   dense table / hex grid / bit editor          |  raw, notes   |
|    group |                                                |               |
+----------+------------------------------------------------+---------------+
| LOG PANE   12:01:03.221  TX 6F 40 22 F1 90   RX 6F 40 62 F1 90 57 42 ..   |
+---------------------------------------------------------------------------+
| F1 help  F2 connect  F3 scan  F4 faults  F5 live  F6 code  F7 log  F9 raw  |
+---------------------------------------------------------------------------+
```

| Part | Job | Keyboard |
|---|---|---|
| Status strip | Always-true facts: car, link type and address, battery, ignition state, current job, read-only or read-write, lock owner | Click an item to open its pane. `Ctrl+L` focuses it |
| Tree (left) | The car as a tree. Four roots, see 7.2. Expand with arrows, Enter opens in a tab, Space previews in the inspector | Arrows, `/` filters the tree, `g` jump by address |
| Workspace (centre) | Tabs and split panes. Each tab is one object (a module, a fault list, a DID, a coding block). Split with `Ctrl+\`. Tabs are real addresses, so they can be reopened from history | `Ctrl+1..9` switch tab, `Ctrl+W` close, `Ctrl+Tab` cycle |
| Inspector (right) | Explains the current selection in layers: gloss, raw bytes, source, confidence, what writes it | `Tab` moves focus here, `i` toggles |
| Log pane (bottom) | Streams every request and reply, each tagged with the job and pane that caused it. Filter by module, service, result. Export | `Ctrl+J` toggles, `Ctrl+F` searches |
| Command palette | One box that does anything. Types are prefixes: `0x40` module, `F190` DID, `9C4A` or `P0420` fault, `read`, `clear`, `connect`, `diff` | `Ctrl+K` or `:` |
| Function-key footer | Names the F-keys for the current pane, in the old engineer-tool way | F1 to F12 |

### 7.2 The tree: four roots

| Root | Contents | Equivalent in the suites |
|---|---|---|
| **Link** (Verbindung) | Adapters, wired ENET, IP and port, serial, Wi-Fi, simulator, remote server profile | E-Sys connect profile, EDIABAS interface settings |
| **Car** (Fahrzeug) | VIN, order codes, build, mileage-at-read, installed module list, buses | ISTA identification, FA, Verbau |
| **Modules** (Steuergeräte) | One node per module. Children: Identity, Faults, Live values, Actuators (read-only by default), Coding, Raw services | Control-unit tree |
| **Work** (Arbeit) | Jobs, backups, journal, diffs, ignore rules, scripts, exports | Diagnoseprotokoll, TAL, vault |

Cross links: from any fault a jump to its module, from a module to its faults, from a coding block to the backup that holds it, from a log line to the pane that issued it. No separate "function structure" tree in v1. A "by function" filter on the Modules root gives most of the value.

### 7.3 Screen map

Each screen is a workspace tab. A pane never shows marketing text. One line of context at most, then data.

| # | Screen (tab) | German key term | Shows | Depth below it |
|---|---|---|---|---|
| 1 | **Connect** | Verbindung | Profiles table: type (ENET, K+DCAN, Wi-Fi, TCP, remote), host or port, source address, timeout, last result. Test button prints a handshake trace | Raw frame view of the handshake |
| 2 | **Car** | Fahrzeug | VIN, order codes with text, series, integration level if read, count of modules, last scan time and age | Order code > per-option notes |
| 3 | **Scan** | Verbau | Table of every address probed: address, name (short and long), answered or not, SW/HW numbers, expected-from-order flag, time to answer | Row > module tab |
| 4 | **Module** | Steuergerät | Header with identity (address, name, part number, SW, HW, serial) and sub-tabs: Identity, Faults, Live, Actuators, Coding, Services, Raw | Each sub-tab below |
| 5 | **Faults** | Fehlerspeicher | Table: code (hex and text form), German original text, English gloss, status byte as flags, count, first and last seen, source module. Environment block on expand | Row > status bits > environment record > raw reply |
| 6 | **Live** | Istwerte | Table of readings: name, DID or PID, raw bytes, decoded value, unit, age. Pin, graph, record to file | Row > raw bytes > bit field map |
| 7 | **Actuators** | Stellglieder | Catalogue of output tests with a risk tag. No send path in v1. Shows the exact request it would send | Request preview |
| 8 | **Coding** | Codierung | Tree of named blocks per module, each with current value and the backup it was read into. Edit view in 7.4 | Block > byte > bit |
| 9 | **Services** | Dienste | Catalogue of UDS services this module advertised or answered, with session needed and result codes seen | Service > sub-function > raw request builder |
| 10 | **Raw** | Rohdaten | Request builder for look services only. Cannot compose a changing frame, in any mode, with or without a job. Off while a job holds the car lock | Sent and received frame view |
| 11 | **Jobs** | Aufträge | Running and finished jobs, state machine, per-step result, checklist colours (see `pro-checks.md`) | Job > step > frames |
| 12 | **Backups** | Sicherung | Vault list: car, module, block, hash, age, verified flag. Diff two entries byte by byte | Backup > block > bytes |
| 13 | **Journal** | Diagnoseprotokoll | Append-only record of every action, with export | Entry > frames |
| 14 | **Rules** | Ignorieren | Ignore and filter rules (see 7.6) | Rule > matches |
| 15 | **Sources** | Datenquellen | Which data pack, version, licence and confidence each name came from | Pack > entry |
| 16 | **Network** | Netzwerk | IP and server section (see 7.5) | Listener > session > frames |

Mapping to what exists in Pro today: `Car` (identity and connection), `Faults`, `Coding`, `Backups`, history. Expert adds Scan, Module, Live, Services, Raw, Jobs, Rules, Sources, Network. The existing job engine, vault, checklists and gates stay underneath unchanged. Every Expert write still goes through them.

### 7.4 Depth: module > DID/DTC/coding block > byte > bit

The deepest levels are where Expert earns the name. Every value can be opened down to the bit, and every level shows the raw bytes next to the name.

| Level | Object | What the user can do |
|---|---|---|
| L0 | Car | Identify, list modules |
| L1 | Module (address) | See identity, session state, services answered |
| L2 | Data object | A DID (read-by-identifier), a DTC record, a routine, or a coding block |
| L3 | Bytes | Hex grid with offsets, ASCII column, per-byte tags (known, unknown, checksum, reserved), diff against any backup |
| L4 | Bits | Eight-cell bit view for the selected byte. Named bits where our pack knows them, "bit n unknown" where not |

Rules at each level:

- Names come from our own data packs with a confidence tag (simulated, unverified, bench-proven, car-proven). Unknown bytes are shown as unknown, never guessed.
- v1 has no edit mode: only an in-memory draft that is never sent. Later, "Make job from draft" opens a job, needs a verified backup, and the gates from `read-and-write-rules.md`; it accepts one pack option only. A drafted byte is shown as pending with the original beside it.
- Checksums: a byte range tagged as checksum shows "recalculated on write" with the algorithm named. A write that would leave a bad checksum is refused.
- Every level has a "copy as" action: hex string, JSON, request line. For notes, not for replaying blind.
- A **Reader** (how the tool reads) can be changed only for display: byte order, signed or unsigned, scale and offset, unit, and bit labels. Saved per module and software version as a local "view" file. This answers the owner's "how it reads things". It changes what we show, never what we send.

### 7.5 How to connect: wire, IP, servers

The Link root and Network screen make the connection layer explicit and editable. This is where the "bare level" lives.

| Profile type | Fields | Notes |
|---|---|---|
| **ENET wired** | Interface name, gateway IP (default for the car family), HSFZ port, tester source address, diagnostic address, timeouts, keepalive | Local network addresses only, as the Real car mode rules already say. Shows link-up state and the car's reported address |
| **K+DCAN / serial** | Port, baud, protocol, init mode | Planned, matches the K+DCAN transport on the roadmap |
| **Wi-Fi / ELM-style** | IP and port, init string, line ending | Slower, dropped frames likely. Read-only by default |
| **Bluetooth** | Device, channel | Same caveats |
| **Direct IP** | Host, port, protocol (HSFZ or DoIP), source and target address | Manual entry for bench modules and test rigs. Private ranges only |
| **Simulator** | Which simulated car, fault injection, latency | The safe default and the test harness |
| **Server / remote** | Port, shared token | A local read-only log viewer. Off by default. Binds 127.0.0.1 only; there is no LAN address option. Per the dev-box rules: any public path goes through the owner's tunnel setup, not opened by Pro. Never a write path |

Each profile has: **Test** (handshake with a full frame trace), **Raw console** (look services only, never a changing frame, off during a job), and **Trace to file**. A typed host or non-default address starts read only. More transports (replay, ICOM-type box, wireless ENET, DoIP) are in `expert-connections.md`.

Network pane extras: current sockets, bytes sent and received, round-trip time histogram, dropped-frame count. Matches the "link steadiness" idea already in `pro-checks.md`.

Open question for the owner: how far "servers" should go. Minimum is a read-only local log viewer. Maximum is a remote workshop session. We recommend the minimum for v1.

### 7.6 How to ignore things

Three separate kinds of "ignore", kept apart on purpose.

| Kind | Meaning | Scope | Limits |
|---|---|---|---|
| **View filter** | Hide rows in the display: a fault, a module, a log service | Local, per session or saved | Emissions codes are never hideable from the fault table. The strip shows "N hidden" so it is never silent |
| **Read ignore** | Skip a module or a DID during scan or live reads (it is slow, it wakes the car, it is not wanted) | Per profile | Skipped items show as "skipped by rule" in the scan table, not absent. Never applies to checklists, snapshots or clear reports: a skipped module is `unknown` to them, not clean |
| **Write ignore** | Not offered. "Ignoring" a check before a write is the behaviour the gates exist to stop | n/a | Refused. The Rules screen says so in one line |

Rules are plain lines in a file: scope, match, action, note. They are listed in the Rules tab with a match count. Rules can be exported and diffed.

### 7.7 Visual language: dense, terse, honest

Same family as Pro (dark, plain, rounded rectangles) but denser and quieter. No illustration, no empty-state marketing, no tooltips that repeat the label.

| Element | Rule |
|---|---|
| Typeface | Monospace for everything numeric: addresses, hex, codes, offsets, timestamps. A plain sans for German and English text only. One size step above the table text for headings, nothing larger |
| Density | Row height tight (about 22 px), three to eight columns per table, sticky header, zebra off, thin separators |
| Colour | Dark base. One neutral accent. Red only for failed, amber only for warn or pending, green only for passed. Almost no yellow, matching the existing style rule |
| Shape | Rounded rectangles on panes and tags, as elsewhere in Pro. Small glyphs in the strip. Icon tiles only in the link list (design page wins) |
| Codes | Always show both forms: numeric and text, for example `0x9C4A  FEM: Kurzschluss nach Masse` with gloss `short to ground` (a made-up example, not a real fault entry). Raw code first, in monospace. Unknown text shows `(no name)`, never a guess |
| Bytes | Space-grouped bytes (`22 F1 90`), offsets in left gutter, selected byte highlighted, changed bytes marked pending, unknown bytes dimmed |
| Language toggle | Three states: **Original** (as the module or pack names it, often German), **English** (our gloss), **Both** (original with gloss under). Persisted. A key (`L`) cycles. The original string is never discarded, so search finds either |
| Ages | Every live or read value shows how old it is. Over a threshold it dims |
| Status words | Short fixed words: `OK`, `WARN`, `FAIL`, `SKIP`, `WAIT`, `PEND`. No sentences in tables |
| Risk tags | `[R]` read, `[W]` stored option, `[B]` needs backup, `[X]` refused. One tag, in the same place on every action |
| Empty and error states | State fact and next key. `no scan yet  F3 to scan`. No apology copy |
| Motion | Minimal. Pane open and close follow the `/animations` rules at short durations. No loading skeletons on tables, a thin progress line and live log instead |

German terms we keep as primary labels (our own short glosses in parentheses). These are public vocabulary. The gloss text is ours.

| German | Our gloss |
|---|---|
| Fehlerspeicher | fault memory |
| Steuergerät | control unit, module |
| Verbau | what is fitted |
| Codierung | coding |
| Zusammenbau | assembly record |
| Fahrzeugauftrag | vehicle order |
| Istwerte | live values |
| Stellglieder | actuators |
| Funktionsstruktur | function tree |
| Diagnoseprotokoll | diagnosis log |
| Umweltbedingungen | fault context |
| Prüfplan | test plan |
| Servicefunktionen | service jobs |
| Sicherung | backup |
| Verbindung | link |
| Aufträge | jobs |
| Ignorieren | ignore |
| Datenquellen | data sources |
| Rohdaten | raw |
| Netzwerk | network |

### 7.8 Keyboard and command model

| Key | Action |
|---|---|
| `Ctrl+K` / `:` | Command palette |
| `/` | Filter in the current table or tree |
| `g` then an address | Jump to a module, for example `g 40` |
| `Enter` / `Esc` | Drill in, go up one level |
| `Space` | Preview in the inspector |
| `Ctrl+1..9` | Switch tab |
| `Ctrl+\` | Split pane |
| `Ctrl+J` | Toggle log pane |
| `L` | Cycle language: Original, English, Both |
| `F1` to `F12` | Footer actions for the current pane |
| `?` | Key help, one screen |

Palette verbs: `connect`, `scan`, `open`, `read`, `diff`, `export`, `filter`, `ignore`, `backup`, `restore`, `clear`, `code`. The last four only start a job and open its review. They never act directly. Typing a code (`P0420`, `9C4A`) or a DID (`F190`) opens it in a tab.

### 7.9 How "deep" is different from the website

| Website coder | Pro Expert |
|---|---|
| Fixed screens, one task each | Tree plus tabs, any object, any depth |
| Plain-language summaries | Raw first, gloss second |
| Pick an option | Open the block, see the bytes and bits, see what a change would be |
| Read-only | Read-write behind the job engine, gates and vault |
| Connection is hidden | Connection is a profile you can edit and trace |
| No log | Live request log with filters and export |
| One language | German original plus English gloss toggle |

The test for "not a repackage": a new user opens Expert and sees at least three panes at once, a tree they have to expand, and hex. The first useful thing takes a few keystrokes, and the app tells them which.

## 8. Safety stays in. The terse surface does not weaken it

- Expert uses the same job engine, vault, gates, checklists, car lock and Real car mode as the simple Pro screens. See `pro-coder-architecture.md`, `pro-checks.md`, `read-and-write-rules.md`.
- The Raw tab can never send a write, clear, session change or reset, even with a job open. A changing frame exists only as a step the job runner builds. No free "send bytes" call is added to the app contract. The console and probes are off while a job holds the lock.
- Modules on the read-only list (airbag, brakes and stability, steering, driver assist, car access, immobiliser) stay read-only in Expert. The tree shows them with `[X]`.
- Emissions codes cannot be hidden by a view filter or a rule.
- Expert is for reading deeper and editing with proof. It is not a way around the gates.

## 9. Build order (superseded by the slice table in the design page)

Waits for the `pro-safemode` branch to merge, because both touch Pro screens.

1. Shell: status strip, tree, tabs, log pane, palette. Fed by existing Pro calls only.
2. Scan, Module, Faults tables with both code forms and the language toggle.
3. Live values and the Raw read-only builder.
4. Byte and bit views for coding blocks, read-only, with diff against backups.
5. Edit mode wired to the existing coding job.
6. Link profiles and trace to file. Network pane.
7. Rules tab. Sources tab.
8. Server option, last, and only if the owner wants it.

## 10. Open questions for the owner (consolidated in the design page, section 13)

1. Is Expert a switch inside Pro, or does it replace the simple screens? We recommend a switch, Expert default.
2. How far should "server" go: local log viewer only, or a remote workshop session?
3. Should German original be the default language or English? We recommend Both.
4. Do we want a function-key footer (old engineer-tool feel) or only the palette?
5. Which modules on the owner's F30 320i matter first for byte-level work? The body module (FEM, 0x40) is the only coded one today.

## Sources

Carried from `bmw-ista-architecture.md`, which holds fuller notes and caveats. Licences are the site's own terms or the repository licence. We read descriptions only and copied nothing.

1. ISTA, EDIABAS, E-Sys public descriptions and glossary: https://antoniovazquezblanco.github.io/BMW-Hacking/glossary (community docs, check repo licence)
2. FA, SVT, CAFD, FDL, TAL coding workflow discussion: https://www.bmw-syndikat.de/bmwsyndikatforum/topic_p359056_E-Sys_Fehlermeldung_PSdZ_Error_Baureihenuebergreifendes.html (forum, text not reproduced)
3. ISTA-D, ISTA-P, Rheingold enthusiast descriptions: https://techroute66.com/de/?p=16615 and https://www.bmw-syndikat.de/bmwsyndikatforum/topic399318_How_to_Use_BMW_ISTA_P_to_Program_and_Code__Codierung__Diagnose_und_Programmierung.html (forum and vendor page, secondhand)
4. ediabaslib (job and interface structure): https://github.com/uholeschak/ediabaslib (GPL-3.0, read for ideas only, no code taken)
5. EdiabasX interpreter reference: https://emdzej.github.io/ediabasx-docs/reference/interpreter.html (check licence before any reuse)
6. HSFZ in Scapy: https://scapy.readthedocs.io/en/latest/api/scapy.contrib.automotive.bmw.hsfz.html (GPL-2.0, protocol facts only)
7. ELM327 HSFZ notes: https://quantexlab.com/en/develop/elm327_hsfz.html (vendor notes)
8. DoIP primer: https://python-doipclient.readthedocs.io/en/latest/automotive_ethernet.html (MIT)
9. odxtools: https://pypi.org/project/odxtools (MIT)
10. INPA, NCS Expert, WinKFP, Tool32, Bosch ESI, Autel and Launch layouts: general public knowledge from product pages, manuals and forum posts. No single source cited. Treat the function-key footer and tool shapes as (unverified) until a public page is recorded here.

Not used and not to be used: BMW, ISTA, E-Sys, INPA, NCS Expert, WinKFP data files, fault tables, wiring data, screenshots, or text, or any leaked or pirated copy of them.
