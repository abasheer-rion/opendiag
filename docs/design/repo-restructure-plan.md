# Repo restructure plan

Status: **plan only. Nothing has been moved.** Written 2026-12-26 for the owner's ask of 2026-12-26: sort the whole repo so it is easier to understand. The script that would do it is `scripts/repo-restructure.ts`. It has a dry-run mode and has only ever been run in dry-run mode, plus on throw-away copies in its tests.

## The short answer

- Most of what makes the repo hard to understand is fixed **without moving code**: the [repo map](../REPO-MAP.md), a README in every package and docs folder, and the [docs index](../README.md) with a status tag on every document. That is already done in this change.
- Moving files is risky here, more than in a normal repo. A review record is tied to the exact paths and contents of the guarded files. A rename of a guarded file counts as class A (`classifyChange` in `scripts/safety/lib.ts`). The code has 345 relative imports that name other packages, and the safety registers hold about 1,000 path mentions.
- So the plan moves **only old notes**, and leaves code where it is. Of the 9 ideas I looked at, I recommend 1, offer 1 as optional, and recommend against the other 7. They are listed below with the reasons.
- Six branches are open (rust-spike, pro-logging, link-security, pro-reliability, load-test, site-refresh). Nothing moves until the quiet window below.

## What is hard to understand today

- 1002 tracked files. 335 are in `packages/site`, 175 in `packages/core`, 126 in `packages/desktop`, and 165 are in `docs/` (143 of them notes).
- `docs/` mixes what is true today with the 12-week plan of Nov 2026. Nothing in the folder names said which.
- `docs/design/` holds 23 notes in one folder, plus `ui/`: the safety rules, the Pro notes, the old architecture and the UI proposals.
- `packages/core/src` is one flat folder of about 50 files, plus `pro/`.
- The tests of scripts and of the safety gate live in `packages/core/test`, not near the scripts.
- `_to_delete/` is tracked (8 files) and holds code lists of unknown origin.

## Proposed target layout

Only the `docs/` part changes. Everything marked "same" stays where it is.

```
docs/
  README.md, REPO-MAP.md           same (index and map)
  safety/                          same
  ops/                             same, minus one saved record
  guides/                          same
  design/                          the notes that are true today
    pro/                           phase 2 only: the 10 Pro notes together
    rust-core*.md                  same (rust-spike is open)
  plan/                            the plan docs that are still current
  research/                        the research that is still current
  archive/                         NEW: old and superseded notes, same sub-folder names
    plan/  design/  research/  ops/
packages/ ... scripts/ .github/ supabase/    same
```

## Ideas looked at, and the verdicts

| Idea | What it would give | What it would cost | Verdict |
|---|---|---|---|
| Move old notes into `docs/archive/` | The working folders show only what is current | 83 files, about 355 references to rewrite by script. No code or safety file is edited by the first 38. | **Do it** (phase 1) |
| Group the Pro notes in `docs/design/pro/` | One place for Pro | 3 of the 10 are class A, so renames are class A. Edits 11 guarded files (registers, CODEOWNERS lines, `critical-paths.json`, a plist). | Maybe, later (phase 2). Low value for the cost. |
| Split the flat `packages/core/src` into folders (link, protocol, codes, pro...) | Easier to browse | 345 relative imports in 131 files name other packages, and most files in core are class A or B. Every moved guarded file voids its review. The Rust core will replace the guard files, so moving them first is wasted. | **No.** Revisit after the Rust move. |
| Put data packs at the top (`data/`) | A person adding a car module finds it at once | about 16 code, site and test files read these paths, 3 CODEOWNERS lines, 2 critical-path globs | **No.** The map says where they are. |
| Move or group `scripts/` (ci, release, safety) | Tidier folder | `ci-contract.json` and `package.json` pin exact script paths, so this edits the CI contract (class A, a named loosening) and every workflow | **No.** `scripts/README.md` groups them by purpose. |
| Move the tests of scripts out of `packages/core/test` | Tests sit near what they test | The test glob only finds `packages/*/test`. A new package folder would work without a contract change, but the safety tests are named in `requirements.json` (428 path mentions) | **No** for the safety tests. The two new script tests could go in a new `packages/tooling/test` some day: small value. |
| Split Pro out of `packages/desktop` | Clear product edge | Class A files, packaging scripts, the release flow (`docs/ops/pro-release.md`) all name `packages/desktop` | **No.** |
| Rename packages or add a top-level `apps/` and `libs/` | Familiar layout | Every import, every workspace and CI file, every register | **No.** |
| Move `supabase/` or `_to_delete/` | Tidier root | `supabase/` is where its CLI looks. `_to_delete/` is the owner's to empty. | **No move.** See the note on `_to_delete/` below. |

Honest limit: after phase 1 the code is still where it was. The big files are still big. What changes is the notes, and what is easy to find.

## What any move would break

This list is the checklist for the quiet window. "Auto" means `scripts/repo-restructure.ts` fixes it. "By hand" means a person edits it in a reviewed change.

| Thing | How it names paths | Count today | Fixed by |
|---|---|---|---|
| Relative imports between packages | `from "../../core/src/index.ts"` | 345 lines in 131 files | Auto (only matters for code moves, which are not planned) |
| Relative markdown links | `](../plan/README.md)` | 90 links affected by phases 1 and 2 | Auto |
| Full paths written in text | `docs/research/...` in docs, comments and registers | 265 in phase 1 | Auto |
| Paths split into pieces | `join(root, "docs", "safety")` | 0 for this table | Reported, by hand |
| `.github/CODEOWNERS` | 33 lines of paths. The last match wins. | 3 lines name Pro design docs (phase 2) | Auto, then a code owner reads it |
| `docs/safety/critical-paths.json` | 103 globs. A file that matches none is class C. An unknown file is class A. | 3 docs globs (phase 2) | Auto |
| `docs/safety/requirements.json` and `REQUIREMENTS.md` | 428 path mentions (tests and docs) | a few (phase 2) | Auto, then `node docs/safety/render.mjs` |
| `docs/safety/mutants.json` | 337 path mentions (the guard files and tests) | 0 for docs moves | n/a. A code move would need all of them. |
| `docs/safety/static-scan.json` | 147 path mentions, and a listed file with no hit fails | 0 for docs moves | n/a |
| `docs/safety/ci-contract.json` | script paths in the workflow `run` lines | 0 for docs moves | n/a. Moving `scripts/` would break it. |
| `docs/safety/golden-wire.json`, `channels.json`, `hazards.json` | 1, 2 and 1 path mentions | 0 | n/a |
| Review records (`docs/safety/reviews/*.json`) | `critical_files_sha256` hashes every changed class A or B file with its path and content | every record for a branch that touches a moved guarded file | Not rewritten (they are history). The open branch needs a new record. |
| CI notes-only skip | `scripts/ci-run.ts` lists `docs/plan`, `docs/research`, `docs/ops`... | after phase 1, `docs/archive` is missing, so archive-only changes would run the full CI (safe, slower) | By hand (class A): add `docs/archive` after phase 1 |
| Test slices | `scripts/test-shard.ts` takes every 3rd file of the sorted list | only if test files move | Automatic by construction |
| Site build | reads `docs/tested.md` and the BMW tables | not moved | n/a |
| Docs links and `llms.txt` | links by path | covered by the link check | Auto, then `python3 scripts/check_links.py` |
| Open branches | they edit existing files | see the window rule below | by waiting |

## The safety hash

`pnpm safety --print-hash` shows the hash a review record must carry. It covers every changed class A or B file with its path and content. So:

- **Phase 1, first part (38 files, notes only):** touches no class A or B file. No review record. Tier 1 of `docs/ops/review-process.md`, except that it must still pass `checks`, `test` and `safety`.
- **Phase 1, second part (45 more files):** each of these is named in a guarded file. The dry run lists the 10: `docs/design/failsafe-coding-spec.md` (class A), and class B: `packages/cli/src/main.ts`, `packages/core/src/ble.ts`, `discovery.ts`, `hsfz.ts`, `vehicle-order.ts`, `vin.ts`, `vpic.ts`, `packages/core/test/ble.test.ts`, `packages/core/test/fixtures/vpic/README.md`. They only change a comment or note that names a document. It is class A overall, so it needs a record from an independent reviewer who confirms that only text in comments and notes changed. The alternative is to leave those 45 files where they are, which is a fine outcome.
- **Phase 2 (10 files):** renames three class A documents and edits 11 guarded files. Full protocol. Do it only if the owner still wants it after phase 1.

## The script

```
node scripts/repo-restructure.ts --dry-run [--phase 1|2] [--include-referenced] [--out report.md]
node scripts/repo-restructure.ts --table [--phase N]
node scripts/repo-restructure.ts --execute --confirm <hash> [--phase N] [--include-referenced]
```

- `--dry-run` reads the repository and prints the numbers and a table hash. With `--out` it writes a report: the move table, collisions, which guarded files would change, and every reference it would rewrite, with file and line. It writes nothing else.
- A move is **deferred** when its old path is written in a class A or B file. A folder moves whole or not at all. `--include-referenced` moves them anyway and edits those files.
- `--execute` refuses unless: the working tree is clean, the branch is not `main`, and `--confirm` is the hash the dry run printed for the same table and flags. It runs `git mv`, rewrites links, imports and written paths (not review records, not `CHANGELOG.md`), and stops. It never commits or pushes.
- The tests (`packages/core/test/repo-restructure.test.ts`) run all of this on a throw-away repository in the temp folder. They check that a dry run changes nothing, that `--execute` refuses without the hash, on main and on a dirty tree, and that links and imports are recomputed correctly.

Latest dry-run numbers on `main` of 2026-12-26:

| Run | Files move | Deferred | Guarded files edited |
|---|---|---|---|
| phase 1 | 38 | 45 | 0 |
| phase 1 with `--include-referenced` | 83 | 0 | 10 |
| phase 2 | 0 | 10 | 0 |
| phase 2 with `--include-referenced` | 10 | 0 | 11 |

## Order of work for the quiet window

1. **Open the window.** No open branch edits a file in the table. Check with: `for b in $(git branch -r --no-merged origin/main | grep -v HEAD); do git diff --name-only origin/main...$b; done | sort -u` and compare with `node scripts/repo-restructure.ts --table`. Anything that overlaps waits for that branch to merge, or is dropped from the table. Tell the owner and pause new branches.
2. **Start from a fresh `main`**, then `git switch -c repo-restructure`.
3. `node scripts/repo-restructure.ts --dry-run --phase 1 --out /tmp/restructure.md`. Read the report. Zero collisions, zero split paths, the same numbers as above.
4. `node scripts/repo-restructure.ts --execute --phase 1 --confirm <hash from step 3>`.
5. In the same branch, by hand: add `docs/archive` to the notes-only list in `scripts/ci-run.ts` and `docs/ops/ci-speed.md`, and to the "Tier 1" line of `docs/ops/review-process.md`. Update `docs/README.md` so its status column says where the archived files are, and `docs/REPO-MAP.md` if a folder name changed. (The ci-run change is class A, so this step turns the change into class A. Do it as its own pull request if you want the moves to stay Tier 1.)
6. Run, one at a time (the machine freezes under load): `pnpm typecheck`, `pnpm test`, `python3 scripts/check_links.py`, `pnpm safety`.
7. Open the pull request with the plain title "Put old and replaced notes in an archive folder" (checked by `pnpm check:pr-title`), let CI run, and merge only when `checks`, `test`, `safety` and `pr-title` are green.
8. **Close the window** as soon as it merges, so other branches can rebase. Tell them to run `git rebase origin/main`: git follows renames, and a conflict in a moved file is a normal move conflict.
9. Phase 1 second part and phase 2 are separate, later windows, each with the same steps and a new review record from step 6 of `docs/safety/PROTOCOLS.md`.

## Rollback

- Before it merges: delete the branch. Nothing else was touched.
- After it merges: `git revert -m 1 <merge commit>`. The move is one merge, so one revert brings every file back. Links and written paths were rewritten in the same commit, so they come back with it.
- A review record written for the moved layout becomes void on revert, so keep the old record until the revert is merged.
- If a branch rebased onto the moved layout before the revert, it needs `git rebase` again.

## `_to_delete/`

`_to_delete/` is tracked: `repos1.txt` and `unknown-origin-code-lists/` (7 files named for car makes, `codes.py` and `codes.prop`). Nothing reads them. Their origin is unknown, and the clean-room rule ([CONTRIBUTING.md](../../CONTRIBUTING.md)) says nothing of unknown origin belongs in the project. This plan does not delete them (deleting needs the owner). The owner should decide: remove them with `git rm`, and, if they came from a carmaker tool, also take them out of history. Separately, the owner's own checkout has many more untracked files in `_to_delete/` and an untracked `.claude/`. Adding `_to_delete/` (and `.claude/`) to `.gitignore` would stop them from being committed by accident. `.gitignore` is not edited in this change because it is modified in the owner's checkout.

## Phase 1: the move table

| Old path | New path | Class | Why |
|---|---|---|---|
| `docs/design/architecture.md` | `docs/archive/design/architecture.md` | C | its Rust and Tauri choice was superseded |
| `docs/design/product-matrix.md` | `docs/archive/design/product-matrix.md` | C | comparison of Nov 2026 |
| `docs/design/roadmap.md` | `docs/archive/design/roadmap.md` | C | phase list of Nov 2026 |
| `docs/design/ui/mock/index.html` | `docs/archive/design/ui/mock/index.html` | C | UI proposal of Nov 2026, the look has changed |
| `docs/design/ui/ui-library-decision.md` | `docs/archive/design/ui/ui-library-decision.md` | C | UI proposal of Nov 2026, the look has changed |
| `docs/design/ui/ui-spec.md` | `docs/archive/design/ui/ui-spec.md` | C | UI proposal of Nov 2026, the look has changed |
| `docs/ops/dns-before-opendiag.txt` | `docs/archive/ops/dns-before-opendiag.txt` | C | a saved record, not a guide |
| `docs/plan/architecture-12wk.md` | `docs/archive/plan/architecture-12wk.md` | C | superseded in part by architecture-v2 |
| `docs/plan/direction.md` | `docs/archive/plan/direction.md` | C | direction paper of Nov 2026 |
| `docs/plan/features.md` | `docs/archive/plan/features.md` | C | ranked plan of Nov 2026 |
| `docs/plan/kpis.md` | `docs/archive/plan/kpis.md` | C | 12-week scoreboard |
| `docs/plan/next-steps.md` | `docs/archive/plan/next-steps.md` | C | state of 2026-11-21 |
| `docs/plan/project-plan.md` | `docs/archive/plan/project-plan.md` | C | the 12-week schedule of Nov 2026 |
| `docs/plan/proposals/arch-desktop-first-tauri.md` | `docs/archive/plan/proposals/arch-desktop-first-tauri.md` | C | three proposals, one was chosen |
| `docs/plan/proposals/arch-mobile-first-native-bridge.md` | `docs/archive/plan/proposals/arch-mobile-first-native-bridge.md` | C | three proposals, one was chosen |
| `docs/plan/proposals/arch-web-pwa-first.md` | `docs/archive/plan/proposals/arch-web-pwa-first.md` | C | three proposals, one was chosen |
| `docs/plan/research-sprint.md` | `docs/archive/plan/research-sprint.md` | C | the first 3 days, done |
| `docs/plan/resources.md` | `docs/archive/plan/resources.md` | C | 3-month resource plan |
| `docs/research/deep2/adapter-and-transport-constraints.md` | `docs/archive/research/deep2/adapter-and-transport-constraints.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/bmw-g-series-coding-reality.md` | `docs/archive/research/deep2/bmw-g-series-coding-reality.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/competitor-feature-inventory.md` | `docs/archive/research/deep2/competitor-feature-inventory.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-bmw-coverage.md` | `docs/archive/research/deep2/dtc-bmw-coverage.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-crowd-curation-model.md` | `docs/archive/research/deep2/dtc-crowd-curation-model.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-mercedes-coverage.md` | `docs/archive/research/deep2/dtc-mercedes-coverage.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-open-generic-datasets.md` | `docs/archive/research/deep2/dtc-open-generic-datasets.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-sources-bmw.md` | `docs/archive/research/deep2/dtc-sources-bmw.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-sources-government.md` | `docs/archive/research/deep2/dtc-sources-government.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-sources-mercedes.md` | `docs/archive/research/deep2/dtc-sources-mercedes.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-sources-open-projects.md` | `docs/archive/research/deep2/dtc-sources-open-projects.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-sources-other-brands.md` | `docs/archive/research/deep2/dtc-sources-other-brands.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-sources-toyota-lexus.md` | `docs/archive/research/deep2/dtc-sources-toyota-lexus.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/dtc-toyota-lexus-coverage.md` | `docs/archive/research/deep2/dtc-toyota-lexus-coverage.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/legal-safety-liability.md` | `docs/archive/research/deep2/legal-safety-liability.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/mercedes-and-toyota-reality.md` | `docs/archive/research/deep2/mercedes-and-toyota-reality.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/open-source-reuse-map.md` | `docs/archive/research/deep2/open-source-reuse-map.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/ui-library-landscape.md` | `docs/archive/research/deep2/ui-library-landscape.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/user-jobs-and-demand.md` | `docs/archive/research/deep2/user-jobs-and-demand.md` | C | second-pass notes of Nov 2026 |
| `docs/research/deep2/ux-teardown-and-safety-ux.md` | `docs/archive/research/deep2/ux-teardown-and-safety-ux.md` | C | second-pass notes of Nov 2026 |
| `docs/research/bimmerlink-bimmercode-analysis.md` | stays for now | C | written in `docs/design/failsafe-coding-spec.md`; a reviewed change must edit those first |
| `docs/research/bmw-ista-architecture.md` | stays for now | C | written in `docs/design/failsafe-coding-spec.md`, `packages/core/src/hsfz.ts`; a reviewed change must edit those first |
| `docs/research/deep/adapter-hardware-and-protocol-teardown.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bm3-adapters-and-flashing-transport.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bmw-coding-demand-and-practice.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bmw-coding-failures-and-recovery.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bmw-ecu-flash-security-public.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bmw-enet-hsfz-wire-protocol.md` | stays for now | C | written in `packages/core/src/discovery.ts`; a reviewed change must edit those first |
| `docs/research/deep/bmw-ista-real-world-usage.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bmw-modules-dtcs-and-addressing.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bmw-newer-cars-gateway-and-secure-diag.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/bootmod3-platform.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/business-models-and-sustainability.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/diagnostic-standards-and-obd-future.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/EVIDENCE.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/legal-regulatory-landscape-deep.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/mercedes-forums-and-practice.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/mercedes-protocols-and-access-control.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/obd-app-market-and-reviews.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/open-source-automotive-code-survey.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/open-source-ecu-tools-lessons.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/other-bmw-tuners-mhd-jb4-xhp.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/security-research-and-misuse-prevention.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/speed-and-latency-engineering.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/toyota-lexus-forums-and-practice.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/toyota-lexus-protocols-and-open-data.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/deep/user-demand-and-pain-points.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/mercedes-xentry-das.md` | stays for now | C | written in `docs/design/failsafe-coding-spec.md`; a reviewed change must edit those first |
| `docs/research/sprint/capture-notes-template.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/consent-sheet.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd1-hsfz.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd10-bmw-modules.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd11-vehicle-order.md` | stays for now | C | written in `packages/cli/src/main.ts`, `packages/core/src/vehicle-order.ts`; a reviewed change must edit those first |
| `docs/research/sprint/rd12-ble-obdlink.md` | stays for now | C | written in `packages/core/src/ble.ts`, `packages/core/test/ble.test.ts`; a reviewed change must edit those first |
| `docs/research/sprint/rd2-bm3-adapters.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd3-newer-cars.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd4-voltage-failures.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd5-standards.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd6-legal.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd7-plan-claims.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd8-demand.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/rd9-vin-decoding.md` | stays for now | C | written in `packages/core/src/vin.ts`, `packages/core/src/vpic.ts`, `packages/core/test/fixtures/vpic/README.md`; a reviewed change must edit those first |
| `docs/research/sprint/README.md` | stays for now | C | stays with its folder: another file in the folder is named in code or in a safety file, and a folder moves whole or not at all |
| `docs/research/sprint/session-runbook.md` | stays for now | C | written in `packages/cli/src/main.ts`; a reviewed change must edit those first |
| `docs/research/toyota-lexus-techstream.md` | stays for now | C | written in `docs/design/failsafe-coding-spec.md`; a reviewed change must edit those first |

## Phase 2: the move table (only with `--include-referenced`)

| Old path | New path | Class | Why |
|---|---|---|---|
| `docs/design/car-history-and-logging.md` | `docs/design/pro/car-history-and-logging.md` | C | Pro notes together |
| `docs/design/pro-checks.md` | `docs/design/pro/checks.md` | A | Pro notes together |
| `docs/design/pro-coder-architecture.md` | `docs/design/pro/coder-architecture.md` | C | Pro notes together |
| `docs/design/pro-coder-features.md` | `docs/design/pro/coder-features.md` | C | Pro notes together |
| `docs/design/pro-expert-mode.md` | `docs/design/pro/expert-mode.md` | C | Pro notes together |
| `docs/design/pro-first-car-protocol.md` | `docs/design/pro/first-car-protocol.md` | A | Pro notes together |
| `docs/design/pro-history-and-backup.md` | `docs/design/pro/history-and-backup.md` | C | Pro notes together |
| `docs/design/pro-journey-v2.md` | `docs/design/pro/journey-v2.md` | C | Pro notes together |
| `docs/design/pro-packaging-and-updates.md` | `docs/design/pro/packaging-and-updates.md` | C | Pro notes together |
| `docs/design/pro-safe-mode.md` | `docs/design/pro/safe-mode.md` | A | Pro notes together |
