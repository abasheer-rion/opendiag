# Pro checks: before, during and after a job

Design and research note, 2026-12-18. Clean-room: everything here is in our own words, from public descriptions of how diagnostic and programming tools protect a car. No vendor data, no vendor procedure text, no key material.

## Status (read this first)

- **Built:** a checklist engine (`packages/core/src/pro/checklist.ts`), the checks themselves (`checks-lib.ts`), the list builders (`lists.ts`), a guarded link that applies the negative-response rules and matches every reply to its request (`nrc.ts`), and a screen that shows each list green, yellow or red. Every clear and every coding job runs the three lists. A blocking fail before the first write stops the job with nothing sent.
- **Tested on the simulator only.** Unit tests in `packages/core/test/pro-checks.test.ts`, 17 scenarios in `packages/sim/src/check-scenarios.ts` (one case per check, per negative-response class, per after-the-write problem, plus cancel and frame sweeps, cancel while the saved copy goes back, closing a stopped put-back, and undo of an old saved copy). **No real car has been tried.** Every number below is a starting guess taken from public descriptions, not a measurement on a BMW.
- **Cancel and stopped put-back (built, simulator only):** the window has a Cancel job button and a Close stopped put-back button. Details under "Cancel" and "Stopped put-back" below.
- **Not built:** a charger-required feature (no feature is high-risk yet, so the charger check only warns today), reading the module's active session directly (we infer it from the last answer), battery state while the car is charging from the alternator (engine must be off, so not needed), and any programming or flashing. Flashing stays out of scope.
- **Known gaps:** the car-number check looks at the engine computer, the module being changed and up to 10 others, not every module. A real car's modules may answer slowly or refuse "still here"; the checks warn or stop rather than guess, so a real car may stop jobs more often than the simulator does until the limits are tuned.

## What the public sources say, in our words

These are the ideas we took. Where a source is a forum or shop article, treat it as practice, not rule.

**Power.** Reprogramming fails most often when voltage drops. Shops use a regulated supply rather than a plain charger, and watch the voltage at the car, not at the charger. Quoted floors differ: about 12.4 V to 12.5 V is common, and 13.5 V to 14.5 V is the usual range for a supply holding the voltage. Long sessions raise the risk. A drop under the floor can stop a write half way and damage a module. One manufacturer bulletin gives 12.5 V as the minimum while programming. We use 12.5 V as the floor and 13.2 V as "a supply seems to be holding it".
Sources: [Module programming best practices](https://www.vehicleservicepros.com/service-repair/diagnostics-and-drivability/article/55420654/module-programming-best-practices), [When voltage drops below the line](https://www.vehicleservicepros.com/training-and-resources/guest-blogs/blog/55375852/clore-automotive-the-great-programming-uh-oh-when-voltage-drops-below-the-line), [Battery support units](https://ctek.com/au/news/ensuring-successful-software-updates-and-ecu-reprogramming-the-role-of-battery-support-units), [Vehicle requirements for flashing](https://mgflasher.atlassian.net/wiki/spaces/MGFLASHER/pages/28737557/Vehicle+requirements+and+preparation+for+flashing).

**Ignition and engine.** The public sources agree on accessories off and a steady supply. They do not agree on one ignition state for every job; it depends on the procedure. We keep our own rule from the owner's decisions: ignition on, engine off, car standing still.

**Session and "still here".** A module that gets no request for a few seconds falls back to its default session and forgets any unlock. Any request restarts that timer, not only the "still here" request. The usual figure is about 5 seconds, and the usual advice is to ask at about half of that. A module may also refuse the "still here" request; the same sources suggest re-reading a known value to tell whether a module is really gone. The Ethernet link asks every 2 s on its own while a session is open. The session check only compares that figure with the 5 s and looks at how long ago the module last answered. It does not ask. A module that goes quiet counts as unknown, not as fine.
Sources: [UDS time parameters](https://uds.readthedocs.io/en/latest/pages/knowledge_base/time_parameters.html), [Session management services](https://pyudskit.readthedocs.io/en/latest/services/session-management/), [Diagnostic services](https://uds.readthedocs.io/en/latest/pages/knowledge_base/service.html).

**Negative responses.** A module refuses with a code. The ones that matter here: "still working" (0x78) means wait for the final answer; "busy, repeat" (0x21) means asking again is allowed; "conditions not correct" (0x22) means something about the car's state is wrong and asking again does not help; "out of range" (0x31) means the module does not know that value; "security denied" (0x33) and the key codes (0x35, 0x36, 0x37) mean the unlock is not accepted and guessing risks a lockout; the voltage codes (0x92, 0x93) mean stop and fix the supply; session codes (0x7E, 0x7F) mean the module is in the wrong session. The standard's own text is paywalled; we used community descriptions of it.
Sources: [NRC table](https://pyudskit.readthedocs.io/en/latest/reference/nrc-table/), [NRC codes](https://www.rfwireless-world.com/terminology/automotive/uds-nrc-codes), [Diagnostic message](https://uds.readthedocs.io/en/latest/pages/knowledge_base/diagnostic_message.html), [Response codes in a Rust implementation](https://docs.rs/iso14229-1/0.0.0/src/iso14229_1/response/code.rs.html).

**After a change.** Manufacturer bulletins tell the technician to clear the codes the programming itself caused, then confirm that every affected module answers again. Modules often reset during or after a write and stay quiet for a moment. Lost communication is usually blamed on low voltage, a bus interruption, or the wrong software for the module. If a write is interrupted, the first step is to get the module talking again, then try again; if it will not talk, the procedure is to power it down and ask for help. We read these as: look at the codes before and after, give a resetting module a few patient tries, compare versions, and never treat silence as success.
Sources: GM service bulletins on programming recovery, for example [MC-11032952-0001](https://static.nhtsa.gov/odi/tsbs/2026/MC-11032952-0001.pdf), [MC-11018430-0001](https://static.nhtsa.gov/odi/tsbs/2025/MC-11018430-0001.pdf). We only saw search summaries of these, not the full text, so the lines above are the idea and not a quote.

**What we could not confirm from public sources.** A single "right" ignition state. Exact BMW timings. How a BMW module behaves on "still here" in a coding session. Whether an F-series body module resets after a coding write. All four are on the owner's list to try with a real car, one at a time.

## The three lists

Each check has: an id, a plain title, what it protects, an answer (pass, warn, fail, unknown) with a reason in plain words, and whether it blocks. A blocking fail or unknown stops the job. Unknown never counts as a pass. A warn never blocks. A check whose requirement failed is not run, and says so. A check that hangs for 8 s is stopped and reported unknown.

**Before anything is sent (pre).** In this order: ignition on, engine off, car parked, battery at its floor; battery steady under load (five readings with the bus kept busy; stops on a dip below 12.5 V or a sag over 0.5 V, warns on a wander over 0.3 V); charger (blocks on high-risk jobs, warns on a real car for medium ones); link steady (a burst of reads; stops over 15 percent lost, or answers slower than 1.2 s on average, warns on any loss or over 250 ms); session margin (how often we ask against how long the module waits); module answers "still here"; every module agrees on the car's number (engine, the module changed and up to 10 others; at least two must answer); same adapter and connection; software known (for a tested entry it must be on the tested list; for an unverified entry it must be readable and is shown as not on any list; the hardware number is read and recorded); coding block has the right length and a good checksum; value is one of the offered values; no clash with other settings; backup folder undamaged, writable and with room (stops under 20 MB, warns under 100 MB); computer clock not behind the newest saved copy; codes noted for the comparison later.

**Just before the first write (in).** The car-state, battery, link, session, car-number, adapter, backup-folder and clock checks again, because time has passed since the first list. A jumped clock (the computer's clock and its own timer differ by more than 2 s), a swapped adapter, an ignition turned off in between: each stops the job here with nothing sent.

**After the write (post).** The module still answers (four tries, waiting longer each time, because a module may reset); the block still has its length and checksum; software and hardware numbers unchanged; the car's number unchanged; fault codes compared with the list noted before. A new code in the module that was changed fails and puts the saved copy back. A new code in another module warns, offers the put-back, and does not undo anything by itself, because it may be unrelated. Then battery after, frames lost during the job, same adapter, clock. After a clear every post check only informs, because a clear cannot be undone; the permanent emissions codes must still be listed.

## Negative responses

| Class | Codes | A read | A write |
|---|---|---|---|
| Still working | 0x78 | Wait for the final answer inside the link, up to a limit, then stop | Same. When the wait ends, read the block back: it either landed or not. Never send it again |
| Busy | 0x21 | Asked again, up to 3 times, waiting 50, 100, 200 ms | Never sent again by a rule |
| Conditions not correct | 0x22 | Stop | Stop. The reason says to fix ignition, engine, battery or session |
| Out of range | 0x31 | Stop | Stop. The layout may be wrong for this car |
| Security | 0x33, 0x35, 0x36, 0x37 | Stop | Stop. We never guess a key and never try again after a refusal |
| Session | 0x7E, 0x7F | Stop | Stop |
| Voltage | 0x92, 0x93 | Stop | Stop. Connect a charger |
| Format | 0x13, 0x24 | Stop | Stop |
| Anything else | | Stop | Stop |

A whole job may spend at most 12 retries, however many reads it makes. A lost frame on a read is asked again once, and only for a module that has already answered. A reply that does not match its request (another module's frame, a repeat of an old one, the wrong identifier echoed) is never accepted: a read is asked again, a write ends the job.

## Where the results go

Each list is saved to a vault of its own (`vault/checklists`, same hashing, never deleted), not mixed into the backup list. Before the first write, a list that cannot be saved stops the job. After the write, a save that fails becomes a warning on the screen and a line in the job journal.

## Cancel

The window shows **Cancel job** while a clear or coding job runs, in the same place as the dialog's own Cancel, so nothing moves. It says what is happening in one sentence beside it, and the sentence is read out for screen readers. It works with the keyboard; the button is disabled with a reason when it cannot work.

| When pressed | What happens | What the result says |
|---|---|---|
| Before anything is sent | The job stops at its next step. One click, no question | "Stopped by you. Nothing was written to the car." |
| While the write is going, or after it | The window asks first, because stopping undoes the change. The write in flight finishes, then the saved copy is put back and checked | "...after the change was written. The saved copy was put back and checked." |
| During a clear | Asks first. The modules left are skipped. Codes already cleared stay cleared | "What was already sent (...) stays on the car and cannot be put back by this job." |
| While the saved copy is going back | Refused, with a reason. A put-back is never stopped half way. Applies to the engine's own put-back, Undo once its write started, and recovery | The put-back finishes and is checked first |
| At the very end of a job | Too late. The job finishes | "Cancel was pressed too late to stop it." |

States: ready, then "Stopping…" (disabled), then the stopped result. Cancel is a safety action, so the channel never needs a confirm. The question is the window's, and the safe answer ("Keep going") has focus; Escape means keep going. The dialog cannot be closed while a job runs.

The simulator sweeps press Cancel at every request of a coding job and of a hard clear. They fail if the result claims more than the car shows: "nothing written" with a write sent, "put back" with the new value still on the module, or a stop that never produced both a stop before the write and a put-back after it.

## Stopped put-back

If the engine's own put-back stops on purpose (this window lost its hold on the car, or the module holds a value this window did not write), the write stays open and every later write is blocked. The Coding page shows the module and the engine's reason, with **Close stopped put-back**.

Closing it is the owner's decision. The confirm says: nothing is sent, the module may hold a value this app did not write, check the car first; the owner ticks that sentence. Only then does it close. It sends nothing, takes the car's lock, closes only writes for this car, and writes a line in both journals. On a real car it also switches Real car mode off, so the next write needs the switch, the F-series answer, the body module answer and all three checklists again.

This does not fix the module. It only lets the owner go on. What the module holds is the owner's to check, with another tool if needed.

## Undo of an old saved copy

Undo reads the module first and compares it with what that copy's change last left (the block read back after the write, saved with the change record). Same rule as the rollback: if the module holds something else, nothing is sent and the screen says so in plain words. It also refuses when the module already holds that copy, and when no change used it. Records from before this version are worked out again; if that fails, Undo is refused.

## Power loss and link drop

A cable pulled or a car that loses power mid-write leaves the write journal open. The existing recovery finishes it from the saved copy, and the per-car lock stops a second window from interfering. The scenarios `codingLinkDeathSweep` and `midWritePowerLoss` cover it. On a real car the module may also need its own supply cycled; that is outside what this tool can know.

## Numbers to tune on a real car

Floor 12.5 V, supply 13.2 V, sag 0.5 V, wander 0.3 V, loss 15 percent, latency 250 ms and 1200 ms, patience 5 s, ask every 2 s, free space 20 MB and 100 MB, clock slack 2 s, four patient tries. All in `LIMITS` in `checks-lib.ts`.
