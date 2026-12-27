# What the harness cannot prove

Written plainly. Passing the gate means the rules held on the simulator and in text. It does not mean a real car is safe.

## Real car

- No real car, adapter or module has run any of this. Every number (voltage floor, timeouts, arming time, retry counts, block layout) is a guess. See `docs/design/pro-first-car-protocol.md`.
- The simulator is kinder than a car. It answers on time, never half-writes by itself and never wakes other modules.
- A passing mutation run proves the tests notice the changes in the list. It says nothing about changes not listed.

## Adapters

- An adapter can lie: report success it did not have, drop a frame, replay an old answer, or send a line to a different bus. The read-back after a write catches many of these, not all.
- A clone ELM327 may accept lines the real one would refuse. The line allow-list limits what we send. It cannot limit what a clone does with it.
- The ceiling is the last software guard. Nothing below it (driver, serial, network) is checked by us.

## BMW modules

- The FEM's response to a coding write, its timing, and its behaviour on a half-finished write are from public descriptions, not tests.
- Other modules on the car can react to a changed FEM block in ways we do not know.
- A module that stops answering for a reason outside the block cannot be fixed by our put-back.

## The scans and the gate

- Text scans find what is written. They cannot prove that computed bytes never form a forbidden frame. A frame built from arithmetic is caught only where it reaches `request`, by the runtime ceiling.
- The lexer reads JavaScript and TypeScript. A new language or build step in the repo is outside it.
- Reachability for channels follows calls inside one file. A call that crosses files is covered by the class A and B file lists and the channel register, not followed.
- Principle 7 says an unclassified path is class A. The registers say the default class is C (the repository is mostly website code). A new folder is therefore scanned (frames, request calls, capabilities) but needs no review record unless it matches a class A or B path. Adding a class A or B path for a new folder is a reviewed step.
- Author names are folded for accents, full-width letters and invisible marks, not for look-alike letters of another alphabet.
- A reviewer is a registered name. A person who controls the repository can register a friend. GitHub branch rules and code owners are the lock, and they have not been read (see `BRANCH-PROTECTION.md`).
- The gate cannot judge whether a review was any good, or whether an edit to the ceiling is right. It makes sure the edit is seen, named, reviewed by someone else and bitten by a test.
- A test can pass the shape checks and still be weak. The mutation run is the check on that, and only for the mutants listed.
- The golden wire covers the simulator scenarios that exist today.
- The soak judge, after an app restart, accepts a write of the block the car held at restart or of the original saved copy, plus the intended value. Run 152 (corrupt write plus a link drop) left a corrupted block on the car; the restart then correctly put the saved original back, and the old judge compared it only to the corrupted block and called it "neither". The widened check is still exact: any other block, any level that is not the intended one, and any change sent after Stop or a fall of the battery are still failures. It assumes the saved copy is the first-run original, which holds for the soak but not for a car coded by hand between runs.

## Retries and the chaos simulator

- Every retry count, wait, cap and budget (`docs/design/pro-reliability.md`) is a guess. A real adapter or module may need others, and a second write that is harmless on the simulator may not be on a real FEM.
- A module that lies in a consistent way (acknowledges a write and answers every later read as if it had been written) cannot be told from an honest one by anything the app can ask. The read-back catches an acknowledgement with no write, not a full liar.
- The chaos wire is made up. Passing thousands of runs shows that the rules hold against the faults listed in `CHAOS_CATALOGUE`, not against faults nobody listed.
- The circuit breaker and the error budget stop a job at the next step. Inside one write step the lab engine's own fault and put-back path applies.
- The protocol runner wraps the calls that come through the Pro dispatcher. A caller that skips it is counted on the link, not stopped.

### Found by the independent red team of the reliability engine (agent 14), left open

- The chaos check of "response pending" storms tests the helper `pendingPatience`, which no production code calls. The real caps are in `link.ts` (100 answers, 30 s) and are tested in `link.test.ts`. The DoIP transport (`net.ts`, not used by Pro) caps the count but has no total time cap.
- Closing the app stops the car's lock and writing, and does not wait for a running job to put the saved copy back. The next start finds the open journal entry and offers to finish it (the Finish an earlier write call).
- The link's retry budget (12) is for the life of one connection and never refills. After that, reads are not asked again until the next connection.
- A refusal from a module ("no") counts as a sign the module is talking and clears the breaker's run for that request. A module that alternates a timeout with a refusal is stopped by the error budget (30) and not by the breaker.
- A second try of a write has guards (car lock, time left on the permission, a read of "something else") that the simulator cannot reach, because the lab engine's own put-back ends the job first. Their mutants were dropped, not killed.
- The full assist soak (`OPENDIAG_FULL_SOAK=1 node --test packages/sim/test/assist-soak.test.ts`, 200 trouble runs) fails at run 152 ("corrupt+link-drop", after restart 1: a block that is neither the saved nor the intended value was written). It fails the same way on main (a9ad6d9) and on the reliability commit, so this change did not cause it. Not analysed: the judge compares each write with the block the run started from, so it may be a judge limit after a restart, or a real recovery gap. The nightly runs it. Needs an owner decision.
- Chaos rule 5 ("after the breaker opens, nothing but a put-back is sent") is not checked by the soak. It is checked by `pro-write-retry-redteam.test.ts` for the second try of a write.

## Not yet done

- A runtime never-list at the lowest transport (a last refusal of the dangerous service ids even if every layer above is wrong). Not built: the transports are in several packages and each needs its own review.
- Branch rule audit has never run against GitHub.
- On a push to main, two pull requests that change different files are each reviewed alone; nothing reviews the two together.
- After a forced push that rewinds main, the gate sees no change and passes, if the old head can still be fetched. Only branch protection stops a forced push.
- Actions pinned by SHA need a person to bump them.

## Link security (guesses, nothing measured on a car)

- A second answer counts as a duplicate or a conflict for 3 s after the first (`DUPLICATE_WINDOW_MS`). A guess.
- More than 4 acknowledgements beyond the frames sent is called unsolicited (`ACK_SLACK`). A guess. A real gateway may behave differently; the effect of a false alarm is read-only, never a write.
- A frame from a module never asked, or asked in a scan and never once answered and not waited on, is flagged. A real gateway that announces others would trip it.
- A late answer from a module that timed out is believed for 18 s (`TAINT_TTL_MS` 10 s, or three drain windows if longer), then treated as a stranger. A guess, no car timings measured. A false alarm is read-only, never a write.
- The adapter identify answer and the DoIP announcement layouts come from public sources and are not checked on a real adapter.
- The link kind (cable, network) is guessed from the address: 169.254 is shown as a cable, a private address as a network to be careful on. The Mac does not say what hardware the network runs on.
- The first connection on an address is not proof of anything. The pin helps from the second time.
- The car's protocol has no login or encryption. Nothing here adds either.
