# Flashing, reprogramming and stubborn codes: what the words mean, and what OpenDiag does

Explainer only. No procedures. Nothing here tells anyone how to flash a module or get past a security lock.

The owner asked about "complete FLM or whatever its called flashing" to get rid of stubborn codes. I could not tie "FLM" to a standard term. It may be a mishearing of "flash". This page covers every meaning of "flashing" people use. Not verified: what the owner had in mind.

## The short answer

- A full reflash is almost never the fix for a code that keeps coming back. The cause is usually a part, a wire, a connector or low voltage.
- Sometimes the maker has published a software update as the fix. Then the dealer does it with the maker's data.
- OpenDiag does not flash, reprogram or unlock any module, and will not. See "What OpenDiag does and does not do".

## Five things people call "flashing"

### 1. Coding (variant coding)
- **What changes:** small configuration blocks. Options, country settings, lamp behaviour, which features are on.
- **Needs:** a diagnostic link, the module's current data, and knowledge of what each setting means.
- **Risk:** a wrong value can leave one function odd or off. Usually fixable by writing the saved copy back, if a verified backup exists. See `docs/research/coding-security-failsafe.md`.
- **Law and warranty:** usually legal for the owner. Changing safety or emissions settings can break rules and may void cover on the affected part.
- **Who:** owners with care, independents, dealers.
- **OpenDiag:** yes, in Pro, guarded (below).

### 2. ECU programming, the dealer re-flash
- **What changes:** the module's software and calibration, stored in flash memory. The whole program is replaced.
- **Needs:** the maker's data files and the maker's dealer tool, plus a stable power supply. Vehicle data is usually checked against the maker's servers.
- **Risks:** see "Why a flash can brick a module". An interrupted or wrong flash can leave a module dead.
- **Law and warranty:** this is the maker's own repair route, so it is normally covered (general knowledge; not checked for any country or car). Dealers do it with the maker's data.
- **Who:** the dealer. Some independents with licensed maker access.
- **OpenDiag:** no. We have no legal right to the maker's firmware.

### 3. Bootloader or security-access reflashing
- **What it is:** reaching the module's flash through its boot software or its login step, without the maker's tool.
- **Why it is risky:** the login and boot protection exist to stop wrong or hostile software. Modern engine computers use a hardware security chip and signed software. Public sources say newer ones have no ordinary open boot mode (`docs/research/deep/bmw-ecu-flash-security-public.md`, source S1, a vendor claim).
- **Law:** bypassing a protection can fall under copyright anti-circumvention rules. US repair exemptions exist for lawful diagnosis and repair but have limits and do not override other laws (17 U.S.C. 1201; 37 CFR 201.40).
- **OpenDiag:** never. The hard ceiling refuses these services.

### 4. Tuning and ECU unlock (aftermarket)
- **What changes:** engine calibration, to change power, torque or limits. On locked units a paid "unlock" step often comes first.
- **Risks:** wrong files, interrupted writes, and a later dealer update that locks the unit again or erases the tune. Public bulletins describe dealer tools flagging suspected tuning and a flash counter the dealer can read (BMW NA SIB 00 04 21, https://static.nhtsa.gov/odi/tsbs/2021/MC-10205598-9999.pdf). Details of what resets the counter are thin and partly contradictory.
- **Law and emissions:** changing emissions-related calibration can count as tampering under the US Clean Air Act (42 U.S.C. 7522(a)(3)). Penalties are per event (EPA enforcement page, https://www.epa.gov/enforcement/clean-air-act-vehicle-and-engine-enforcement-case-resolutions).
- **Warranty:** the maker may refuse cover for related parts. In the US the burden of showing the tune caused the failure is a legal question. I did not verify the details, so ask a lawyer or the maker.
- **OpenDiag:** no.

### 5. Clearing adaptations and learned values
- **What changes:** values the car learned over time, such as idle trim, throttle and fuel trims, or gear shift points. Resetting returns them to defaults.
- **Needs:** a diagnostic link. No firmware.
- **Risks:** the car may idle or shift roughly for a while. It also clears the "readiness" status, so an emissions test can fail until the car has driven enough.
- **Fixes the cause?** Usually not. It only helps after a repair that changes what the car should learn.
- **OpenDiag:** no adaptation-reset feature was found in the code. The hard ceiling refuses routines and module resets (`ceiling.ts`, services 0x31 and 0x11), which is how most resets are done, so assume this is not offered. Clearing stored codes is a different thing (below). Not verified on a real car.

## Why a flash can brick a module

"Bricked" means the module no longer starts or talks, so the car cannot be repaired from the driver's seat.

- **Power dip:** if battery voltage sags mid-flash, the write can stop half done. Dealers use a stable supply.
- **Interrupted flash:** a dropped cable, a crash of the laptop, or a sleeping adapter. Once the erase starts there is no safe place to stop.
- **Wrong file:** software for a different variant or hardware revision.
- **Damaged boot software:** if the part that lets the module accept new software is damaged, normal tools cannot reach it. Recovery may need the module removed from the car.
- **Anti-rollback and signing:** newer modules may refuse older software and accept only signed files.
- **Security pairing:** on BMW cars the engine computer, key system (CAS or FEM) and immobiliser are paired. Replacing or reprogramming one can leave the car unable to start until the maker's pairing steps are done. The exact pairing rules differ by model. I did not verify them here.

Public background: `docs/research/coding-security-failsafe.md` (lines on bricking and recovery) and the sources listed there.

## Why codes come back ("stubborn codes")

A code is a note that a check failed. Clearing the note does not fix the failed check. Common real reasons:

1. **Root cause not fixed.** The part, wire or leak is still there.
2. **Intermittent connector or wiring.** Corrosion, a loose pin, chafed wire. It fails only when hot, wet or shaken.
3. **A bad or ageing sensor.** It passes some days and fails others.
4. **Low or noisy supply voltage.** Weak battery, poor earth, failing alternator. Many modules then log many unrelated codes at once.
5. **Bus errors.** One module drops off the network and others log "lost communication" with it.
6. **A software bug the maker later fixed.** The maker's service bulletin says an update is the fix.
7. **Drive cycles and maturation.** A code may need several trips to turn on, and several clean trips to turn off. Waiting is sometimes the whole answer.
8. **Stored, active and permanent are different.** A stored code is on record. An active one is failing right now. A permanent emissions code cannot be cleared with a scan tool. It goes away after the car passes its own checks (SAE J1979; US EPA OBD rules). I am stating this from general knowledge and did not re-check the text of the standard here.

## Why a full reflash is almost never the fix

- Most codes are caused by hardware or supply problems that new software cannot touch. The code returns the same day.
- A flash adds risk (previous section) and can erase learned values and tunes.
- A flash is the right fix only when a maker's bulletin or recall names it for your model and fault. Then the dealer does it with their data.

## What OpenDiag does and does not do

**Does not and will not:**
- Flash, reprogram, unlock or bypass security on any module. We have no licence to the maker's firmware (the owner's reading; not legal advice). A wrong flash can destroy the module. The hard ceiling refuses these services at the link, below every feature (`packages/core/src/pro/ceiling.ts`: flashing and transfer services, programming session, routines, resets, key guessing, memory writes). There is no setting that loosens it.
- Hide emissions codes in our own screens, history or reports. They stay visible there. Precision: the clear step never sends the emissions-only group, but the "clear every stored code of one module" request it does send to the engine module can erase stored emissions codes from the car's memory and resets readiness (`ceiling.ts`, `clear.ts`). Permanent codes are not cleared. The pre-clear list is saved first and kept in history. Whether that fits the owner's "never hidden" rule is open.
- Write airbag, ABS, steering or immobiliser modules. Those stay read-only.

**Does instead:**
- **Root-cause investigation:** read codes and live data, point to likely causes and the checks to do first.
- **History over time (designed, not built):** keep codes and mileage for each car, so you can see when a code first appeared and how often it returns. Today nothing keeps per-connect fault history or mileage in the Mac app (checked in review). Design: `docs/design/car-history-and-logging.md`. Never synced to an account.
- **Proof-of-fix re-test:** after a repair, look again after the car has driven, to show whether the code stays gone.
- **Clearing stored codes after repair,** through the guarded path, where allowed (`packages/core/src/pro/clear.ts`). Clearing needs the lock, a verified saved copy of the fault list, the checklist, an armed link and the hard ceiling. It cannot be undone. No real car has run it yet (stated in `ceiling.ts`).
- **Reversible coding** in Pro with a verified backup first.
- **Point to the dealer** when only a maker update fixes it, with a plain summary to take along.

## Decision tree: "my code keeps coming back"

1. **Is it an emissions code, or an airbag, ABS, steering or immobiliser code?**
   - Safety system: do not clear it to get on with your day. Get it checked before driving hard.
   - Emissions: it stays visible. A permanent code clears only after the car passes its own checks.
2. **Is the code active right now, or just stored?**
   - Stored only: note how often it returns, then continue.
   - Active: it is failing now. Go to 4.
3. **Did several unrelated codes show up at once?**
   - Yes: test the battery and charging, and check earths. Then look for a module that dropped off the network.
   - No: go to 4.
4. **Did anything change just before it started?** (repair, new part, water, jump start)
   - Yes: recheck that work first. Connectors and earths come before parts.
5. **Does it come back only when hot, wet, or over bumps?**
   - Yes: suspect a connector or wire. Wiggle-test and inspect, then replace the part only if the check says so.
6. **Was the part already replaced and the code still returns?**
   - Check the wiring and supply to that part before buying another one.
7. **Does the maker have a bulletin or recall for this code on your model?**
   - Yes, and it names a software update: take it to the dealer. This is the case where an update is the fix.
   - No: go to 8.
8. **Fixed something? Clear the stored code, drive a few trips, then look again.**
   - Stays gone: fixed.
   - Returns: go back to 4. Do not reflash. Take the history to a specialist or the dealer.

## Sources

- BMW NA service information bulletin on suspected tuning: https://static.nhtsa.gov/odi/tsbs/2021/MC-10205598-9999.pdf
- Bosch cybersecurity (security module, secure boot, signed updates): https://bosch-mobility.com/en/mobility-topics/cybersecurity/
- Abrites on MG1/MD1 versus older units (vendor): https://abrites.com/blog/bosch-mg1-md1-ecus-mysteries-myths-and-legends
- Clean Air Act tampering, 42 U.S.C. 7522: https://www.law.cornell.edu/uscode/text/42/7522
- EPA enforcement resolutions: https://www.epa.gov/enforcement/clean-air-act-vehicle-and-engine-enforcement-case-resolutions
- DMCA 1201: https://www.law.cornell.edu/uscode/text/17/1201 and repair exemption 37 CFR 201.40: https://www.law.cornell.edu/cfr/text/37/201.40
- UDS (ISO 14229) service overview: https://uds.readthedocs.io/en/latest/pages/knowledge_base/service.html
- Seed-key weaknesses, academic: https://research.birmingham.ac.uk/en/publications/beneath-the-bonnet-a-breakdown-of-diagnostic-security/
- Warranty (Magnuson-Moss Warranty Act, 15 U.S.C. 2301 onward): cited from general knowledge, not fetched.
- Internal: `docs/research/coding-security-failsafe.md`, `docs/research/deep/bmw-ecu-flash-security-public.md`, `docs/research/deep/legal-regulatory-landscape-deep.md`.

Not legal advice: every legal point here is a plain summary for the owner to check, not a ruling. Not verified: the "FLM" term, exact permanent-code rules in the standard, and BMW pairing rules by model. No page here was re-fetched in this task; web claims come from earlier research files in this repo.
