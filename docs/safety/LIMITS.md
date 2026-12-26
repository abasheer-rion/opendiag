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

## Not yet done

- A runtime never-list at the lowest transport (a last refusal of the dangerous service ids even if every layer above is wrong). Not built: the transports are in several packages and each needs its own review.
- Branch rule audit has never run against GitHub.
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
