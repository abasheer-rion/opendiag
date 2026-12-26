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

## How merged work is described: plain titles, technical depth later

Rule, permanent. The title of a pull request (and the first line of a commit) says what changed **for a person**, in ordinary words. The technical depth goes in the description (the "Technical details" part of the template) and in comments added later. The owner reads the list of merged work and must understand it without opening a file.

A good title is one sentence that starts with what you did:
- "Show warning-lamp codes as failing, not stored"
- "Make the checks run faster"
- "Add a download page for the Mac app"

What the check `pr-title` rejects (code: `scripts/check-pr-title.ts`, try it with `pnpm check:pr-title "your title"`):
- Too short (under 12 characters) or too long (over 72), a trailing full stop or colon, not starting with a capital letter, shouting in capitals.
- File paths and file names (`jobs.ts`), backticks and other code symbols, commands and flags, `#123` numbers.
- Ids such as H-019, SR-070, M-123, hex codes and commit ids, names with underscores or camelCase, and branch-style names (`pro-history-backup`, or the pull request's own branch name).
- A label and colon at the start (`Pro:`, `CI:`, `fix:`). Write a sentence instead.
- A short list of jargon words (refactor, IPC, wasm, asar, hash chain, mutant, shard, CI, lint, ECU, DTC and a few more). The list is `JARGON` in the script. Add to it when a new word turns up.
- Hidden or look-alike characters (zero-width spaces, other alphabets, full-width letters, emoji, markdown symbols), so a banned word cannot be disguised. A first word that is not a verb from the list `START_VERBS` (Add, Fix, Make, Show, Stop, Let, Remove...). If your verb is plain and missing, add it to the list in the same pull request. Known limits: a misspelling such as `l1nt` passes, and a title that starts with a word that is both a verb and a noun and is on the list passes even if it reads like a noun phrase. The check guards against habit, it is not a lock.

Decision on the old style: `Pro: car history and encrypted backup file (local only)` **fails**. The label is jargon and the rest is a noun phrase, not a sentence about what changed. The plain version is "Add car history and an encrypted backup file to OpenDiag Pro". Of the 84 merged titles before this rule, 4 pass and 80 fail (checked 2026-12-25): about 27 start with a label and colon, 10 are over 72 characters, and most of the rest are noun phrases such as "Plain dark look with widget tiles". The failures are fair; the old style was never plain.

The check runs as the job `pr-title` in `.github/workflows/pr-title.yml` when a pull request is opened, pushed to, edited, labelled or unlabelled. Editing the title re-runs only this job.

**Escape hatch, and its honest limit.** The label `title-exempt` lets a bad title through, and the job says so out loud in its log. By policy only the owner sets it, and a builder or agent never adds it to its own pull request. GitHub does not enforce "owner only": anyone with triage access or above (triage, write, maintain, admin) can add a label, and a pull request author without that access cannot. So the limit is the short list of people with those roles, and a PR author with write access could label their own PR. Keep that list short. The job also runs the workflow and script from the pull request itself, so a pull request could edit them to pass: that is stopped only by CODEOWNERS (`/.github/` and `/scripts/` need the owner's review) with branch protection requiring code-owner review and the `pr-title` check. Check both are on.

Where depth goes instead:
- Description: the template has "What changed for people", "Why", "How it was checked", "Risk and what could go wrong", then a clearly separate "Technical details" (files, ids, hazards, review record).
- Later comments: any depth, any names, any ids.
- Commit messages: same rule for the first line. Details go below it. See `CONTRIBUTING.md`.

## Owner actions

- Branch protection must require these checks by exact name: `checks`, `test`, `safety`. Today `docs/safety/BRANCH-PROTECTION.md` and `scripts/safety-protection.ts` name only `safety` and `test`. Add `checks`, and decide whether `scripts/safety-protection.ts` should require it too.
- Add the check `pr-title` as a required check, and create the label `title-exempt` (only the owner uses it). Until it is required, a red `pr-title` is advisory. It lives in its own workflow, so a missing run on a push to main is normal.
- Do not require the new inner jobs (`test-1`, `safety-golden-1`, ...). They feed the two aggregate checks. Requiring them would break whenever a slice is renamed.
- Merging the CI change itself is Tier 3: it needs an independent review record (see `docs/ops/ci-speed.md`).
