# OpenDiag Pro journey v2: from "the light is on" to "proven fixed"

Design note, 2026-12-24. Docs only, nothing built yet. Written from three research notes (`docs/research/ista-usage-process.md`, `ista-fault-to-fix-path.md`, `ista-competitive-gaps.md`) and from reading our own code in this branch. Nothing from ISTA, E-Sys or any BMW software or data was downloaded or copied. All ISTA behaviour below is our paraphrase of public pages, tagged **[multi]**, **[single]** or **[guess]** as in those notes. Sections about our own code are facts about this repo at the time of writing and carry no tag.

Why this exists: the owner found the Expert UI too flat. It is a tab bar over one module. It has no journey from identify, to choose a control unit, to choose a function. And the owner wants the tool to know how to reach any fault, not one hard-coded airbag code.

Hard limits that apply to every step (from `SAFETY.md` and `packages/core/src/pro/gate.ts`): no flashing or programming, no security-access bypass, emissions codes never hidden, airbag, brakes, steering, driver-assist and immobiliser modules are read-only, and every write goes through the existing guards (`ceiling.ts`, `gate.ts`, `clear.ts`, `jobs.ts`).

---

## 1. The recommended journey

Eight stops. Stops 1 to 7 only read. Stop 8 exists only when a change is needed and the guards allow it.

```
 1 Connect -> 2 Identify -> 3 Health scan -> 4 Pick a problem  -> 5 Function menu
                                              or pick a unit  \
                                                               -> 6 Guided investigation
                                                                     -> 7 Re-test + proof report
                                                                           -> 8 Guarded job (only if needed)
```

### Stop 1. Connect

What the owner sees: one line per adapter that was found, a plain status ("cable found, car answering"), and a battery voltage reading before anything else.

```
+--------------------------------------------------+
|  Connect                                         |
|  [ENET cable]  car answering         12.6 V  OK  |
|  Real car mode: OFF (read only)                  |
|                                    [ Continue ]  |
+--------------------------------------------------+
```

- Exists: connection panel `Connection` in `packages/desktop/pro-ui/src/screens.tsx`; link screen `expert/link-screen.tsx` with `link-rules.ts`; adapter gate `packages/core/src/pro/gate.ts`; voltage check `packages/core/src/pro/checks.ts` (`MIN_VOLTS` 12.5, `readChecks`).
- New: when connection fails, say why in plain words and in order of likelihood. Public ISTA how-tos say wrong interface, a leftover network setting or a second network adapter are the usual causes, and the car is rarely the cause [multi]. Check what `link-screen.tsx` and `link-rules.ts` already say before adding a "why it failed" list; we have not confirmed it covers these causes.
- Simplifies versus ISTA: no virtual machine, no static address setting, no antivirus exclusions [multi on ISTA pain].

### Stop 2. Identify the car (automatic, owner confirms)

```
+--------------------------------------------------+
|  Is this your car?                               |
|  2017 BMW 320i  (F30)   VIN ...12345             |
|  Source: read from the car. Equipment: not read. |
|            [ Yes, that is my car ]  [ No ]       |
+--------------------------------------------------+
```

- Exists: VIN read and decode (`packages/core/src/vin.ts`, `vpic.ts`, `vehicle-order.ts`); `Car` screen in `screens.tsx`; the "right car" step in `checks.ts` (`rightCarStep`); the vault keys history by car.
- New: one explicit confirmation, and a "what we know / what we do not" line. ISTA offers four identify routes (read the car, type the VIN, pick features by hand, reopen an old job) [multi, from BMW manuals]. We keep two: read the car, or open a saved car from history. Typing the VIN is out because without a car there is nothing to read.

### Stop 3. Whole-car health scan

The scan is the one big wait. It reads the module list and every module's fault memory in one pass, then shows a grouped answer. This replaces ISTA's control-unit tree as the first screen [guess that this is better; the tree is well liked, see section 2].

```
+--------------------------------------------------------------+
|  Health scan  (2 min 10 s)        14 modules answered, 1 silent |
|                                                                |
|  NEEDS ATTENTION                                               |
|   ! Airbag system     1 fault, failing now        [Investigate]|
|     Warning light on the dash is explained by this.            |
|  RESULT OF OTHER FAULTS (may be knock-on, still listed)               |
|   . Comfort unit  "lost message from gateway"          [Why?]  |
|  STORED, NOT HAPPENING NOW                                     |
|   . Comfort access  2 old entries                      [Look]  |
|  ENGINE (emissions codes are always shown)                     |
|   . none                                                       |
|  [ By module list ]  [ Save this scan ]                        |
+--------------------------------------------------------------+
```

- Exists: module scan `packages/core/src/scan.ts` (`scanPlan`, `scanModules`), UI `expert/scan-pane.tsx` and `scan-rules.ts`; fault reads `packages/core/src/pro/faults.ts` (`readModuleFaults`, `readFaultContext`); code meaning `dtc-text.ts`, `dtc-detail.ts` (status flags); module names `module-names.ts`; saved scans `packages/core/src/pro/vault.ts` (`fault-snapshot` kind); report text `packages/core/src/report.ts`.
- New (slice B in section 5): one "whole-car faults" read that runs `readModuleFaults` on every module that answered, saves the result as the "before" copy, and groups it into four bands: needs attention, result of other faults, stored not happening now, engine. The grouping uses the triage rule in section 3, step 3.
- Rule: a silent module is shown as "did not answer", never as "no faults" (already true in `faults.ts`). If only one or two modules answer, say "check the cable or the gateway first" [single on ISTA, guess that it generalises].
- Rule: emissions codes are never moved out of sight; the engine band is always on screen even when empty.

### Stop 4. Pick a problem, or pick a control unit

Two doors, same destination:

```
 What do you want to look at?
  [ A warning light or a fault ]     [ A control unit (14 found) ]
   - Airbag light is on              Engine (DME)        0 faults
   - Fault from the scan             Airbag (ACSM)       1 fault
   - Something else (symptom list)   Brakes/stability    0 faults
                                     ... only modules this car has
```

- Exists: module tree and list in `expert/model.ts` (`moduleNode`, `addressOfId`), built from the car's own scan.
- New: the "problem" door. The lamp or symptom list maps to a system, the system maps to its module, and the module opens at its faults. ISTA has a layered symptom picker too, and its training advises picking symptoms to shorten the suspect list [single] [competitive doc: Bosch also offers "start from the system" and browsing without a car, single]. Ours must not hard-code one lamp. The symptom list is data (system names plus the module class from our module table), and the path "lamp -> system -> module -> faults" is the same for any system.
- The module catalogue shows only modules the car answered, plus clearly marked "not answering" ones. Hundreds of choices become about a dozen [guess, correct as long as the list comes from the car].
- Unknown modules stay visible as "present, not documented" (section 4).

### Stop 5. Function menu for one control unit

```
 Airbag system (0x01)  [read only]
  Faults        1 stored            -> Guided investigation
  Live values   not available       (shown only if the module offers any)
  Services      none for this unit  (restraint: nothing offered)
  Coding        look only           (restraint: no changes)
  Info          part number, software, history
```

- Exists: the four tabs Faults, Live values, Coding, Raw in `expert/sections.ts`; panes `fault-pane.tsx`, `did-pane.tsx`, `coding-pane.tsx`, `console-pane.tsx`; per-module risk letter in `model.ts` (`R`, `W`, `B`, `X`); `Services` leaf exists as `built: false`.
- New: this becomes a page, not a tab bar. It uses the same five doors for every module (Faults, Live values, Services, Coding, Info), copied in spirit from ISTA's three control-unit tabs (identification, diagnostic query, component activation) [multi]. We do not offer component activation: no actuators from the app, which matches the existing `actuators` leaf marked catalogue only.
- Plain words first, German term second, as `sections.ts` already does.

### Stop 6. Guided investigation (any fault)

Opened from a fault in the scan or from the Faults door. One fault at a time, one next step on screen, the rest folded.

```
+--------------------------------------------------------------+
|  Airbag fault XXXXXX (example screen)      urgency: fix soon    |
|  What it means: passenger seat sensing reports a problem.      |
|  How sure we are: from our notes, one source  [Where from?]    |
|                                                                |
|  Step 2 of 5   Look, nothing to unplug                         |
|   Is anything on the passenger seat (phone, bag, laptop)?      |
|   Is the seat wet or stained?                                  |
|        [ Yes, I removed it ]   [ No ]   [ Not sure ]           |
|  Done  [x] 1 Battery and cable OK                              |
|  Later [ ] 3 Connectors  -> shop (restraint: not for owners)   |
|  Will not do: clear this fault, measure airbag circuits        |
|                                       [ Save and come back ]   |
+--------------------------------------------------------------+
```

- Exists: checklist engine `packages/core/src/pro/checklist.ts` (`Check`, `runChecks`, `Verdict`), check lists `lists.ts` and `checks-lib.ts`, step runner `jobs.ts`.
- New: the generic investigation described in section 3. Owner-ticked checks are stored in the vault with the scan they refer to, so the job can be resumed. The ticks idea comes from public descriptions of Bosch's guided tool (confirm each section, resume a stopped job) [single]; our wording and design are our own.
- ISTA parallel: calculate a test plan from the fault memory and picked symptoms, then work procedures in priority order. Priority is advice, not an order [multi]. Procedures must be finished or findings are lost [multi]. Inside a procedure ISTA does not re-read faults [single, a known trap]; we re-read at the end of every investigation and at each owner request.

### Stop 7. Re-test and proof-of-fix report

- Re-read every module with the key cycled, compare to the saved "before" scan, and show per fault: gone, still there, new, changed status. Then repeat after a chosen number of drive cycles.
- The report states what is proven and what is not. "Fault absent after N clean cycles, lamp off" is evidence. "I cleared it and it went away" is not, and for restraint, brakes, steering and immobiliser modules the app never clears anyway.
- Exists: vault snapshots, `report.ts` health report, `clear.ts` report types (`CodeOutcome` includes `came-back`, `new`, `did-not-answer`), `frame-log.ts` for what was sent.
- New: a diff between two scans (`packages/core/src/diff.ts` compares coding bytes only, so this is a small new function for fault lists), per-fault drive-cycle watch, and the printable specialist report.
- This is the strongest "go further" item. No tool in our research does a before/after report [guess, absence of evidence].

### Stop 8. Guarded job (only if a change is needed)

- Reached only from stop 6 or 7 when a check says a change on a non-protected module would help, for example clearing a stored non-safety fault after a real repair, or one coding option.
- Exists: Assisted job `AssistedJob.tsx` with stages in `packages/core/src/pro/assist.ts` (identify, preflight, backup, dryrun, arm, canary, write, postflight, report), `clear.ts` (`planClear`, `runClear`), `ceiling.ts`, `gate.ts`, Real car mode needing F-series confirmation.
- New: nothing in the guards changes. The only addition is a way to arrive at the job from an investigation with the reason attached.
- Never offered: airbag, brakes, steering, driver-assist, immobiliser, or any module the table does not know.

### Where Expert mode fits

Simple mode shows stops 1 to 4 and 6 to 7. Expert mode keeps the existing tree and tabs, with the same function menu from stop 5 as the page it opens on. This answers the "too flat" complaint: Expert opens on stop 3's grouped scan, drills to stop 5, and only then shows tabs.

---

## 2. Where we simplify versus ISTA, and where we go further

### Simplify (keep correctness)

| ISTA step [tag] | What we do instead | Safe because |
|---|---|---|
| Four identify routes [multi] | Read the car, or reopen saved car | Car data is the only trusted source |
| Identify then separate vehicle test, then fault memory [multi] | One scan that does all three | Same reads, one wait |
| Control unit tree of every possible unit, grey when absent [multi] | Only modules the car answered, grouped by system | List comes from the car; silent ones stay shown |
| Symptom tree plus calculated plan, many suspects [single] | Plan built from the code, status, other modules; one next step shown | Pack plus generic ladder, honesty label on every step |
| Document types: wiring, torque, tools and more [multi] | Not copied. We link to nothing proprietary | Licence; we do not hold BMW content |
| Hidden stale fault list inside procedures [single] | Re-read at the end of each investigation | Read-only |
| German strings [guess] | English first, original second | `sections.ts` already does this |
| Job record, report to BMW [single] | Local report only, saved on the owner's device | Privacy |

### Take from ISTA (keep)

- Control-unit tree with colour states and a list view as the alternative [multi].
- Per-fault detail: when last seen, how often, whether current or past [single, BMW training]. Our `describeStatus` already covers this.
- Plan with a priority and a reason ("this suspect because of this fault") [single].
- A report that builds itself while you work [single].

### Go further than ISTA (from the competitive doc, ranked there)

1. Symptom-first journey, same path for every code (rank 1 there).
2. Car-first module list with one page per unit and the same doors (rank 2).
3. Plain-language explanation with a confidence label (rank 3). Risk: a confident wrong sentence about an airbag is worse than none, so the label is mandatory.
4. Before/after proof of repair (rank 4).
5. Per-car timeline from saved scans (rank 5).
6. Resumable checklists with ticks (rank 7), a few hand-written, rest generic.
7. Receipts and audit trail (rank 8), reuse `frame-log.ts`.

Not taken: community knowledge database (rank 9, high risk, needs review gates), cross-brand (rank 10, owner priority order), verified backups beyond what coding already does (rank 6, belongs to the coding track).

---

## 3. The generic "any-code investigation" algorithm

This is the contract the airbag investigator (branch `pro-srs`) should adopt. It extends the algorithm in `ista-fault-to-fix-path.md` section 4 into something code can be written against. It names no fault code. Every rule reads data: the module class, status bits, snapshot, other modules, and an optional pack entry.

### 3.1 Inputs (one value, built once per investigation)

```
Investigation input
  fault        { module address, raw code, status byte, snapshot bytes?, extended bytes? }
  moduleClass  "restraint" | "brakes" | "steering" | "immobiliser" | "driver-assist"
               | "powertrain" | "other-protected" | "general" | "unknown"
  siblings     every other module's FaultRow list from the same scan (with "did not answer" kept distinct)
  car          { model, voltage now, ignition state, link health, crash flag if the module exposes it, owner notes }
  entry?       a pack entry for this code or code family (meaning, causes, checks), with source and confidence
  history?     earlier saved scans of this car from the vault
```

`moduleClass` comes from our module table (`packages/core/src/vehicles.ts` safety class, `module-names.ts`, `gate.ts` `protectionOf`), not from a code prefix.

### 3.2 Steps, in order

1. **Classify.** Set `moduleClass`. `restraint`, `brakes`, `steering`, `immobiliser`, `driver-assist`, `other-protected` and `unknown` are read-only. `powertrain` is emissions: shown always, clearable only through the existing emissions rules.
2. **Check power and link.** If voltage is under `MIN_VOLTS`, the engine is not in the expected state, or the link dropped, the first step is "fix this, then re-scan". Fault memory can be wrong on a weak battery [multi].
3. **Triage the full fault set** (not only this fault). Label each fault `primary` or `consequence`:
   - `consequence` if it reads as lost communication, low supply or plausibility, and some other module has a power, bus or ground fault with a close time or cycle stamp.
   - `primary` if it names a component or circuit directly.
   - If the stamps are missing or unclear: `primary`, with the line "could not tell". [guess: our own rule, to be tested on saved scans]
   - Safety rule: the label only orders the screen. It never hides a fault, never lowers urgency, and a fault in a restraint, brakes or steering module is never put in the "consequence" band; it can only be `primary` or "could not tell". A wrong "consequence" label on an airbag fault would hide the thing that matters.
4. **Hard or intermittent.** From status bits (ISO 14229 table: failing now, failed this cycle, pending, confirmed, since-clear bits, lamp requested). Failing now means hard. Confirmed but not failing means intermittent. Pending only means watch. [multi on the bit meanings; guess on how BMW sets them per module, see section 4]
5. **Read the snapshot.** Show what is present, label what is missing "this module did not store this", never infer fields. Flag low supply at the time, and the same time stamp across modules.
6. **Build the check ladder** from `entry.checks` if a pack entry exists, else from the generic ladder:
   - L0 power and connection
   - L1 look only: objects, water, recent work
   - L2 connectors and mounts. For restraint modules this is shop work until the correct battery-off wait for the car is confirmed from BMW's own text; the app shows "look only, do not unplug" to owners. Other classes: owner may check once the pack says how.
   - L3 measure or swap-and-see (general modules only, never protected)
   - L4 part or module work (protected classes: specialist only)

   Each check has `who`, `tool`, `expect`, `if_pass`, `if_fail`, and `tick`: owner-ticked yes, no, not sure. A check never mentions a code.
7. **Apply class rules** as data, not as a branch on a code. A table `classRules[moduleClass]` gives: may clear (yes/no), may test actuators (no for all), owner may measure (no for restraint), crash flag handling, minimum urgency.
8. **Urgency.** `stop-driving`, `fix-soon`, `watch`, `info`. Restraint, brakes and steering are never below `fix-soon`. Unknown class is never below `watch` and is marked read-only.
9. **Explain** in plain words, plus a confidence tag: `pack-backed (n sources)`, `generic`, or `unknown code`. A generic explanation never says what the part is.
10. **Define the proof** before the repair. Ticks are the owner's word, not evidence: proof comes only from the car's own re-read. re-scan all modules; fault absent or inactive; no new faults; N clean drive cycles; the lamp state the car reports. Proof never relies on a clear for protected classes.

### 3.3 Outputs

```
Investigation output
  explanation, confidence, urgency
  checks[]   ordered, each with who, tool, expect, if_pass, if_fail
  blocked[]  what we will not do and why (class rule, crash flag)
  proof      the test from step 10
  report     printable bundle for a shop
```

### 3.4 What must change in `pro-srs` so it is not hard-coded to a code family

The research note on that branch (`docs/research/srs-fault-investigation.md`, only file added there; no code yet) is good content but mixes two things: generic mechanics and one code family (the seat-sensing codes section 3.1 and decision-table rows). Before code is written:

1. **Split the data from the algorithm.** The seat-sensing family becomes one pack entry (`entry`) with its own sources and confidence tag. The algorithm file contains no code strings, no module address 0x01 and no "930A" prefix test. The module is found by `moduleClass === "restraint"` from the module table, not by an address.
2. **Make the decision table data.** The "observation -> likely cause -> next check -> who" table in section 10 of that note becomes rows in a pack file keyed by pattern (status bits plus code or code family), not `if` branches. Rows for "voltage low, many modules" and "crash flag" are generic and live in the algorithm's class rules.
3. **Unknown code still works.** An airbag code with no pack entry must get a valid, honest investigation from the class rules and the generic ladder, labelled "generic". Add a test with a made-up restraint code that no pack mentions.
4. **Crash flag.** Treat "crash recorded" as a class rule: stop, never offer a clear, never suggest a bypass. How the F30 exposes it over a read-only service is unknown (section 4).
5. **Never invent snapshot fields.** Keep the "not stored" labels.
6. **Per-car-state machine.** Track "was failing, now not, lamp off, n cycles" per fault across scans in the vault. This is the proof-of-fix and works for any code.
7. **Battery-wait time.** That note leaves the number as open. Do not put a number in code until BMW's own text is read by someone licensed; show "wait as the car's service text says" and a conservative owner instruction [guess; I-Car gives 1 minute for older cars, single].
8. **Clear policy.** The research note says the app never clears restraint faults; the guards agree (`protectionOf` marks safety modules protected). The other research doc (`ista-fault-to-fix-path.md`) said an owner could clear non-crash restraint entries; that contradicted the guards and has been corrected in the same commit as this note. The app does not clear restraint faults at all.
9. **Lamp is not the witness.** Lamp may be on with no code and code with lamp off [single]. The investigation must handle "lamp on, nothing readable": output urgency `fix-soon`, "see a shop", no "all clear".

---

## 4. Data we need, and the honest-coverage rule

### Data

| Data | Source | Status in repo |
|---|---|---|
| Module list with names, function, safety class | Our table `data/vehicles`, `module-names.ts` | Exists. Names carry "from public pages, not verified on a car" note. |
| Fault code meanings | `data/dtc` JSON, `dtc-text.ts` | Exists. Sources `own-words` or `caruspex`. Thin for BMW body and restraint codes. |
| Fault status decoding | `dtc-detail.ts` `describeStatus` | Exists. |
| Snapshot and extended record content per BMW module | Real car reads | Unknown. Needs the owner's car. |
| Lamp-to-system map | New small data file | New. Public warning-light knowledge only. |
| Check entries per code family (pack entries) | New data, hand-written, with source and confidence | New. Start with 3 to 5 families. |
| Generic ladder text and class rules | New data file | New. |
| Per-class owner permissions | New table | New. |

### Honest-coverage rule

- A module or code we cannot explain is shown as **present, not documented**. Never dropped, never guessed, never given a plausible name.
- Every explanation line carries a tag: `pack-backed (n sources)`, `generic`, or `not documented`.
- Every pack entry has: source URL or "our own words", date, confidence, and a "seen on a real car? yes/no" flag. Unseen entries are labelled "from public sources, not yet seen on a car".
- A guess is never shown as a cause. It can appear as "common cause hint (from public bulletins for this car family)", and is never ranked above evidence from the car's own data.
- No code is hidden because we lack a description. Emissions codes especially.
- If a pack entry conflicts with what the car reports, the car wins and the line says so.

---

## 5. Build plan: 8 slices

Each slice is small enough for one branch. Real-car needs are listed so the owner knows what to plug in. All slices before 7 are read-only.

| # | Title | One line | Tests | Needs from a real car |
|---|---|---|---|---|
| 1 | Journey shell | Add the stop order (Connect, Identify, Scan, Pick, Menu) as one flow in the Pro window, reusing existing screens | UI rule tests like `pro-expert-*` (pure rules on Node), no car | None |
| 2 | Whole-car fault read | One read of every answering module's faults, saved as the "before" scan, with silent kept distinct | Sim-car tests, fuzz on odd replies, "silent is not empty" | One real ENET scan, read-only |
| 3 | Triage and grouping | Group faults into needs attention, consequence, stored, engine; emissions always visible | Table tests on saved scans (sim plus one real) | Same scan; check grouping makes sense |
| 4 | Pick a problem | Lamp and symptom list to system to module to faults; module catalogue from the car only | Rule tests for map, unknown stays shown | None; owner confirms lamp wording |
| 5 | Function menu page | One page per module with Faults, Live, Services, Coding, Info; protected modules show reasons | Tests that protected modules offer no write door | Confirm the restraint page reads right |
| 6 | Generic investigation | The algorithm in section 3, class rules, generic ladder, ticks saved to the vault; pack entries optional | Unknown code works, class rules block clears, fuzz of status bytes, snapshot-missing cases | Real airbag fault snapshot and status bytes |
| 7 | Re-test and proof report | Diff of before and after scans, drive-cycle watch, printable specialist report | Diff tests, "gone is not proven by clear", report content tests | Two scans, ideally after a real repair |
| 8 | Guarded job hand-off | Arrive at the Assisted job from an investigation with the reason attached, no guard changes | Existing job tests plus "never offered on protected" | A non-protected module with a real stored fault, owner-approved |

Slices 6 and 7 are where the airbag investigator plugs in as a pack entry plus tests, once the changes in section 3.4 are made.

Safety-harness link: new rules in slices 5 to 8 should be added to the hazard and requirement registers on the `safety-harness` branch (files under `docs/safety/`, not yet in main) so a test pins them. That branch was not merged when this was written.

---

## 6. Open owner questions

1. Journey default: should the first screen after identify be the grouped health scan (this note) or the module tree? (Recommendation: grouped scan, tree one tap away.)
2. Is it fine that the app never clears any airbag, brake, steering, driver-assist or immobiliser fault, even a harmless stored one, and always sends you to a shop for that?
3. Which wording should the lamp list use for the owner's car (plain names such as "Airbag light")? A photo of your dash would help.
4. How many clean drive cycles should count as "proven" before the app says so? (Our guess is 3; real cars may differ.)
5. May I read the airbag module's fault memory and extra records on your F30 as the first real test, with Real car mode off?
6. Do you want saved scans and ticked checks kept only on your computer, or also exportable as a file you can give a shop?

---

## 7. Provenance and licence

- ISTA behaviour comes from our research notes, which were read from public mirrors of BMW manuals and training PDFs, public bulletins and vendor blogs. Nothing was copied and no BMW software or data is in the repo. Screens, menu names and layouts in this note are our own designs, not reproductions.
- Bosch's guided troubleshooting is described from one trade article only [single]. We take the idea of confirm-and-resume checks, not its content or wording.
- The `pro-srs` research note is our own work from public bulletins. It was read from git (`git show pro-srs:...`), not edited.
