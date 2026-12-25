## What changed, in plain words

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
