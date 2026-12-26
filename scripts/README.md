# scripts

Tools that run the checks, CI and releases. Nothing here is shipped to users. All of it is class B, and the safety scripts and the CI plumbing are class A, so changes need a review record ([docs/safety/PROTOCOLS.md](../docs/safety/PROTOCOLS.md)).

## Run

Use the `pnpm` names from the root `package.json`. Each script's first lines say what it does.

## What it must never do

- Hide a failure: no `|| true`, no skipped step, no check that passes when it could not run. Everything fails closed.
- Read or print a secret.
- Loosen a safety check to make a change pass.

## By purpose

| Purpose | Files |
|---|---|
| Quick local check | `check-fast.ts`, `typecheck.ts` |
| Pull request titles | `check-pr-title.ts` (`pnpm check:pr-title "Your title"`) |
| Safety gate and its checks | `safety-gate.ts`, `safety-golden.ts`, `safety-mutate.ts`, `safety-trace.ts`, `safety-protection.ts`, and the rules in `safety/` |
| CI plumbing | `ci-run.ts`, `ci-needs.ts`, `test-shard.ts` |
| Data | `lint-dtc.ts` |
| Release | `update-download-page.ts` |
| Docs | `check_links.py` |

Tests of these scripts are in `packages/core/test` (`ci-speed.test.ts`, `pr-title.test.ts`, `safety-*.test.ts`).
