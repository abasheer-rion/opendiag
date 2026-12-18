# Production simulation

Goal: find what breaks before real people do. We rehearse the live system on made-up data, with the
faults real life brings, and fail the run when a number or a rule goes wrong. Code: `packages/sim`.
Run it with `pnpm sim` (everything, writes [../sim-report.md](../sim-report.md)) or `pnpm sim:smoke` (about 15 seconds, what CI runs).

## What the guides say (our words)

- A staging copy drifts from production over time, and some failures only show up with real traffic.
  So staging is a rehearsal, not a proof. We rehearse early and cheaply, and keep the real rollout small
  and reversible. [Gremlin on testing past staging](https://www.gremlin.com/blog/testing-doesnt-stop-at-staging), [MongoDB on safe deployments](https://mongodb.com/blog/post/safe-software-deployment-z-deployments).
- A canary sends a small share of real use to the new version, and rolls back on a metric breach. A
  rollback nobody has practised is only a slow full release. [Statsig on canary releases](https://statsig.com/perspectives/canary-releases-safe-rollouts), [GitLab canary stage](https://handbook.gitlab.com/handbook/engineering/infrastructure/environments/canary-stage).
- Load tests need pass or fail budgets, not just graphs: a p95 limit, a p99 limit and an error rate limit
  that make the run exit non-zero. Soak runs watch drift (latency or memory rising under steady load), not one number. [Grafana k6 thresholds](https://grafana.com/docs/learning-paths/establish-k6-baseline/add-thresholds/), [k6 soak testing](https://grafana.com/docs/learning-paths/k6-soak-testing/configure-soak-observability/).
- Row rules fail silently (zero rows, no error), so test both "sees only its own" and "is refused", never
  as the all-powerful database user. [Supabase on testing row level security](https://supabase.com/docs/guides/database/postgres/testing-row-level-security), [Supabase testing overview](https://supabase.com/docs/guides/local-development/testing/overview).

## What we do

| Area | How |
| --- | --- |
| Synthetic population | `population.ts`. Seeded, so the same seed gives the same data. Thousands of people, E/F/G BMW families, petrol, diesel, hybrid and electric, garages, service logs, backups, scans, datalogs, adapters, sessions. |
| Obviously fake | Emails end in `@example.invalid`. Every VIN has `SYNTH` in positions 4 to 8, which no maker uses, with a correct check digit. No real person or car is used or derived from. |
| Messy real life | Missing mileage, missing VINs, the same VIN in two accounts or twice in one, unicode and hostile names, device clocks hours off, offline-then-sync bursts, half-finished sign-up, damaged backups, partial scans. |
| Fake backend | `backend.ts` copies the rules in `supabase/migrations` and injects latency, 5xx, lost replies, rate limits (429), expired sessions, clock drift and per-table outages. |
| Site code under test | `site-layer.ts` drives the site's real `cars.ts`, `register.ts`, `rules.ts`, `records/*` and `garage.ts`. The small glue around them is a copy of `useAccount.ts` without React, so it can drift: re-check it when that hook changes. |
| Car side faults | `car-faults.ts` puts a flaky link in front of the Pro engine and the simulated car: the link dies at every possible request, lost, repeated and swapped replies, power loss mid-write, damaged vault file, battery sag, two sessions, adapter swapped mid-job. Each scenario checks the car ends whole, safety modules are untouched, and a job never says done when it was not. |
| Load and soak | `load.ts`. People are scheduled on virtual time in time order, so a run is repeatable. Reports p50, p95, p99, visible error rate, rule violations and heap growth after warm-up. Budgets per profile fail the run. |
| Migration rehearsal | `migrate.ts`. If PostgreSQL is installed it starts a scratch database on a private socket (no network port), applies the migrations, runs `supabase/rls_check.sql`, and replays the population's car inserts through the real rules and the fake, then compares every answer. Skipped, with the reason, if PostgreSQL is missing. |

## What we do not do

- No contact with the hosted project, any key, or any network service. Nothing here reads the Keychain.
- Latency is simulated time. It shows how the site's logic behaves under faults, not real network speed or
  hosting limits. Real load numbers need a real staging project (see [staging runbook](../ops/staging-runbook.md)).
- No canary or automatic rollback pipeline yet. The site is static files on Cloudflare Pages, so rollback is
  redeploying the previous build. Practise it once on a staging project before relying on it.
- Real cars and adapters are not simulated beyond the Pro simulator's modules. Nothing here proves behaviour on a real car.
- The UI (rendering, browser storage quirks) is not exercised: only the code under it.

## Profiles

| Profile | People | Rounds | Faults | Use |
| --- | --- | --- | --- | --- |
| smoke | 150 | 2 | mild | CI, every change |
| standard | 2000 | 3 | mild | before a release |
| rough | 1500 | 3 | heavy, server clock 90 s ahead | resilience |
| soak | 4000 | 12 | mild | memory and drift |

Mid-run events: every session ends at once, then the cars table goes down for a while and comes back.

## Reading a failure

The runner prints the budget that was missed, or the rule that broke (for example "garage shrank after a
failed read", "could read another account's car", "car holds a half-written light block"). Re-run the
same profile with the same seed to get the same failure, then add a test beside the fix.

## Findings so far

Real bugs found by the first runs, both fixed:

1. Pro coding: when the write was refused before any byte was sent (for example the cable had been moved to a different car), the job still ran its undo and put the old saved copy onto whatever car was connected. Now a refusal ends the step as "nothing written" (`packages/desktop/src/pro/coding.ts`).
2. Pro clear: if the link died while the learned values were read back, the report said "A learned value differs from the saved copy". It now says it could not check (`packages/core/src/pro/clear.ts`).

3. Two Pro sessions on one car had no shared lock, so one session's rollback could undo the other's finished write. Fixed by the per-car lock (`docs/design/pro-coder-architecture.md`, "Car lock"). Scenarios `twoSessionsOneCar` (two windows racing, one is turned away) and `sessionLock` (holder crash then takeover, expired lease with a live process, clock skew, damaged lease files, lock lost mid-job, another tool changing the module before a rollback) now guard it, and check the lock is gone after every exit.

4. Checklist scenarios (`packages/sim/src/check-scenarios.ts`, run by `pnpm sim` and `pnpm test`) break each check in turn, in the first list and again just before the write, and prove nothing is sent. They also cover every negative-response class (a refused write is never sent twice, busy reads are asked again only a few times), problems after the write (new code in the changed module puts the copy back, a new code elsewhere warns and offers it, a module that resets is waited for, a dead module is reported as needing attention), a module that forgets its session, Cancel pressed at every request, and lost, repeated or swapped frames at every request of a coding job. Details in `pro-checks.md`.

Found while writing them: a module that resets right after a write makes the engine's own read-back fail, and the engine then restores the saved copy. That is the safe outcome, but it means a coding write on a module that resets will fail until the engine learns to wait for it. Not fixed here.

No other open gaps are listed at the moment.
