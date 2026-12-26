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

## Retries and the chaos simulator

- Every retry count, wait, cap and budget (`docs/design/pro-reliability.md`) is a guess. A real adapter or module may need others, and a second write that is harmless on the simulator may not be on a real FEM.
- A module that lies in a consistent way (acknowledges a write and answers every later read as if it had been written) cannot be told from an honest one by anything the app can ask. The read-back catches an acknowledgement with no write, not a full liar.
- The chaos wire is made up. Passing thousands of runs shows that the rules hold against the faults listed in `CHAOS_CATALOGUE`, not against faults nobody listed.
- The circuit breaker and the error budget stop a job at the next step. Inside one write step the lab engine's own fault and put-back path applies.
- The protocol runner wraps the calls that come through the Pro dispatcher. A caller that skips it is counted on the link, not stopped.

## Not yet done

- A runtime never-list at the lowest transport (a last refusal of the dangerous service ids even if every layer above is wrong). Not built: the transports are in several packages and each needs its own review.
- Branch rule audit has never run against GitHub.
- Actions pinned by SHA need a person to bump them.
