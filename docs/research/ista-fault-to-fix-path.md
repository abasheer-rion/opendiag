# From warning light to proven fix: how professionals do it, and a generic plan for OpenDiag

Research note, 2026-12-24. Docs only. All wording is our own paraphrase of public pages. No ISTA, E-Sys or leaked data was downloaded or used. Provenance: public web pages, listed in the Sources section. Short quotes are avoided.

Confidence tags: **[multi]** = two or more independent sources, **[single]** = one source, **[guess]** = our inference or general engineering knowledge, not confirmed by a source we read.

Scope: only the path from "a light is on" to "fixed and proven fixed". For the ISTA menu journey and programming see `bmw-ista-architecture.md` and `deep/bmw-ista-real-world-usage.md`. For fault reading mechanics see `docs/design/fault-handling.md`.

## 1. The professional path, step by step

| # | Step | What it means | Confidence |
|---|---|---|---|
| 1 | Complaint and basics | Note the symptom, mileage, recent work, any crash history. Check battery voltage first, because low voltage causes false faults. | [multi] (BMW bulletins note battery voltage in repair records; general practice) |
| 2 | Read every module | Scan all control units, not only the one with the light. The light's module is often not where the cause lives. | [multi] |
| 3 | Save everything | Record codes, status, freeze frame and snapshot data before clearing, because clearing erases them. | [multi] |
| 4 | Sort the codes | Separate the primary fault (cause) from consequential faults (results, such as "no communication" or "plausibility" entries in other modules). | [guess]: no source we read explains this sort. It is standard practice in guided tools: the test plan tells you which code to start with. |
| 5 | Hard or intermittent? | Use status bits and counters: failing now, failed this cycle, only history, how often. | [multi] for status bits (ISO 14229); [guess] for how professionals weigh them |
| 6 | Guided test plan | Follow ordered checks, cheapest and safest first: look, connectors, wiring, then measurements, then swap-and-see, then part replacement. | [multi] |
| 7 | Repair | Fix the cause, not the code. | [multi] |
| 8 | Re-read | Read all modules again with the key cycled. | [multi] |
| 9 | Clear | Only after the repair, and only after the plan is finished. BMW bulletins say to finish the test plan first and then clear. | [multi] |
| 10 | Prove it | Run a fresh full vehicle test. Road test or drive cycles. Check nothing returns. Some entries clear themselves after several clean drive cycles. | [multi] |

Notes on step 9 and 10:

- A BMW bulletin on stubborn entries says to finish the test plans first, then use the quick-clear on the fault screen, then confirm on the vehicle test screen that the entries are gone. If they come straight back, treat it as a tool problem, not a car problem. (single-source: VehicleServicePros "Stubborn BMW Faults")
- Other BMW bulletins end with: clear all fault codes for the control unit, then run a new vehicle test to confirm none return. (multi: several NHTSA-hosted BMW bulletins)
- Nissan and generic SRS guidance use the same loop: scan, inspect, repair, re-scan, and the repair counts as good if the code does not come back. (multi)

## 2. Restraint system (SRS / ACSM) on BMW F-series

### 2.1 Typical order of work (public descriptions)

1. Scan all modules, not only the airbag module. A basic engine-only reader cannot see airbag data. [multi]
2. Note the light is not a reliable witness: codes can exist with no light, and the light can stay on with a scanner saying "no codes". [single: Nissan SRS guide, Innova/others describe the same] 
3. Read the code and its status, then look up what the code points to (circuit, seat, belt, sensor, module). [multi]
4. Do the visual and connector checks (section 2.4). [multi]
5. Only then measurements or part swaps, by a trained person with service information. [multi]
6. After repair, professionals clear the airbag module faults with factory tools, run a new vehicle test and confirm nothing returns. [multi: several BMW bulletins] OpenDiag does not do the clear step for restraint modules; it only re-reads and compares.
7. If the control unit was replaced or reprogrammed: coding, and for seat occupancy, calibration may be needed. [multi: BMW and general SRS articles]

### 2.2 Safety precautions

- Ignition off and key removed before any work on restraint parts. [single: I-Car BMW page]
- Battery disconnected, negative terminal covered, then a waiting period before touching airbag parts. The I-Car BMW page gives 1 minute for cars from 1993. The exact figure for an F30 was not found in public sources. Treat the number as unconfirmed and use a conservative wait (BMW's own service text should be the authority). [single for the 1 minute; the F30 value is a **guess**]
- Do not probe squib (igniter) circuits with a meter or test lamp. Modules can fire. The sources say accidental deployment is a real hazard and that work needs current service information. [multi: mechanic.com.au article, FenderBender, I-Car]
- Unplugging inflator and pretensioner connectors: their locks release shorting bars. Broken or missing locks cause false codes. [single: FenderBender]
- Most airbag parts are single use. After a deployment the module, steering wheel airbag, used belts and damaged parts are replaced. [multi]
- Wiring repairs: one source says repair visibly damaged airbag cable only with a single splice, otherwise replace the cable. [single: I-Car BMW page]
- Never use a test resistor or substitute part as a standing "fix". It is a diagnostic aid only. [guess]

### 2.3 Crash flag and crash data

- BMW's restraint control unit records up to three crash events. After the third, the unit must be replaced, its fault memory cannot be reset or cleared, and the warning lamp stays on permanently. [single: I-Car BMW page; general BMW note, not F30 specific]
- Practical meaning: a crash-flagged unit is a specialist job. The tool should show "crash recorded" plainly, never offer to clear it, and never suggest bypassing it. [guess, matches our hard limits]
- Is crash data readable by a non-dealer tool? Basic readers cannot see it [single]; how far a good non-factory tool can read it on a BMW is **unknown**.

### 2.4 What the owner can do versus a specialist

| Owner, with the tool | Specialist, with factory tools and service information |
|---|---|
| Read all modules, save the report | Measure or substitute in squib circuits |
| Read status, snapshot data, battery voltage | Replace the control unit, then program and code it |
| Check the seat: nothing on the passenger seat (phones and laptops have triggered the lamp in one bulletin), seat dry, wiring under seat not trapped or unplugged (battery off and wait first) | Calibrate seat occupancy sensing |
| Visual check that connectors under seats and at the belt buckles are fully seated, with the battery off and the wait observed | Replace sensors, clocksprings, pretensioners, belts |
| Re-read after fixing, road test, watch that the car itself drops the lamp. OpenDiag never clears a restraint module (the guards mark it read-only) | Clearing stored restraint entries, anything after a crash flag or deployment |

Sources: [multi] for the general split; the seat items come from NHTSA-hosted BMW bulletins listing the F30 for passenger seat occupancy codes (moisture, mat ground connection and shielding, items on the seat).

Note: moisture and seat-mat wiring are the most-cited causes in the BMW bulletins we found for the F30 family. This is a **common cause hint** for ranking, not a rule for any code.

## 3. Where our tool can beat or simplify the professional path

- Professionals use hundreds of module names and German-labelled screens. We can show one list: "what is wrong, how sure, what to do next".
- ISTA makes you choose a test plan per code. We can build the plan from the code plus status plus other modules, then show only the next step.
- ISTA's end is "clear and check". We can make proof-of-fix a built-in step: re-read all, compare to the saved "before", and watch for a set number of drive cycles.
- Where we must stop: anything needing squib measurements, module programming, calibration, or crash data. We say "specialist" and give them a printable report.

## 4. Generic algorithm: fault to investigation plan

Works for any code. Nothing here names a specific code. Rules come from data (pack entries, status bits, module class), not from code-specific branches.

### 4.1 Inputs

- `code`: raw code, module, and the module's class (restraint, brakes, steering, immobiliser, powertrain/emissions, comfort, other).
- `status`: decoded status bits (failing now, failed this cycle, pending, confirmed, failed since clear, warning light requested).
- `snapshot`: freeze frame / environmental data if any (voltage, speed, temperature, mileage, time, counters).
- `others`: all other modules' faults with their status.
- `car`: model, year, mileage, battery voltage now, ignition state, crash flag if readable, recent work, owner symptoms.
- `pack`: our data entry for the code (plain meaning, typical causes, check list) if one exists. If none, the algorithm still runs on the generic rules.

### 4.2 Steps

1. **Classify the module.** Restraint, brakes, steering and immobiliser are `read-only-safety`. Powertrain codes are `emissions` (never hidden). Others are `general`.
2. **Check the car's state.** Battery below a safe level, engine off, or comms errors: first output is "fix power or connection, then re-scan". Many faults vanish after this. [multi, voltage point]
3. **Triage the fault set.** Mark each fault as primary or consequential:
   - Consequential if its module reports lost communication, supply voltage low, or plausibility, and another module has a power, bus or ground fault of the same time window.
   - Primary if it points at a component or circuit directly (sensor, connector, circuit open or short, supply).
   - If unsure, mark primary and say so.
   [guess]: this is our proposed rule, not a documented professional rule.
4. **Hard or intermittent.** Failing now = hard. History only or low count = intermittent. Hard faults go to measurement-style checks. Intermittent faults go to connector, moisture, movement and temperature checks, plus a watch period.
5. **Read the snapshot.** Pull voltage, speed, temperature, mileage. Flag patterns, such as low voltage at the time (start-up dips), or wet weather if the user says so. Store it before any clear.
6. **Pick the check ladder.** Order by cost and safety, from the pack if present, else from the generic ladder:
   - L0 Power and connection (battery, adapter, ignition).
   - L1 Look: anything placed on seats, water, recent work, loose items.
   - L2 Connectors and mounts at the named location, battery off with the wait first for restraint circuits.
   - L3 Measure or swap-and-see: allowed for the owner only on `general` modules.
   - L4 Part replacement or module work: always "specialist" for `read-only-safety`.
   Each step has: who (owner, shop, specialist), what tool (eyes, multimeter, our app, factory tool), expected result, and what to do next on each result.
7. **Apply safety rules by class.** For restraint: no probing, no resistor swaps by owner, battery wait, never clear after a crash flag, no writes. For emissions: always visible, never hidden. For brakes, steering and immobiliser: read-only, specialist for any repair.
8. **Urgency.** `stop-driving` (brakes, steering, or crash flag with unknown state), `fix-soon` (restraint not working, so the airbag may not deploy), `watch` (intermittent, non-safety), `info`. Restraint faults are never below `fix-soon`.
9. **Plain explanation.** One short paragraph: what is affected, what the light means, how sure we are (pack-backed or generic).
10. **Proof-of-fix test.** Defined before the repair:
    - Re-scan all modules, key cycled.
    - The target fault is gone, or not active; no new faults.
    - Clear only if class allows it (never for restraint, brakes, steering, driver-assist, immobiliser or unknown modules) and the repair is done. Save before and after.
    - Watch: N clean drive cycles (guess: 3 for general, longer for intermittent), re-scan at the end.
    - If it returns: go one rung down the ladder, or hand to a specialist with the saved report.

### 4.3 Outputs

- `explanation`: plain text.
- `confidence`: pack-backed, generic, or unknown code.
- `checks[]`: ordered, each with `who`, `tool`, `expect`, `if_fail`.
- `urgency`: as above.
- `blocked[]`: things we will not do and why (crash flag, safety class).
- `proof_plan`: the test from step 10.
- `report`: printable bundle for a specialist.

### 4.4 Unknowns and guesses to resolve

- F30 battery-off wait time (not found in public sources).
- How the F30 module exposes the crash flag over a read-only service, and whether a non-factory tool can read it.
- The primary-versus-consequential rule is our own design. It needs testing on real saved scans.
- The number of drive cycles for self-clearing varies by module.

## 5. Provenance and licence

- All pages below are public. Nothing was copied. No ISTA, E-Sys or training PDFs were opened. Search results pointed to archive.org copies of BMW training documents. Their provenance is unclear, so we did not read them.
- NHTSA-hosted bulletins are public documents. We use only the general facts, not procedure text.

## Sources

- I-Car BMW SRS disable notes: https://rts.i-car.com/srs-5015.html
- FenderBender, SRS service tips: https://www.fenderbender.com/33028059
- Mechanic.com.au, SRS without factory tools: https://www.mechanic.com.au/articles/srs-diagnostics-and-repairs-without-factory-scan-tools
- VehicleServicePros, stubborn BMW faults: https://www.vehicleservicepros.com/tsbs/article/53091787/stubborn-bmw-faults-2018-12-03
- BMW bulletins on NHTSA (seat occupancy codes, airbag lamp, clear and re-test): https://static.nhtsa.gov/odi/tsbs/2014/SB-10056097-5259.pdf and other BMW bulletins in the same directory
- Nissan SRS guide: https://automotivetechinfo.com/wp-content/uploads/2016/09/Nissan-Supplemental-Restraint-Systems-SRS.pdf
- Snap-on scan tool guide (record freeze frame before clearing): https://www.snapon.com/DiagnosticsManuals/TritonD10 NA/Content/ApolloD9/Working_with_Trouble_Cod.htm
- Internal: `docs/research/deep/bmw-ista-real-world-usage.md`, `docs/design/fault-handling.md`
