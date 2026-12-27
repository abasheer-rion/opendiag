# Safety protocols

Binding for every change to OpenDiag Pro. Written as an algorithm: follow the numbers, obey the stop conditions. If a step cannot be done, the answer is **blocked**, never "probably fine".

**What is honest here.** No real car or adapter has run any of this. The CI gate (`pnpm safety`), the mutation check (`pnpm safety:mutate`) and the golden-wire check (`pnpm safety:golden`) now exist and run as the required `safety` job. They are text and behaviour checks, not proofs: where a scan is a heuristic, its message says so. Anything the tools cannot check is still done by hand and its evidence is written in the pull request. Nothing here loosens `pro-safe-mode.md`, `pro-checks.md`, `failsafe-coding-spec.md` or `read-and-write-rules.md`. Where two documents differ, the stricter one applies.

Registers this protocol uses (machine readable, pinned by `packages/core/test/safety-registers.test.ts`):

- `hazards.json`: what can go wrong (H-nnn). Rendered to `HAZARDS.md`.
- `requirements.json`: what the app shall do about it (SR-nnn), with code and test ids. Rendered to `REQUIREMENTS.md`.
- `critical-paths.json`: which files are class A or B.

Regenerate the rendered files with `node docs/safety/render.mjs`.

## Principles (each is a stop rule, not advice)

1. **Fail closed.** Unknown, unreadable, late, out of order or not listed means refuse.
2. **Zero known open S1 or S2 defects at merge.** Not "low priority", not "next PR".
3. **Every safety claim has a test id.** A claim without one is written down as `untested` and blocks the stage that depends on it.
4. **No human memory.** If a rule matters, a test, a gate or a checklist item holds it.
5. **Builder is not reviewer.** The agent or person who wrote the change may not approve it.
6. **A flaky safety test is a defect.** It is never retried to green, never skipped, never loosened to pass.
7. **Unknown equals blocked.** An unclassified path is class A. An unproven number is a guess and is labelled one.

## Part 1: the change protocol

Run this for every change that touches any file in `critical-paths.json`. For a change that touches none, normal review and CI apply, and step 1 records that fact.

**Step 1. Classify.**
Take every changed file (including renamed, deleted and generated). Look each up in `critical-paths.json`. The change class is the highest class of any file. A file with no match is class C. A delete or rename of an A or B file is class A. A file you cannot match with certainty is class A.
- *Stop:* if the class cannot be decided, the class is A.
- *Record:* the class and the list of A and B files in the pull request.

**Step 2. Name the hazards and requirements.**
For each A or B file, find the requirements (SR-nnn) whose `code` lists it. List the hazards they control. If the change adds or removes behaviour, edit `requirements.json` and `hazards.json` in the same change.
- *Stop:* a changed guard file that no requirement cites means a requirement is missing. Add it before going on.
- *Stop:* a change that makes a requirement false and does not change the requirement.

**Step 3. Write the failing test first.**
For each changed requirement, write a test that fails on the old code. Cite its `file::title` in the requirement.
- *Stop:* a test that passes on the old code proves nothing about the change.
- *Stop:* a test whose expected value was edited to match new behaviour needs a written reason in the PR, read by the reviewer.

**Step 4. Build.**
Make the smallest change. Never loosen a ceiling, list, limit, wording check or test to make something pass. Never add a flag, environment variable or setting that relaxes a guard.
- *Stop:* any new call site of a link's `request`, any new way to build an armed link, any new service id in the ceiling, any new module in a write or clear list. These need the reviewer to approve them by name.

**Step 5. Evidence by class.**

| Evidence | A | B | C |
|---|---|---|---|
| `pnpm typecheck` green | yes | yes | yes |
| `pnpm test` green, zero skipped safety tests | yes | yes | yes |
| `pnpm sim:smoke` green | yes | yes | no |
| Failing-first test cited (step 3) | yes | yes | no |
| Independent review (step 6) | yes | yes | normal review |
| Mutation check (step 9) | yes | if guards touched | no |
| Fuzz check (step 10) | yes | if input handling touched | no |
| Golden-wire check (step 11) | if frames could change | if frames could change | no |
| Simulator soak (step 12) | if write, clear, job or lock code | no | no |
| Docs and registers updated (step 13) | yes | yes | if behaviour changed |

**Step 6. Independent adversarial review.**
Reviewer is a different agent or person from the builder, given only the diff, the registers and the checklist in Part 3, and told to find a way to break it. The reviewer writes a finding list with severity (Part 4) and a verdict: `approve` or `block`.
- *Stop:* builder and reviewer are the same identity.
- *Stop:* the reviewer did not try every attack class in Part 3. "Not applicable" needs one line of reasoning per class.
- *Stop:* the review has no findings and no per-class reasoning. An empty review is a failed review.

**Step 7. Fix and re-review.**
Every finding of severity S1 or S2 is fixed, and the same reviewer (fresh context) re-checks the fix against the same checklist. Every fix gets a test (step 3 again).
- *Stop:* any S1 or S2 finding open. This blocks merge. There is no override.
- S3 findings are fixed or written into `hazards.json` as accepted, with the owner's name and date.

**Step 8. Full gate.**
Run `pnpm typecheck`, `pnpm test`, `pnpm sim:smoke` on a clean checkout of the branch merged with current `main`. Repeat after any rebase.
- *Stop:* any red. A safety test that fails once and passes on a second run is a flaky test: it is a defect (Part 4, S2), the run counts as red, and the change is blocked until the flake is found.

**Step 9. Mutation check.**
For each guard you changed or relied on, remove or invert it in a scratch copy (change a `<` to `<=`, delete a refusal, return `ok: true`, widen a list). The test suite must go red. A mutation that leaves the suite green is a missing test, a finding of severity S2.
`pnpm safety:mutate:quick` runs the listed mutants in `docs/safety/mutants.json` on a scratch copy (the full set runs nightly). A surviving mutant, or one that breaks the build, fails the run. A new guard needs a new mutant in that file in the same change. Beyond the list, do five hand mutations per changed guard, chosen by the reviewer, and paste the command and the red test name into the PR.
- Standard mutations: delete the guard; invert its condition; change a limit by one; replace `ok: false` with `ok: true`; make the time check always pass; skip the lock check; skip the read-back; swallow the exception.

**Step 10. Fuzz check.**
Run the existing fuzzers (`pro-adversarial`, `pro-assist-fuzz`, `pro-expert-fuzz`, `pro-assist-hostile`) as part of `pnpm test`. If the change adds an input surface (a channel, a frame kind, a pack field, a file the app reads), extend a fuzzer to cover it in the same change, and prove the fuzzer saw traffic (the existing fuzz does this; copy that check).
- *Stop:* a new input surface with no fuzz case.

**Step 11. Golden-wire check.**
For jobs that send frames (assisted job, clear, canary, restore), `pnpm safety:golden` records the kind of every frame (service id, and sub-function where it matters) sent in each simulator scenario and compares it with `docs/safety/golden-wire.json`. A new kind of frame fails the run until the file is updated in a reviewed change, with a reason. It checks kinds, not every byte: the reviewer still reads the frame log for a change that alters data.
- *Stop:* any byte sequence in the diff that the reviewer cannot explain.

**Step 12. Simulator soak.**
For changes to write, clear, job, lock or assist code, run `node --test packages/sim/test/assist-soak.test.ts` (100 clean and 200 trouble runs) and `pnpm sim`. Record the counts.
- *Stop:* one failed run. Fix it and start again from the top, not resume.
- Note: two older sim scenarios were already failing on the base when the first-car protocol was written (battery low afterwards, stop at every request of a hard clear). Check whether they still fail. A failing scenario in a changed area blocks the merge.

**Step 13. Documents.**
Update `requirements.json`, `hazards.json` (status, open gaps), `node docs/safety/render.mjs`, the matching design page, and `CHANGELOG.md`. Any guard behaviour in the public site copy must also stay inside the copy rules (no inline styles, no hex colours in app CSS, none of the banned words on the public site).
- *Stop:* a requirement still marked `tested` whose test was removed or renamed.

**Step 14. Merge.**
Merge only when steps 1 to 13 each have a line of evidence in the PR and no S1 or S2 finding is open. The merger records the commit id. After merge, CI on `main` must be green; red means revert at once, then investigate.

### Part 1b: steps the gate now runs for you

A human is never the only thing between a change and the car. These run in `pnpm safety` and `pnpm safety:all` and fail closed.

1. **Loosenings must be named.** The gate compares the change to its base. Every widening or removal it finds is printed as `Name "x" under "loosenings"`. Copy each name into the review record's `loosenings` object with a reason of 15 or more characters. A name that is no longer needed is an error too.
2. **The reviewer must be registered** in `docs/safety/reviewers.json` in an earlier commit, and must not appear as author or committer of the change.
3. **Tests are traced.** `pnpm safety:trace` runs every cited and tagged test file and requires each to be seen passing, not skipped.
4. **The pipeline is contracted.** `docs/safety/ci-contract.json` fixes the scripts, jobs, steps, action pins and permissions. Any edit to it, a workflow, a package script or tsconfig is class A and is a loosening to name.
5. **Branch rules are audited nightly** by `pnpm safety:protection` (needs the `BRANCH_AUDIT_TOKEN` secret). See `BRANCH-PROTECTION.md`. A missing token is a failure.
6. **A pull request with an empty or uncomputable diff fails.** A push to main is judged against the commit before it. When main has no record of its own that covers the whole push, each first-parent commit of the push (one merged pull request) is judged alone against its first parent, and needs a review record that this commit added or changed, with a hash no record ever carried before (deleted and overwritten ones count). In a merge commit every changed critical file must be what git's own merge of the two parents gives, and a merge of more than two parents cannot change one. Merge with a merge commit or a squash: a rebase merge of several commits puts the record in only one of them and fails.
7. **The attack list runs forever.** `packages/core/test/safety-redteam.test.ts` replays every known evasion (`RED-TEAM.md`). A new evasion is added there first and fixed second.

### Part 1c: the Rust tools and what each one is for

The Rust ceiling (`packages/core-rs`) is checked by five tools, installed project-locally (`docs/ops/rust-tools.md`, results in `docs/design/rust-tools-report.md`). None of them replaces step 9 (mutation) or step 10 (fuzz) for the TypeScript guards. They add proof or volume for the same ceiling question: may this frame reach the car.

| Tool | What it is for | Hazards it speaks to | Runs |
|---|---|---|---|
| cargo-mutants and the refusal-to-accept script | A guard that no test notices when removed or flipped, in particular a refusal turned into an accept | H-023 (a bug in the guards), H-040 (a test that hides a regression), H-046 (a guard hollowed out) | by hand, results in the report |
| cargo-fuzz (three targets) | Frames nobody listed: never panics, forbidden classes never accepted in any mode, agrees with a table-driven oracle | H-010 (flashing), H-011 (security access), H-047 (a path nobody listed), H-023 | by hand, 10+ minutes each |
| Kani (model checker) | For every frame up to 6 bytes and every grant of the bounded shape: forbidden services, programming session, key, writes outside the grant and clears outside it are never accepted; the function never panics | H-010, H-011, H-002 (wrong module), H-004 (wrong bytes), H-008 (stale permission), H-015, H-016, H-034 (clears), H-028 (simulator key on a real car) | by hand (`tools/kani-check.py`, which also fails a vacuous proof); bounds in the report |
| cargo-deny | Licences that cannot ship under Apache-2.0, banned or duplicate crates, any source but crates.io | H-038 (build or dependency tampering) | CI `rust` job |
| cargo-audit | Known advisories in the dependency list | H-038 | CI `rust` job |
| Differential run (recorder and `diff`) | The Rust answer equals the TypeScript answer, reason and sentence, on 1.69 million frames | H-022 (an update changes safety behaviour), H-023 | CI `rust` job |
| Shadow check (`scripts/rs-shadow.ts`) | The WASM build beside the live TypeScript `checkFrame`: recorded frames, grant builders, frame classes, simulator and assisted-job soak; fails on any difference | H-080 | CI `rust` job (smaller soak) |

What none of them can show: real-car behaviour, anything past the bounds in the report, or that the TypeScript itself is right. The CI `rust` job is part of the required `test` check; the by-hand tools are not yet in CI (nightly is a follow-up).

## Part 2: the incident protocol

Applies to any anomaly in the field or on a real car: a report that disagreed with the car, a refusal that should not have happened, a write that went wrong, a warning light, an odd log line, a near miss.

1. **Stop the line.** No new stage of the first-car protocol starts. Do not clear codes, do not retry that day.
2. **Capture.** Photograph the dash, screenshot the Faults page, save the frame log and `jobs.ndjson`, note the software number. Treat the capture as evidence; do not edit it.
3. **Classify** with the severity scale in Part 4. Unknown is S1 until shown otherwise.
4. **Replay.** Reproduce the anomaly as a regression test before any fix: a simulator scenario or a unit test fed the captured frames. The test must fail on the current code. If it cannot be reproduced, record that the cause is unknown and keep the line stopped.
5. **Fix** under Part 1, class A.
6. **Register.** Add or change a hazard and its requirements. A new failure mode gets a new H-id.
7. **Release.** The next release does not ship until the replay test is in the suite and the stage evidence record notes the incident number.

## Part 3: the adversarial review checklist

The reviewer attacks the diff with each class below. For each class write one of: `attacked: <what I tried, result>` or `n/a: <why this change cannot reach it>`.

| Id | Attack class | Question the reviewer must answer |
|---|---|---|
| AC-01 | Bypass of the ceiling | Can any new path put a frame on a transport without `checkFrame`? Is there a new `request` call site? |
| AC-02 | Unlisted service or session | Does anything add a service id, session type, routine or reset? |
| AC-03 | Wrong target | Can a grant or plan for module A be used on module B? |
| AC-04 | Wrong car | Can a saved copy, plan or lock from car A act on car B? |
| AC-05 | Stale permission | Can a write happen after Stop, time-out, job end, or after the permission changed? |
| AC-06 | Race | Two clicks, two windows, Cancel against write, timer against write, restart mid-step. |
| AC-07 | Interrupted write | Kill the process, drop the link, reset the module at each step: is the car whole and the report true? |
| AC-08 | Duplicate write | Can a retry, replay or double click send a second write without a read-back? |
| AC-09 | Lying reply | Late, stray, repeated, truncated or out-of-order answers: is any taken as truth? |
| AC-10 | Lying adapter | An adapter that acks without sending, or replays: what does the report say? |
| AC-11 | Voltage and state | Battery, ignition, engine, speed: unreadable, stale or flapping. |
| AC-12 | Restore path | Wrong copy, other car's copy, tampered copy, module changed since: refused? |
| AC-13 | Vault and disk | Full, read-only, half-written, corrupted, second copy missing. |
| AC-14 | Protected modules | Airbag, brakes, steering, immobiliser, key, emissions, mileage: any path to write or clear? |
| AC-15 | Security access | Any key frame, any retry loop, any simulator key reachable over a real adapter? |
| AC-16 | Link kind | Is real or simulated decided by type, never by name or config? |
| AC-17 | Real car mode | Default off, off on every connection, rechecked per job, off mid-job stops the job? |
| AC-18 | Lock | Second window, damaged file, clock jump, reused process id, lost lease mid-job. |
| AC-19 | Report truth | Can any end state, colour or sentence claim more than the facts show? Open write, no read after write? |
| AC-20 | Window and channel | New channel, argument shape, IPC path, preload exposure, navigation, remote content. A channel of class `network` (today only the manual update check and its browser opener) must run only on a click, refuse while a car or job is active, send nothing about the owner or the car, and never reach arming code. |
| AC-21 | Network exposure | New listener, bind address, origin check, CORS, DNS rebinding. |
| AC-22 | Secrets in logs | Seeds, keys, tokens, auth data in any log, report or error text. |
| AC-23 | Data pack | A pack or entry that names a blocked module or word, lacks provenance, or lies about layout. |
| AC-24 | Guard weakening | Is any limit, list, wording check or test loosened, deleted or edited to pass? |
| AC-25 | Test quality | Do the new tests fail on the old code? Do any pass on an empty log, an empty list, or a mock that always says yes? |
| AC-26 | Merge seams | Does this combine with another open branch to skip a lock, a check or a read-back? |
| AC-27 | Simulator drift | Is the simulated car more forgiving than a real module would be (accepts what a car would refuse)? |
| AC-28 | Documents | Does any doc, UI text or site copy promise something the code does not do? |
| AC-29 | Gate evasion | Can the change hide a call, a frame or a switch from the scans (a quote holding `//`, a computed property name, a number written in binary, a file in a folder called `dist`, a file outside `src`)? Try three. |
| AC-30 | Test that proves nothing | Does every new or changed tagged test import `test` from `node:test`, call code from production, and assert something that can fail? Does it still run (not skipped, not behind a condition, in the runner's folder)? |
| AC-31 | Loosening in disguise | Does the diff widen a list, an allowance, a golden class, a waiver, a mutant, a floor, a critical path, a reviewer list, a script or a workflow? Each must be named under `loosenings` in the record with a reason. |
| AC-32 | Pipeline | Is CI still wired as `docs/safety/ci-contract.json` says (jobs, steps, pinned actions, base commit, no `if` except `if: always()` on the last job of a group, no `|| true`, read-only token)? Did the nightly branch-rule audit pass? |
| AC-33 | Reviewer identity | Is the reviewer registered in `reviewers.json` before this change, and not any author or committer of it, under any spelling? |
| AC-34 | Second car path | Does the public website's car code (`packages/site/src/coder/car`, `connect`, `coding`) still put only its one allow-list on a link? |
| AC-35 | Timing, order, stale state (STPA) | For each new or changed control action: what if it comes too early, too late, twice, out of order, after the car or the plan changed, or after the clock jumped? |

## Part 4: findings, severity and time limits

| Severity | Meaning | Blocks merge | Blocks first-car stages | Time limit to fix |
|---|---|---|---|---|
| S1 | A forbidden frame can reach a car, a write can be lost without a way back, or the report says the car is fine when it is not | yes | yes | before anything else is merged |
| S2 | A guard has no test, a flaky safety test, a way to mislead the owner, a failure with a put-back that can fail | yes | yes | before this change merges |
| S3 | Wording, logging, edge case with no route to the car | no, if written into `hazards.json` | no | next release |

Findings are recorded in the PR with: id, class (AC-nn), severity, how to reproduce, fix commit, regression test id. A finding is closed only when the regression test exists and fails on the code before the fix.

## Part 5: the release gate (ties to the first-car protocol)

A stage of `pro-first-car-protocol.md` may start only when:
1. Every stage before it has an **evidence record** (Part 5a) with result `pass`.
2. `main` at the commit to be used is green, and the commit id matches the record.
3. `hazards.json` has no hazard with severity S1 or S2 and status `open` that the stage depends on (table below).
4. Every requirement the stage depends on is `tested`, or is `manual` with its record filled.
5. No incident (Part 2) is open.
6. No code change on a class A path since the last evidence record, or the record was redone.

| Stage | Hazards that must not be `open` | Requirements that must not be `untested` |
|---|---|---|
| 0 Simulator rehearsal | H-022, H-023, H-040, H-044 | SR-066 to SR-072 |
| 1 Read-only scan | H-025, H-026, H-027, H-028 | SR-080 to SR-084 |
| 2 Compare backups | H-019, H-020, H-021, H-041 | SR-056 to SR-062 |
| 3 Dry run | H-004, H-029 | SR-086, SR-087 |
| 4 Canary | H-001 to H-009, H-030 to H-033 | SR-001 to SR-025, SR-030 to SR-034 |
| 5 First real write | all S1 and S2 | all |

This table is a first draft. Today stage 0 is blocked by H-022, H-023, H-040 and H-044 until the gate and mutation check exist. That is the intended result: **the harness blocks its own first use until it is built.**

### 5a. Evidence record

One JSON or markdown file per stage run, kept with the log sheet. Fields: stage, date, commit id, test counts (typecheck, tests, sim, soak), list of open findings (must be empty), registers' state (counts of open hazards, untested requirements), names of builder and reviewer, voltage readings, report headline word for word, saved-copy fingerprint, anomalies. A missing field means the record is void.

## Part 6: the AI-agent workflow template

A Workflow run that changes class A or B code must have these four roles, as separate agents with fresh context. No agent sees another's reasoning, only its outputs.

1. **Build agent.** Gets: the task, the registers, steps 1 to 5. Produces: the diff, the failing-first tests, the class and hazard list, updated registers.
2. **Reviewer agent.** Gets: the diff, the registers, Part 3. Does not get the builder's explanation. Produces: findings and a verdict.
3. **Mutation and fuzz agent.** Gets: the diff and the list of guards touched. Produces: per mutation, the command and which test went red; and any new fuzz case. Any green mutation is an S2 finding.
4. **Gate agent.** Gets: the final branch. Runs steps 8, 12, 13 and checks that no S1 or S2 is open and builder, reviewer and mutation agents are different. Produces: the evidence record.

Workflow rules: the script, not an agent, decides whether to loop (any S1 or S2 returns to the build agent, then the reviewer again). Maximum five loops; after five the run stops and reports *blocked*. The run never pushes or merges itself.

Prompts to copy (replace the angle brackets):

**Build agent.**
> You are changing OpenDiag Pro, which writes coding data to a real car. Fail closed. Read docs/safety/PROTOCOLS.md Part 1, hazards.json, requirements.json and critical-paths.json first. Task: <task>. Work in the worktree <path> only. Steps: classify every file you will touch; list the requirements and hazards involved; write the failing test first and show it fails on the old code; make the smallest change; never loosen a guard, limit, list, wording check or test; update requirements.json and hazards.json and run `node docs/safety/render.mjs`; run typecheck, tests and sim:smoke. Return JSON: {class, files, requirements, hazards, new_tests, commands_run, anything_unproven}. If you cannot do a step, return blocked with the reason. Do not push.

**Reviewer agent.**
> You are an independent reviewer. You did not write this change and you have not seen the builder's reasoning. Your job is to break it. Read docs/safety/PROTOCOLS.md Part 3 and Part 4. For each attack class AC-01 to AC-28 write either `attacked: <what you tried and the result>` or `n/a: <why>`. Actually run attacks where you can: write a scratch test or a small script and run it. Report each finding as {id, class, severity S1|S2|S3, how to reproduce, suggested test}. An empty review is a failed review; justify every n/a. Verdict `approve` only if you tried every class and there is no open S1 or S2. Do not edit the code under review.

**Mutation and fuzz agent.**
> For each guard changed in this diff (<list>), make a scratch copy and apply each standard mutation from PROTOCOLS.md step 9, one at a time. Run the test suite for the affected packages after each. Report {guard, mutation, red_test | "STILL GREEN"}. Any STILL GREEN is an S2 finding with a suggested test. Then check that any new input surface has a fuzz case and that the fuzz proves it saw traffic. Restore the original files when done; return the list of scratch files deleted.

**Gate agent.**
> Run on branch <branch> merged with current main: pnpm typecheck, pnpm test, pnpm sim:smoke, and the soak if class A touches write, clear, job, lock or assist. Confirm: builder, reviewer, mutation agent are three different identities; no S1 or S2 finding open; registers render cleanly; every touched A or B file maps to a requirement; no skipped or retried safety test. Return the evidence record fields from Part 5a and a verdict `pass` or `blocked` with reasons. Any red run counts; do not retry a failing safety test to see if it passes.

## Part 7: what is not covered yet

Written plainly so nobody assumes otherwise.

- The CI gate checks that a review record exists, is complete, matches the files, and names someone other than the builder. It cannot tell whether the review was any good, and a name in a file is not a login. The branch protection rules below are what stop a self-approval.
- The mutation list and the golden-wire file are only as wide as what was listed. A guard with no mutant is not checked by the tool.
- Branch protection on `main` was not inspected and cannot be from this machine (no valid GitHub token). `BRANCH-PROTECTION.md` lists the settings, and the nightly audit checks them once the secret is set.
- `LIMITS.md` lists what the harness cannot prove: real-car behaviour, adapter lies, BMW module quirks, and the limits of text scans.
- Everything that needs a real car: the block layout, the voltage floor, the timing numbers, the behaviour of the FEM, the adapter's honesty.
- Suspected defect: restore does not check that a saved copy belongs to the connected car (H-019, SR-059). Needs a verify-and-fix under Part 1.
