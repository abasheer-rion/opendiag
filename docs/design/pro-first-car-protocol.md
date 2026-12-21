# Pro: the first real-car protocol

Design note, 2026-12-20. For the owner's own car: a 2017 BMW F30 320i, body module FEM (address 0x40), ENET cable. The first approved write is lighting only: the daytime lights at night, dimmed.

**Read this first.** No real car and no real adapter has been tried. Every number on this page (voltage floor, two-minute arming, retry counts, byte positions, the block identifier 0x5a10) is a first guess from public descriptions or a made-up layout. The simulator has run the whole flow and a 200-run trouble soak without a problem. That shows the app's logic holds. It does not show the FEM behaves the way the simulator does. Treat stage 1 as the first time any guess meets the car, and expect a stop there. A stop is a good result.

Binding rules that stay in force: `pro-safe-mode.md`, `pro-checks.md`, `failsafe-coding-spec.md`. This page only orders the first tries. It loosens nothing.

## How the stages work

- Six stages, in order. **No skipping and no combining.** A stage is done only when every pass line is true. One fail line stops the whole protocol at that stage.
- Each stage is repeated from the top after any stop, not resumed.
- Write the result of each stage on the log sheet at the end of this page before starting the next one.
- Stages 0 to 3 send nothing that changes the car. Stage 4 is the first write, and it writes the value the module already holds. Stage 5 is the first change.
- The Assisted job screen drives stages 4 and 5. Stages 1 to 3 use the Car, Faults, Backups and Coding screens, which only read.

| Stage | Name | Writes to the car | Where |
|---|---|---|---|
| 0 | Simulator rehearsal | None (no car) | Computer only |
| 1 | Read-only scan | None | Car, Faults |
| 2 | Read-only repeat, compare the backups twice | None | Coding (Review change), Backups |
| 3 | Dry run only | None | Coding (Review change) |
| 4 | Canary, no change | One write of the value the module already holds | Assisted job, canary box ticked |
| 5 | First real write | The change (and its canary first) | Assisted job |

## The physical checklist

Do all of it before stage 1, and again, in full, before stages 4 and 5. Tick each line. If you cannot tick one, do not start.

| Item | Do this | Why |
|---|---|---|
| Battery charger | A regulated charger or power supply that holds the voltage, clamped on the battery (or the jump points) and switched on **before** the laptop is plugged in. The app shows 13.2 V or more at the car with ignition on and engine off. | A falling voltage is the most common way a write goes wrong. The app stops under 12.5 V, but 12.5 V is a guess, and a plain trickle charger may not hold the line. Use 13.2 V as your own floor for stages 4 and 5. |
| Ignition | Ignition **on**, engine **off**, car parked, handbrake on, gear in park. Key fob inside the car. Do not lock the car. | The app's rule. Locking or opening the car wakes modules and adds traffic. |
| Doors and lids | All doors, boot and bonnet shut. Interior lights off. Windows up. Do not open anything during a job. | Door events wake the FEM and add bus traffic. |
| Light switch | Leave the exterior light switch where it normally sits (auto) and do not touch it during a job. | The change is about the lights. A switch moved mid-job makes the readings mean nothing. |
| No other tester | Nothing else in the OBD socket. No phone dongle, no second laptop, no code reader. Quit the BMW phone app and turn the phone's Bluetooth off. One OpenDiag Pro window only. | Two testers on one car is the classic way to corrupt a write. The app's car lock stops a second window of its own, not another tool. |
| ENET cable | A proper OBD-to-Ethernet cable, plugged straight into the laptop. No hub, no switch, no USB-Ethernet stick that sleeps. Cable not strained or trapped in a door. Address is the link-local one the cable gives (169.254.x.x). | The link is the second most common way a write goes wrong. |
| Laptop power | Laptop on its charger. Sleep, screen lock and automatic updates off for the session. Other apps closed. Battery above 50 percent as a last resort. | A sleeping laptop is a dropped link. |
| Time and place | At least 90 minutes, no rush, no one waiting. A garage or drive with the car level and nothing to disturb. Stage 5 also needs dusk or dark afterwards. | Hurry is how steps get skipped. |
| Before you touch anything | Photograph the dashboard with ignition on. Screenshot the Faults page. Write down every fault code already stored. | So "new" means something afterwards. |
| Old tool at hand | Know where a proper BMW tool is (a friend's or a garage's) in case the car needs help the app cannot give. | See "What can not be undone". |

## Stage 0: simulator rehearsal (no car)

Run on the computer, with the car nowhere near it.

1. `node --test packages/sim/test/assist-soak.test.ts` runs 100 clean assisted jobs in a row and 200 assisted jobs with random trouble (link drops, storms of refusals, a falling battery, module resets even half way through the write, slow or stale replies, Stop at a random request, the whole app killed and started again).
2. `pnpm sim:smoke` and `pnpm test` pass, apart from anything already listed as failing before this protocol (see the note at the end).
3. In the Pro window on the simulator, do three Assisted jobs by hand: one clean, one with Stop pressed during stage 5 or 6, one followed by the one-click Restore. Tick the canary box once.

**Pass:** 100 of 100 clean runs end "Done" with all nine stages green. 200 of 200 trouble runs end with the car holding exactly its original value or exactly the intended one, and a report that matches the car. The three hand runs end as described.
**Fail:** any single problem line, any stage that is not green in a clean run, any report that says something the car does not show. Do not go on. Fix it and start stage 0 again.

## Stage 1: read-only scan

Connect over ENET. Leave **Real car mode off**. The strip at the top must read "Read-only safe mode" (green) the whole time.

1. Connect. Open Car, then Faults for every module that answers.
2. Open Coding. The page shows what the module gave for the candidate block (0x5a10). Do not press anything else.

**Pass:** all of these.
- The car's number is read and equals the number on the car's plate or papers.
- The body module (FEM) is in the module list and answers.
- The engine computer answers and the battery reading is within 0.3 V of a multimeter on the battery.
- Fault codes are the same as in your "before" list. Nothing new.
- No warning light on the dash that was not there before.
- The strip stayed green. The app's job log (`jobs.ndjson` in the `pro` folder of the app's data folder) shows reads only.

**Fail, and a likely outcome:** the FEM does not answer, the number is not read, or a code appears. Disconnect, ignition off, wait a minute, and look again before trying twice. **If the Coding page says the module did not give the block, that is the layout guess being wrong.** It is an expected result. Stop there. Do not try other identifiers by hand and do not edit the block: the next step is a read-only capture and research, which is outside this protocol.

## Stage 2: read-only repeat, compare the backups twice

Switch **Real car mode on** (it needs the F-series answer and a found FEM). This lets the app plan. The review uses the read-only link: it cannot send a write, and the strip stays green. Then press Review change in Coding for the daytime light entry, tick "I will test this on my car", and let it finish. Do not press Write.

Do this **three times**: now, again after the ignition has been off for a full minute, and again after the car has stood closed for an hour or more. Each review saves a copy of the block, reads it back from disk, and saves a second copy in the Documents folder (`OpenDiag backup copies`).

**Pass:** all of these.
- Every review finishes with pre-flight all green or only notes you can read and understand. No red.
- The block is read each time at the expected length and with a valid checksum.
- The three saved copies carry the **same reference** (fingerprint) on the Backups page, and the second copies in Documents are the same.
- No new fault codes after any of them.

**Fail:** any difference between two reads of the same block. A block that changes by itself is not a stable setting (a counter, a clock, a log). Stop. It must never be written.

## Stage 3: dry run only

Same screen. Press Review change and read the exact change the app shows. Do not press Write. (The rehearsal on a pretend module runs inside the write job. In stage 4 and 5 it runs before anything is armed.)

**Pass:** all of these.
- The change shows one value changing, from "Full brightness" to "Dimmed to 70%".
- The bytes shown changed are one data byte and the checksum bytes, and no others. Count them. If any other position is listed, stop.
- The pre-flight list is green. The list says the module's software number, and you have written it on the log sheet.
- The strip is still green and the car still shows nothing new.

**Fail:** more bytes than the value and the checksum, a red check, or a software number you cannot account for. Stop.

## Stage 4: canary, no change

Do the full physical checklist again. Open Assisted job, tick **Only test the write path**, tick the agreement, give your name, press the one button, and watch.

The app does the nine stages itself. Stage 7 shows "Not sent". The only write is the module's own value written back, once, read back, and compared. Writing is armed for a short time (two minutes is the current guess) and is switched off at the end.

**Pass:** all of these.
- The report says "Canary passed" and "confirmed by reading the module again".
- Stages 1 to 6, 8 and 9 are green. Stage 7 says it was not sent.
- A review afterwards (stage 2 again) shows the **same reference** as before. The block did not change by one bit.
- Fault codes unchanged. Dash unchanged. The car starts and behaves normally if you start it (do this only after the app says writing is off and the job is finished).

**Fail:** the module refuses the write (any refusal), the block differs afterwards, a new code appears, a warning light comes on. Follow "If it stops" below. Do not repeat the canary until you know why.

## Stage 5: first real write

Only when stage 4 passed, on a day when you can leave the car for a while. Physical checklist again. Open Assisted job, leave the canary box **unticked**, pick **Dimmed to 70%** (the mildest level), give your name, press the one button.

The app saves the copy, rehearses, arms, writes the module's own value as a canary, writes the change, reads it back, checks the module and the fault codes, switches writing off and reads the module one last time.

**Pass:** all of these.
- The report says "Done" and that the module holds "Dimmed to 70%", confirmed by a read after the job.
- All nine stages green (yellow notes are fine if you understand them).
- Fault codes unchanged, or any new code explained by the app's yellow question and your answer.
- At dusk or in the dark, with ignition on and the light switch in auto, the daytime lights are visibly dimmer, and **every other light is as before**: low beam, high beam, parking lights, turn signals, brake lights, fog lights, number plate lights, the dash.
- After ten minutes with the car closed and ignition off, then on again, a new review reads the same dimmed value.

**Then, strongly advised:** press the one-click **Restore the saved copy** while the car is still on the charger, and check that the module holds the original again and the lights are back. This proves the way back on this car before you rely on it. Then decide whether to repeat the change and keep it.

**Fail:** anything above is false. Press nothing. Follow "If it stops".

## Added after the adversarial review

Gaps a careful automotive engineer would close. All are guesses too.

- **Stage 1b, before any write: compare with a proper tool.** Read the same block with a trusted BMW tool (a friend's or a garage's) and compare it byte for byte with what this app read. The layout guess (0x5a10) is the biggest unknown and the app cannot check it alone. **Stop** if they differ in length or in any byte.
- **Voltage log.** Write down the battery reading at the start, in the middle of stage 5 and at the end. **Stop** and do not repeat if it dips below 12.8 V at any point, even if the app did not stop. The app's own 12.5 V floor is a guess.
- **Wake-up test after stage 4 and stage 5.** With ignition off, wait ten minutes, open and close a door, lock and unlock, then ignition on. The FEM must answer, no communication codes may appear, and the lights must still work. **Stop** on any new code.
- **One refusal ends the day.** If the module refuses any write, canary included, do not retry that day and do not try another value. Read the report first.
- **Count the writes.** Stage 4 is one write, stage 5 is two, the optional restore is one more. Do not exceed that on the first day.
- **Software number unchanged.** Read the FEM software number before stage 4 and after stage 5. **Stop** if it differs.
- **Day-after check.** Read the block again the next day, cold. It must equal the intended value, and no new codes may exist.
- **Do not clear codes as part of this protocol**, even if a new one appears. Photograph it first.

## If it stops

First: **do not turn the ignition off, do not unplug anything, do not start the engine, and do not press Start again** until you have read the report. The report says in plain words what the car holds. Then:

| What the report says | What it means | What you do |
|---|---|---|
| Did not start | A rule stopped it before anything was sent (Real car mode off, FEM silent, a stopped put-back still open). | Read the reason. Fix the one thing. Start the stage again from the top. |
| Car left as found | It stopped, and a read afterwards shows the original value. Either nothing was sent, or the change was put back and checked. | Note the reason on the log sheet. Wait five minutes. Look at the dash and the Faults page. Repeat the stage from the top only if the reason was something you fixed (a cable, a door, the charger). |
| Finished an earlier job | An earlier run was cut off and the app finished putting things right. | Read the car again with a review before anything else. Then repeat the stage from the top. |
| Needs your attention | The app cannot confirm what the module holds. | Leave the charger on and the ignition on. Press Start again once the cable and ignition are fine: the app first finishes any open write from its saved copy. If the report still says it needs attention, stop. Do not drive or code. Keep the two saved copies (the app's vault and the Documents folder) and the `write-journal.ndjson` and `jobs.ndjson` files. Take the car to someone with a proper BMW tool. |
| A put-back was stopped on purpose | The app tried to put the saved copy back more than twice and the module will not take it. It leaves the module alone on purpose. | Do not close it to "make it go away". Check the car with a proper tool first. |

If the dash shows new warning lights, the FEM stops answering, the lights misbehave or the car will not start, treat it as "Needs your attention" even if the app says otherwise, and stop.

## What can not be undone

The app can put back the saved block. It cannot undo these.

- **A module that stops answering.** If the FEM stops answering for a reason outside the block (a reset that does not finish, a power loss mid-write), the app cannot bring it back. The saved copy is what a proper tool would need. This is the real risk, and it is why the checklist exists.
- **Fault codes and events the car stored.** The canary and the change can make the car store events. The assisted job never clears codes. Clearing is a separate, guarded job and is not part of this protocol.
- **The module's own write counters and logs.** Every write to the FEM may be counted by the module. A restore is a write too.
- **Time and wear.** The canary, the change and any put-back are each one more write to the module's memory.
- **What other drivers saw.** A dimmed light on the road is dimmed. The law on daytime and night lighting differs by country and is your job to check.
- **A guess that turns out wrong in a way the checks cannot see.** The app proves the block has the right length and a valid checksum, and that what it wrote reads back. It cannot prove the byte means what the entry says it means. Stage 2 and stage 3 narrow this; only stage 5 settles it, and only for this car and this software number.
- **Anything done with the engine running, the car moving, or another tool attached.** The app refuses these, but it cannot see another tool.

## Log sheet

Copy this for each stage.

| Field | Entry |
|---|---|
| Date and time | |
| Stage number | |
| App version (commit) | |
| Last six of the car's number | |
| FEM software number | |
| Voltage at start and end | |
| Charger on, ignition on, doors shut, nothing else attached (tick) | |
| Result (pass, fail, stopped) | |
| Report headline, word for word | |
| Fingerprint of the saved copy | |
| Anything odd, even if it passed | |

## Notes on the tests behind stage 0

- The soak and clean-run tests are `packages/sim/test/assist-soak.test.ts` and `packages/sim/src/assist-soak.ts`. The soak checks the car itself after every run, not the report, and fails on a report that claims more than the car shows.
- The checks per stage are in `packages/desktop/test/pro-assist.test.ts`, with the core logic in `packages/core/test/pro-assist.test.ts`.
- At the time of writing, two older sim scenarios already fail on the base this protocol was built on, before any of its code: the post-flight "battery is low afterwards" case and the "Stop at every request of a hard clear" sweep. They belong to the safe-mode work, not to the assisted job, and stage 0 is not complete until they are resolved or explained.
