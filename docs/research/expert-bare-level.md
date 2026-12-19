# Expert mode, bare level: what the bytes mean and what the screen must show

Research and design note, 2026-12-18. Branch `pro-expert-design`. Docs only.

**Precedence:** `docs/design/pro-expert-mode.md` wins on any conflict. Reviewed 2026-12-18. Added there: one queue with jobs, console off while a job runs, rules never reach checks, typed hosts start read only, look-only channel names must avoid the contract word list.

**Clean-room.** Everything here is our own wording of public standards and public descriptions. Nothing is copied from BMW, ISTA, E-Sys, or any GPL or proprietary source: no text, screenshots, icons, data files or code. Numbers marked "standard" come from the public ISO and SAE documents (summarised on the sites in section 12). Numbers marked "observed" are only ours, from our own captures, and must be proven on the bench before use. BMW-specific items are high level on purpose.

**Scope.** What a deep tool must expose, then our "bare view" screens. It builds on `docs/design/pro-coder-architecture.md`, `pro-checks.md`, `failsafe-coding-spec.md` and `docs/research/deep/bmw-enet-hsfz-wire-protocol.md`. Nothing in the Pro UI is edited by this note. Safe mode is being built on branch `pro-safemode`; where this note says "safe mode" it means the existing per-connection real-car switch plus whatever that branch adds. Reconcile names after it merges.

**Owner brief in one line.** Make Pro feel like a workshop tool with depth: raw codes, raw bytes, addresses, connection details, and real consequences. It must not read like a friendlier copy of the public site.

---

## 1. The stack, bottom to top

| Layer | What it is | Where we see it |
|---|---|---|
| Wire | OBD pin 8 activates Ethernet (ENET cable), or CAN pins for older and adapter paths | Link panel |
| Framing | HSFZ over TCP 6801 on ENET (4-byte length, 2-byte control word, 1-byte source, 1-byte target). ISO-TP on CAN | Frame console |
| Addressing | 1-byte module address (tester is 0xF4 per our research). Gateway routes to buses | Module map |
| Service | UDS (ISO 14229-1): one service id byte, then parameters | Frame console decode |
| Data | DIDs, DTCs, routines, coding blocks | DID browser, DTC table, block editor |
| Meaning | Names, scaling, option labels. Ours, from packs. Optional and labelled with confidence | Overlays |

The rule for the screens: **always let the user drop one layer down.** Every decoded row has a "show bytes" toggle. Every raw row has a "decode" toggle. Nothing is only available decoded.

### 1.1 ISO-TP (ISO 15765-2), the part under CAN

ISO-TP splits a UDS message over 8-byte CAN frames. The first nibble of the first data byte says what the frame is.

| First nibble | Frame | Rest of the frame |
|---|---|---|
| 0 | Single frame | Low nibble is the length (1 to 7 with classic CAN) |
| 1 | First frame | Low nibble plus next byte give a 12-bit total length, then the first 6 data bytes |
| 2 | Consecutive frame | Low nibble is a counter 0 to F that wraps, then up to 7 data bytes |
| 3 | Flow control | Low nibble: 0 continue, 1 wait, 2 overflow. Then block size, then minimum gap between frames (0x00 to 0x7F is milliseconds, 0xF1 to 0xF9 is 100 to 900 microseconds) |

The receiver sends flow control after a first frame. A wrong counter, a missing flow control or a timeout ends the transfer. The console must show these frames and mark a broken sequence in red. On ENET the TCP stream does this job, so no ISO-TP appears; the console shows HSFZ instead. The CAN addressing detail (BMW commonly puts the target address in the first data byte, "extended addressing") is public but not confirmed by us on a car. Mark it unverified.

### 1.2 UDS message shape (ISO 14229-1)

- Request: service id, then parameters.
- Positive reply: service id plus 0x40, then data. Example: request 0x22 gets 0x62.
- Negative reply: 0x7F, the service id that failed, then a negative response code (section 5).
- Sub-function byte: bit 7 (0x80) means "do not send a positive reply". Our tool must show that bit on its own, because a "silent success" is easy to misread.
- Timing, standard defaults: reply expected within about 50 ms (P2), within about 5 s after a "pending" reply (P2 star). A session with no traffic falls back to default after about 5 s (S3). These are starting points; BMW values are not confirmed.

---

## 2. The services we must understand

| Service | Name | Look or change | Parameters worth decoding | Pro stance |
|---|---|---|---|---|
| 0x10 | Diagnostic session control | Session change | 01 default, 02 programming, 03 extended | Link manages it. 01 harmless. 03 is a state change. 02 (programming) never sent: flashing is out of scope |
| 0x11 | ECU reset | Change | 01 hard, 02 key off/on, 03 soft | Job step only, never from the console |
| 0x14 | Clear diagnostic information | Change | 3-byte group of DTC. FFFFFF means all | Only through the clear job (snapshot first) |
| 0x23 | Read memory by address | Look (in today's `nrc.ts` list) | Address and length | Allowed by the current list. Revisit before exposing a free address box: some modules gate it, and a large read is slow. Not in probes |
| 0x19 | Read DTC information | Look | Sub-function 01 count by status mask, 02 list by status mask, 03 snapshot record ids, 04 snapshot data of one DTC, 06 extended data, 0A list of supported DTCs | Always allowed |
| 0x22 | Read data by identifier | Look | One or more 2-byte DIDs | Always allowed. Multi-DID in one request allowed |
| 0x27 | Security access | Unlock | Odd sub-function asks for a seed, even sends the key | **Never sent from the console.** We hold no keys and never guess them (see `nrc.ts`: 0x33 to 0x37 stop the job) |
| 0x2E | Write data by identifier | Change | DID, then data | Only as the write step of a coding job |
| 0x31 | Routine control | Change | 01 start, 02 stop, 03 results, 2-byte routine id | Job step only. Results (03) may be a look; treat as change until proven per routine |
| 0x3E | Tester present | Look | 00, or 80 for no reply | The link sends it; shown in the console, dimmed |
| 0x85 | Control DTC setting | Change | 01 on, 02 off | See section 6. Not a button |

Anything not in the table is "change" by default. That is what `changesCar()` in `packages/core/src/pro/nrc.ts` already does: it keeps a short list of looking services and treats everything else, including services nobody listed, as a change that is never retried.

---

## 3. Reading a DTC, byte by byte

### 3.1 The two shapes

- **Two-byte SAE form (J2012, OBD-II).** Mode 03 (stored), 07 (pending), 0A (permanent) return 2 bytes per code. Bits 15 and 14 pick the letter: 00 P (powertrain), 01 C (chassis), 10 B (body), 11 U (network). Bits 13 and 12 are the first digit (0 to 3). The last three nibbles are hex digits. Example: 0x0133 reads P0133. Example: 0xC100 reads U0100.
- **Three-byte ISO form (UDS 0x19).** High byte, middle byte, then a **failure type byte** (the third byte says how it failed: open circuit, short to ground, signal out of range, and so on; the list is in the J2012 companion tables). Each record is these 3 bytes plus 1 **status byte**, so 4 bytes per code. Manufacturer modules are free to use any 3-byte value, and BMW fault codes are commonly shown as a 6-digit hex number that does not map onto a P, C, B or U code. Our table never invents a letter for a code that does not map. It shows the hex and, if a pack knows the text, the text.

### 3.2 The status byte (ISO 14229-1, bit 0 is the least significant)

| Bit | Mask | Name | Plain meaning |
|---|---|---|---|
| 0 | 0x01 | testFailed | The test fails right now |
| 1 | 0x02 | testFailedThisOperationCycle | It failed at least once since this ignition cycle began |
| 2 | 0x04 | pendingDTC | Failed, not yet confirmed (a first-time failure on some strategies) |
| 3 | 0x08 | confirmedDTC | Stored. It failed enough times to be kept |
| 4 | 0x10 | testNotCompletedSinceLastClear | The test has not run since the last clear |
| 5 | 0x20 | testFailedSinceLastClear | It failed at least once since the last clear |
| 6 | 0x40 | testNotCompletedThisOperationCycle | The test has not run this cycle |
| 7 | 0x80 | warningIndicatorRequested | The module wants a lamp on |

How to read it:

- 0x09 = bits 0 and 3: failing now and stored. A live fault.
- 0x08 = stored only. It happened and is not failing now: history.
- 0x2F = testFailed, failed this cycle, pending, confirmed, failed since clear: a fresh, active fault.
- 0x50 = test not completed since clear and this cycle, not failed: a monitor that has not had a chance to run. **This is not "clean".** Pro already refuses to call a module that did not answer clean (rule R5); the same applies to tests that have not run.
- The availability mask in the 0x19 reply tells which bits this module supports at all. A bit outside the mask means "not tracked", not "zero".

### 3.3 What a request and reply look like

```
tx  19 02 09              list codes whose status matches mask 0x09
rx  59 02 FF  C1 00 AF 09  ...
        |  |   |  |  |  |
        |  |   |  |  |  status byte (4th byte of the record)
        |  |   +--+--+-- the 3 DTC bytes
        |  +-- availability mask (which status bits this module keeps)
        +-- sub-function echo
```

All example bytes and codes here are made up for illustration. They are not captured from a car.

### 3.4 The DTC table must show

One row per record: module address and name, raw three bytes in hex, raw status byte in hex and as eight bit cells (lit or dark, each labelled on hover), SAE form if it maps, a pack text if one exists (with its confidence), freeze-frame and extended data indicators, first seen and last seen, and a snapshot id. Sorting by status bit ("show all with warningIndicatorRequested") is a first-class filter. The deeper view of one code opens 0x19 sub-function 04 and 06 and shows each returned byte with its offset.

OBD-II emissions codes (modes 03, 07, 0A) have their own tab, because **mode 04 clears more than codes**: it also resets readiness monitors and stored freeze frames, and permanent codes (0A) can only clear when the car itself re-tests clean. The tab says so next to the clear button and keeps the existing rule: no readiness spoofing, no masking.

---

## 4. Reading and decoding a DID

A DID is a 2-byte identifier for a piece of data inside a module. ISO 14229 reserves ranges. The standardised identification block sits near 0xF1xx. The ones people see most:

| DID | Standard meaning |
|---|---|
| F186 | Active diagnostic session |
| F187 | Spare part number |
| F189 | Application software version |
| F18A | System supplier identifier |
| F190 | VIN |
| F191 | ECU hardware number |
| F193 | ECU hardware version |
| F194 / F195 | Supplier software number / version |
| F197 | System name |
| F19D | ECU installation date |
| F400 to F4FF | Mirrors of OBD-II parameter ids, so one OBD id 0xNN reads as DID 0xF4NN |

Everything else is manufacturer-defined and differs per module and per software version. A DID may exist in one extended session and not in the default one (the module then answers with a session or conditions refusal).

### 4.1 The decoder pipeline the browser shows

1. **Raw.** The reply bytes after the 3-byte header (62, DID high, DID low). Show hex, length in bytes, and the same bytes as ASCII if they are printable.
2. **Length check.** If a pack gives an expected length, compare. A mismatch is shown and blocks decoding, not hidden.
3. **Interpretation.** From a pack entry only: type (unsigned, signed, bit field, ASCII, BCD, enum), byte order, and bit width.
4. **Scaling.** `value = raw * factor + offset`, with unit. Public example from OBD-II: engine speed is the two bytes A and B as `((A * 256) + B) / 4` rpm, coolant temperature is `A - 40` degrees C.
5. **Meaning.** An enum label or note.

A DID with no pack entry still shows steps 1 and 2 and the ASCII view. It never shows a made-up unit.

### 4.2 The browser

- Read-only by default and read-only in the code path: the browser can only build 0x22 requests. There is no write button in this view. The write button belongs to the coding job screen (section 9).
- **Probe (unverified that reading unknown DIDs is side-effect free on every module):** a scan of a range for one module (for example F100 to F1FF) shows which DIDs answer, which refuse (with the negative code), and which give nothing. Probing sends only 0x22. It is rate-limited (default 20 requests a second, configurable down) because a busy gateway is a real thing, and it stops on the first sign of trouble such as a 0x21 repeat or a rising reply time.
- **Pin and watch:** pin up to 8 DIDs and poll them. Polling slower than a few times a second, and never during a job.
- **Compare:** read the same DID now, from a backup, and from the simulator, side by side with changed bytes highlighted.

---

## 5. Negative response codes

The console decodes the third byte of a `7F` frame. The code and its meaning are standard. The "what we do" column mirrors `nrcPolicy()`.

| NRC | Standard name | What we do |
|---|---|---|
| 0x10 | General reject | Stop |
| 0x11 | Service not supported | Stop, mark unsupported on this module |
| 0x12 | Sub-function not supported | Stop |
| 0x13 | Incorrect message length or invalid format | Stop. Show the sent length against the expected one |
| 0x14 | Response too long | Stop |
| 0x21 | Busy, repeat request | Read: ask again up to 3 times (50, 100, 200 ms). Write: never |
| 0x22 | Conditions not correct | Stop. Fix ignition, engine, battery or session |
| 0x24 | Request sequence error | Stop |
| 0x25 | No response from subnet component | Stop |
| 0x26 | Failure prevents execution | Stop |
| 0x31 | Request out of range | Stop. The layout may be wrong for this car |
| 0x33 | Security access denied | Stop. No keys, no guessing |
| 0x35 | Invalid key | Stop, do not retry |
| 0x36 | Exceeded number of attempts | Stop. Module may lock for a while |
| 0x37 | Required time delay not expired | Stop |
| 0x70 to 0x73 | Upload or download, transfer, programming failure, block sequence | Stop. Flashing is out of scope, so seeing these is itself a warning |
| 0x78 | Response pending | Wait for the final reply up to a limit. For a write that ends without a reply: read back, never resend |
| 0x7E / 0x7F | Sub-function / service not supported in active session | Stop. Show which session we think we are in |
| 0x92 / 0x93 | Voltage too high / too low | Stop. Connect a charger |

The console shows the code in hex, the standard name, our policy class, and (when the pack knows) the module's own wording. A code we do not know is shown as "0xNN unknown" and is treated as stop.

---

## 6. "Ignoring" a fault: what is legitimate

"Ignore" means four different things. The screen must name which one the user is doing. Pro offers the first two freely, the third inside a job only, and never the fourth.

| # | What it does | Legit? | How Pro does it |
|---|---|---|---|
| A | **Hide in our screens.** A local filter: a code is greyed or hidden in Pro's own tables | Yes | Stored in our settings, per car and per code. A banner shows "N hidden by you" so nothing is silent. The module and the car are untouched. One click shows them again. Never applied to the snapshot, the exports or the clear report: those always hold the full list |
| B | **Clear.** Service 0x14 or OBD mode 04 removes stored codes | Yes, after a repair | Existing clear job: snapshot first, three-way result, "came back" shown. Clearing loses status history and freeze frames, so the snapshot is the record. Codes return if the cause remains |
| C | **Suspend recording (0x85 off).** The module stops setting new codes for a while | Narrow | Not a button. Allowed only as a step in a published job that needs it, with: re-enable (0x85 01) as an undo step, auto re-enable on session end, a post check that setting is on again, and no emissions-related use. A module returns to default on reset, but the job must not rely on that. An "on" state that cannot be proven blocks the job's final report |
| D | **Stop the car recording or showing a fault.** Coding or patching away a monitor, a lamp, a readiness bit, or an emissions code; rewriting status bytes; faking a "ready" state | **Never** | Refused in code. Same line as `fault-handling.md` and architecture section 10: hiding in our screens is allowed, stopping the car from recording or showing it is not. Safety modules (airbag, brakes and stability, steering, immobiliser) are read only regardless |

"How to ignore" in coding terms (for example an option that disables a sensor check) is a coding change like any other: it must be a pack entry with proof, in a module not on the protected list, with a risk colour, and it goes through the job path. If it would hide an emissions or safety fault it falls under D.

---

## 7. Coding data blocks

Public descriptions agree on the shape, not the details, and the details are per module and per software version. Treat all of this as a model to verify, never as a fact about a given module.

```
module (address)
  block (a DID, or a coding area; has a length)
    byte offset
      bit field (bit start, bit count)
        option (name, allowed values, labels, default)
checksum (covers some of the bytes; stored in some of the bytes)
```

- A **block** is read and written whole. Writing a partial block is not a thing the module accepts as a rule, so every write carries the whole block, with the one changed field.
- A **field** is a position inside the block: byte offset, first bit, bit count, byte order for multi-byte values.
- An **option** gives the field a name and a table of allowed values with labels. BMW tools describe options by name in a per-module data file (public descriptions call these coding data files). We do not copy those files. Our entries are our own, per `pack-authoring.md`, each with a confidence level.
- Some blocks also carry a vehicle-order link: the car's own build list of options decides which values make sense. A coding value that contradicts the car's equipment is a reason to stop, not to proceed.
- Unmapped bytes exist in every block. An edit may never change them (the failsafe spec already says so: bytes outside named fields or the checksum are an error).

### 7.1 Checksums, and why a wrong one hurts

A block usually ends with, or contains, a check value computed over the other bytes. The module re-computes it when it starts and sometimes when it receives a write. The algorithm is not one thing. It may be a simple sum, a CRC with 16 or 32 bits, with its own start value, polynomial, final xor and byte order, and it may cover only part of the block. For BMW modules we do not rely on any single published algorithm.

A wrong value can do the following, depending on the module:

- The write is refused (best case; the reply is a format or range refusal).
- The write is accepted, the module re-checks at the next start, finds the block invalid, falls back to defaults or to an older copy, and sets a coding error. The car's functions change in ways nobody chose.
- The module does not start the affected function, or stays in a degraded state, until valid coding is written. Recovery then needs a good backup. That is why the backup step is not skippable.
- Newer cars may also sign coding data (unverified for the F30). We do not forge, bypass or work around a signature. If a block is signed and we cannot produce a valid signature, it is read only.

### 7.2 Our rule: no proven rule, no write

1. The checksum rule is a field of the pack entry: coverage (which bytes), location (which bytes hold it), algorithm and its parameters, byte order.
2. Before a rule may ever write, it must **reproduce the stored checksum of every real block we hold** for that module and version (backups, bench captures). The bare view shows this as a self-test: "rule matches 7 of 7 stored blocks". One miss disables writing for that entry. A pack with no rule, or an unproven rule, is read only.
3. The dry run builds the new block, recomputes the checksum with the rule, and shows both the data bytes and the checksum bytes in a separate colour.
4. After the write, the read-back block is checked again with the same rule, as in `pro-checks.md` (after-the-write list: block still has its length and checksum).
5. We never "fix" a checksum by guessing, and a user edit of the checksum bytes themselves is not allowed (they are computed, shown, and locked).

---

## 8. Logging raw frames

One logger sits inside `GuardedLink`, so nothing can reach the car without being logged, and nothing is logged that did not go through the link.

**Record format** (one JSON object per line, plus optional pcapng export for use in standard packet tools):

| Field | Content |
|---|---|
| t | Monotonic time in microseconds since session start, and wall clock time |
| dir | tx or rx |
| layer | hsfz, isotp, or uds |
| src, dst | Module addresses in hex |
| ctrl | HSFZ control word, or ISO-TP frame type |
| data | Hex bytes, whole |
| sid, nrc | Parsed fields when present |
| link | Reply time to the matching request, retries used, whether the reply matched (`answers()`) |
| job, step | Job id and step id when sent by a job. Empty for console looks |

**Handling:**

- Written to the vault's log folder next to the car's vault, mode 700, hash-chained like the other vault entries. Never deleted by the app.
- Always on during a connection, memory ring in the view (default last 10 000 frames), file on disk without a cap except free space, with the same disk-space check the checklist uses.
- Seeds and keys: any 0x27 data is redacted in the file and in exports. We hold no keys, but a user could attach another tool.
- VIN is stored locally. Exports replace it with a short hash unless the owner ticks "include VIN".
- Export of one job, one time range, or one module. A "replay in simulator" action loads a log into the simulator, so a capture from the real car can be tested without the car (this is how a rule gets proven).
- The same log is what the job report quotes: the written frame, the reply, and the read-back.

---

## 9. The bare view: screens

Style stays the existing Pro look (always dark, plain, rounded rectangles, icon tiles, almost no yellow) but with denser tables, monospace for bytes, and no sales language. Labels use the car's own terms and addresses. German or English module names come from the car or the pack, shown as-is, with no translation layer hiding them. Navigation is deep on purpose: car, module, service, record, byte. A command palette (type a module address, a DID, a code) and keyboard movement are expected. There are no wizards and no explanatory paragraphs in the bare view; the explanation is one hover away.

### 9.1 Raw frame console

- Table: time, direction, layer, source, target, hex (grouped as service id, parameters, data), decode, reply time. Rows are tx blue-grey, rx neutral, negative replies red with NRC name and our policy class.
- Filters: module, service, direction, only negatives, only changes, job id. Pause, search by hex pattern, bookmark a frame.
- Frame detail: byte offsets, each parameter named, HSFZ header fields, ISO-TP counters on CAN.
- **Compose** (look only, and off while any job holds the car lock or is mid-step, because even `0x10 01` would drop the job's extended session, and a console frame could land between a write and its read-back). A one-line input and a service picker. It builds only requests for services in the look set (0x19, 0x22, 0x3E, 0x23, standard OBD modes 01, 02, 03, 07, 09, 0A) and 0x10 01. It shows the parsed frame before it sends and sends on the user's click. Anything that `changesCar()` marks as a change, including 0x10 03, 0x11, 0x14, 0x27, 0x2E, 0x2F, 0x31, 0x34 to 0x37 and 0x85, **cannot be composed here**. The input says "this changes the car; build it as a job" and offers the job path (section 9.5), where the same frame can be a step. No override switch in v1.
- In simulator mode, compose works on the simulator, and tests can drive it.

### 9.2 DTC table

Section 3.4. Row detail opens the raw 0x19 replies. Actions: snapshot now, compare with a snapshot, hide in Pro (type A), export. **Clear** is a button here only as a link into the existing clear job, which plans first.

### 9.3 DID browser

Section 4. Tree by module, then DID. Columns: DID, name (if known), length, raw hex, ASCII, decoded value and unit, confidence tag, last read, source (live, backup, simulator). A source toggle swaps live for a backup so a user can read a backed-up block with the same decoder. Read only.

### 9.4 Coding block hex editor

- Hex grid with offsets, ASCII column, and a bit-field overlay from the pack: each named field is a coloured span, with its option name, current value and allowed values on hover. Unmapped bytes grey. Checksum bytes in their own colour, locked.
- Sources side by side: live, last backup, any other backup, pack default, simulator copy. **Diff** highlights changed bytes and shows the changed bits inside each byte, with the option names those bits belong to.
- Checksum panel: rule, self-test result (section 7.2), computed value, stored value.
- **Draft mode.** The user may change a bit or an option value to see the result. This only changes a copy in memory. Draft bytes are marked, never sent by this screen, and the checksum recomputes live. A draft is exportable as a file.
- **Edits are disabled** (grid read only, draft off) when: safe mode is on, real-car mode is off for a car adapter and the entry is not "simulated", the pack entry is read only, no proven checksum rule exists, the module is on the protected list, or another window holds the lock.
- The draft can become a write only by "Make job from draft" (section 9.5). It is accepted only if the diff maps to **exactly one** pack option and touches no unmapped byte. Otherwise the button is off and says which bytes are the problem (the existing one-change rule).

### 9.5 "What will be sent" preview, before arming

For any job (coding change, clear, undo, recover), the plan screen lists every frame the job runner will send, in order:

| Column | Content |
|---|---|
| # and step kind | check, read, backup, write, verify, report (the `StepKind` values) |
| Frame | Exact hex, with parameters named |
| Expect | The positive reply pattern, and what we do on each NRC class (retry or stop) |
| Retry | "may repeat" for reads, "never sent twice" for anything `changesCar()` |
| Bytes changed | For a write step, the old and new block with changed bytes and bits marked and the checksum bytes marked |
| Gate | Which check list item must be green before this step |

The preview is **produced by the same step builder that the runner uses**, not by a separate renderer, so what is shown is what will be sent. It carries a hash of the full frame list. The Arm control is tied to that hash. If the plan changes in any byte, the hash differs and the arm is void. The hash is also stored in the report, so a later reader can check that what ran matches what was shown.

Arm is a separate, deliberate control (typed phrase for amber and higher, per the risk levels). The preview itself can be opened and exported at any time, including in safe mode, because it sends nothing.

---

## 10. Every write-capable control goes through the existing layers

No control in the bare view may reach `GuardedLink` directly with a changing frame. The renderer has no such channel. It can only call the fixed Pro channels in `packages/desktop/src/pro/contract.ts`, whose parsers accept a plan or an apply, never raw bytes, and that contract has a test that bans channel names that sound like raw actions. New channels added for the bare view must be look-only (raw look, DTC raw, DID read, log read, preview) and must pass that test. "Edit" screens produce a plan request, nothing else.

The path of any change, and where each existing layer sits:

| Layer | Existing piece | What it does for a bare-view control |
|---|---|---|
| Safe mode and real-car switch | `gate.ts`: `assertWritesEnabled`, `WriteMode`, per-connection owner switch, F-series confirmation, `protectionOf` and its protected module list; plus the `pro-safemode` branch | Checked **first** and again at apply time. Off means editing controls are disabled in the UI and the main process refuses the apply. The UI state is a convenience; the refusal in main is the rule |
| Lock | `lock.ts`: per-car lease in the vault folder | Taken by any job that changes the car and released on every exit. The editor shows "held by another window" and disables edits. Read-only views never take it, so the console and tables keep working |
| Checklist | `checklist.ts`, `checks-lib.ts`, `lists.ts`: pre, in, post lists | Run before the first frame is sent, again before the first write, and again after. A blocking fail or an unknown stops the job with nothing sent. The preview shows each step's gate |
| Backup | `vault.ts`, the backup step of the job | Every block a job will touch is read twice, saved, re-read from disk, and hash checked before the first write. A hex-editor draft cannot skip this; it has no write path of its own |
| Guarded link | `nrc.ts`: `GuardedLink`, `nrcPolicy`, `changesCar`, `answers` | Applies the retry rules, refuses to resend a change, matches every reply to its request, and feeds the frame log |
| Job runner | `jobs.ts`: `JobRunner`, journal, rollback, cancel | The only code that sends a changing frame. Reads back, verifies, rolls back, and honours cancel and stopped put-back |

Control by control:

| Control | Lock | Checklist | Backup | Safe mode / real-car gate | Path |
|---|---|---|---|---|---|
| Frame compose (look only) | Must see the lock free or held by an idle window | Link check only | No | No (nothing changes), but off in a job | Same queue as jobs, GuardedLink, logged |
| DTC hide (type A) | No | No | No | No (local setting) | Local settings only |
| DTC clear | Yes | Yes, three lists | Fault snapshot | Yes | Clear job |
| Hex editor draft | No | No | No | No (memory only) | Nowhere. Not sent |
| "Make job from draft" | Yes | Yes | Yes, coding backup | Yes | Coding plan, then coding apply |
| Undo, recover, restore | Yes | Yes | Existing copy used and re-checked | Yes | Existing undo and recover paths |
| Routine control, reset, session, suspend (0x31, 0x11, 0x85) | Yes | Yes | As the job needs | Yes | Only as steps of a published job. Never raw |
| Security access (0x27) | n/a | n/a | n/a | n/a | Not offered. We hold no keys |

---

## 11. Connection view (wire, IP, servers)

The brief asks how to connect by wire or by IP. This is a single panel, not a wizard.

- **Transport rows:** ENET cable (HSFZ, TCP 6801), discovery (UDP 6811), DoIP (13400, only listed where a car or gateway offers it), serial or CAN adapters for older paths, and the simulator. Each row shows: host and port, link state, the last frames, round-trip time, packets lost, and the source and target addresses in use.
- **Manual entry:** the user may type a host and port. The app accepts only private or link-local addresses (`isLocalIpv4` also lets loopback through). That admits any LAN device, so a typed host starts read only and must answer a gateway identify before any write mode is offered. No public server is ever a diagnostic target. The panel says why in one line.
- **Gateway and routing:** a map of module addresses with which bus each sits on, as far as our own scan found. Unconfirmed items carry a mark.
- **Wireless adapters:** shown with a plain "no writes" note, as architecture section 6 says for clears.
- Anything proprietary about the adapter's own protocol stays out until our own captures show it.

---

## 12. Sources and licences

Standards are paid documents. We use only public summaries, and we copy nothing from them.

| Topic | URL | Licence or terms |
|---|---|---|
| UDS time parameters | https://uds.readthedocs.io/en/latest/pages/knowledge_base/time_parameters.html | Docs site, see site terms. Used for ideas only |
| UDS session management | https://pyudskit.readthedocs.io/en/latest/services/session-management/ | Docs site, see site terms |
| UDS NRC table | https://pyudskit.readthedocs.io/en/latest/reference/nrc-table/ | Docs site, see site terms |
| UDS NRC codes | https://www.rfwireless-world.com/terminology/automotive/uds-nrc-codes | Web page, ideas only |
| ISO-TP and UDS overview | https://uds.readthedocs.io/en/latest/ | Docs site, see site terms |
| ISO 14229-1, ISO 15765-2, ISO 15031, SAE J2012 | iso.org and sae.org catalogue pages | Paid standards. Not read in full, not copied |
| OBD-II modes and PIDs (public summary) | https://en.wikipedia.org/wiki/OBD-II_PIDs | CC BY-SA 4.0. Only facts used, in our words |
| DTC format (public summary) | https://en.wikipedia.org/wiki/OBD-II_PIDs and https://en.wikipedia.org/wiki/On-board_diagnostics | CC BY-SA 4.0. Facts only |
| BMW ENET and HSFZ framing | `docs/research/deep/bmw-enet-hsfz-wire-protocol.md` (our own note, with its own source ledger) | Own work |
| Coding failures and recovery (BMW, public) | `docs/research/deep/bmw-coding-failures-and-recovery.md` | Own work |
| Security and misuse | `docs/research/coding-security-failsafe.md` | Own work |

I could not confirm numbers marked "observed" or "commonly described" from any primary source in this pass. The URLs above were named from earlier project research and general knowledge; they were not re-fetched here, so check each page before quoting a figure from it in a pack.

---

## 13. Open questions for the owner

1. **Raw writes.** v1 has none: a changing frame can only be a job step. An "expert raw write" with the full pipeline around it (backup, lock, checklist, typed phrase) is possible later. Do you want it designed, or never?
2. **0x10 03 in the console.** We treat it as a change today (the existing rule only lets 0x10 01 through). Some reads may need the extended session. Allow it in the console in real-car mode, with the link sending the return to default after a short idle?
3. **Hide in Pro (type A).** Per car and per code, or global per code? Default is per car.
4. **Checksum proof bar.** Seven of seven stored blocks is a proposal. How many real blocks do we need before a rule may write?
5. **German labels.** Show module and option names as the car or the pack gives them, with an English hover? Or English first?

---

## 14. Build order (superseded by the slice table in the design page; kept for reference)

1. Frame logger inside `GuardedLink` and the console (read only, no compose). Log file, hash chain, redaction.
2. DTC table with raw bytes, status bit cells and filters. Reuse the existing fault read; add the raw record to its result.
3. DID browser and probe, 0x22 only, with the decoder pipeline and pack entries.
4. Compose for look-only services.
5. Hex viewer with diff against backups and the checksum self-test. No draft yet.
6. Draft mode and "make job from draft", with the one-option rule.
7. "What will be sent" preview with the frame hash, tied to arm.
8. Connection panel.

Each step is simulator first. Nothing in this list touches a real car until the owner's per-connection switch and the real-car acknowledgements are on, as today.
