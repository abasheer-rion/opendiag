# CI speed

What changed, what it measured, what it risks. Branch: `ci-faster`. Nothing here weakens a check: every check that ran before still runs, on the same code, with the same pass rule. Work is split and run side by side, not removed.

## What changed

- **Parallel jobs.** The old `test` and `safety` jobs were long single lists of steps. Each step now has its own job, so they run side by side. `test` and `safety` stay as the required checks: each is the last job of its group, waits for all of the others, and fails unless every one succeeded (`scripts/ci-needs.ts`). A skipped or cancelled job fails it. This needs the one allowed `if: always()` (see risks).
- **Slices.** Tests: 3 slices (`scripts/test-shard.ts` lists the same files `pnpm test` finds, sorted, and slice K takes every 3rd from K-1; a test compares the union with git's own file list). Golden wire: 3 slices. Mutation quick set: 2 slices. Trace run: 2 slices. Each slice is a fixed share of one sorted list and the shares are disjoint. Together they are exactly the old full run. Each slice is its own job and the CI contract lists each one by name, so dropping a slice is a gate failure. A slice number past the count, or an empty slice, fails instead of passing with nothing.
- **Type checks side by side.** `pnpm typecheck` now runs the same five `tsc` projects at the same time (`scripts/typecheck.ts`). Same projects, same flags.
- **Pnpm cache.** `setup-node` with `cache: pnpm`, keyed on `pnpm-lock.yaml`, in every job that installs. `corepack enable` now comes before `setup-node` so pnpm exists when it looks for the store.
- **Superseded runs cancel.** A new push to a pull request cancels the older run. Runs on `main` are never cancelled, and each push to main has its own group (its commit id): a shared group would let GitHub drop a waiting run when a newer one arrives, and a commit would go unchecked.
- **Cheap first.** `checks` (required files, links, secrets scan) runs first and the heavy jobs wait for it. Inside the gate group, `pnpm safety` (about 6 s) is not behind it and starts at once.
- **Notes-only pull requests.** `scripts/ci-run.ts` wraps each heavy step and skips it only when every changed file is in `docs/ops`, `docs/plan`, `docs/research`, `docs/guides`, `docs/img`, `CODE_OF_CONDUCT.md` or `CONTRIBUTING.md`. Never on a push to main. Never when the file list cannot be read. The jobs still run and report, so branch protection never waits for a check that is missing. `pnpm safety` and `checks` never use the wrapper. Tests read `docs/tested.md`, `CHANGELOG.md` and `docs/safety/`, so those are not skippable.
- **Local `pnpm check:fast`.** Safety gate, type checks and only the tests of the packages you touched (core, scripts, safety files or anything unknown runs all tests). A development aid. It is not CI and is never a reason to merge.
- **Nightly unchanged.** `nightly.yml` is not edited. Full mutation, strict golden wire, soak and the branch audit run as before. The new `--shard` flag is optional and nightly does not pass it.

Required check names are unchanged: `checks`, `test`, `safety`.

## Measured, locally, step by step

Mac with other work running (load average 4 to 11), so every number is slow and noisy. Used for ratios and shape only. Seconds.

| Step | Before | After |
|---|---|---|
| typecheck (5 projects) | 9 | 3 to 4 |
| `pnpm safety` | 5 | 6 |
| golden wire | 214 | 38 / 74 / 116 (3 slices) |
| mutation quick set (126 mutants in all, 4 workers) | 334 | 127 / 283 (2 slices) |
| trace run | 155 | 161 / 132 (2 slices) |
| tests (1790) | 250 | 168 / 68 / 129 (3 slices) |
| `sim:smoke` | 210 | 239 (same step, load) |
| site build, app build | about 1 each | about 1 each |
| link check | under 1 | under 1 |

Slices are uneven: a few big files and slow mutants decide each slice. Total work is the same. The longest slice is the wall time of its group.

Sequential sum before: test group about 470, safety group about 710. After, the longest job in each group: test about 170 (locally smoke is 239 under load; in CI it is about 20 s), safety about 283.

## Expected CI wall time (an estimate, not measured: CI cannot be run here)

- Before: the two jobs ran side by side, so wall time was the slower one, 6 to 10 minutes.
- After, cold cache: about 1 minute of install in each job, plus the longest slice. Expect about 4 to 5 minutes, bound by the second mutation slice.
- After, warm cache: install about 15 to 25 s. Expect about 3 to 4 minutes.
- Notes-only pull request: checks, the gate and installs only. About 1 to 1.5 minutes.
- Runner minutes go up: 17 jobs each install. Wall time goes down. Free on a public repository, billed on a private one.

If it is still slow, the next move is more mutation slices (3), then moving the 3 test slices to 4. Both are a contract edit plus a workflow edit.

## Exact risks

1. **`if: always()` is now allowed in the contract, on one kind of job.** The CI contract forbade every `if`. The two group jobs need `if: always()`, because a job that waits for a failed job is skipped, and GitHub counts a skipped required check as passing. The contract now allows `if: always()` only on jobs marked `aggregate`, only at job level, and the gate checks that each aggregate has it, that no other job has it, and that each aggregate waits for exactly the listed jobs. Seven new red-team attacks (C01a to C01g in `safety-attacks.ts`) replay these. This is a loosening of the contract and must be named.
2. **The skip for notes lives in a script, not in the workflow.** `scripts/ci-run.ts` decides. A bug there could skip a job it should not. It is under `scripts/`, so it is class A with code-owner review, it fails closed (any error or empty list runs the step), and `onlyNotes` has tests including `..` paths. Heavy steps skipped still show "skipped" in the log.
3. **Slices must cover everything.** Safe by construction (one sorted list, disjoint shares, one job per slice listed in the contract), and `ci-speed.test.ts` checks the mutation slices add up to the full list. A slice count raised in a script without a matching job would leave work out, but the contract pins both.
4. **Cache.** Pnpm verifies each stored package against the lockfile hashes, so a poisoned cache entry is rejected. A pull request can write a cache only for its own branch. Risk: `corepack enable` before `setup-node` is the order its documentation gives, but it was not run on a real runner here. If the first run fails at setup, drop `cache: pnpm`: nothing else depends on it.
5. **Cancelled runs.** A cancelled older run shows as cancelled, not green. Only the latest run on a pull request counts. Main is never cancelled.
6. **Branch protection.** Required names stay `safety` and `test`. `checks` was a job before and still is. Do not require the inner jobs. See `docs/ops/review-process.md`, owner actions.
7. **Not run on GitHub.** Workflow syntax was parsed with Python YAML and read by hand. `actionlint` is not installed here. The first real run is the real test.
8. **Mutation `--shard` runs fewer mutants per job but each job still builds its own baseline.** If a slice's baseline is red, that slice fails, as before.

## The Rust job (added on `rust-safety-tools`)

A new job `rust` runs next to the test slices, waits for `checks`, and is part of what the required `test` check waits for (a failed, skipped, cancelled or missing `rust` job fails `test`, exactly like the others). Its steps run through `scripts/ci-run.ts --only-if-rust`: a pull request that changes no Rust, ceiling or recorder file skips the steps (the job still passes and says why), anything else and every push to main runs them. The list of files is `RUST_RELATED` in that script; `packages/core/test/rust-tools.test.ts` follows the imports of the TypeScript ceiling so a file it reads cannot be left off the list. Required check names are unchanged. Cold run time on GitHub is not measured (not run there yet): the two `cargo install` steps take about 10 minutes here. See `docs/ops/rust-tools.md`.

## Gate result on this branch

`pnpm safety` passes registers, traceability, static scans, workflows and build config, code owners and the rest. It fails only on the review record: this change touches class A files (workflow, contract, scripts, `package.json`, `static-scan.json`) so it needs `docs/safety/reviews/ci-faster.json` from a registered reviewer who did not write it, with these named loosenings: `ci-contract-changed`, `workflow-changed:.github/workflows/ci.yml`, `package-json-changed:package.json`, and a `scan-allow-added:...` entry for each new script. The builder did not write one.
