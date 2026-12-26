<!-- Title rules: plain words, one sentence that starts with what you did ("Show warning-lamp codes as failing, not stored"). 12 to 72 characters. -->
<!-- No file names, ids (H-019, SR-070), branch names, backticks or jargon in the title. Check it: pnpm check:pr-title "your title". -->

## What changed for people

<!-- 2 to 4 plain sentences. What will a driver, a mechanic or the owner see or get that they did not before? No file names. -->

## Why

<!-- The problem or the wish behind it, in plain words. -->

## How it was checked

<!-- What you ran or tried, and what you saw. Say so if something was not checked. -->

## Risk and what could go wrong

<!-- What could this break, and who would notice? How do we undo it? -->

## Safety

Does this touch code that can talk to a car, a safety document, or a guard test? Run `pnpm safety` to see the class (A, B or C).

- [ ] `pnpm safety` passes locally
- [ ] Class A or B: a review record is in `docs/safety/reviews/<branch>.json`, written by someone other than the builder (the file explains every field)
- [ ] The record covers the final files: any later change to a guarded file means a new review
- [ ] Every attack class answered, at least one actually attacked
- [ ] No S1 or S2 finding is open or accepted. Each fixed one has a regression test
- [ ] mutation check passes (`pnpm safety:mutate:quick`), and a new guard has a mutant in `docs/safety/mutants.json`
- [ ] golden wire passes (`pnpm safety:golden`). A new kind of frame has a reviewed reason in `docs/safety/golden-wire.json`
- [ ] Soak run for any change to write, clear, job or lock code
- [ ] New or changed safety rule: requirement and hazard updated, with a test whose name carries `[SR-xxx]`
- [ ] No test skipped, no marker left, no switch added that turns a guard off
- [ ] Every loosening the gate printed is named in the record's `loosenings` with a reason
- [ ] The reviewer is registered in `docs/safety/reviewers.json` and wrote none of this change
- [ ] `pnpm safety:trace` passes

## Technical details

<!-- Everything a reviewer needs that is not plain: files and folders touched, ids (hazards, requirements, mutants), the safety class, loosenings, the review record link (docs/safety/reviews/<branch>.json), follow-ups. Later comments may go deeper still. -->
