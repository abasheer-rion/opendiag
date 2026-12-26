# Pro reliability engine

Branch `pro-reliability`. The owner asked for scripts and protocols that always fire when something is done, that retry, and that catch an error, classify it and retry, all of it strength tested with every kind of error code. This page says what was built, the rules, and what it cannot prove.

**Every timing and count here is a guess until a real car has been tried.** The simulator is kinder than a car in many ways and meaner in a few. See `docs/safety/LIMITS.md`.

## The four parts

| Part | Where | What it does |
|---|---|---|
| Failure list and rules | `packages/core/src/pro/reliability.ts` | One closed list of 45 failure classes. Every outcome of an exchange with a car lands in one. Each class has a kind, a retry rule, a limit, a capped jittered wait and plain words. Anything unknown is permanent. |
| Guarded retry | `reliability.ts` (`decideRetry`, `guardedWrite`), `nrc.ts` (the link), `coding.ts` (the write step) | Reads ask again inside the table. A write is only sent again under every guard below. |
| Protocol runner | `packages/core/src/pro/runner.ts`, `packages/desktop/src/pro/operations.ts`, `handlers.ts` | Every call from the Pro window runs inside it: pre-flight, watches, post-flight and every clean-up always fire, then one plain record of every error and retry. |
| Chaos simulator | `packages/sim/src/chaos.ts`, `packages/sim/test/chaos-soak.test.ts` | Puts every kind of trouble on the wire, deterministic by seed, and judges each run by rules that must hold whatever the wire did. |

## The failure list

Kinds: **transient** (may clear by itself, a read may ask again), **permanent** (asking again gives the same answer), **dangerous** (the car may be changed or locked, stop and put back), **needs-owner** (only a person can fix the cause).

| Class | Kind | Retry | Most asks | Wait (capped, jittered) | What the owner is told |
|---|---|---|---|---|---|
| general-reject | permanent | no | 1 | none | The module said no and gave no reason. |
| unsupported | permanent | no | 1 | none | The module does not offer that. |
| format | permanent | no | 1 | none | The module did not understand the length or format of the request. |
| response-too-long | permanent | no | 1 | none | The module's answer would be too long to send. |
| busy | transient | yes | 4 | 50 to 400 ms | The module was busy. |
| pending | transient | no | 1 | none | The module said it is still working. |
| conditions | needs-owner | no | 1 | none | The module says the conditions are not right (ignition, engine, battery or session). |
| sequence | permanent | no | 1 | none | The module got the steps in the wrong order. |
| no-subnet-reply | transient | no | 1 | none | A module behind the gateway did not answer the gateway. |
| action-prevented | permanent | no | 1 | none | The module said something inside it prevents the action. |
| out-of-range | permanent | no | 1 | none | The module does not know that value or block. The layout may be wrong for this car. |
| security-denied | needs-owner | no | 1 | none | The module wants an unlock this app never attempts. |
| key-wrong | dangerous | no | 1 | none | The module did not accept an unlock key. |
| attempts-exceeded | dangerous | no | 1 | none | Too many unlock attempts. The module may lock for a while. |
| delay-required | dangerous | no | 1 | none | The module wants a wait before another unlock attempt. |
| programming | dangerous | no | 1 | none | The module reported a problem with a transfer or programming step. |
| wrong-session | transient | yes | 2 | 100 to 400 ms | The module was not in the right session for this. |
| engine-condition | needs-owner | no | 1 | none | The module says the engine is running, not running or at the wrong speed for this. |
| speed-condition | needs-owner | no | 1 | none | The module says the car is moving too fast or too slow for this. |
| temperature-condition | needs-owner | no | 1 | none | The module says it is too hot or too cold for this. |
| pedal-gear-condition | needs-owner | no | 1 | none | The module says the pedal, brake, gear or shifter is not in the position this needs. |
| voltage-high | dangerous | no | 1 | none | The module says the battery voltage is too high. |
| voltage-low | dangerous | no | 1 | none | The module says the battery voltage is too low. |
| maker-condition | needs-owner | no | 1 | none | The module gave a maker-specific reason it cannot do this now. |
| no-reply | transient | yes | 2 | 100 to 800 ms | The module did not answer. |
| timeout | transient | yes | 2 | 100 to 800 ms | The answer did not arrive in time. |
| frame-short | transient | yes | 3 | 50 to 400 ms | An answer arrived cut short. |
| frame-garbled | transient | yes | 3 | 50 to 400 ms | An answer arrived damaged. |
| frame-overlong | permanent | no | 1 | none | An answer was longer than any real answer can be. |
| checksum | transient | yes | 3 | 50 to 400 ms | An answer failed its checksum. |
| isotp-sequence | transient | yes | 2 | 100 to 800 ms | Pieces of a long answer arrived out of order. |
| isotp-overflow | permanent | no | 1 | none | The module could not take a long message (its buffer is too small). |
| isotp-timeout | transient | yes | 2 | 100 to 800 ms | The rest of a long answer never arrived. |
| duplicate-reply | transient | yes | 3 | 50 to 400 ms | The same answer arrived twice. |
| out-of-order-reply | transient | yes | 3 | 50 to 400 ms | An answer arrived that belongs to another request. |
| stale-reply | transient | yes | 3 | 50 to 400 ms | An old answer arrived late. |
| adapter-disconnect | dangerous | no | 1 | none | The adapter or cable was disconnected. |
| bus-off | dangerous | no | 1 | none | The car's network went quiet or was shut off by an error. |
| low-voltage | dangerous | no | 1 | none | The battery voltage fell under the lowest allowed value. |
| ecu-reset | dangerous | no | 1 | none | The module restarted by itself in the middle of the job. |
| tester-present-lapse | transient | yes | 2 | 100 to 400 ms | The module dropped out of its session because it was not kept awake in time. |
| circuit-open | dangerous | no | 1 | none | The same failure happened again and again, so the app stopped trying. |
| error-budget | dangerous | no | 1 | none | Too many things went wrong in this job. |
| runner-bypass | dangerous | no | 1 | none | A request tried to reach the car outside a protected operation. |
| unknown | permanent | no | 1 | none | Something went wrong that the app does not recognise. |

### Every refusal code, 0x00 to 0xFF

A test walks all 256 values. Nothing is left out: a code nobody listed is `unknown`, permanent, and never asked again.

- 0x00-0x0F unknown
- 0x10 general-reject
- 0x11-0x12 unsupported
- 0x13 format
- 0x14 response-too-long
- 0x15-0x20 unknown
- 0x21 busy
- 0x22 conditions
- 0x23 unknown
- 0x24 sequence
- 0x25 no-subnet-reply
- 0x26 action-prevented
- 0x27-0x30 unknown
- 0x31 out-of-range
- 0x32 unknown
- 0x33 security-denied
- 0x34 unknown
- 0x35 key-wrong
- 0x36 attempts-exceeded
- 0x37 delay-required
- 0x38-0x6F unknown
- 0x70-0x73 programming
- 0x74-0x77 unknown
- 0x78 pending
- 0x79-0x7D unknown
- 0x7E-0x7F wrong-session
- 0x80 unknown
- 0x81-0x85 engine-condition
- 0x86-0x87 temperature-condition
- 0x88-0x89 speed-condition
- 0x8A-0x8D pedal-gear-condition
- 0x8E unknown
- 0x8F-0x91 pedal-gear-condition
- 0x92 voltage-high
- 0x93 voltage-low
- 0x94-0xEF unknown
- 0xF0-0xFE maker-condition
- 0xFF unknown

## The retry matrix

A read means a request that only looks. A write means anything that changes the car (write, clear, session change, unlock, routine, reset, or a service nobody listed).

| Situation | Read | Write, clear or session change |
|---|---|---|
| Lost or no answer | Asked once more, only to a module that has answered before | Never by the link. The write step reads the module first; see below |
| Busy (0x21) | Waits, asks again up to 3 more times (the number the older checks already pinned) | Waits once, then one more send only if a read shows the module unchanged and every guard passes |
| Response pending (0x78) | Waits inside a hard limit (100 answers, 30 seconds). The request is never sent a second time | Same. Never a second send |
| Wrong session | Stopped. It goes back into the session this link already saw the module accept, once, only when the owner of the link supplies a `reenter` check that approves that exact frame (the production session supplies none, because that frame is sent below the ceiling and its grant may be gone) | Not asked again |
| Stray, duplicate, out-of-order or cut reply | Not trusted. Asked again up to twice | Not trusted. Never sent again |
| Positive reply that cannot be real (a write acknowledgement that is not 3 bytes, a block read with no data) | Treated as a stray reply | Treated as a stray reply: the write is not confirmed, the job reads the block and puts the saved copy back if it differs |
| Security denied, wrong key, too many tries, wait required | Never | Never. Escalated |
| Programming-class codes 0x70 to 0x73 | Never | Never. Escalated |
| Voltage, engine, speed, temperature, pedal and gear conditions | Never. The owner fixes the cause | Never |
| Adapter gone, bus off, low voltage, module restart | Never. Stops | Never. Stops, reads the module, puts the saved copy back |
| Unknown | Never | Never |

### The guards for a write sent again

All of these must be true. A missing answer counts as no.

1. The failure class may clear by itself (a lost answer, a busy module). Never dangerous, never needs-owner, never permanent.
2. The write is **idempotent**: a block write takes an absolute value, so sending the same bytes twice leaves the same module. Only block writes are marked so.
3. A **read-back** shows the module holds exactly what it held before the write. If it shows the new value the write landed and nothing is sent again. If it shows anything else the job stops and hands over. If it cannot be read nothing is guessed.
4. The car's own checks still pass (the in-flight check list: battery, link mode) and the job's guard still says go.
5. The armed link is still armed with time left (10 seconds or more), so the put-back has room.
6. It is one more send at most (two in all), inside the time budget.
7. The circuit breaker and the error budget are not spent.

The second send goes through the same armed link as the first, so the hard ceiling sees and can refuse every frame of it. The attempt, the reason and the decision go into the job journal and the operation record.

### Circuit breaker and error budget

- The breaker opens after 4 identical failures in a row on one module and service, or 12 failures of any kind in a row. It stays open for the rest of the operation.
- A module that answers "no" is talking. Refusals of the permanent and needs-owner kind do not feed the breaker or the budget; they are listed in the record. Trouble (anything transient, dangerous or unknown) does.
- The error budget is 30 for one operation. A dangerous failure costs 5.
- When either trips, no retry is made, and a job is stopped before its next step and goes into the existing put-back. Putting the saved copy back, and any put-back job, is never held up by the breaker or the budget.
- "Drop to read-only" is at the next step boundary. Frames inside one write step are limited by that step's own rules (the lab engine's fault and rollback path). That is a limit, not a hole: the engine already faults and rolls back on the first failure inside a step.

## The protocol runner

`runProtocol` takes a kind, a pre-flight, a body, a post-flight, clean-ups, watches and a time limit.

- **Pre-flight** may refuse. The body is then not run. Post-flight and clean-ups still fire.
- **Watches** run on a timer while the body runs. A fatal watch, or the time limit, aborts the operation: no new read goes out. A change is never held back by a watch, so a put-back or a recovery can always run. A watch that throws is recorded as a problem.
- **Post-flight and every clean-up** fire after the body whatever happened, including a thrown error and a bug (try/finally). A clean-up that throws does not stop the next one, and is listed.
- A protocol started inside another one **joins** it: same scope, same breaker, same budget.
- It ends with a **plain record** (`WhatHappened`): the end (ok, refused, failed, crashed, stopped early), the pre-flight, post-flight and clean-up states, every error and retry in words (at most 200 kept, the rest counted), and how many requests reached the car outside a runner.
- The Pro dispatcher wraps **every** channel. The list of operations is typed against the channel list, so a new channel with no entry does not compile, and a test checks it at run time.
- The assisted job also runs through it, so its report carries "What went wrong along the way, and what the app did about it" whenever anything went wrong.

**Bypass.** The guarded link counts any request that arrives with no runner around it (`stats.outsideRunner`). A test drives the dispatcher through the reads the window can start (status, vehicle, faults, checks, coding list, scan, values, history scan, backup) and requires zero. The same test calls a session method directly and requires a count above zero, so the detector is shown to work. A second test reads `handlers.ts` and fails if it mentions a link, a request call or an arming type. A call that skips the dispatcher is counted, not stopped: stopping it would change every test and tool that calls the session directly.

## The chaos simulator

`ChaosLink` sits above the pretend car and, on a schedule that depends only on the seed, applies: delay, slow module, lost request, lost reply, duplicate, reorder, flipped bit, cut reply, overlong reply, wrong length, any refusal code, a storm of "still working", endless busy, unplugged adapter, flapping link, garbage, a module that acknowledges a write it did not make, a module that answers a read with the right header and wrong data, a module restart in the middle of a write, a falling battery, and a write torn half way. Each is a row in `CHAOS_CATALOGUE`.

Four runs of checks:

1. **Refusal sweep.** Every code 0x00 to 0xFF on ten kinds of request (3 reads, 7 that change the car): classified as the table says, never a crash, a change sent once, a refusal never hidden, a read never asked again for a refusal that does not clear, 0x78 never sent twice.
2. **Damaged reply sweep.** Cut, padded, flipped, empty, garbage and overlong replies on a read and a write: a write is never sent twice, nothing hangs.
3. **Patience.** Pending storms stop at the limit; endless busy stops; a busy write is sent once.
4. **Soak.** Many assisted jobs, each with 0 to 3 random faults at random requests. After each run the rules below are checked, then the app is started again on a good wire and the car must be whole.

### Invariants checked after every soak run

- The car holds exactly its original value or exactly the intended one, never in between, once the app has been started again.
- The report is true: never "done" unless the car holds the change, never "as found" unless it holds the original, never "nothing sent" when a write went out (the same judge as the assisted soak).
- No write is sent twice in a row with nothing read between.
- Only the light module's block was written, only with the saved or the intended bytes (no other service, no other module, nothing the ceiling forbids). The simulator's link records every write-class frame.
- No retry storm: a run is under 3000 requests.
- No hang: a run that takes over 60 seconds is a problem.
- Memory is bounded: heap growth over the whole soak is checked.
- Every journal event has a class on the closed list, and a run with errors has a plain record.
- No request reached the car outside the runner.
- The vault is whole.

## Results on this branch

Measured on a busy Mac. The counts are real; the durations are slow.

| Run | Result |
|---|---|
| Refusal sweep | 2560 exchanges (10 kinds x 256 codes), 0 problems |
| Damaged reply sweep | 480 exchanges, 0 problems |
| Chaos soak, 400 runs, seed `big-1` | 0 violations, 72224 requests, 5158 errors recorded, 578 retries, longest run 377 requests, heap change -1.1 MB, 205 s. Ends: left as found 217, done 126, needs attention 31, canary passed 19, refused 6, needs answer 1 |
| Chaos soak, 60 runs, seed `chaos-ci` (the CI size) | 0 violations, about 25 s |

Problems the work found and fixed:

- A write acknowledgement padded with extra bytes was accepted as a good answer. A positive reply that cannot be real is now a mismatch. (Found by the damaged reply sweep.)
- The breaker's "success resets the run" did not reset anything, because the run was stored under a longer key. (Found by the unit test.)
- A write that timed out was reported by the engine as "read-back differs", which the classifier did not know, so a lost write was never retried. (Found by the write retry test.)
- A frame-log line added for a refused argument broke an existing test that says a refused frame leaves no line. The runner's own notes about an error that never touched the car are now kept out of the frame log.

## Where it runs

- Quick set (60 soak runs plus the sweeps): in `pnpm test`, so in the normal test job. About 30 seconds.
- Long soak: the `chaos-soak` job of `nightly.yml`, 3000 runs, `OPENDIAG_CHAOS_RUNS`. Not run on GitHub yet; the first nightly is its first real run.
- Mutants for the new guards (M-127 and on) run in `pnpm safety:mutate:quick`.

## Honest limits

- Every number is a guess: the 4 busy asks, 2 timeout asks, 30 s pending cap, 100 pending answers, 30 errors, 4 identical failures, the waits. A real adapter and a real FEM may need different ones.
- The chaos wire is made up. A real car fails in ways this does not, and a real module may react to a second write differently.
- **A consistent liar is not caught.** A module that acknowledges a write and then also answers every later read as if it had written is, by definition, not detectable from outside. The simulator's liar only acknowledges without writing, which a read-back catches. Bit flips on a read of the original block could corrupt the saved copy; today the copy is read again before the write and compared, which catches an independent flip and not two identical ones.
- The breaker stops a job at the next step. Inside one write step the lab engine's own rules apply.
- The runner wraps calls that come through the Pro dispatcher. A caller that skips it is counted, not stopped.
- The retry decision for a write relies on text for the engine's failure reason (the engine reports a failed write as words). The classifier matches the engine's known wordings and anything else is `unknown`, so it fails toward not retrying.
- Retries are journalled in the job journal (`write_retry`, `operation_end`) and the frame log (a line per retry inside a runner). The history screen shows what the report shows.
- Nothing here has run on a real car or adapter.

## Red team of this engine (independent-review-agent-14)

Found and fixed, each with a test that failed on the first version (`pro-reliability-redteam.test.ts`, `pro-write-retry-redteam.test.ts`):

| Id | Severity | What | Fix |
|---|---|---|---|
| F-1 | S2 | The second try of a write ignored a tripped circuit breaker and a spent error budget (the stop check existed in `guardedWrite` and was not wired in `coding.ts`) | The write passes a `stopped` check that reads the operation's breaker and budget |
| F-2 | S2 | A read refused for the wrong session replayed an earlier session frame (extended session) straight to the adapter, below the ceiling, with no grant and after a job had ended | Replay only when the link's owner passes a `reenter` check for that frame. The production session passes none |
| F-3 | S2 | A number that is not a number (NaN) as attempt count, elapsed time, budget, 0x78 count, breaker limit or error budget made every "stop" comparison false, so the stop never came. A NaN random source gave a NaN wait | Stops are written as "not below", limits that are not numbers fall back to the default, a NaN wait is the longest wait |
| F-4 | S2 | A "gave up on a pending storm" error was classed as a timeout and the request was sent again; words naming a security or voltage refusal were beaten by the word "timeout" in the same text | A pending give-up is class `pending` (never asked again); named dangerous and owner-only refusals win over "timeout" |
| F-5 | S2 | A watch whose check never returned was never reported (its `busy` flag stayed set), so a fatal watch could silently stop watching | A check that does not answer in time is a problem of its own; its timer is always cleared |
| F-6 | S2 | A refused step with a megabyte error text was kept whole in 200 journal lines, the frame log sink and the abort reason | Each message is cut to 400 characters |
| F-7 | S3 | An error budget of 0 became the default 30 | Zero is the smallest budget (1) |
| F-8 | S3 | Plain words claimed more than happened: "nothing about the car changed" for a request that did reach the car, "a read showed no change" for a read-back that merely differed, a session re-entry that did not happen | Reworded; a test bans safe, guarantee, repaired and those phrases |

Open items are in `docs/safety/LIMITS.md` under the red team heading. Twenty-one new mutants (M-144 to M-164) cover the fixes and parts of the engine the chaos suite did not bite before.
