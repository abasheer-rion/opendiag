# Repo map

One page: what lives where, where to start, and what not to touch without a review. Written 2026-12-25 against `main`. If a path here is wrong, fix this page in the same pull request that moved it.

## The picture

```mermaid
flowchart TD
  desktop["packages/desktop<br/>the Mac app (Electron) and OpenDiag Pro"]
  app["packages/app<br/>the plain app screens"]
  site["packages/site<br/>website, web coder, blog"]
  cli["packages/cli<br/>command line"]
  lab["packages/lab<br/>the careful write engine (simulator only so far)"]
  sim["packages/sim<br/>practice cars, rehearsals, load runs"]
  ui["packages/ui<br/>shared look: tokens, buttons, charts"]
  core["packages/core<br/>the car code: protocols, fault codes, safety ceiling"]
  desktop --> app
  desktop --> lab
  desktop --> core
  desktop --> cli
  app -.->|types only| desktop
  app --> core
  app --> ui
  site --> core
  site --> ui
  cli --> core
  lab --> core
  sim --> core
  sim --> lab
  sim -.->|rehearses| site
  sim -.->|rehearses| desktop
```

An arrow means "uses". In text: the source of `core` is the base and uses nothing else (a few of its tests reach into other packages). `lab`, `cli`, `app` and `site` use `core`. `desktop` wraps `app` and `lab`, and borrows one report function from `cli`. `app` imports message types from `desktop`. `ui` is the shared look for `app` and `site`. `sim` is only for rehearsals: it reads `core` and `lab`, and its scenarios drive `site` and `desktop` code.

## Top-level folders

| Folder | What it is for |
|---|---|
| `packages/` | All the code. One folder per part (below). |
| `docs/` | All the writing. Index: [docs/README.md](README.md). |
| `docs/archive/` | Old and replaced notes, moved here with their history. Status of each: [docs/archive/README.md](archive/README.md). Not instructions. |
| `docs/safety/` | The safety harness: hazards, requirements, rules, review records, mutants. Class A. |
| `scripts/` | Tools that run the checks, CI and releases. Guide: [scripts/README.md](../scripts/README.md). |
| `.github/` | CI workflows, code owners, the pull request template. Class A. |
| `supabase/` | The optional accounts database: migrations and a row-rule test. See [supabase/README.md](../supabase/README.md). |
| `_to_delete/` | A holding pen for things waiting for the owner to say delete. Never read by the code. Do not add to it from a branch, and do not delete from it without the owner. |
| `node_modules/` | Installed packages. Not tracked. |

Root files: `README.md` (front page), `SAFETY.md` (what we never do), `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, `THIRD_PARTY_NOTICES.md`, `CHANGELOG.md`, `CITATION.cff`, `llms.txt`, `LICENSE`, and the workspace files (`package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.json`).

## Packages

| Package | In plain words | Its guide |
|---|---|---|
| `packages/core` | Talks to cars: OBD-II, UDS, DoIP, ENET, ELM327. Fault codes, VIN, the practice car, and the Pro safety rules (`src/pro`, with the hard ceiling in `src/pro/ceiling.ts`). Data packs live in `data/`. | [README](../packages/core/README.md) |
| `packages/cli` | The command line: scan, read faults, order, reports. | [README](../packages/cli/README.md) |
| `packages/app` | The plain read-only app screens (React). Runs in a browser on the practice car, and inside the Mac app on a real link. | [README](../packages/app/README.md) |
| `packages/lab` | The write engine: plan, back up, write, check, put back. Only ever on a link the ceiling allows. | [README](../packages/lab/README.md) |
| `packages/desktop` | The Mac app (Electron) and OpenDiag Pro (`src/pro`, `pro-ui`), plus packaging and release scripts. | [README](../packages/desktop/README.md) |
| `packages/ui` | The shared look: colours, buttons, tables, charts. Source only. | [README](../packages/ui/README.md) |
| `packages/site` | The website, the web coder and the blog. Static pages built with Vite. | [README](../packages/site/README.md) |
| `packages/sim` | Practice cars and rehearsals: production simulation, golden wire scenarios, load, soak. | [README](../packages/sim/README.md) |

There is no `core-rs` yet. The move of the safety core to Rust is a design only: [docs/design/rust-core.md](design/rust-core.md). When it starts it will be a new top-level folder, and this page must say so.

## Scripts by purpose

| Purpose | Scripts |
|---|---|
| Quick local check | `pnpm check:fast` (`scripts/check-fast.ts`), `pnpm typecheck` (`scripts/typecheck.ts`) |
| Titles | `pnpm check:pr-title "Your title"` (`scripts/check-pr-title.ts`) |
| Safety | `pnpm safety` (`scripts/safety-gate.ts`, rules in `scripts/safety/`), `pnpm safety:golden`, `pnpm safety:mutate:quick`, `pnpm safety:trace`, `pnpm safety:protection` |
| CI plumbing | `scripts/ci-run.ts` (skips notes-only changes), `scripts/ci-needs.ts` (last job of a group), `scripts/test-shard.ts` (test slices) |
| Data | `pnpm lint:dtc` (`scripts/lint-dtc.ts`) |
| Release | `scripts/update-download-page.ts`, and the Pro scripts in `packages/desktop/scripts/` |
| Docs | `scripts/check_links.py` (run as `python3 scripts/check_links.py`) |

## Where the tests live

Every package has its own `test/` folder with `*.test.ts` files (`packages/<name>/test/`). `pnpm test` runs all of them. CI runs the same files in 3 slices. The safety tests are the `safety-*` and `pro-*` files, and the scenarios in `packages/sim/src`. What the tests prove, and what they do not: [docs/tested.md](tested.md) and [docs/safety/LIMITS.md](safety/LIMITS.md).

## Where to start

| I want to... | Start here |
|---|---|
| Change the website | `packages/site` (pages are `index.html` plus `src/*-main.tsx`). Build and deploy: [docs/ops/website.md](ops/website.md). Blog: [docs/guides/writing-a-blog-post.md](guides/writing-a-blog-post.md). |
| Add a car module or a chassis | `packages/core/data/vehicles/` (`bmw-modules.json`, `bmw-chassis.json`). Rules for data: [docs/design/data-schema.md](design/data-schema.md). Every entry needs a source and licence. |
| Add fault code text | `packages/core/data/dtc/`, then `pnpm lint:dtc`. Policy: [docs/plan/dtc-coverage-strategy.md](plan/dtc-coverage-strategy.md). |
| Add a coding pack | [docs/design/pack-authoring.md](design/pack-authoring.md). Blocked words are in `packages/lab/src/policy.ts`. |
| Add a Pro screen | `packages/desktop/pro-ui/src` (screens in `screens.tsx`). A screen that needs the car goes through `packages/desktop/src/pro/contract.ts`: that is a class A file, so read the next section first. |
| Add a screen to the plain app | `packages/app/src` and `packages/ui` for shared parts. |
| Change a safety rule | [docs/safety/PROTOCOLS.md](safety/PROTOCOLS.md) first. Then the register files in `docs/safety/` and a test named with the rule id. |
| Release the Mac app | [docs/ops/pro-release.md](ops/pro-release.md). Owner steps only (certificate, notarisation). |
| Understand a failed check | [docs/ops/ci-speed.md](ops/ci-speed.md) and [docs/ops/review-process.md](ops/review-process.md). |
| Write a good pull request | [CONTRIBUTING.md](../CONTRIBUTING.md) and `.github/pull_request_template.md`. Titles are plain words, checked by CI. |

## What not to touch without a review

The list is `docs/safety/critical-paths.json`. Class A is guard code: if it is wrong, a forbidden message can reach a car. Class B is next to it. Run `pnpm safety` and it prints the class of your change. Short version:

- Class A: `packages/core/src/pro/` guard files (ceiling, safe-link, lock, vault, jobs, assist, clear, gate, checks), `packages/core/src/pack.ts`, `packages/core/src/sim.ts`, the Mac app's `src/` and `src/pro/` files, `docs/safety/`, `scripts/safety*`, `.github/`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, every `tsconfig*.json`, the safety design docs under `docs/design/` (`pro-safe-mode`, `pro-checks`, `pro-first-car-protocol`, `failsafe-coding-spec`, `read-and-write-rules`).
- Class B: the rest of `packages/core`, `packages/lab`, `packages/sim`, `packages/cli/src`, `packages/desktop/src`, `packages/desktop/test`, `packages/desktop/scripts`, `scripts/`, `SAFETY.md`, the coder's car, coding and connect folders in the site.
- A class A or B change needs a review record written by someone other than the builder: [docs/safety/PROTOCOLS.md](safety/PROTOCOLS.md). The record is tied to the exact file paths and contents, which is why files are not moved casually: see [docs/design/repo-restructure-plan.md](design/repo-restructure-plan.md).

Never edit these to make a check pass: tests, `docs/safety/*.json`, the CI contract. The checks are the point.
