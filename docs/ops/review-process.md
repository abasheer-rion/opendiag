# Review process, by tier

Goal: less waiting for ordinary changes, with the bar for critical paths unchanged. This file does not change `docs/safety/PROTOCOLS.md`. Where the two differ, PROTOCOLS.md wins.

## Tier 1: notes only. No independent review.

A change that touches only `docs/ops`, `docs/plan`, `docs/research`, `docs/guides`, `docs/img`, `CODE_OF_CONDUCT.md` or `CONTRIBUTING.md`.
- CI: the `checks` and `safety` gate still run (links, secrets, register checks). Builds, tests and the simulator skip themselves and say so in the log.
- Review: the owner may merge when `checks`, `test` and `safety` are green. No review record.
- Not in this tier: `docs/safety/`, `docs/design/pro-*`, `docs/tested.md`, `CHANGELOG.md`, `SAFETY.md`. Tests read some of these, and the code owners cover the rest.

## Tier 2: normal code (class C). Tests plus CI, no independent review.

Any change to a file that `docs/safety/critical-paths.json` does not list, and that is not a pipeline file.
- Evidence: `pnpm check:fast` while developing, then CI green: `checks`, `test`, `safety`.
- Review: the builder merges once CI is green. A second pair of eyes is welcome and not required.
- Stop and move up a tier if `pnpm safety` prints `change class A` or `change class B`.

## Tier 3: critical path (class A or B). Independent review record. Unchanged.

Any file in `critical-paths.json`, plus `.github/`, `scripts/`, `docs/safety/`, `package.json`, `tsconfig*.json`, `pnpm-lock.yaml` (the code owners cover these).
- Follow `PROTOCOLS.md` Part 1 in full: classify, failing test first, independent reviewer who is not the builder, review record in `docs/safety/reviews/<branch>.json`, every loosening named with a reason, mutation and golden checks, docs and registers.
- The gate fails the pull request until the record is complete and the reviewer is registered in `reviewers.json` and is not an author of the change.
- CODEOWNERS approval on GitHub still applies.

## What made turnaround slow, and what changes

| Cause | Change |
|---|---|
| Every pull request waited 10 or more minutes for the slowest sequential job | Jobs run in parallel and heavy ones are split into slices (`docs/ops/ci-speed.md`) |
| A new push to a pull request left the old run going | The old run is cancelled (never on main) |
| Notes-only changes ran the whole suite | They skip builds, tests and simulator, and still pass the gate |
| Developers ran the whole suite to try a small change | `pnpm check:fast` runs the gate, type checks, and tests for the touched packages |
| Class C changes waited for a review nobody needed to do | Tier 2: tests plus CI only |

## Rules that stay the same

- Builder is not reviewer. The reviewer must be a registered, different identity.
- No safety test is skipped, retried to green or loosened to pass.
- A new frame kind, a new call site that sends a frame, a widened list or a new reviewer is a named loosening and needs the reviewer to approve it by name.
- `main` must be green after merge. Red means revert first.

## Owner actions

- Branch protection must require these checks by exact name: `checks`, `test`, `safety`. Today `docs/safety/BRANCH-PROTECTION.md` and `scripts/safety-protection.ts` name only `safety` and `test`. Add `checks`, and decide whether `scripts/safety-protection.ts` should require it too.
- Do not require the new inner jobs (`test-1`, `safety-golden-1`, ...). They feed the two aggregate checks. Requiring them would break whenever a slice is renamed.
- Merging the CI change itself is Tier 3: it needs an independent review record (see `docs/ops/ci-speed.md`).
