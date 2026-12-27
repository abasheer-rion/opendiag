# Safety requirements

Generated from `requirements.json` by `render.mjs`. Edit the JSON, not this file. A test (`packages/core/test/safety-registers.test.ts`) checks that every cited file and test exists.

Numbering is grouped (0xx guards, 03x power, 04x lock and unlock, 05x clears, 06x copies and reports, 07x process, 08x window, 09x other), so gaps are normal. A test id is `file::title`, where the title text must appear in that file.

## Status values

- `tested`: every cited test exists and proves the claim
- `partial`: some tests exist; the note says what is missing
- `untested`: no test yet: the gate must flag it
- `manual`: a human step with an evidence record, not an automated test

## Summary

- 137 requirements.
- tested: 118
- partial: 11
- untested: 2
- manual: 6

## Not yet proven by an automated test

| Id | Status | What is missing |
|---|---|---|
| SR-004 | partial | Checksum arithmetic is tested end to end in the simulator. The pack rule for the real FEM is a guess and unverified on a car. |
| SR-032 | partial | The numbers are now pinned by a test, so loosening them fails. They are still guesses: no real car has validated them. A stage-4 evidence record is still missing. |
| SR-033 | partial | Check logic is tested on the simulator. Real signals are unproven. |
| SR-048 | partial | Blocked fixtures exist under packages/core/test/fixtures/packs/blocked; the tests are pack-wide, not specific to Pro entries. |
| SR-062 | partial | probe() exists and is simulated; a real full disk is not tested. |
| SR-073 | manual | Exists in ci.yml. Branch protection requiring it is a GitHub setting that was not inspected. |
| SR-074 | manual | CI uses --frozen-lockfile. No dependency review or provenance exists. |
| SR-075 | untested | Process rule, not machine-checked. |
| SR-076 | partial | One seams test exists, for the assisted-job merge only. |
| SR-081 | partial | The address test is tested. That the helper binds loopback only has no test of its own. |
| SR-086 | manual | Human step. Needs an evidence record before stage 4 can start (see PROTOCOLS.md release gate). |
| SR-087 | partial | Plan shows the bytes; no test asserts the count of changed bytes for the shipped entry. |
| SR-089 | untested | Not pinned by a named test. |
| SR-094 | partial | Pack-wide tests. Not checked for Pro entries specifically. |
| SR-095 | manual | Human step. The app reads only battery, ignition, engine and speed. |
| SR-096 | manual | Human step. Not machine-checked. |
| SR-097 | manual | Protocol text allows canary (1), change (2), restore (1). Counting is by hand. |
| SR-105 | partial | The audit has never run against GitHub: the sandbox token is invalid. |
| SR-109 | partial | The launch smoke run (pnpm --filter @opendiag/desktop pro:smoke) checks the sockets, the Electron switches and the ELECTRON_RUN_AS_NODE claim on a real launch, but it needs the built app and Electron, so it is a manual run and not part of the test suite. A changed archive was shown to stop the app on the review run (ASAR Integrity Violation). |

## Requirements

### SR-001 (ceiling, tested)

The app shall: Every frame sent to a car shall pass the hard ceiling, which allows only listed services and refuses flashing, the programming session, routines, resets, memory writes and every unlisted service, with or without a grant.

- Controls hazards: H-002, H-010, H-023
- Code: `packages/core/src/pro/ceiling.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::the ceiling: all 256 service ids`
  - `packages/core/test/pro-ceiling.test.ts::the ceiling: every service that changes a car is refused`
  - `packages/core/test/pro-adversarial.test.ts::fuzz: random frames through every kind of link never put anything forbidden on the wire`

### SR-002 (ceiling, tested)

The app shall: A write frame shall be refused unless it names the granted module, a listed block, the exact block length, and only the bits the grant allows.

- Controls hazards: H-004
- Code: `packages/core/src/pro/ceiling.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::the ceiling: a write needs the right module, a listed block, the exact length and only the bits that were granted`
  - `packages/core/test/pro-adversarial.test.ts::fuzz: nothing for another module than the granted one`

### SR-003 (ceiling, tested)

The app shall: A session change shall pass only for the default session, or the extended session with permission for that module; programming and every other session shall never pass.

- Controls hazards: H-002, H-010
- Code: `packages/core/src/pro/ceiling.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::the ceiling: sessions.`

### SR-004 (ceiling, partial)

The app shall: The value written shall carry a checksum recalculated by the pack's own rule, and the plan shall show exactly which bytes change.

- Controls hazards: H-004
- Code: `packages/desktop/src/pro/coding.ts`, `packages/core/src/pack.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::an unverified entry works end to end on a real car`
- Note: Checksum arithmetic is tested end to end in the simulator. The pack rule for the real FEM is a guess and unverified on a car.

### SR-005 (ceiling, tested)

The app shall: After a write the app shall read the block back and compare it to what was intended before it reports success.

- Controls hazards: H-004, H-017
- Code: `packages/core/src/pro/jobs.ts`, `packages/desktop/src/pro/coding.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::a verify mismatch after a write puts the change back`
  - `packages/desktop/test/pro-real-car.test.ts::failure injection: the module stores a wrong value, the saved copy goes back and is proven`

### SR-006 (ceiling, tested)

The app shall: A write shall be refused when the saved copy, the intended value or the grant mask differ in length from the block.

- Controls hazards: H-004
- Code: `packages/core/src/pro/ceiling.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::the ceiling: a write needs the right module`

### SR-007 (armed-link, tested)

The app shall: Only one write may be in flight at a time, and a gap shall be kept after each write.

- Controls hazards: H-005
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::armed: read back between writes works, and a gap is kept after each write`

### SR-008 (armed-link, tested)

The app shall: A second write to a block shall be refused until the block has been read back.

- Controls hazards: H-007, H-042
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::armed: a write goes through, then a second write is refused until the block is read back`

### SR-009 (armed-link, tested)

The app shall: Writing shall be possible only through an armed link built by arm(), and the read-only link shall give no handle to the link underneath.

- Controls hazards: H-008, H-023
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::safe mode: a read-only link sends reads`
  - `packages/core/test/pro-ceiling.test.ts::armed: only arm() builds one`
  - `packages/core/test/pro-adversarial.test.ts::the read-only link gives no handle to the link underneath`

### SR-010 (gate, tested)

The app shall: Safety modules (airbag, brakes, steering, immobiliser, key) shall be read only for every use, on a real adapter too.

- Controls hazards: H-002, H-012, H-013, H-014, H-036
- Code: `packages/core/src/pro/gate.ts`, `packages/core/src/pro/jobs.ts`
- Tests: 
  - `packages/core/test/pro-gate.test.ts::safety modules stay read only for every use`
  - `packages/core/test/pro-jobs.test.ts::refusal list: real cars, safety modules and unknown modules are refused`
  - `packages/desktop/test/pro-real-car.test.ts::safety modules stay read only on a real car`

### SR-011 (gate, tested)

The app shall: Link kind shall be decided by type, never by name, and nothing may build a made-up car outside the listed places.

- Controls hazards: H-003, H-028
- Code: `packages/core/src/pro/safe-link.ts`, `packages/core/src/pro/gate.ts`
- Tests: 
  - `packages/core/test/pro-mvp-link.test.ts::link type: a made-up car is one by what it is`
  - `packages/core/test/pro-mvp-link.test.ts::link type: nobody builds a made-up car outside the places that are allowed to`

### SR-012 (gate, tested)

The app shall: A real car shall be refused until Real car mode is on, and a simulated feature shall never run on a real car.

- Controls hazards: H-003, H-027, H-028
- Code: `packages/core/src/pro/gate.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/core/test/pro-gate.test.ts::the owner switch: a real car is refused until Real car mode is on`
  - `packages/core/test/pro-gate.test.ts::a simulated feature is never allowed on a real car`
  - `packages/desktop/test/pro-real-car.test.ts::a simulated entry is never written to a real car`

### SR-013 (gate, tested)

The app shall: Real car mode shall need the owner's F-series confirmation and a body module that answers, and the car's number from the module shall equal the engine computer's.

- Controls hazards: H-003, H-027
- Code: `packages/core/src/pro/gate.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::Real car mode refuses unless the owner says the car is an F-series`
  - `packages/desktop/test/pro-real-car.test.ts::Real car mode refuses when no body module (FEM) answered`
  - `packages/desktop/test/pro-real-car.test.ts::the wrong car is refused`

### SR-014 (gate, tested)

The app shall: Real car mode shall go off on every connection and shall be rechecked at every job, and switching it off mid-job shall stop the rest of that job.

- Controls hazards: H-005, H-027
- Code: `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::Real car mode: needs a car, needs an explicit yes, and goes off again on every connection`
  - `packages/desktop/test/pro-real-car.test.ts::a write job re-checks the body module each time`
  - `packages/desktop/test/pro-real-car.test.ts::switching Real car mode off in the middle of a job stops the rest of that job`

### SR-015 (armed-link, tested)

The app shall: While a write job holds the car, no read, reconnect, recovery or second job shall be sent from the same window.

- Controls hazards: H-005, H-009
- Code: `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-safe-mode.test.ts::while a write is going, nothing else in the window can start`
  - `packages/desktop/test/pro-merge-seams.test.ts::while an assisted job runs, every look, every other job and a reconnect turn away`

### SR-016 (armed-link, tested)

The app shall: A reply that does not match its request, or an adapter answering out of step, shall not be trusted and shall switch writing off.

- Controls hazards: H-007, H-017, H-018
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::armed: something drifting, or the adapter answering out of step, switches writing off`
  - `packages/core/test/pro-ceiling.test.ts::armed: a reply that does not match the request is not trusted`

### SR-017 (armed-link, tested)

The app shall: Arming shall have a time limit that options cannot lengthen, and a clock that stops being a number shall count as time up.

- Controls hazards: H-008, H-018, H-048
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-adversarial.test.ts::the limits cannot be lengthened or broken by options`
  - `packages/core/test/pro-adversarial.test.ts::a clock that stops being a number counts as the time having run out`
  - `packages/core/test/pro-ceiling.test.ts::armed: the time runs out, then writes are refused`

### SR-018 (armed-link, tested)

The app shall: A write queued or waiting when Stop is pressed, the time runs out or the job ends shall never be sent.

- Controls hazards: H-008, H-033
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-adversarial.test.ts::Stop pressed while the link waits out the settle time`
  - `packages/core/test/pro-adversarial.test.ts::the time limit runs out while the link waits out the settle time`
  - `packages/core/test/pro-adversarial.test.ts::the job ending while a write waits in the queue`

### SR-019 (armed-link, tested)

The app shall: A caller shall not be able to widen the permission after arming, and a stale arm shall be dead after the job.

- Controls hazards: H-008
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-adversarial.test.ts::a caller that changes its permission after arming cannot widen it`
  - `packages/desktop/test/pro-assist-hostile.test.ts::hostile: a stale arm cannot write after the job`

### SR-020 (write-job, tested)

The app shall: Before the first write a verified saved copy shall exist in the vault, be read back from disk, and also be saved outside the vault.

- Controls hazards: H-001, H-041
- Code: `packages/desktop/src/pro/coding.ts`, `packages/core/src/pro/vault.ts`, `packages/core/src/pro/mirror.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::the saved copy is on disk and checked before the write is allowed`
  - `packages/core/test/pro-mvp-link.test.ts::copy outside the vault: written whole, read back, never overwritten`

### SR-021 (write-job, tested)

The app shall: Cancel shall send nothing before the first write, shall put the saved copy back after a write and check it, and shall say so truthfully.

- Controls hazards: H-001, H-033
- Code: `packages/core/src/pro/jobs.ts`, `packages/desktop/src/pro/coding.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::Cancel before the first write: stopped`
  - `packages/core/test/pro-jobs.test.ts::Cancel after a write puts the saved copy back`
  - `packages/desktop/test/pro-controls.test.ts::Cancel while the write is going`

### SR-022 (write-job, tested)

The app shall: When a write step fails, the saved copy shall be put back and the put-back proven by reading the module; a failed put-back shall be reported as such and never hidden.

- Controls hazards: H-001, H-032
- Code: `packages/core/src/pro/jobs.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::a verify mismatch after a write puts the change back`
  - `packages/core/test/pro-jobs.test.ts::an undo that fails is reported, never hidden`
  - `packages/desktop/test/pro-real-car.test.ts::failure injection: the module refuses to take the value back`

### SR-023 (write-job, tested)

The app shall: Each step shall be journalled before it runs, a broken journal shall stop the step, and an open write at the end shall never be reported as done.

- Controls hazards: H-001, H-007, H-032
- Code: `packages/core/src/pro/jobs.ts`, `packages/core/src/pro/assist.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::the journal line is written before the step runs, and a broken journal stops the step`
  - `packages/core/test/pro-assist-hostile.test.ts::an open write in the journal at the end is never reported as done`

### SR-024 (write-job, tested)

The app shall: After a crash or restart, recovery shall finish any open write from its saved copy before anything else, and shall need the car lock.

- Controls hazards: H-001, H-032
- Code: `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-lock.test.ts::recovery needs the lock`
  - `packages/desktop/test/pro-real-car.test.ts::failure injection: the module refuses to take the value back, the restore file stays and recovery finishes it`

### SR-025 (write-job, tested)

The app shall: A put-back that fails more than twice shall stop and leave the module alone on purpose, block further writes, and close only with two explicit answers.

- Controls hazards: H-001, H-032
- Code: `packages/desktop/src/pro/session.ts`, `packages/desktop/src/pro/contract.ts`
- Tests: 
  - `packages/desktop/test/pro-controls.test.ts::a stopped put-back shows up, blocks writing, closes only after both answers`
  - `packages/desktop/test/pro-controls.test.ts::the window can only close a stopped put-back with both answers`

### SR-030 (power, tested)

The app shall: Battery voltage shall be read before every write, below the floor or unreadable shall stop the write, and a restore shall not be held back by it.

- Controls hazards: H-006
- Code: `packages/core/src/pro/safe-link.ts`, `packages/core/src/pro/checks.ts`
- Tests: 
  - `packages/core/test/pro-mvp-link.test.ts::battery: read before every write`
  - `packages/core/test/pro-mvp-link.test.ts::battery: a battery under the floor, or sagging, switches writing off`
  - `packages/core/test/pro-mvp-link.test.ts::battery: a battery that cannot be read before a write stops the write`

### SR-031 (power, tested)

The app shall: Between writes the battery shall be read on every tick, and two misses in a row shall switch writing off.

- Controls hazards: H-006
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-mvp-link.test.ts::battery: between writes it is read on every tick`

### SR-032 (power, partial)

The app shall: The 12.5 V floor and the sag limit shall be at least as strict as the first-car protocol and shall be checked against a real car before stage 4.

- Controls hazards: H-006
- Code: `packages/core/src/pro/checks.ts`
- Tests: 
  - `packages/core/test/safety-constants.test.ts::the battery floor is at least 12.5 V`
- Note: The numbers are now pinned by a test, so loosening them fails. They are still guesses: no real car has validated them. A stage-4 evidence record is still missing.

### SR-033 (power, partial)

The app shall: A write shall be refused unless ignition is on, the engine off and the car standing still.

- Controls hazards: H-031
- Code: `packages/core/src/pro/checks.ts`, `packages/core/src/pro/checks-lib.ts`
- Tests: 
  - `packages/core/test/pro-clear.test.ts::precheck: ignition off, engine running, car moving each abort`
  - `packages/desktop/test/pro-real-car.test.ts::the battery, ignition, engine and parked checks still guard a real car`
- Note: Check logic is tested on the simulator. Real signals are unproven.

### SR-034 (power, tested)

The app shall: If the ignition goes off or the engine starts during a job, the job shall end with a true report.

- Controls hazards: H-031
- Code: `packages/core/src/pro/assist.ts`
- Tests: 
  - `packages/desktop/test/pro-assist-hostile.test.ts::hostile: the ignition goes off at every stage, and the ending is still true`

### SR-040 (lock, tested)

The app shall: Of many windows only one shall get the car, a second shall be turned away in plain words and the car left untouched, and a damaged lock shall never be read as free.

- Controls hazards: H-005, H-009, H-037
- Code: `packages/core/src/pro/lock.ts`
- Tests: 
  - `packages/core/test/pro-lock.test.ts::the first window gets the car`
  - `packages/core/test/pro-lock.test.ts::racing: of many windows, exactly one gets the car`
  - `packages/core/test/pro-lock.test.ts::damaged lock file (`

### SR-041 (lock, tested)

The app shall: A job that loses its lock shall stop before the next step and shall put nothing back.

- Controls hazards: H-009
- Code: `packages/core/src/pro/lock.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-lock.test.ts::a window that loses its lock mid-job stops before the next step`
  - `packages/core/test/pro-lock.test.ts::a job that does not hold the lock is stopped by the check`

### SR-042 (lock, tested)

The app shall: A lease with a live process shall never be taken however late it is, and clock skew shall never make a lease look expired.

- Controls hazards: H-009, H-037, H-048
- Code: `packages/core/src/pro/lock.ts`
- Tests: 
  - `packages/core/test/pro-lock.test.ts::an expired lease with a live process is never taken`
  - `packages/core/test/pro-lock.test.ts::clock skew: a lease dated in the future is not believed expired`
  - `packages/core/test/pro-lock.test.ts::after a restart a reused process number`

### SR-043 (lock, tested)

The app shall: Looks, clears and recovery shall also need the lock, and rollback shall stop if another window changed the module after this one wrote.

- Controls hazards: H-009, H-037
- Code: `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-lock.test.ts::clears need the lock too`
  - `packages/desktop/test/pro-lock.test.ts::rollback stops, and says so, when another window changed the module`
  - `packages/desktop/test/pro-merge-seams.test.ts::an assisted job does not begin while a scan`

### SR-044 (security-access, tested)

The app shall: No unlock key frame shall ever leave over a real adapter; at most the seed request, to learn that a module wants an unlock.

- Controls hazards: H-011
- Code: `packages/core/src/pro/ceiling.ts`, `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::the ceiling: unlock.`
  - `packages/core/test/pro-ceiling.test.ts::armed: only arm() builds one, and it will not send unlock keys over a real adapter`

### SR-045 (security-access, tested)

The app shall: A module that wants an unlock shall stop the write, and key guessing shall not exist in the code.

- Controls hazards: H-011, H-028
- Code: `packages/core/src/pro/ceiling.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::a module that wants an unlock is never written`
  - `packages/core/test/pro-mvp-link.test.ts::link type: an unlock key can be armed only on a made-up car`

### SR-046 (clear, tested)

The app shall: Safety modules shall never be cleared, a plan that names one shall never be armed, and the plan shall be checked again at arming and again by the ceiling.

- Controls hazards: H-012, H-013, H-014, H-034
- Code: `packages/core/src/pro/clear.ts`, `packages/core/src/pro/ceiling.ts`
- Tests: 
  - `packages/core/test/pro-clear.test.ts::clearing a safety module on its own is refused in the plan`
  - `packages/core/test/pro-mvp-clear.test.ts::clear job: a plan that was altered to include a safety module is never armed`
  - `packages/core/test/pro-clear.test.ts::hard clear: protected modules are left alone`

### SR-047 (clear, tested)

The app shall: No pack entry or job shall touch an emissions, mileage or safety function, enforced by blocked words and blocked fixtures.

- Controls hazards: H-012, H-016, H-036, H-043
- Code: `packages/core/src/pro/gate.ts`, `packages/core/src/pack.ts`
- Tests: 
  - `packages/core/test/pro-gate.test.ts::real-car entries pass the write policy: lighting only`

### SR-048 (clear, partial)

The app shall: A pack entry shall carry provenance and shall not name the immobiliser, key or other blocked topics.

- Controls hazards: H-014, H-036
- Code: `packages/core/src/pack.ts`
- Tests: 
  - `packages/core/test/pack-tools.test.ts::lint: provenance fields are all required one by one`
  - `packages/core/test/pack-tools.test.ts::policy: every blocked fixture fails lint and cannot be parsed`
- Note: Blocked fixtures exist under packages/core/test/fixtures/packs/blocked; the tests are pack-wide, not specific to Pro entries.

### SR-049 (clear, tested)

The app shall: A clear shall be permitted only with its own permission, for listed modules, the all-codes group only, once each, never the emissions group, and never after the time.

- Controls hazards: H-015, H-016, H-034
- Code: `packages/core/src/pro/ceiling.ts`, `packages/core/src/pro/clear.ts`
- Tests: 
  - `packages/core/test/pro-mvp-clear.test.ts::clear: refused with no clear permission`
  - `packages/core/test/pro-mvp-clear.test.ts::clear: only the listed modules`
  - `packages/core/test/pro-mvp-clear.test.ts::armed clear: a write permission cannot clear`

### SR-050 (clear, tested)

The app shall: The message that a clear cannot be undone shall be in the plan and shown at arm time, and a silent or refusing module shall never be reported as cleared.

- Controls hazards: H-015, H-034
- Code: `packages/core/src/pro/clear.ts`
- Tests: 
  - `packages/core/test/pro-mvp-clear.test.ts::clear job: the 'cannot be undone' wording`
  - `packages/core/test/pro-clear.test.ts::a silent module is never reported as cleared`
  - `packages/core/test/pro-clear.test.ts::a module that refuses the clear is never summarised`

### SR-051 (clear, tested)

The app shall: Before a clear the codes shall be read twice, saved, read back and copied outside the vault; codes that change between reads shall stop the clear.

- Controls hazards: H-015
- Code: `packages/core/src/pro/clear.ts`
- Tests: 
  - `packages/core/test/pro-mvp-clear.test.ts::clear job: the snapshot is read twice`
  - `packages/core/test/pro-mvp-clear.test.ts::clear job: codes that change between the two reads`
  - `packages/core/test/pro-mvp-clear.test.ts::clear job: a second copy that cannot be saved stops the job`

### SR-052 (clear, tested)

The app shall: Cancel during a clear shall stop the remaining modules and state what stays cleared.

- Controls hazards: H-015, H-033
- Code: `packages/core/src/pro/clear.ts`
- Tests: 
  - `packages/core/test/pro-clear.test.ts::Cancel during a clear stops the modules that are left`
  - `packages/core/test/pro-clear.test.ts::Cancel pressed before the first module`

### SR-053 (clear, tested)

The app shall: A hard clear shall leave safety modules alone and never hide an emissions code.

- Controls hazards: H-016
- Code: `packages/core/src/pro/clear.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::a hard clear on a real car leaves safety modules alone`

### SR-054 (armed-link, tested)

The app shall: A transport that fails or returns nothing shall end the step by deadline, never as success.

- Controls hazards: H-017
- Code: `packages/core/src/pro/jobs.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::a silent car ends the step by deadline`

### SR-055 (armed-link, tested)

The app shall: Replies shall be matched to their request before being used.

- Controls hazards: H-018
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::armed: a reply that does not match the request is not trusted`

### SR-056 (vault, tested)

The app shall: A saved copy shall carry a hash chain, and a tampered file shall show as bad.

- Controls hazards: H-019, H-020
- Code: `packages/core/src/pro/vault.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::vault: saves, reads back, chains, and shows a tampered file as bad`
  - `packages/desktop/test/pro-vault-disk.test.ts::the newest file torn in half (a crash during the last save) is found and never trusted`

### SR-057 (vault, tested)

The app shall: A restore shall be refused when the module holds something other than what our write left, and a second restore shall be refused.

- Controls hazards: H-019, H-021
- Code: `packages/desktop/src/pro/coding.ts`
- Tests: 
  - `packages/desktop/test/pro-controls.test.ts::Undo of an old backup is refused when the module holds something else`
  - `packages/desktop/test/pro-controls.test.ts::Undo is refused when another tool changed the module`
  - `packages/desktop/test/pro-controls.test.ts::Undo a second time is refused`

### SR-058 (vault, tested)

The app shall: A restore from a copy no change used, or from a record that does not say what was written, shall be refused and never guessed.

- Controls hazards: H-019, H-021
- Code: `packages/desktop/src/pro/coding.ts`
- Tests: 
  - `packages/desktop/test/pro-controls.test.ts::Undo of a saved copy that no change used is refused`
  - `packages/desktop/test/pro-controls.test.ts::Undo with an old-shape record that does not even say what it wrote is refused`

### SR-059 (vault, tested)

The app shall: A copy of another car shall not be restored onto this one.

- Controls hazards: H-019
- Code: `packages/desktop/src/pro/coding.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-restore-binding.test.ts::Undo of a copy saved on another car is refused and sends nothing`
  - `packages/desktop/test/pro-restore-binding.test.ts::the same car still gets its Undo`
  - `packages/desktop/test/pro-restore-binding.test.ts::undoCoding itself refuses a copy of another car, whoever calls it`
  - `packages/desktop/test/pro-restore-binding.test.ts::a change reviewed on one car is not written to another`
  - `packages/desktop/test/pro-restore-binding.test.ts::recovery will not finish another car's open write, and leaves it open`
  - `packages/desktop/test/pro-restore-binding.test.ts::AC-04: a copy with no car number, an empty number, a case or space variant, or a number of the simulator is refused`
  - `packages/desktop/test/pro-restore-binding.test.ts::AC-04: a legacy copy without a car number field cannot be put back, and nothing is sent or left open`
  - `packages/desktop/test/pro-restore-binding.test.ts::AC-03: a copy of another module of the same car is refused before anything is sent`
  - `packages/desktop/test/pro-restore-binding.test.ts::AC-12: recovery of an open write whose copy is gone sends nothing and leaves the write open`

### SR-060 (vault, tested)

The app shall: A vault file that does not read back the same shall stop the save, and a damaged vault file shall never be overwritten or trusted.

- Controls hazards: H-020, H-041
- Code: `packages/core/src/pro/vault.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::vault: a disk that does not read back the same stops the save`
  - `packages/core/test/pro-jobs.test.ts::a damaged vault file is never overwritten`
  - `packages/desktop/test/pro-vault-disk.test.ts::the newest file torn in half (a crash during the last save) is found and never trusted`

### SR-061 (vault, tested)

The app shall: The vault shall write whole files or none (no half-written file).

- Controls hazards: H-020
- Code: `packages/desktop/src/pro/disk.ts`, `packages/core/src/store.ts`
- Tests: 
  - `packages/desktop/test/pro-vault-disk.test.ts::a saved file is whole, private, and leaves no temporary file behind`
  - `packages/desktop/test/pro-vault-disk.test.ts::a write that cannot finish leaves no half file and no temporary file`
  - `packages/desktop/test/pro-vault-disk.test.ts::a crash between the temporary file and the rename is ignored and does not block the next save`
  - `packages/desktop/test/pro-vault-disk.test.ts::the file is flushed to disk before the rename, and the folder is flushed after it`
  - `packages/desktop/test/pro-vault-disk.test.ts::AC-13: if the folder cannot be flushed, the save fails and the caller is told, never a quiet success`

### SR-062 (vault, partial)

The app shall: A full or read-only disk shall stop the job before anything is sent.

- Controls hazards: H-020, H-041
- Code: `packages/core/src/pro/vault.ts`
- Tests: 
  - `packages/core/test/pro-checks.test.ts::vault health sees damage, a full disk and a read-only disk`
  - `packages/core/test/pro-jobs.test.ts::vault: a disk that does not read back the same stops the save`
- Note: probe() exists and is simulated; a real full disk is not tested.

### SR-063 (report, tested)

The app shall: A report shall never claim more than the facts show: no success on an open write, no value named when no read followed a write, and no combination of facts that supports success when they do not.

- Controls hazards: H-024
- Code: `packages/core/src/pro/assist.ts`
- Tests: 
  - `packages/core/test/pro-assist-fuzz.test.ts::fuzz: no combination of facts ever reports success the facts do not support`
  - `packages/core/test/pro-assist-hostile.test.ts::an answer is never green while a write is still open`
  - `packages/core/test/pro-assist-hostile.test.ts::a report built with no read after a write never names a value`

### SR-064 (report, tested)

The app shall: A put-back that fails shall be yellow and ask again, never green.

- Controls hazards: H-024
- Code: `packages/core/src/pro/assist.ts`
- Tests: 
  - `packages/core/test/pro-assist-hostile.test.ts::a put-back the owner asked for that fails is yellow and asks again`

### SR-065 (report, tested)

The app shall: The 200 trouble runs and 100 clean runs of the assisted job soak shall end with the car holding exactly its original or exactly the intended value, and a true report.

- Controls hazards: H-024, H-001
- Code: `packages/sim/src/assist-soak.ts`
- Tests: 
  - `packages/sim/test/assist-soak.test.ts::assisted job soak:`
  - `packages/sim/test/assist-soak.test.ts::assisted job: `

### SR-066 (meta, tested)

The app shall: The only code that calls a link's request shall be a short, named, reviewed list, and a new call site shall fail a test until reviewed.

- Controls hazards: H-023
- Code: `packages/core/test/pro-adversarial.test.ts`
- Tests: 
  - `packages/core/test/pro-adversarial.test.ts::architecture: the only code that calls a link's request`

### SR-067 (meta, tested)

The app shall: No check, list or job code shall call request on a link of its own.

- Controls hazards: H-023
- Code: `packages/core/src/pro/checks-lib.ts`
- Tests: 
  - `packages/core/test/pro-mvp-link.test.ts::checklists: no check, list or job code calls request`

### SR-068 (meta, tested)

The app shall: Hostile arguments to every channel, with Real car mode on or off, over every connection order, shall never put a change on the wire, and the fuzz shall prove it saw reads (not an empty log).

- Controls hazards: H-023, H-026
- Code: `packages/desktop/src/pro/handlers.ts`, `packages/desktop/src/pro/contract.ts`
- Tests: 
  - `packages/desktop/test/pro-expert-fuzz.test.ts::fuzz: hostile arguments to every channel`
  - `packages/desktop/test/pro-expert-fuzz.test.ts::fuzz: the merged channel set includes every assisted-job channel`
  - `packages/desktop/test/pro-expert-fuzz.test.ts::fuzz: the runs above really did put reads on the wire`

### SR-069 (meta, tested)

The app shall: Every guard that gates a write shall have at least one test that fails when the guard is removed (a mutation check).

- Controls hazards: H-023
- Code: `scripts/safety-mutate.ts`, `docs/safety/mutants.json`
- Tests: 
  - `packages/core/test/safety-gate.test.ts::the mutation tool kills a mutant the tests notice`
  - `packages/core/test/safety-gate.test.ts::a failing test is a kill, a green run is a survivor`
  - `packages/core/test/safety-gate.test.ts::the mutant list: a mutant whose text is gone`

### SR-070 (process, tested)

The app shall: A change that touches a critical path shall be classified, carry the evidence its class requires, and be reviewed by someone other than the builder, enforced by an automated gate in CI.

- Controls hazards: H-022, H-044
- Code: `docs/safety/critical-paths.json`, `docs/safety/PROTOCOLS.md`, `scripts/safety-gate.ts`, `scripts/safety/checks.ts`, `.github/workflows/ci.yml`
- Tests: 
  - `packages/core/test/safety-gate.test.ts::a change to the ceiling with no review record fails closed`
  - `packages/core/test/safety-gate.test.ts::a review by the builder`
  - `packages/core/test/safety-gate.test.ts::an expired waiver fails`
  - `packages/core/test/safety-gate.test.ts::a new channel that is not in the reviewed list fails`

### SR-071 (process, tested)

The app shall: Every requirement shall cite code that exists and tests that exist, and a requirement with no test shall be listed as untested.

- Controls hazards: H-022, H-044
- Code: `docs/safety/requirements.json`, `packages/core/test/safety-registers.test.ts`
- Tests: 
  - `packages/core/test/safety-registers.test.ts::every requirement cites code that exists`
- Note: Pinned by packages/core/test/safety-registers.test.ts.

### SR-072 (process, tested)

The app shall: A safety test shall never be retried to green, skipped, or edited to match a defect.

- Controls hazards: H-022, H-040
- Code: `scripts/safety/checks.ts`, `.github/workflows/ci.yml`
- Tests: 
  - `packages/core/test/safety-gate.test.ts::a skipped, to-do or only-ed safety test fails`
  - `packages/core/test/safety-gate.test.ts::an unresolved safety marker in code fails`

### SR-073 (process, manual)

The app shall: The full test suite, the type check and the smoke simulation shall pass in CI before merge.

- Controls hazards: H-022
- Code: `.github/workflows/ci.yml`
- Tests: none
- Note: Exists in ci.yml. Branch protection requiring it is a GitHub setting that was not inspected.

### SR-074 (process, manual)

The app shall: Dependencies shall be installed from a frozen lockfile in CI.

- Controls hazards: H-038
- Code: `.github/workflows/ci.yml`
- Tests: none
- Note: CI uses --frozen-lockfile. No dependency review or provenance exists.

### SR-075 (process, untested)

The app shall: Every defect found in the field or by review shall become a regression test before the next release.

- Controls hazards: H-040
- Code: `docs/safety/PROTOCOLS.md`
- Tests: none
- Note: Process rule, not machine-checked.

### SR-076 (process, partial)

The app shall: Two branches that both change a critical path shall be merged with a seams test that exercises the combination.

- Controls hazards: H-044
- Code: `docs/safety/PROTOCOLS.md`
- Tests: 
  - `packages/desktop/test/pro-merge-seams.test.ts::while an assisted job runs`
- Note: One seams test exists, for the assisted-job merge only.

### SR-080 (desktop-surface, tested)

The app shall: The preview helper shall answer only its own page: right Host, no other site's Origin, only same-origin fetches.

- Controls hazards: H-025
- Code: `packages/desktop/src/pro/web-guard.ts`
- Tests: 
  - `packages/desktop/test/pro-expert-fuzz.test.ts::preview helper: another site's page cannot drive it`

### SR-081 (desktop-surface, partial)

The app shall: The helper shall listen on 127.0.0.1 only, and the connect channel shall accept only local network addresses.

- Controls hazards: H-025
- Code: `packages/desktop/src/pro/session.ts`, `packages/desktop/scripts/pro.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::connect takes only local network addresses`
- Note: The address test is tested. That the helper binds loopback only has no test of its own.

### SR-082 (desktop-surface, tested)

The app shall: The window shall run with isolation on, Node off and sandbox on, with a CSP that allows no outside content, no inline or eval scripts and no network.

- Controls hazards: H-026
- Code: `packages/desktop/src/security.ts`
- Tests: 
  - `packages/desktop/test/security.test.ts::web preferences: isolation on, node off, sandbox on`
  - `packages/desktop/test/security.test.ts::CSP: nothing from outside`

### SR-083 (desktop-surface, tested)

The app shall: The window shall have a fixed list of named channels, and main shall check every argument again, even if the caller skipped the channel's check.

- Controls hazards: H-026
- Code: `packages/desktop/src/pro/contract.ts`, `packages/desktop/src/pro/handlers.ts`, `packages/desktop/src/pro/preload.cts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::the channel list stays a fixed list of named jobs`
  - `packages/desktop/test/pro-expert-fuzz.test.ts::rules: main checks the list again when it is saved`

### SR-084 (desktop-surface, tested)

The app shall: Navigation, new windows, webviews, permissions and remote URLs shall be blocked.

- Controls hazards: H-026, H-038
- Code: `packages/desktop/src/main.ts`, `packages/desktop/src/security.ts`
- Tests: 
  - `packages/desktop/test/security.test.ts::source: main process blocks navigation`
  - `packages/desktop/test/security.test.ts::only our own scheme is a page the window may show`

### SR-085 (gate, tested)

The app shall: Adapter grade (simulator, car, none) shall decide what a link can do, and a made-up car's unlock key shall be armed only on a made-up car.

- Controls hazards: H-028
- Code: `packages/core/src/pro/gate.ts`, `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-mvp-link.test.ts::link type: a permission can say which kind of link it is for`

### SR-086 (coding, manual)

The app shall: Before a real write, the layout of the block shall have been compared byte for byte with a trusted tool on the same car (stage 1b).

- Controls hazards: H-004, H-029
- Code: `docs/design/pro-first-car-protocol.md`
- Tests: none
- Note: Human step. Needs an evidence record before stage 4 can start (see PROTOCOLS.md release gate).

### SR-087 (coding, partial)

The app shall: The entry's changed bytes shall be exactly one data byte plus the checksum bytes, counted and shown before the write.

- Controls hazards: H-029
- Code: `packages/desktop/src/pro/coding.ts`
- Tests: 
  - `packages/desktop/test/pro-real-car.test.ts::an unverified entry works end to end on a real car`
- Note: Plan shows the bytes; no test asserts the count of changed bytes for the shipped entry.

### SR-088 (armed-link, tested)

The app shall: The keep-alive shall be sent while the module is in the extended session and a miss shall switch writing off.

- Controls hazards: H-030
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::keep-alive: sent while the module is in the extended session`
  - `packages/desktop/test/pro-safe-mode.test.ts::the keep-alive keeps a slow module in its session`

### SR-089 (armed-link, untested)

The app shall: The module shall be returned to the default session when the job ends.

- Controls hazards: H-030
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: none
- Note: Not pinned by a named test.

### SR-090 (write-job, tested)

The app shall: A kill of the app at any stage of the assisted job in the simulator shall end with the car whole and a true report on restart.

- Controls hazards: H-032
- Code: `packages/sim/src/assist-soak.ts`
- Tests: 
  - `packages/sim/test/assist-soak.test.ts::assisted job soak:`

### SR-091 (write-job, tested)

The app shall: A put-back job shall ignore Cancel once its write has started, finish, and say Cancel came too late.

- Controls hazards: H-033
- Code: `packages/core/src/pro/jobs.ts`
- Tests: 
  - `packages/core/test/pro-jobs.test.ts::a put-back job ignores Cancel once its write has started`

### SR-092 (write-job, tested)

The app shall: Stop pressed twice, or after the end, shall always answer and never change state.

- Controls hazards: H-033
- Code: `packages/core/src/pro/safe-link.ts`
- Tests: 
  - `packages/core/test/pro-ceiling.test.ts::armed: the owner's Stop switches it off, is safe to press twice`
  - `packages/desktop/test/pro-assist-hostile.test.ts::hostile: Stop pressed twice, and again after the end, always answers`

### SR-093 (report, tested)

The app shall: The unlock seed, key and authentication data shall never reach the frame log, and the log shall be hash-chained, capped, and look-only.

- Controls hazards: H-035
- Code: `packages/core/src/pro/frame-log.ts`
- Tests: 
  - `packages/core/test/pro-frame-log.test.ts::redaction: the data of an unlock request and its answer never reaches the log`
  - `packages/core/test/pro-frame-log.test.ts::chain: editing, removing or reordering an entry breaks it`

### SR-094 (coding, partial)

The app shall: A pack shall be refused if it has no provenance, or if it names a blocked word or module.

- Controls hazards: H-036
- Code: `packages/core/src/pack.ts`
- Tests: 
  - `packages/core/test/pack-tools.test.ts::lint: provenance fields are all required one by one`
  - `packages/core/test/pack-tools.test.ts::loader: a blocked pack in the folder is rejected`
- Note: Pack-wide tests. Not checked for Pro entries specifically.

### SR-095 (manual, manual)

The app shall: The owner shall complete the physical checklist (charger, ignition, doors, cable, no other tester) before stages 1, 4 and 5.

- Controls hazards: H-039
- Code: `docs/design/pro-first-car-protocol.md`
- Tests: none
- Note: Human step. The app reads only battery, ignition, engine and speed.

### SR-096 (manual, manual)

The app shall: The owner shall check the local law on lighting and emissions before using any change on the road.

- Controls hazards: H-039, H-043
- Code: `docs/design/pro-first-car-protocol.md`
- Tests: none
- Note: Human step. Not machine-checked.

### SR-097 (manual, manual)

The app shall: On the first day no more than three writes shall be made to the module (canary one, change two, optional restore one beyond that is a stop).

- Controls hazards: H-042
- Code: `docs/design/pro-first-car-protocol.md`
- Tests: none
- Note: Protocol text allows canary (1), change (2), restore (1). Counting is by hand.

### SR-098 (harness, tested)

The app shall: The website's car code shall put on a link only lines from its one allow-list, and its files shall be class A or B.

- Controls hazards: H-045
- Code: `packages/site/src/coder/car/gate.ts`
- Tests: 
  - `packages/site/test/car.test.ts::[SR-098] gate: reads and setup pass; writes, clears, resets, sessions and routines do not`

### SR-099 (harness, tested)

The app shall: A change to the pipeline, package scripts or build settings shall fail the gate unless it matches the CI contract.

- Controls hazards: H-046
- Code: `docs/safety/ci-contract.json`, `scripts/safety/hardening.ts`
- Tests: 
  - `packages/core/test/safety-workflow-yaml.test.ts::the step name that switched CI off`
  - `packages/core/test/safety-redteam.test.ts::[SR-099] the CI contract rejects a deleted job, a skipped step, a moving action tag and a narrowed test script`

### SR-100 (harness, tested)

The app shall: Every attack on the harness listed in the red-team file shall be reported by the gate, and the unchanged repository shall pass it.

- Controls hazards: H-045, H-046, H-047
- Code: `packages/core/test/safety-attacks.ts`, `scripts/safety/checks.ts`, `scripts/safety/hardening.ts`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::the red team's baseline: the real repository with no change passes every check, so every finding below comes from the attack`
  - `packages/core/test/safety-redteam.test.ts::a loosening that the builder names with a reason in the record is accepted: the rule is to say it, not to forbid it`

### SR-101 (harness, tested)

The app shall: Scans shall read code with a real lexer, so a quote, comment or regex cannot hide a call or fake a test, and a tagged test shall call production code and assert on it.

- Controls hazards: H-046
- Code: `scripts/safety/lex.ts`, `scripts/safety/hardening.ts`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::the lexer: a quote that holds // or /* cannot hide code, a comment or a string cannot fake code, and positions never move`
  - `packages/core/test/safety-redteam.test.ts::the lexer: test calls are found in code only, with their options and bodies, never in a comment or a string`
  - `packages/core/test/safety-redteam.test.ts::assertion analysis: literals only, no assertion and a helper that asserts are told apart`

### SR-102 (harness, tested)

The app shall: A reviewer shall be a registered identity who is not the builder or any author of the change, under any spelling.

- Controls hazards: H-046
- Code: `scripts/safety/hardening.ts`, `docs/safety/reviewers.json`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::one person under any spelling is one identity: name, e-mail, local part, no-reply login, case and spacing`

### SR-103 (harness, tested)

The app shall: A channel registered as read-only shall not reach an armer through helpers, and every armer call shall sit in a registered function.

- Controls hazards: H-047
- Code: `scripts/safety/hardening.ts`, `docs/safety/channels.json`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::a method reaches everything it calls inside its file, through helpers, and a function is found by its enclosing name`

### SR-104 (harness, tested)

The app shall: Every test a requirement cites and every tagged test shall be seen passing in a real run, not skipped.

- Controls hazards: H-046
- Code: `scripts/safety-trace.ts`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::the trace run: a cited test that did not appear, ran as skipped, or failed is a problem; a pass is not`

### SR-105 (harness, partial)

The app shall: The branch rules on GitHub shall be audited, and no token shall be a failure.

- Controls hazards: H-046
- Code: `scripts/safety-protection.ts`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::the branch protection audit: every missing rule is a finding, and a good set of rules has none`
- Note: The audit has never run against GitHub: the sandbox token is invalid.

### SR-106 (harness, tested)

The app shall: An empty or uncomputable diff on a pull request shall fail the gate, and generated-folder skips shall apply only where the folder really is generated.

- Controls hazards: H-046
- Code: `scripts/safety/lib.ts`
- Tests: 
  - `packages/core/test/safety-redteam.test.ts::the real context: a pull request whose diff against the base is empty fails closed, and so does an all-zero base`
  - `packages/core/test/safety-redteam.test.ts::the real file list skips only generated folders where they really are: a folder called dist inside src is scanned`

### SR-107 (updates, tested)

The app shall: The update check shall run only when the owner clicks, through one reviewed network channel, and shall refuse while a car is connected or still connecting, a job, scan or read is running, or Real car mode is on, saying why. A car connection shall be refused while a check is in the air. No other channel may reach it.

- Controls hazards: H-049
- Code: `packages/desktop/src/pro/session.ts`, `packages/desktop/src/pro/contract.ts`, `packages/desktop/src/pro/handlers.ts`
- Tests: 
  - `packages/desktop/test/pro-update.test.ts::the update check refuses while a car is connected, a job runs or Real car mode is on`
  - `packages/desktop/test/pro-update.test.ts::the update channels are reviewed network channels and nothing else reaches them`
  - `packages/desktop/test/pro-update.test.ts::a check is refused while a car is still connecting, and a connect is refused while a check is in the air`
  - `packages/desktop/test/pro-update.test.ts::the download page is refused after a good check once a job or a car is in the way`

### SR-108 (updates, tested)

The app shall: The update check shall send a bare GET to one fixed https address with no query, no identifier and a generic user agent, accept only a release file whose ed25519 signature holds under the key built into the app, and fail closed with a plain message on any network, size, shape, signature, product, version or link error. It shall never download or install.

- Controls hazards: H-049
- Code: `packages/desktop/src/pro/update.ts`, `packages/desktop/src/pro/update-key.ts`
- Tests: 
  - `packages/desktop/test/pro-update.test.ts::a signed release file is read, and every kind of bad one fails closed`
  - `packages/desktop/test/pro-update.test.ts::the request is a bare GET to the fixed address and carries nothing about the owner or the car`
  - `packages/desktop/test/pro-update.test.ts::a session with no network wiring never reaches the network, even when a key is present`
  - `packages/desktop/test/pro-update.test.ts::the release date must be a real day, and the notes carry no direction-changing characters`
  - `packages/desktop/test/pro-update.test.ts::a stored header that says the answer is too large is refused before the body is read`
  - `packages/desktop/test/pro-update.test.ts::fuzz: a damaged release file is never believed, and a signed one with odd fields never yields an unsafe link`

### SR-109 (updates, partial)

The app shall: The packaged Pro app shall carry only the files Pro needs, ask for no permission beyond the local network, hold no network-server entitlement, open no network socket when it starts, ignore ELECTRON_RUN_AS_NODE and NODE_OPTIONS, allow no inspector, and refuse to start if its sealed archive was changed.

- Controls hazards: H-049
- Code: `packages/desktop/scripts/pro-package.ts`, `packages/desktop/scripts/pro-fuses.ts`, `packages/desktop/entitlements.pro.plist`, `packages/desktop/scripts/pro-smoke.ts`
- Tests: 
  - `packages/desktop/test/pro-update.test.ts::the packaged app asks for no extra permission and no server entitlement`
  - `packages/desktop/test/pro-update.test.ts::the Electron switches: read, set, and refused when the block is missing, doubled, of another version or removed`
  - `packages/desktop/test/pro-update.test.ts::the owner-run signing scripts print no secret, need the Keychain items, make no key and sign every loose binary`
- Note: The launch smoke run (pnpm --filter @opendiag/desktop pro:smoke) checks the sockets, the Electron switches and the ELECTRON_RUN_AS_NODE claim on a real launch, but it needs the built app and Electron, so it is a manual run and not part of the test suite. A changed archive was shown to stop the app on the review run (ASAR Integrity Violation).

### SR-110 (history-backup, tested)

The app shall: The backup file shall be one file sealed with AES-256-GCM under a key made from the passphrase with scrypt and a new random salt and nonce each time, carry only a label and counts in the clear, require a passphrase of at least 12 characters with a visible strength hint, be written only to a place the owner picks and never inside the app's own folders or over an existing file, and be read back and opened again after it is written. The file is created with a link that fails if the name is taken, written in full, and removed if any step fails; a file that fails its read-back is renamed aside, never left under the name of a backup; a place is compared without regard to letter case.

- Controls hazards: H-050
- Code: `packages/core/src/pro/backup-archive.ts`, `packages/core/src/pro/passphrase.ts`, `packages/desktop/src/pro/history-disk.ts`, `packages/desktop/src/pro/history-session.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-110] a backup file round trips, carries only a label in the clear and the format header is as written`
  - `packages/core/test/pro-history.test.ts::[SR-110] known answer: the same salt and nonce give the same file, with the strong key setting in the header`
  - `packages/core/test/pro-history.test.ts::[SR-110] the passphrase rules: a minimum length, a plain hint, and no weak passphrase is ever used to seal`
  - `packages/desktop/test/pro-history.test.ts::[SR-110] export makes one file at the picked place, never inside the vault, and it reads back with the passphrase`
  - `packages/desktop/test/pro-history.test.ts::[SR-110] export is refused for a weak or mismatched passphrase, for a place inside the backup folder, and over an existing file`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-110] the passphrase hint shows before export: a short one is refused with words, a mismatch is named, and the strength bar fills with the label`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-110] review: a backup file that fails its own read-back is set aside under another name and the owner is told`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-110] review: the file is written whole, never over a name that appeared meanwhile, and no half file stays`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-110] review: a place inside the app's own folders is refused whatever the letter case, and a shortcut to one is refused`

### SR-111 (history-backup, tested)

The app shall: A wrong passphrase, a flipped bit in any part of the file, a cut file, extra bytes, a file that is not a backup, and a file that asks for weaker key settings shall all fail closed with one plain message, with nothing restored.

- Controls hazards: H-051
- Code: `packages/core/src/pro/backup-archive.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-111] a wrong passphrase opens nothing and says the one plain thing`
  - `packages/core/test/pro-history.test.ts::[SR-111] a flipped bit in any region (header, label, length, ciphertext, tag) fails closed`
  - `packages/core/test/pro-history.test.ts::[SR-111] a cut file and a file with extra bytes are refused, whatever the length`
  - `packages/core/test/pro-history.test.ts::[SR-111] a file that asks for weak key settings is refused before any key work`
  - `packages/core/test/pro-history.test.ts::[SR-111] property: random passphrases and random bit flips never open a file wrongly`
  - `packages/desktop/test/pro-history.test.ts::[SR-111] a damaged file, a cut file and a text file are refused with the plain message and nothing is restored`
  - `packages/core/test/pro-history-review.test.ts::[SR-111] review: a header from the future, or a changed key setting, never opens, and a weak passphrase never seals`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-111] review: a file larger than a backup file may be is refused without being read into memory, and a folder is not a file`

### SR-112 (history-backup, tested)

The app shall: A restore shall check the car number against the label and every copy's own car number and fingerprint before writing anything, add only copies that are not already saved, never overwrite, put the history only into an empty history, never reach the car link, and write nothing when any part is bad. An export shall refuse a damaged vault or history.

- Controls hazards: H-051, H-052
- Code: `packages/core/src/pro/backup-bundle.ts`, `packages/desktop/src/pro/history-session.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-112] import checks everything before writing: a wrong car number, a changed copy and a bad coding fingerprint refuse the whole file and write nothing`
  - `packages/core/test/pro-history.test.ts::[SR-112] a second import adds nothing and overwrites nothing; one bad copy among good ones stops all of them`
  - `packages/core/test/pro-history.test.ts::[SR-112] a restore is only files: the restore code has no link, no frame and no car`
  - `packages/core/test/pro-history.test.ts::[SR-112] an export refuses a damaged vault or a damaged copy and names the problem`
  - `packages/desktop/test/pro-history.test.ts::[SR-112] a backup restores into an empty vault of a fresh install, once, and never writes to a car`
  - `packages/core/test/pro-history-review.test.ts::[SR-112] review: a file made by someone who knows the passphrase cannot place a file outside the vault, whatever it names`

### SR-113 (history-backup, tested)

The app shall: The car history shall be append only with a hash chain, written whole by temp file, flush and rename, survive a crash in a write, report a changed, dropped, swapped, unreadable or foreign record, stop adding records while the chain is broken without repairing it, and take a history from a file only into an empty history. Each record is created only if its number is free, a second file with the same number is shown as damage, a missing head note on a history of more than one record is damage, a history put back from a file writes its head note first, a record or prune note with an unreadable layout or a number outside the file names is refused, and a restore waits while a scan or job holds the car.

- Controls hazards: H-053
- Code: `packages/core/src/pro/history-store.ts`, `packages/desktop/src/pro/history-disk.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-113] history: records chain, read back, and survive a reload`
  - `packages/core/test/pro-history.test.ts::[SR-113] history tamper: a changed, dropped, reordered, foreign or missing-newest record is reported and nothing more is added`
  - `packages/core/test/pro-history.test.ts::[SR-113] a crash in the middle of a write leaves the history whole, and the next record takes the next number`
  - `packages/core/test/pro-history.test.ts::[SR-113] a history from a file goes into an empty history and never into one that has records`
  - `packages/desktop/test/pro-history.test.ts::[SR-113] a history file changed on disk is reported, the screen says so, and no new record is added`
  - `packages/core/test/pro-history-review.test.ts::[SR-113] review: taking away the head note of a longer history is reported, and so is a history cut short while it was being put back from a file`
  - `packages/core/test/pro-history-review.test.ts::[SR-113] review: a second writer that takes the same number never overwrites a record, and a fork is shown as damage`
  - `packages/core/test/pro-history-review.test.ts::[SR-113] review: a record or prune note with a layout the screen cannot read, or a number outside the file names, is refused`
  - `packages/core/test/pro-history-review.test.ts::[SR-113] review: pruning with an old proof, or twice, never loses a record and the oldest ones stay reachable by name`
  - `packages/core/test/pro-history-review.test.ts::[SR-113] review: without exclusive create the store still refuses a taken number (the old path)`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-113] review: restoring a backup file waits while a scan or a job holds the car`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-113] review: a history record is created whole and never over a name already there`

### SR-114 (history-backup, tested)

The app shall: The mileage shall only be read and recorded as the car gave it, with its module and source or marked unknown, never filled in, edited or hidden; a reading lower than an earlier one shall show as a red notice with both numbers; no channel shall take a mileage. If the clock went back between two records the screen says so. A mileage answer that names another value is never read as the mileage.

- Controls hazards: H-054
- Code: `packages/core/src/pro/history-view.ts`, `packages/desktop/src/pro/history-scan.ts`, `packages/core/src/client.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-114] the mileage dropping between scans is a red notice with both numbers, never hidden or changed; unknown stays unknown`
  - `packages/core/test/pro-history.test.ts::[SR-114] mileage rising normally gives no notice, and a huge jump is only a yellow note`
  - `packages/core/test/pro-history.test.ts::[SR-114] nothing in the history code can ask a car for anything, and the only mileage request is a read of the standard value`
  - `packages/desktop/test/pro-history.test.ts::[SR-114] the mileage dropping between two scans of the same car shows a red notice; nothing in the app can change it`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-114] a drop in mileage is red with an icon and words, a normal reading is plain, and unknown says Unknown`
  - `packages/core/test/pro-history-review.test.ts::[SR-114] review: if the clock went back the screen says so, and records stay in the order they were made`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-114] review: mileage readings the car gives in odd shapes are unknown, never zero, never a guess`

### SR-115 (history-backup, tested)

The app shall: The history shall have a size limit with a warning before it, refuse new records with a plain message at the limit and delete nothing, and move records aside only on the owner's explicit yes and the head hash of an export that was written and read back, by renaming, never deleting.

- Controls hazards: H-055
- Code: `packages/core/src/pro/history-store.ts`, `packages/desktop/src/pro/history-session.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-115] the size cap warns first, then refuses new records with a plain message, and deletes nothing`
  - `packages/core/test/pro-history.test.ts::[SR-115] pruning needs the owner's yes and a proof of a verified export of exactly this history, and only renames files`
  - `packages/desktop/test/pro-history.test.ts::[SR-115] a full history refuses new records with a plain message and a connected car still works; nothing is deleted`
  - `packages/desktop/test/pro-history.test.ts::[SR-115] pruning needs a verified export first, keeps the newest, and only moves old files aside`
  - `packages/core/test/pro-history-review.test.ts::[SR-115] review: a full history never loses a record to make room, and a record that would not fit is refused whole`

### SR-116 (history-backup, tested)

The app shall: The passphrase shall be kept nowhere: not in any file, log, journal, history record, saved copy, message or console line; the window shall name no file path, and the new channels shall refuse stray fields and need an explicit yes for a restore and a prune.

- Controls hazards: H-050
- Code: `packages/desktop/src/pro/history-session.ts`, `packages/desktop/src/pro/contract.ts`
- Tests: 
  - `packages/desktop/test/pro-history.test.ts::[SR-116] the passphrase is never written to the log, the journal, the history, the saved copies, the console or any file`
  - `packages/desktop/test/pro-history.test.ts::[SR-116] the window never names a file path: no channel takes one, and the parsers refuse stray fields`

### SR-117 (history-backup, tested)

The app shall: When a real car connects the app shall first take one read-only backup of the coding data the car will give, read it twice, check it and read it back from the vault, once per car per run and not again while a fresh copy exists, and say plainly when nothing could be read; it shall send no write-class frame doing so. A copy put back from a backup file counts as fresh by the date the car was read, not the date it was restored.

- Controls hazards: H-056
- Code: `packages/desktop/src/pro/history-session.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/desktop/test/pro-history.test.ts::[SR-117] connecting to a real car takes one read-only backup first, checked, once per car, and sends nothing that writes`
  - `packages/desktop/test/pro-history.test.ts::[SR-117] the practice car takes no connect backup, and a reconnect of the same car in one run does not take another`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-117] review: a copy put back from a backup file is not taken for a recent look at the car`

### SR-118 (history-backup, tested)

The app shall: The history and backup screens shall be look only apart from the named scan, backup, export, restore and prune buttons, use the plain always-dark look with no inline style, hex colour or motion beyond transform and opacity, keep the passphrase out of storage, and every new channel shall be on the fixed list, in the reviewed channel file, and reach no link, transport, ceiling or arming code.

- Controls hazards: H-052
- Code: `packages/desktop/src/pro/history-session.ts`, `packages/desktop/src/pro/history-scan.ts`, `docs/safety/channels.json`
- Tests: 
  - `packages/desktop/test/pro-history.test.ts::[SR-118] the new channels are on the fixed list, none takes a raw request, and every one is in the reviewed channel file`
  - `packages/desktop/test/pro-history.test.ts::[SR-118] the history and backup code never reaches the link, the transport or the ceiling, and nothing in it can arm`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-118] the history and backup screens follow the repo rules: no inline styles, no hex colours, no 'linear', no motion but transform and opacity`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-118] the screens use only the history and backup calls, and the Expert pane has no button that scans, clears or writes`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-118] the Pro window bridge lists the ten calls with the same channel names as the contract`

### SR-119 (history-backup, tested)

The app shall: The history shall show each code's first and last sighting, whether it was cleared by this app or came back, treating a silent module as unknown rather than gone; compare any two scans; and tell coding as ours with the job, ours but not read back, elsewhere or unknown, never guessing who changed it. A scan is filed under the car it was read from or not at all, and a code that goes from a module a clear was not aimed at is not credited to the clear. The codes of a module that could not be read just before a clear are kept in the clear's record from the clear plan, marked as such.

- Controls hazards: H-053, H-054
- Code: `packages/core/src/pro/history-view.ts`
- Tests: 
  - `packages/core/test/pro-history.test.ts::[SR-119] the timeline: first seen, last seen, cleared by us, came back, and a silent module is not 'gone'`
  - `packages/core/test/pro-history.test.ts::[SR-119] compare two scans: new, gone, changed status, version changes and modules that cannot be compared`
  - `packages/core/test/pro-history.test.ts::[SR-119] coding markers: ours, changed elsewhere, and unknown are told apart and never guessed`
  - `packages/desktop/test/pro-history.test.ts::[SR-119] a scan of the car is filed with codes, status bytes, identifiers, mileage and the safety state, and a clear keeps the list from before it`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-119] every fault and coding state has a word, an icon and a tone, green only for fine, yellow for a note, red for a code that is there`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-119] a broken history is red and says it is not repaired, a nearly full one is yellow, and a healthy one is green`
  - `packages/desktop/test/pro-history-ui.test.ts::[SR-119] picking scans to compare keeps two, oldest first, and a second tap on one puts it back`
  - `packages/core/test/pro-history-review.test.ts::[SR-119] review: a code that goes from a module the clear was not aimed at is not credited to the clear`
  - `packages/desktop/test/pro-history-review.test.ts::[SR-119] review: a scan is filed under the car it was read from, or not at all, even if the connection changes while it is read`
  - `packages/core/test/pro-history-review.test.ts::[SR-119] review: a code the clear plan listed is kept in the record even when the look just before the clear could not read that module`
  - `packages/sim/test/clear-sweep-lead.test.ts::[SR-119] review: the clear sweeps count from the clear's own first request`
  - `packages/core/test/pro-history-review.test.ts::[SR-119] review: the clear's line on the screen says which codes came from the clear plan`

### SR-120 (link-security, tested)

The app shall: The app shall connect only to a link-local or private adapter address given as a number (never a name, a public address or, in the shipped app, loopback), only on an adapter port, on every connect and reconnect, to the number it checked, from the one network of this computer the adapter is on; a name that is resolved is resolved once and every answer must pass.

- Controls hazards: H-059, H-064
- Code: `packages/core/src/link-trust.ts`, `packages/core/src/link.ts`, `packages/core/src/tcp.ts`, `packages/desktop/src/pro/session.ts`, `packages/desktop/src/pro/main.ts`
- Tests: 
  - `packages/core/test/link-trust.test.ts::[SR-120] address classes: link-local, private and loopback are named, everything else is public or invalid`
  - `packages/core/test/link-trust.test.ts::[SR-120] ports: an adapter port or nothing, except loopback with the relaxed policy`
  - `packages/core/test/link-trust.test.ts::[SR-120] pinning: a name is looked up once, every answer must be local, and the number is what is used`
  - `packages/core/test/link-trust.test.ts::[SR-120] interface: the connection is tied to the one network the adapter is on, and never guessed`
  - `packages/core/test/link-anomaly.test.ts::[SR-120] with the strict address policy a public address, a name, this computer and a wrong port are refused before any socket is opened`
  - `packages/core/test/link-anomaly.test.ts::[SR-120] a public address is refused even with the relaxed policy used by tests and the browser preview`
  - `packages/core/test/link-anomaly.test.ts::[SR-120] the link can be tied to one network of this computer`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-120] a public address is turned away by the session and nothing is opened`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-120] the shipped policy: no loopback, only adapter ports, and the connection is tied to the one matching network`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-120] the connect call takes an own-network address and the owner's yes, nothing else new`

### SR-121 (link-security, tested)

The app shall: The app shall remember, as hashes, which car and adapter answered on each adapter address, refuse to connect when the adapter and the car disagree or when either differs from the one remembered (until the owner says yes in the connect call), and re-read the car number before each write job and close the link if it changed.

- Controls hazards: H-058, H-057
- Code: `packages/core/src/link-trust.ts`, `packages/core/src/discovery.ts`, `packages/desktop/src/pro/session.ts`, `packages/desktop/src/pro/contract.ts`
- Tests: 
  - `packages/core/test/link-trust.test.ts::[SR-121] a DoIP vehicle announcement is read only when it is well formed`
  - `packages/core/test/link-trust.test.ts::[SR-121] an ENET identify answer: gateway address, adapter id and car number, with junk ignored`
  - `packages/core/test/link-trust.test.ts::[SR-121] the adapter and the car must agree on the car number`
  - `packages/core/test/link-trust.test.ts::[SR-121] pins: new, same, changed by field; stored as hashes only; replaced only when told to`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-121] a different car or adapter on a known address is turned away until the owner says yes, and nothing is sent to any module`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-121] the adapter and the car disagreeing about the car number is refused`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-121] a different car number mid-session closes the link, switches writing off and refuses the job`
  - `packages/core/test/link-anomaly.test.ts::[SR-121] the identify question goes to one address, only that address is heard, and the answer is read for who it is`

### SR-122 (link-security, tested)

The app shall: The link shall flag a reply from an address never asked, a frame claiming to come from this computer, a second answer to one request (two different answers close the link), an impossible value and unsolicited acknowledgements, never give such a frame to a request, and the session shall then switch Real car mode off, refuse writing for the connection, disarm any armed job and show it red until the next connection.

- Controls hazards: H-057, H-058
- Code: `packages/core/src/link.ts`, `packages/core/src/net.ts`, `packages/core/src/link-trust.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/core/test/link-trust.test.ts::[SR-122] answers that cannot be true`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] control: a plain answer from the module asked raises nothing`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] a frame from an address we never asked is flagged and never answers a request`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] a frame that claims to come from this computer is flagged`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] two different answers to one question close the link and the question fails`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] a different second answer after the first was used closes the link`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] the same answer twice is flagged but does not close the link`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] an answer that cannot be true is refused and never retried`
  - `packages/core/test/link-anomaly.test.ts::[SR-122] more acknowledgements than frames sent is flagged once`
  - `packages/desktop/test/pro-link-security.test.ts::[SR-122] a warning from the link drops the session to read only: switch off, writing refused, notice red, cleared only by a new connection`

### SR-123 (link-security, tested)

The app shall: The app shall open no listening socket and accept no inbound connection (the made-up adapter for tests binds loopback only, the identify datagram hears only the address asked), the preview helper shall bind 127.0.0.1 and check Host and Origin and stay out of the packaged app, the window shall have no way to reach the network, and any web page that talks to an adapter shall first pass the link gate (https, a click, the device chooser, no auto reconnect, no ws:// to a non-private host).

- Controls hazards: H-060
- Code: `packages/core/src/link-trust.ts`, `packages/core/src/discovery.ts`, `packages/core/src/sim-net.ts`, `packages/desktop/scripts/pro.ts`, `packages/desktop/src/pro/web-guard.ts`
- Tests: 
  - `packages/core/test/link-trust.test.ts::[SR-123] a web page that talks to an adapter must be on https, act on a click, use the device chooser and never reconnect by itself`
  - `packages/core/test/link-security-scan.test.ts::[SR-123] no code in the app listens for connections, apart from the two named, and those are loopback or short lived`
  - `packages/core/test/link-security-scan.test.ts::[SR-123] the browser preview helper binds 127.0.0.1 only, checks Host and Origin, and is not part of the packaged app`
  - `packages/core/test/link-security-scan.test.ts::[SR-123] the web app has no WebSerial, WebUSB, Web Bluetooth, WebSocket or raw socket code; one that starts must use the link gate`
  - `packages/core/test/link-security-scan.test.ts::[SR-123] the Pro window can reach nothing outside the app: no fetch or http in the window or the main process except the manual update check`

### SR-124 (link-security, tested)

The app shall: Both windows shall keep isolation, sandbox, web security and the page policy; refuse new windows, webviews, navigation, redirects, permissions and proxies for every page; answer an IPC call only from the top frame of our own page; refuse any argument shape the channel does not name; read no file outside the chosen one, the app folder, or through a symbolic link; and the packaged app shall keep its fuses.

- Controls hazards: H-061, H-062
- Code: `packages/desktop/src/security.ts`, `packages/desktop/src/main.ts`, `packages/desktop/src/pro/main.ts`, `packages/desktop/src/pro/preload.cts`, `packages/desktop/src/pro/history-disk.ts`, `packages/desktop/scripts/pro-fuses.ts`
- Tests: 
  - `packages/desktop/test/pro-link-security.test.ts::[SR-124] a saved file that is a symbolic link is refused, for reading and for writing`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] window settings: isolation on, node off, sandbox on, web security on, no webview, nothing loosened, and the table cannot be edited`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] the page policy: nothing from outside, no inline script, no eval, no frames, no forms, no network from the page`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] both windows: new windows, webviews, navigation, redirects and permissions are refused, for every page ever created`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] a call from anywhere but the top frame of our own page is refused`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] the preload exposes one fixed object, no ipcRenderer, and only literal channels on the main list`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] every channel refuses foreign shapes: strings, arrays, numbers, prototype tricks and unknown fields, with an answer and never a crash`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] app files cannot be read through the page address: traversal, encodings, backslashes, host tricks`
  - `packages/desktop/test/pro-electron-hardening.test.ts::[SR-124] the packaged app keeps its fuses: no run-as-node, no NODE_OPTIONS, no inspector, the archive is checked, only the archive loads`

### SR-125 (link-security, tested)

The app shall: Pro shall show the owner a security panel in plain words (link, adapter address, car and adapter identity, open doors, writing, last warning) in green, yellow or red; a private network address is yellow with the advice to use the cable, a changed identity or a link warning is red, and the panel shall never say the car is protected.

- Controls hazards: H-064
- Code: `packages/core/src/link-trust.ts`, `packages/desktop/src/pro/session.ts`, `packages/desktop/pro-ui/src/screens.tsx`
- Tests: 
  - `packages/core/test/link-trust.test.ts::[SR-125] the security panel: cable green, shared network yellow with the advice, anything wrong red`

### SR-126 (link-security, tested)

The app shall: Every locked package shall carry a sha512 hash and come from the registry (no git, tarball or file source), our packages shall have no install-time scripts, every workflow action shall be pinned to a full commit, the workflow token shall only read, and the update check shall stay manual and read only a signed manifest.

- Controls hazards: H-063
- Code: `pnpm-lock.yaml`, `.github/workflows/ci.yml`, `docs/ops/supply-chain.md`, `packages/desktop/src/pro/update.ts`
- Tests: 
  - `packages/core/test/link-security-scan.test.ts::[SR-126] the lockfile: every package has a sha512 hash, comes from the registry, and nothing is a git, tarball or file link`
  - `packages/core/test/link-security-scan.test.ts::[SR-126] package manifests: no install-time scripts, no dependency from a git address, a link or a web address`
  - `packages/core/test/link-security-scan.test.ts::[SR-126] every GitHub Action is pinned to a full commit, none runs on pull_request_target, and the token can only read`
  - `packages/core/test/link-security-scan.test.ts::[SR-126] the update path: manual only, a signed manifest, and the download page is the documented one`

### SR-127 (logging, tested)

The app shall: A logging profile shall be data that can name only a module, one data identifier to read, how to turn the answer into a number from a fixed list of units, and a pace. Any field that could carry a service, a frame, bytes, a routine, a write or a session is refused by name, at load and again at run, and the only request a profile leads to is a read of one identifier that the ceiling accepts.

- Controls hazards: H-065
- Code: `packages/core/src/pro/log-profile.ts`, `packages/core/src/pro/log-builtin.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-127] every built-in profile is valid, marked unverified, and its guesses say so`
  - `packages/core/test/pro-logging.test.ts::[SR-127] a profile cannot name a write, a routine, a session or any service: each is refused by name`
  - `packages/core/test/pro-logging.test.ts::[SR-127] the only request a profile leads to is a 0x22 read, and the ceiling is asked again at run time`
  - `packages/core/test/pro-logging.test.ts::[SR-127] schema fuzz: random garbage is refused or accepted whole, never half, and never throws`
  - `packages/core/test/pro-logging.test.ts::[SR-127] a profile file: size cap, bad JSON, prototype keys, the my- prefix, built-in ids and duplicates`
  - `packages/core/test/pro-logging.test.ts::[SR-127] a profile that reaches the scheduler is checked again, and one that names a bad frame is not asked`
  - `packages/desktop/test/pro-logging.test.ts::[SR-127] the owner's own profile file is checked: a good one runs, one that tries to name a write is refused with the reason`
  - `packages/core/test/pro-logging.test.ts::[SR-127] a field the schema does not know is refused, at the top, in a signal, in a decode and in a check`

### SR-128 (logging, tested)

The app shall: The logging scheduler shall keep one request in flight, never ask faster than the budget or the minimum gap, only ever slow down, stop after repeated silence, refusal or busy answers, say the rate it really got, refuse while a job, scan, other read or armed link holds the car, and skip a signal the session would not read.

- Controls hazards: H-066
- Code: `packages/core/src/pro/log-sched.ts`, `packages/desktop/src/pro/logging.ts`, `packages/desktop/src/pro/session.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-128] the plan: a profile asking for more than the budget is slowed to fit, and a skipped signal is said`
  - `packages/core/test/pro-logging.test.ts::[SR-128] budget property: over many random profiles and answer patterns, one request at a time, never closer than the gap, never over the budget`
  - `packages/core/test/pro-logging.test.ts::[SR-128] real rate: the report gives the rate that was got, which is below the plan when the car is slow`
  - `packages/core/test/pro-logging.test.ts::[SR-128] three silent requests in a row stop it, two slow it, and nothing is made up`
  - `packages/core/test/pro-logging.test.ts::[SR-128] a signal refused three times in a row is dropped with a marker, and all refused stops the log`
  - `packages/core/test/pro-logging.test.ts::[SR-128] it yields: a job, the owner or a full file stops it between two requests, and a link that throws ends it`
  - `packages/core/test/pro-logging.test.ts::[SR-128] a trigger writes a marker once per crossing and sends nothing`
  - `packages/core/test/pro-logging.test.ts::[SR-128] a signal the session refuses (protected module on a real car) is not asked`
  - `packages/core/test/pro-logging.test.ts::[SR-128] replies that get slower and slower slow the whole log down, and it never speeds up again`
  - `packages/desktop/test/pro-logging.test.ts::[SR-128] the logging pace is never below the data browser's own minimum gap`
  - `packages/desktop/test/pro-logging.test.ts::[SR-128] the owner's stop ends a log at its next request and the recording says it was stopped by the owner`
  - `packages/desktop/test/pro-logging.test.ts::[SR-128] a real car refuses the brake computer: the wheel speed profile asks for nothing and says why`
  - `packages/desktop/test/pro-logging.test.ts::[SR-128] a log is refused while a job, a scan, a read or an armed link holds the car, and a job that starts ends it`
  - `packages/desktop/test/pro-logging.test.ts::[SR-128] a car that goes silent ends the log in three requests, shows no old value as new, and the owner is told`

### SR-129 (logging, tested)

The app shall: A recording shall be append-only and chained, end with a footer, be read back with a torn tail marked interrupted, stop with a written warning at its size limit, refuse new sessions when the folder is full and delete nothing, refuse time going backwards, export as a spreadsheet only where the owner picks, and never contain the car's number.

- Controls hazards: H-067, H-069
- Code: `packages/core/src/pro/log-file.ts`, `packages/desktop/src/pro/log-disk.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-129] a session round-trips: header, readings, markers and footer, and the hash chain checks`
  - `packages/core/test/pro-logging.test.ts::[SR-129] crash mid-write: a torn last line is ignored and says so; a file with no footer is interrupted, not damaged`
  - `packages/core/test/pro-logging.test.ts::[SR-129] changed, dropped, reordered or edited lines break the chain from that line on`
  - `packages/core/test/pro-logging.test.ts::[SR-129] timestamps going backwards are refused by the writer and flagged by the reader`
  - `packages/core/test/pro-logging.test.ts::[SR-129] size limit: at the cap it stops, says so in the footer, and keeps everything it wrote`
  - `packages/core/test/pro-logging.test.ts::[SR-129] a disk that fails ends the write with a reason and a file that still reads; an unwritable folder says so`
  - `packages/core/test/pro-logging.test.ts::[SR-129] a newer format is refused, and an empty or foreign file says it is not a recording`
  - `packages/core/test/pro-logging.test.ts::[SR-129] CSV: one row per reading, the unit and quality in columns, no value for a missing answer, formulas defanged`
  - `packages/desktop/test/pro-logging.test.ts::[SR-129] a recording saved as a spreadsheet file goes where the owner picks, never inside the app's folders, and never over a file`
  - `packages/desktop/test/pro-logging.test.ts::[SR-129] the size limit stops a log with a warning in the recording and the history, and the file is never cut short silently`
  - `packages/desktop/test/pro-logging.test.ts::[SR-129] a full recordings folder refuses a new log with a message, deletes nothing, and releases the car`
  - `packages/desktop/test/pro-logging.test.ts::[SR-129] a disk that fails mid-log ends it with a reason, and the car is released`

### SR-130 (logging, tested)

The app shall: Every reading shall carry the unit from the profile's fixed list, and the reader shall recompute each value from its raw bytes so a wrong scale or unit is reported as damage.

- Controls hazards: H-068
- Code: `packages/core/src/pro/log-profile.ts`, `packages/core/src/pro/log-file.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-130] decode: scale, offset, signedness and byte order, with the unit from the profile`
  - `packages/core/test/pro-logging.test.ts::[SR-130] a value that does not match its bytes (a wrong scale or unit) is caught when the file is read`

### SR-131 (logging, tested)

The app shall: A replay shall be labelled as a replay and never as live in every view, a built-in simulated recording shall say it was made up by the app, and a live view shall never carry the replay label.

- Controls hazards: H-070
- Code: `packages/core/src/pro/log-sim.ts`, `packages/desktop/src/pro/logging.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-131] built-in simulated recordings are read through the real reader, say what they are, and drive the checks as intended`
  - `packages/desktop/test/pro-logging.test.ts::[SR-131] on the practice car a log runs, sends only reads, saves a recording, and files it in the car history`
  - `packages/desktop/test/pro-logging.test.ts::[SR-131] a replay says it is a replay everywhere, and a live view never says so; built-in recordings are labelled as made up`

### SR-132 (logging, tested)

The app shall: A threshold test shall give pass, warn, fail or no-data with the exact numbers and the readings that broke it, never claim a diagnosis, mark default limits as guesses for an unverified profile, fail on a broken reading, and take edited limits only as bounded numbers for checks that exist.

- Controls hazards: H-071
- Code: `packages/core/src/pro/log-checks.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-132] within: pass, warn near the limit, fail with the exact numbers and which readings broke it`
  - `packages/core/test/pro-logging.test.ts::[SR-132] within edge cases: exactly at the limit passes, too little time is no-data (but a broken reading still fails), the condition is honoured`
  - `packages/core/test/pro-logging.test.ts::[SR-132] a checked profile marks guesses; an owner-verified profile does not`
  - `packages/core/test/pro-logging.test.ts::[SR-132] reaches: pass with the time, fail when late, fail when never, no-data when the recording is too short`
  - `packages/core/test/pro-logging.test.ts::[SR-132] spread: the readings differ by at most N, with the pair that broke it named`
  - `packages/core/test/pro-logging.test.ts::[SR-132] edited limits are numbers, in range, and only for checks the recording has`
  - `packages/desktop/test/pro-logging.test.ts::[SR-132] edited limits in the screen are numbers or a plain refusal, and an empty field is not an edit`

### SR-133 (logging, tested)

The app shall: A log session shall be filed in the car history as a note with a pointer to its file and not its readings, old apps shall still read it as a note, and the logging channels shall be look-only or read, listed, named plainly and unable to arm anything.

- Controls hazards: H-066, H-067
- Code: `packages/core/src/pro/history-store.ts`, `packages/core/src/pro/history-view.ts`, `packages/desktop/src/pro/contract.ts`, `packages/desktop/src/pro/handlers.ts`
- Tests: 
  - `packages/core/test/pro-logging.test.ts::[SR-133] a log session is a note in the car history that points at its file, and shows as its own kind of event`
  - `packages/desktop/test/pro-logging.test.ts::[SR-133] the logging channels are on the fixed list, named plainly, and take only what they should`
  - `packages/desktop/test/pro-logging.test.ts::[SR-133] a log folder on disk is private, only appended to, and a half-made file never has the final name`
  - `packages/desktop/test/pro-logging.test.ts::[SR-133] the car history keeps a pointer to the file, not the readings`

### SR-134 (reliability, tested)

The app shall: Every outcome of an exchange with a car shall be classified into one closed list of classes (refusal codes 0x00 to 0xFF, timeouts, no reply, cut, damaged, overlong and wrong-checksum frames, ISO-TP errors, duplicate or out-of-order replies, adapter loss, bus off, low voltage, module restart, tester present lapse, unknown) with a kind, a retry rule, a limit and plain words. Anything unknown is permanent and never asked again. Classifying never throws.

- Controls hazards: H-076, H-075, H-072
- Code: `packages/core/src/pro/reliability.ts`, `packages/core/src/pro/nrc.ts`
- Tests: 
  - `packages/core/test/pro-reliability.test.ts::[SR-134] taxonomy: every one of the 256 refusal codes`
  - `packages/core/test/pro-reliability.test.ts::[SR-134] taxonomy: the named codes land in the named classes`
  - `packages/core/test/pro-reliability.test.ts::[SR-134] the old table and the new one agree`
  - `packages/core/test/pro-reliability.test.ts::[SR-134] classify: whatever it is given`
  - `packages/core/test/pro-reliability.test.ts::[SR-134] classifyReply: a clean answer is nothing`
  - `packages/core/test/pro-reliability.test.ts::[SR-134] backoff: doubles`
  - `packages/sim/test/chaos-soak.test.ts::[SR-134] chaos catalogue`
  - `packages/sim/test/chaos-soak.test.ts::[SR-134] chaos link: the same seed`
  - `packages/sim/test/chaos-soak.test.ts::[SR-134][SR-135] every refusal code on every kind of request`
  - `packages/core/test/pro-reliability.test.ts::[SR-134][SR-137] guarded link: every failure is written`
  - `packages/core/test/pro-reliability.test.ts::[SR-134] a request that reaches the link outside any runner is counted`

### SR-135 (reliability, tested)

The app shall: A read shall be asked again only within the table (busy up to three more times, a lost or stray frame once or twice) with a capped, jittered wait. A write, clear or session change shall never be asked again by a rule alone: only once more, and only when the failure may clear by itself, the block takes an absolute value, a read shows the module unchanged, the battery, link and lock still pass, the armed link has time left, and the breaker and the budget are not spent. A damaged positive reply shall never be taken as an answer.

- Controls hazards: H-072, H-073, H-076
- Code: `packages/core/src/pro/reliability.ts`, `packages/core/src/pro/nrc.ts`, `packages/desktop/src/pro/coding.ts`
- Tests: 
  - `packages/core/test/pro-reliability.test.ts::[SR-135] retry rules: a read may ask again`
  - `packages/core/test/pro-reliability.test.ts::[SR-135] a write is only asked again after a read shows the module unchanged`
  - `packages/core/test/pro-reliability.test.ts::[SR-135] a damaged positive reply is never trusted`
  - `packages/sim/test/chaos-soak.test.ts::[SR-134][SR-135] every refusal code on every kind of request`
  - `packages/sim/test/chaos-soak.test.ts::[SR-134][SR-135] damaged replies`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] a lost write is asked again once`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] an answer lost after the write landed`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] a write that keeps failing is sent at most twice`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] a refusal that never clears or is dangerous`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] a busy module is waited for`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] a battery that fell after the failure`
  - `packages/desktop/test/pro-write-retry.test.ts::[SR-135] a module that stays busy is asked once more`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-135] a read refused for the wrong session`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-135] a number that is not a number`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-135] after a request timed out`

### SR-136 (reliability, tested)

The app shall: A module that keeps saying 'still working' shall be waited for inside a hard limit (100 answers, 30 seconds) and the request shall never be sent a second time meanwhile. A module that is busy for good shall stop being asked, and a busy write shall be sent once.

- Controls hazards: H-074, H-073
- Code: `packages/core/src/pro/reliability.ts`, `packages/core/src/pro/nrc.ts`
- Tests: 
  - `packages/core/test/pro-reliability.test.ts::[SR-136] 0x78 patience`
  - `packages/sim/test/chaos-soak.test.ts::[SR-136] response pending storms`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-136] a count that is not a number`

### SR-137 (reliability, tested)

The app shall: Repeated identical failures shall open a circuit breaker that stops every retry and stops a job before its next step, and a job's error budget shall do the same when it is spent. Putting the saved copy back, and any put-back job, shall never be held up by either.

- Controls hazards: H-079, H-073
- Code: `packages/core/src/pro/runner.ts`, `packages/core/src/pro/reliability.ts`, `packages/core/src/pro/jobs.ts`, `packages/core/src/pro/nrc.ts`
- Tests: 
  - `packages/core/test/pro-reliability.test.ts::[SR-137] circuit breaker`
  - `packages/core/test/pro-reliability.test.ts::[SR-134][SR-137] guarded link: every failure is written`
  - `packages/core/test/pro-reliability.test.ts::[SR-137] a tripped breaker or a spent budget stops a job`
  - `packages/core/test/pro-reliability.test.ts::[SR-137] a module that answers no is talking`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-137] a limit that is not a number`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-137] a job stops between steps`
  - `packages/desktop/test/pro-write-retry-redteam.test.ts::[SR-137] a tripped circuit breaker stops the second try`
  - `packages/desktop/test/pro-write-retry-redteam.test.ts::[SR-137] a spent error budget stops the second try`

### SR-138 (reliability, tested)

The app shall: Every call from the Pro window shall run inside one protocol runner whose pre-flight, watches, post-flight and every clean-up fire even when a step throws or the pre-flight refuses, and which ends with a plain record of every error and retry. No call shall reach the car outside it, and the link shall count any request that does.

- Controls hazards: H-077, H-078, H-075
- Code: `packages/core/src/pro/runner.ts`, `packages/desktop/src/pro/operations.ts`, `packages/desktop/src/pro/handlers.ts`, `packages/desktop/src/pro/assist-run.ts`, `packages/sim/src/chaos.ts`
- Tests: 
  - `packages/core/test/pro-reliability.test.ts::[SR-138] runner: pre-flight, body`
  - `packages/core/test/pro-reliability.test.ts::[SR-138] runner: a refused pre-flight skips the body`
  - `packages/core/test/pro-reliability.test.ts::[SR-138] runner: a fatal watch or the time limit`
  - `packages/core/test/pro-reliability.test.ts::[SR-138] runner: a protocol started inside another`
  - `packages/desktop/test/pro-runner.test.ts::[SR-138] runner: every Pro channel is on the list`
  - `packages/desktop/test/pro-runner.test.ts::[SR-138] runner: the dispatcher reaches no link of its own`
  - `packages/desktop/test/pro-runner.test.ts::[SR-138] runner: reads the window can start`
  - `packages/desktop/test/pro-runner.test.ts::[SR-138] runner: a call that fails leaves a plain line`
  - `packages/sim/test/chaos-soak.test.ts::[SR-134][SR-135][SR-137][SR-138] chaos soak`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-138] a refused step with a huge message`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-138] a watch that never answers`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-138] a budget of zero`
  - `packages/core/test/pro-reliability-redteam.test.ts::[SR-138] once an operation is stopped`

### SR-200 (harness, tested)

The app shall: The Rust framing shall give the same result, error class and message as the TypeScript on the committed cases, which shall be what the TypeScript answers today, and no product code shall load it while it is in shadow.

- Controls hazards: H-100
- Code: `packages/core-rs/framing/src/isotp.rs`, `packages/core-rs/framing/src/hsfz.rs`, `packages/core-rs/framing/src/doip.rs`, `packages/core-rs/framing/src/uds.rs`, `scripts/rs-record-framing.ts`
- Tests: 
  - `packages/core/test/rust-framing.test.ts::[SR-200] the committed framing cases`
  - `packages/core/test/rust-framing.test.ts::[SR-200] the Rust framing is shadow only`

### SR-201 (history-backup, tested)

The app shall: The Rust port of the encrypted backup file and the history chain check shall give the TypeScript's verdict on the same input, shall refuse whatever TypeScript refuses, and shall not be used by the app until authority is moved by a later reviewed change.

- Controls hazards: H-101
- Code: `packages/core-rs/backup/src/archive.rs`, `packages/core-rs/backup/src/history.rs`, `packages/core-rs/backup/src/json.rs`, `packages/core-rs/backup/src/layout.rs`, `packages/core-rs/backup/src/passphrase.rs`, `scripts/rs-backup-diff.ts`
- Tests: 
  - `packages/core/test/rust-backup.test.ts::[SR-201] every recorded answer`
  - `packages/core/test/rust-backup.test.ts::[SR-201] the app does not use the Rust port`
  - `packages/core/test/rust-backup.test.ts::[SR-201] the Rust port pins its crypto crates`
  - `packages/core/test/rust-backup.test.ts::[SR-201] a change to the TypeScript the Rust port copies`

### SR-139 (rust-shadow, tested)

The app shall: While the Rust ceiling is in shadow, checkFrame shall return the TypeScript answer whatever the second implementation answers or does, shall hand it copies of the frame and of the permission, and no product code, setting or environment variable shall turn the shadow on.

- Controls hazards: H-080
- Code: `packages/core/src/pro/ceiling.ts`, `packages/core/src/pro/ceiling-shadow.ts`
- Tests: 
  - `packages/core/test/ceiling-shadow.test.ts::[SR-139] the shadow is off`
  - `packages/core/test/ceiling-shadow.test.ts::[SR-139] whatever the second implementation`
  - `packages/core/test/ceiling-shadow.test.ts::[SR-139] no product code`
  - `packages/core/test/ceiling-shadow.test.ts::[SR-139] a second implementation that changes the permission`

### SR-140 (rust-shadow, tested)

The app shall: Every difference between the TypeScript and the Rust ceiling (accept or refuse, reason, sentence, or a throw) shall be counted and logged, and the shadow check shall fail on any difference and on a part that compared nothing.

- Controls hazards: H-080
- Code: `packages/core/src/pro/ceiling.ts`, `packages/core/src/pro/ceiling-shadow.ts`, `scripts/rs-shadow.ts`, `scripts/rust-ci.sh`
- Tests: 
  - `packages/core/test/ceiling-shadow.test.ts::[SR-140] a different verdict`
  - `packages/core/test/ceiling-shadow.test.ts::[SR-140] only ten differences`
  - `packages/core/test/ceiling-shadow.test.ts::[SR-140] a throw of something`

### SR-300 (armed-link, tested)

The app shall: The Rust link gate and lease lock shall give the TypeScript's answers on the recorded scenarios, and the TypeScript shall stay authoritative; a change to the TypeScript link or lock shall fail until the scenarios and the Rust follow.

- Controls hazards: H-200
- Code: `packages/core-rs/link/src/lib.rs`, `packages/core-rs/link/src/armed.rs`, `packages/core-rs/link/src/lock.rs`, `packages/core-rs/link/src/trust.rs`, `packages/core-rs/link/src/js.rs`, `packages/core-rs/link/src/json.rs`, `packages/core/test/rs-link-record.ts`
- Tests: 
  - `packages/core/test/rust-link.test.ts::[SR-300] the scenarios the Rust link`

### SR-301 (armed-link, tested)

The app shall: The Rust link shall ask the hard ceiling before the one place that asks the host to send a job's frame, have no outside dependency or unsafe code, and not be used by any product source.

- Controls hazards: H-200
- Code: `packages/core-rs/link/src/armed.rs`, `packages/core-rs/link/src/lib.rs`
- Tests: 
  - `packages/core/test/rust-link.test.ts::[SR-301] the Rust link has one place`

### SR-310 (job-shadow, tested)

The app shall: The Rust job engine and assisted job shall give the TypeScript's answers on the recorded scenarios, and the TypeScript shall stay authoritative; a change to the TypeScript engine or assisted job shall fail until the scenarios and the Rust follow.

- Controls hazards: H-210
- Code: `packages/core-rs/job/src/lib.rs`, `packages/core-rs/job/src/engine.rs`, `packages/core-rs/job/src/tracker.rs`, `packages/core-rs/job/src/report.rs`, `packages/core-rs/job/src/run.rs`, `packages/core/test/rs-job-record.ts`
- Tests: 
  - `packages/core/test/rust-job.test.ts::[SR-310] the scenarios the Rust job`
  - `packages/core/test/rust-job.test.ts::[SR-310] the committed scenarios reach the rare paths`

### SR-311 (job-shadow, tested)

The app shall: The Rust job crate shall have no outside dependency, unsafe code, clock or file access, and not be used by any product source.

- Controls hazards: H-210
- Code: `packages/core-rs/job/src/lib.rs`
- Tests: 
  - `packages/core/test/rust-job.test.ts::[SR-311] the Rust job crate`

### SR-320 (vault-shadow, tested)

The app shall: The Rust vault and backup checksum shall give the TypeScript's answers, and write the same bytes, on the recorded scenarios, and the TypeScript shall stay authoritative; a change to the TypeScript vault or checksum shall fail until the scenarios and the Rust follow.

- Controls hazards: H-220
- Code: `packages/core-rs/vault/src/lib.rs`, `packages/core-rs/vault/src/vault.rs`, `packages/core-rs/vault/src/js.rs`, `packages/core-rs/vault/src/checksum.rs`, `packages/core/test/rs-vault-record.ts`
- Tests: 
  - `packages/core/test/rust-vault.test.ts::[SR-320] the scenarios the Rust vault`
  - `packages/core/test/rust-vault.test.ts::[SR-320] the committed vault scenarios reach`

### SR-321 (vault-shadow, tested)

The app shall: The Rust vault crate shall have no dependency beyond the number text crate and SHA-256, no unsafe code, clock or file access, and not be used by any product source.

- Controls hazards: H-220
- Code: `packages/core-rs/vault/src/lib.rs`
- Tests: 
  - `packages/core/test/rust-vault.test.ts::[SR-321] the Rust vault crate`

### SR-330 (fault-text, tested)

The app shall: A standard code with no description of its own shall be given no area from its third character unless it is a P0 code, so a P2 code is never called hybrid drive.

- Controls hazards: H-230
- Code: `packages/core/src/dtc-text.ts`
- Tests: 
  - `packages/core/test/dtc-detail.test.ts::[SR-330] a P2 code gets no area`
