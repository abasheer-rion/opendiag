# SRS (airbag) fault investigation on a 2017 F30 320i

Research run: 2026-12-24. Scope: how to find out exactly what an airbag light means on an F30, how serious it is, what usually causes it, what to check in what order, and how to prove the repair worked. Read-only. Clean-room: written from public bulletins, public protocol docs and general knowledge, with no BMW workshop text or data copied.

## Hard rules for this feature (do not weaken)

1. SRS faults are never hidden, filtered out of views, suppressed, or cleared by this feature. A light that is on means the airbag may not deploy, and the product says so in plain words.
2. The airbag control module (ACSM, address 0x01) stays read-only for writes and clears. No coding, no crash-data erase, no read-skip rule applies to it.
3. No actuator tests, routine control, or any service that could fire a squib or pretensioner. The feature only ever sends reads (identity, fault memory, snapshot, extended data, status).
4. "Gone" is proven by the car, not by software: the fault must stay absent after the owner's repair and several ignition cycles, with a cleared-by-the-car status. The product never clears it for them. Where a clear is legitimately needed (a stored inactive code after a drying repair), that is a separate, owner-gated flow outside this feature, and for the ACSM it stays with the dealer or a specialist tool.

## Evidence labels

- **verified-public**: stated in a public document I read (BMW service bulletins hosted by NHTSA, UDS/ISO 14229 tool documentation).
- **community-lore**: widely repeated by owners and independent garages; not confirmed by a primary source I read.
- **guess**: my inference. Test before trusting.

Key public sources: NHTSA-hosted BMW bulletins on passenger seat occupancy faults ([MC-10147091](https://static.nhtsa.gov/odi/tsbs/2015/MC-10147091-9999.pdf), [MC-10146769](https://static.nhtsa.gov/odi/tsbs/2017/MC-10146769-9999.pdf), [MC-10153777](https://static.nhtsa.gov/odi/tsbs/2019/MC-10153777-9999.pdf), [MC-10174319](https://static.nhtsa.gov/odi/tsbs/2020/MC-10174319-9999.pdf), [SB-10057707](https://static.nhtsa.gov/odi/tsbs/2015/SB-10057707-4079.pdf), and the 2025 warranty-extension notices such as [MC-11017098](https://static.nhtsa.gov/odi/tsbs/2025/MC-11017098-0001.pdf)); a 2016 recall document ([16V173](https://static.nhtsa.gov/odi/rcl/2016/RCRIT-16V173-1637.pdf)); UDS reference docs ([uds.readthedocs.io DTC page](https://uds.readthedocs.io/en/latest/pages/knowledge_base/dtc.html), [udsoncan](https://udsoncan.readthedocs.io/en/latest/_modules/udsoncan/common/dtc.html)). I deliberately did not open mirrored BMW training manuals or ISTA text.

## 1. What an airbag light is on an F30

**The system (verified-public in outline, detail is general knowledge).** One control module (ACSM) watches crash sensors and decides what to fire. It also continuously checks every circuit it could fire (airbag igniters, belt pretensioners), every input (crash sensors, seat belt buckle switches, the passenger seat occupancy mat), its own power, and its bus messages. If any check fails it lights the airbag lamp and stores a code. [guess on exact F30 parts list: driver and passenger front airbags, side airbags in seat or door, head curtain airbags, front belt pretensioners, a battery safety terminal, satellite sensors in the doors/pillars/front, a clock spring in the steering column, a passenger-airbag status lamp.]

**What the light means in plain words.** The module found a fault in something it must trust in a crash. Depending on the fault, one airbag, some, or all may not fire, or may fire when they should not (rare). The light is a warning about safety, not about comfort.

**The seriousness split (this is the first thing the product should tell the owner).**

| Class | Examples | Meaning |
|---|---|---|
| Informational / state | passenger seat reads "occupied" or "empty" wrongly, passenger airbag status lamp odd | Wrong on/off decision for one airbag, or a false "off". Real safety effect: the passenger airbag may be off when someone sits there. |
| Input degraded | a belt buckle switch, one crash sensor | Module may fire late or not use that input. |
| Output circuit open or high resistance | squib/pretensioner circuit, connector, clock spring | That device may not fire. Treat as "airbag is not working". |
| Module itself | module internal error, supply, crash flag stored | Whole system may be down, or module is spent. |

## 2. How to read the data (open standard, verified-public)

**DTC format.** UDS (ISO 14229) DTC is three bytes plus one status byte. BMW ACSM codes are six hex digits and (community-lore, consistent with the bulletins above) start with 93 for the airbag module, e.g. 930A60 and 930A1C. SAE J2012 defines the P/B/C/U letter style, which does not apply to most BMW chassis codes; show the six-digit code as the primary key.

**Status byte (ISO 14229 table; the bit list is from my own knowledge, cross-checked against tool docs):**

| Bit | Name | Plain meaning |
|---|---|---|
| 0 | testFailed | Failing right now |
| 1 | testFailedThisOperationCycle | Failed during this ignition cycle |
| 2 | pendingDTC | Failed once, not yet confirmed |
| 3 | confirmedDTC | Confirmed, stored |
| 4 | testNotCompletedSinceLastClear | Test has not run since the last clear |
| 5 | testFailedSinceLastClear | Failed since the last clear |
| 6 | testNotCompletedThisOperationCycle | Test has not run this cycle |
| 7 | warningIndicatorRequested | Lamp is requested on |

Example: 0x2C = pending + confirmed + failed-since-clear, not failing now. 0x09 = failing now and confirmed (active). BMW may use these bits differently or only some of them (guess; the bulletins talk about "currently present" versus "stored", which maps to bit 0 versus bit 3).

**What each pattern means for the owner.**

| Status | Meaning | Lamp |
|---|---|---|
| testFailed (bit 0) set | Active. Problem is there now. | On |
| confirmed set, testFailed clear | Intermittent or healed. It happened, is not there now. | May be on or off |
| bit 7 set | Lamp requested. The car still considers this a warning. | On |
| pending only | Seen once. Watch it. | Usually off |
| testNotCompleted set after a clear | The car has not re-checked yet. Not proof of a fix. | Varies |

**Freeze frame / snapshot and extended data (ISO 14229 services 0x19 subfunctions; content is maker-defined, so what BMW stores is a guess until seen on a real car).** Typical items worth showing if present: battery voltage at the time, mileage, ignition cycle count, a fault counter, "occurrences", first and last seen. Never invent these. If a field is not present, show "this module did not store it".

## 3. Realistic fault families on an F30, ordered by how common

Order is a mix of verified-public (bulletins) and community-lore (garage experience). The top two are the strongest.

### 3.1 Passenger seat occupancy mat (verified-public, most common)

- Codes seen in public bulletins: **930A60** (passenger seat occupancy malfunction) and **930A1C** (transmitting fault linked to moisture). Bulletins covering F01, F02, F06, F07, F10, F12, F90 and the 3 Series appear; the first bulletin above lists the F30. [verified-public]
- Mechanism: the mat is a capacitive sensor under the seat cover. It decides adult / child / empty, which sets the passenger airbag on or off. [verified-public]
- Causes the bulletins name, in order: **moisture or stain on the seat** (spilled drink, wet clothing, humid car); **a loose mat ground connection**; **wiring too far from its shield sleeve or poorly shielded**; **the seat heater interacting with the mat**; **high resistance in the seat connector**; **objects like a laptop or phone on the seat** (2025 notice). [verified-public]
- One bulletin says, before judging 930A60 or 930A1C, diagnose any other airbag faults first, including power management. [verified-public]
- Bulletins say: if the fault is **not active and the lamp is off**, it is probably humidity, the code can be cleared by the dealer, and the mat should not be replaced. If **active and lamp on**, follow the test plan (check for moisture, dry, check the ground and wiring, replace the mat only if dry and still failing). Replacing the ACSM or the seat electronics usually does not fix these. [verified-public]
- Some 2025 notices extend the mat warranty to 10 years / 120,000 miles for false-occupancy defects, VIN dependent, not a recall. [verified-public] The owner's 2017 car may qualify. This is worth a line in the app: "ask the dealer if your VIN is covered".
- In the data: a seat-related code, intermittent (confirmed, not failing now), appears after rain or a wet seat, clears or goes quiet when dry. Often a different bit pattern between morning and afternoon. [guess on the exact pattern]

### 3.2 Seat belt buckle switch or its connector (community-lore)

- Buckle switches use a small connector under the seat. A bad contact shows as an intermittent belt warning and an airbag light. [community-lore]
- In the data: a driver or passenger buckle code, active only sometimes, often triggered by moving the seat. [guess]

### 3.3 Connectors under the front seats (community-lore, plausible, strongly general)

- Under-seat connectors carry the seat side airbag, pretensioner, buckle switch and (passenger) occupancy mat circuits. Sliding the seat back and forth, or objects stuffed under the seat, loosens or shorts them. [community-lore]
- BMW airbag connectors are usually yellow. Older bulletins (F07/F10 era) cite high resistance in plug connections between the module and airbag parts, or a short in the seat harness. [verified-public]
- In the data: a circuit code (resistance too high, short to ground, short to battery) for the seat side airbag or pretensioner, often intermittent with seat position or temperature. [guess]

### 3.4 Clock spring / steering wheel contacts (community-lore, general)

- The clock spring carries the driver airbag signal through the steering column. Wear gives intermittent open circuit when turning the wheel. Common on older cars, less so on a 2017, but possible after a steering wheel or column job. [community-lore]
- In the data: a driver-airbag circuit code, active at some wheel angles. [guess]

### 3.5 Power and voltage (verified-public in part, plus general)

- A bulletin says to look at power-management faults first. [verified-public] Weak battery, a recent jump start, or a failing alternator cause low-voltage faults in many modules including the ACSM. [community-lore]
- In the data: a supply voltage code with freeze-frame voltage low (guess: under about 9 V at the time), several modules showing faults with the same timestamp or ignition cycle, and a clear/stored pattern that follows battery events. [guess]
- Also a **battery safety terminal** (the small pyro device on the battery cable on some BMWs) fault, not specific to the F30 in my sources. [guess]

### 3.6 Crash or satellite sensors (community-lore)

- Crash sensors in the front, doors and B-pillars talk to the module on a bus or by a wired line. Faults come from connector corrosion, cable damage after bodywork, or a replaced door with a missed connector. [community-lore]
- In the data: a sensor communication or plausibility code, constant (active), after bodywork or door work. [guess]

### 3.7 CAN / bus communication (general)

- If the ACSM loses messages (gateway, instrument cluster, seat module), it may store communication faults. Often shows with faults in other modules. [guess]
- Treat as secondary. If the same gateway or bus fault is in other modules, investigate that first.

### 3.8 Previous crash data or deployed device (verified-public in part)

- If a previous accident deployed anything, the module stores a crash record. Reset services exist for a fee and are vendor marketing, not an official BMW procedure. [verified-public as existing, not as correct] A repair reference says some modules take a limited number of crash entries and then must be replaced. [verified-public for the reference; whether this applies to the ACSM is a guess]
- A replacement ACSM must be coded to the vehicle. [verified-public, E70-era training reference and a recall remedy that reprogrammed after replacement]
- In the data: a crash-recorded code, sometimes with deployment flags, **and often with fault codes for the devices that fired**.

### 3.9 Module itself and software (verified-public in a small way)

- A Z4 (G29) bulletin traced a passenger-seat fault to a module software error fixed by reprogramming. Not F30-specific. [verified-public]
- Real module failures are rare. Do not recommend a new ACSM unless everything else is excluded. [guess on rarity]

### 3.10 ISO 26262 context (general)

The airbag system is a top-level safety function (ASIL-rated under ISO 26262). The module is designed to fail loud: any doubt turns the lamp on. That is why the product must never show a quieter answer than the car gives.

## 4. What is dangerous (print this on the screen before any physical check)

- **Never probe airbag or pretensioner circuits with a meter, test lamp or battery.** A current into a squib can fire it. Yellow connectors are airbag circuits. Do not measure them.
- **Disconnect the battery and wait before touching any airbag connector or unbolting any airbag part.** Waiting time is vendor-specific: [community-lore] several minutes at least; follow the BMW figure from a legitimate source for the car. Do not guess the time. The product should say "wait the time stated in the official repair information" and give the typical range as lore only.
- Never reuse a part that has deployed. Never fit a used airbag from an unknown source. [community-lore, widely repeated, also general safety]
- Do not unplug seat connectors with the battery connected. Do not lean on or move the seat connectors while the ignition is on.
- Do not use a laptop on the passenger seat while testing (the 2025 bulletin says it can trigger the lamp).
- Do not drive thinking it is fine. With the lamp on, treat the airbag as not available.

## 5. Physical checks in a sensible order

Only checks that do not touch airbag circuits electrically.

1. **Read first, touch second.** Read the ACSM fault memory, status bits, snapshot and extended data. Read the other modules too (gateway, body module, DME) to see if the same time frame hides a power or bus problem. Save the printout.
2. **Is it active?** If testFailed is set now, the problem is there now. If only stored, ask what changed (rain, wet seat, battery event, seat work).
3. **Battery and charging.** Check battery state and recent events with a normal battery check. Fix any low-voltage cause before anything else (the bulletin says power management first).
4. **Passenger seat first, if a seat code.** Look for moisture or stains on the seat cover; nothing on the seat; seat heater off. Dry it per the owner's care instructions. Keep the seat free of objects.
5. **Look, do not unplug.** Under the front seats, look at the yellow connectors for dirt, bent wires, or anything stuffed there. Do not unplug with power on. Do not touch the loom to "wiggle test" with the ignition on (a wiggle with the ignition on is a lore step many garages do; the safe form is a read-only watch of the live status while moving the seat, by someone who knows what they are doing). [guess on how to phrase this safely]
6. **Battery off, wait, then reseat connectors.** Only if the owner is competent and has the official wait time. Otherwise stop here and go to a specialist.
7. **After any repair**, reconnect, start the car, and re-read. Do not clear. Drive several ignition cycles. Re-read.
8. **If still active after steps 2 to 7,** it is no longer a DIY job. A specialist or dealer has the seat occupancy test plan and the means to measure circuits safely.

## 6. When a crash flag means replacement or dealer / specialist work

- If the data shows a crash record or any deployment flag, **stop**. The module may have recorded the event and might not work as designed. [guess on exact F30 behaviour]
- Replacement needs the right module, vehicle coding and a test run on a proper tool. [verified-public in part]
- Crash-data reset services exist from specialists and are not official BMW procedures. [verified-public that they exist] Do not recommend them. Say "ask your dealer or a specialist you trust" and note the product does not do this.
- Legal point: in some places it is an offence for a repair business to knowingly make an airbag system inoperative. A tool offering to hide the light invites that. [general; see `open-source-landscape-and-legal.md`]

## 7. What the owner can legitimately do

- Read and save the fault list with status, snapshot and extended data. This feature.
- Dry or clean the passenger seat as the bulletin describes, and keep objects off it.
- Fix the battery, then re-read.
- Take the printout to a dealer. Ask whether the VIN is covered by the seat mat warranty extension.
- Re-read after the repair and over the next ignition cycles to watch that the code stays away.

What the owner should not do: clear the code to make the light go out, wiggle airbag connectors with the ignition on, measure airbag circuits, buy a "light off" emulator or a module with unknown history.

## 8. How professional tools run a fault investigation (general level)

Public, general description; I did not open any vendor's documents.

1. **Identify** the car and the module (VIN, part and software numbers).
2. **Read** the fault memory with status per code.
3. **Freeze frame** per code (voltage, mileage, cycles).
4. **Test plan** per code: a guided list of checks in order, usually asking about conditions, then measurements and component tests. The bulletin language "complete the test plan linked to the fault code" matches this. [verified-public]
5. **Repair**, then **re-test**: clear, run the system check or test drive, re-read, confirm the code does not return. [verified-public in outline]

What OpenDiag can copy in spirit: steps 1 to 3 and the order of 4 as plain guidance, and the re-read in 5. What it must not copy for the ACSM: the clear and the active component tests.

## 9. Proof the fault is gone, with no software clear

- The honest version, since the tool never clears: **after the owner's repair the car itself drops the lamp** (some faults heal when the cause is fixed, others stay stored until cleared by a dealer tool).
- The product tracks per-code state across reads: "was failing now, now not failing, status unchanged on n drives, lamp off". That is evidence of a fix; it is not a clear.
- If a fix needs a clear to take the lamp off (stored inactive code, lamp still requested), the product says so and sends the owner to the dealer. [guess on how often this happens on F30; bulletin language suggests moisture cases are cleared by the dealer]

## 10. Decision table: observation -> likely cause -> next check -> who

| Observation | Likely cause | Next check | Who |
|---|---|---|---|
| Passenger-seat code, intermittent, lamp off, after rain or spill | Moisture on the seat (verified-public) | Dry the seat, keep objects off, re-read over several cycles | Owner; dealer to clear if stored |
| Passenger-seat code, active, lamp on, seat looks dry | Mat ground, wiring or connector, or the mat (verified-public) | Check with heater off, read other airbag faults first, then the mat test plan | Dealer or specialist |
| Seat code appears only when something sits on the seat or after a bag was placed there | Object on seat (verified-public 2025) | Remove the object, re-read | Owner |
| Buckle code, intermittent, moves with seat position | Under-seat connector (community-lore) | Visual check, then battery off and wait before reseating | Owner if competent, otherwise specialist |
| Circuit code (high resistance or short) for a seat airbag or pretensioner | Seat connector or harness (verified-public older bulletins) | Same as above, no meter on the circuit | Specialist |
| Driver airbag circuit code, active only at some wheel angles | Clock spring (community-lore) | Do not test with a meter. Stop and book it | Specialist |
| Low voltage stored, several modules show codes at the same time | Weak battery or charging (guess) | Test battery and charging, then re-read | Owner or garage |
| Sensor communication code after bodywork or door work | Missed or damaged connector or sensor (community-lore) | Visual check of what was touched | Garage or specialist |
| Crash record, deployed flag or codes for devices that fired | Previous crash (verified-public in outline) | Stop. Do not rely on the airbag. | Dealer or specialist |
| Module internal error or "no communication" with the ACSM | Power, bus, or the module (guess) | Check battery, other modules on the bus, then book | Dealer or specialist |
| Code stays after repair, lamp still on | Cause not fixed, or stored code needs a clear | Re-read over 3 or more cycles, compare status | Dealer |
| Lamp on, no code readable | Unknown | Do not drive on it as "fine". Book | Dealer |

## 11. Open questions (what real car data must answer)

- What does the F30 ACSM actually put in snapshot and extended data? (Guess until read.)
- Which status bits does it set for "lamp on, not failing now"?
- Is the 930A60 / 930A1C family the owner's code? If the car shows a different family, section 3 order changes.
- The correct BMW battery wait time for the airbag work. Not in public sources I read; do not state a number without one.
