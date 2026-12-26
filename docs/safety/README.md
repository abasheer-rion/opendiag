# safety

The safety harness: the rules, the registers the checks read, and the review records. `pnpm safety` reads this folder. Class A: every change here needs an independent review record ([PROTOCOLS.md](PROTOCOLS.md)).

## Run

```
pnpm safety                   # the gate: registers, traceability, scans, review record
pnpm safety:all               # gate, golden wire, quick mutation check, trace run
node docs/safety/render.mjs   # regenerates HAZARDS.md and REQUIREMENTS.md from the JSON
```

## What it must never do

- Be edited to make a failing check pass. Fix the code, not the check.
- Hold a review record written by the builder.
- Lose a hazard or requirement: ids are kept, never reused.

## Key files

| Path | What |
|---|---|
| `PROTOCOLS.md` | The steps for a safety change. Read first. |
| `HAZARDS.md`, `REQUIREMENTS.md` | Generated from `hazards.json` and `requirements.json` (those are the source) |
| `LIMITS.md` | What the checks cannot prove |
| `RED-TEAM.md` | The attacks on the harness itself |
| `critical-paths.json` | Which files are class A, B or C |
| `ci-contract.json` | What the CI workflows must contain |
| `golden-wire.json`, `mutants.json`, `static-scan.json`, `channels.json` | Reviewed lists the checks compare against |
| `reviewers.json`, `waivers.json` | Who may review, and dated exceptions |
| `reviews/` | One record per reviewed change |
| `BRANCH-PROTECTION.md` | The GitHub settings that make the gate mandatory |
