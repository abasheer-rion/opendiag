# OpenDiag docs index

Start with [REPO-MAP.md](REPO-MAP.md) if you want to know where things are. This page lists every document by purpose, in plain words, with a status:

- **current**: describes what is true today, or the rule we follow now.
- **historical**: was right when written (mostly the 12-week plan of Nov 2026). Read it for background, not as instructions.
- **superseded**: replaced in whole or in part. The note says by what.

Status was checked by reading each file on 2026-12-25. A date in a file name or heading is the day it was written.

Clean-room rule for every doc here: public sources only, original wording, no OEM data files, no leaked software, no links to pirated or unlicensed copies. Claims marked "(unverified)" are not backed by a source we could fetch.

## Start here

| Doc | What it is | Status |
|---|---|---|
| [REPO-MAP.md](REPO-MAP.md) | Where everything is, where to start, what not to touch | current |
| [usage.md](usage.md) | How to run the app and the command line | current |
| [tested.md](tested.md) | What was really tested (nothing on a real car yet) | current |
| [sim-report.md](sim-report.md) | The latest production rehearsal report (made-up data) | current |
| [../CONTRIBUTING.md](../CONTRIBUTING.md) | How to help, and how to title a pull request | current |
| [../SAFETY.md](../SAFETY.md) | What OpenDiag never does | current |

## Safety (the rules that guard the car)

| Doc | What it is | Status |
|---|---|---|
| [safety/README.md](safety/README.md) | Guide to this folder | current |
| [safety/PROTOCOLS.md](safety/PROTOCOLS.md) | The steps for any safety change, and who reviews | current |
| [safety/HAZARDS.md](safety/HAZARDS.md) | The hazard log (generated from `hazards.json`) | current |
| [safety/REQUIREMENTS.md](safety/REQUIREMENTS.md) | The safety requirements and the tests that prove them (generated) | current |
| [safety/LIMITS.md](safety/LIMITS.md) | What the checks cannot prove | current |
| [safety/RED-TEAM.md](safety/RED-TEAM.md) | Attacks tried on the harness itself | current |
| [safety/BRANCH-PROTECTION.md](safety/BRANCH-PROTECTION.md) | GitHub settings that make the gate mandatory (not yet verified) | current |
| [design/read-and-write-rules.md](design/read-and-write-rules.md) | What is enforced when reading from or writing to a car | current |
| [design/failsafe-coding-spec.md](design/failsafe-coding-spec.md) | The write pipeline: backup, diff, consent, journal, verify, rollback | current |
| [design/pro-safe-mode.md](design/pro-safe-mode.md) | How Pro avoids damaging the car | current |
| [design/pro-checks.md](design/pro-checks.md) | Checks before, during and after a job | current |
| [design/pro-first-car-protocol.md](design/pro-first-car-protocol.md) | The first real-car protocol (not yet run) | current |

## Operations (build, check, release, run)

| Doc | What it is | Status |
|---|---|---|
| [ops/README.md](ops/README.md) | Guide to this folder | current |
| [ops/review-process.md](ops/review-process.md) | Review tiers, and how merged work is titled | current |
| [ops/ci-speed.md](ops/ci-speed.md) | How CI is split into parallel jobs, and the risks | current |
| [ops/pro-release.md](ops/pro-release.md) | Owner steps to release the Mac app | current |
| [ops/website.md](ops/website.md) | Build and deploy the website | current |
| [ops/staging-runbook.md](ops/staging-runbook.md) | A plan for a staging copy (nothing created) | current |
| [ops/dns-before-opendiag.txt](ops/dns-before-opendiag.txt) | DNS records saved before the OpenDiag name was added | historical |

## Design (what we build and how it works)

| Doc | What it is | Status |
|---|---|---|
| [design/README.md](design/README.md) | Guide to this folder | current |
| [design/features.md](design/features.md) | What a diagnostic and coding tool can have, checked against the code on 2026-12-13 | current |
| [design/pro-coder-architecture.md](design/pro-coder-architecture.md) | OpenDiag Pro as a separate download | current |
| [design/pro-coder-features.md](design/pro-coder-features.md) | The Pro feature list, mostly a plan | current |
| [design/pro-expert-mode.md](design/pro-expert-mode.md) | Pro Expert mode | current |
| [design/pro-journey-v2.md](design/pro-journey-v2.md) | From "the light is on" to "proven fixed" | current |
| [design/pro-history-and-backup.md](design/pro-history-and-backup.md) | Car history and the encrypted backup file | current |
| [design/car-report.md](design/car-report.md) | The printable car report from a finished scan, in Pro and the web app | current |
| [design/car-history-and-logging.md](design/car-history-and-logging.md) | History, coding markers and sensor logging | current |
| [design/pro-packaging-and-updates.md](design/pro-packaging-and-updates.md) | Pro as a Mac app: packaging and the manual update check | current |
| [design/production-simulation.md](design/production-simulation.md) | The production rehearsal design | current |
| [design/stack-auth-data.md](design/stack-auth-data.md) | Audit of stack, sign-in, saved data and privacy | current |
| [design/pack-authoring.md](design/pack-authoring.md) | How to write a coding pack | current |
| [design/data-schema.md](design/data-schema.md) | Data pack format, provenance and licence fields | current |
| [design/fault-handling.md](design/fault-handling.md) | Reading, explaining and clearing fault codes | current |
| [design/rust-core.md](design/rust-core.md) | Plan to move the safety core to Rust (owner said yes on 2026-12-25; no Rust code yet) | current |
| [design/rust-core-open-questions.md](design/rust-core-open-questions.md) | Decisions the owner must make for the Rust move | current |
| [design/repo-restructure-plan.md](design/repo-restructure-plan.md) | Proposed new folder layout and a move plan (nothing moved) | current |
| [design/ui/ui-spec.md](design/ui/ui-spec.md) | Screens, flows, wording, tokens (Nov 2026 proposal; the look has since become plain and dark) | historical |
| [design/ui/ui-library-decision.md](design/ui/ui-library-decision.md) | UI stack decision with scoring | historical |
| [design/ui/mock/index.html](design/ui/mock/index.html) | Clickable mock, sample data only | historical |
| [design/architecture.md](design/architecture.md) | Layers and security model. Its Rust and Tauri choice (section 4) was superseded by `plan/architecture-12wk.md`, and the Rust core is now planned again in `rust-core.md` | superseded |
| [design/roadmap.md](design/roadmap.md) | Phases 0 to 6 with acceptance tests | historical |
| [design/product-matrix.md](design/product-matrix.md) | Feature comparison with paywalled tools | historical |

## Plan (the 12-week plan of Nov 2026 and later direction)

The owner decisions in [plan/decisions.md](plan/decisions.md) override the rest. Precedence rules are in [plan/README.md](plan/README.md).

| Doc | What it is | Status |
|---|---|---|
| [plan/README.md](plan/README.md) | Guide and precedence between the plan docs | current |
| [plan/decisions.md](plan/decisions.md) | Owner decisions of 2026-11-20 | current |
| [plan/platform-decision.md](plan/platform-decision.md) | Mac app first, in plain words | current |
| [plan/platforms-roadmap.md](plan/platforms-roadmap.md) | Mac, then Windows, then phone | current |
| [plan/mac-app.md](plan/mac-app.md) | What the Mac app does and does not do | current |
| [plan/agent.md](plan/agent.md) | Read-only agent tools; no model connected | current |
| [plan/architecture-v2.md](plan/architecture-v2.md) | The chosen architecture for the 12 weeks | current |
| [plan/dtc-coverage-strategy.md](plan/dtc-coverage-strategy.md) | How far fault-code coverage can go, from which sources | current |
| [plan/dtc-source-catalogue.md](plan/dtc-source-catalogue.md) | Legitimate public sources of fault-code facts | current |
| [plan/data-strategy.md](plan/data-strategy.md) | Where data legitimately comes from | current |
| [plan/oss-leverage.md](plan/oss-leverage.md) | What we adopt, wrap, port or only read | current |
| [plan/architecture-12wk.md](plan/architecture-12wk.md) | First 12-week architecture; partly replaced by `architecture-v2.md` section 14 | superseded |
| [plan/proposals/](plan/proposals/) | The three competing architecture proposals (desktop, mobile, web); one was chosen in `architecture-v2.md` | superseded |
| [plan/project-plan.md](plan/project-plan.md) | The 12-week schedule, risks and budget | historical |
| [plan/features.md](plan/features.md) | Ranked feature plan by release | historical |
| [plan/direction.md](plan/direction.md) | Product direction for the 12 weeks | historical |
| [plan/kpis.md](plan/kpis.md) | Goals and weekly scoreboard | historical |
| [plan/resources.md](plan/resources.md) | Hardware, services and hours for 3 months | historical |
| [plan/research-sprint.md](plan/research-sprint.md) | The first 3 days, research only | historical |
| [plan/next-steps.md](plan/next-steps.md) | What was known and open on 2026-11-21 | historical |

## Research (what exists)

All research is a snapshot of public sources. None of it is a rule.

| Doc | What it is | Status |
|---|---|---|
| [research/README.md](research/README.md) | Guide to this folder | current |
| [research/protocols.md](research/protocols.md) | OBD-II, UDS, ISO-TP, KWP2000, DoIP and HSFZ | current |
| [research/hardware-adapters.md](research/hardware-adapters.md) | Adapters, and which are safe for writes | current |
| [research/open-source-landscape-and-legal.md](research/open-source-landscape-and-legal.md) | Open-source tools, licences, law, refusal list | current |
| [research/examples.md](research/examples.md) | Tools to beat, and which licences allow reuse | current |
| [research/coding-security-failsafe.md](research/coding-security-failsafe.md) | How coding writes fail, capability tiers T0 to T4 | current |
| [research/flashing-and-reprogramming.md](research/flashing-and-reprogramming.md) | What flashing means, and what OpenDiag does | current |
| [research/srs-fault-investigation.md](research/srs-fault-investigation.md) | SRS fault investigation on a 2017 F30 | current |
| [research/history-backup-domain-review.md](research/history-backup-domain-review.md) | Domain review of car history and backup | current |
| [research/ista-usage-process.md](research/ista-usage-process.md), [ista-fault-to-fix-path.md](research/ista-fault-to-fix-path.md), [ista-competitive-gaps.md](research/ista-competitive-gaps.md) | How professionals use ISTA, and the gaps | current |
| [research/expert-bare-level.md](research/expert-bare-level.md), [expert-connections.md](research/expert-connections.md), [expert-navigation.md](research/expert-navigation.md) | Research behind Pro Expert mode | current |
| [research/scan-open-source.md](research/scan-open-source.md) | What open-source scanners do that we can learn from | current |
| [research/bmw-ista-architecture.md](research/bmw-ista-architecture.md) | How the BMW toolchain is organised | historical |
| [research/mercedes-xentry-das.md](research/mercedes-xentry-das.md) | Mercedes DAS and XENTRY | historical |
| [research/toyota-lexus-techstream.md](research/toyota-lexus-techstream.md) | Toyota and Lexus Techstream | historical |
| [research/bimmerlink-bimmercode-analysis.md](research/bimmerlink-bimmercode-analysis.md) | Consumer coding apps and their pricing | historical |
| [research/deep/](research/deep/) | 24 deep notes (Nov 2026), index in `deep/EVIDENCE.md` | historical |
| [research/deep2/](research/deep2/) | 20 second-pass notes: fault code sources, competitors, UI | historical |
| [research/sprint/](research/sprint/) | Research sprint notes; start with `sprint/README.md` | historical |

## Guides

| Doc | What it is | Status |
|---|---|---|
| [guides/README.md](guides/README.md) | Guide to this folder | current |
| [guides/writing-a-blog-post.md](guides/writing-a-blog-post.md) | How to add a blog post | current |

## Terminology note

Two tier systems exist. T0 to T4 are capability tiers (architecture, coding-security doc). GREEN, AMBER, RED and BLOCKED are per-option risk tiers (failsafe spec); the mapping is in failsafe-coding-spec.md section 4. Adapter "Tier 1 to 3" is a separate hardware-quality scale.

## Review log (this pass)

- Removed links to likely unlicensed copies: a third-party-hosted BMW training PDF, four Scribd/SlideShare uploads, a hosted per-ECU SGBD page (derived from BMW data), forum threads about unlicensed Mercedes engineering tools, and clone-cable/reseller pages.
- Claims that relied on the removed BMW training PDF are marked unverified (programming flow, ICOM roles, 13 V charger rule).
- Aligned the minimum battery voltage (12.5 V) between the failsafe spec and the adapter research.
- Added the tier-name mapping; softened the HSFZ "no routing activation" claim to match the BMW doc.

## Known gaps (from the Nov 2026 review)

- No re-sourcing yet for the BMW programming flow and the 13 V rule; needs a public BMW or standards document. (Deep pass 2026-11-20: BMW bulletins say only "use an approved charger"; trade and tuner sources give 13.2 to 13.8 V setpoints. Still no BMW voltage figure.)
- HSFZ header length semantics and routing-activation behaviour need a real-car capture. (Deep pass: framing confirmed by four sources; discovery bytes, ack handling and keepalive still unknown. Index of all deep evidence: `research/deep/EVIDENCE.md`.)
- Not covered: VIN decoding, CAN FD, TPMS and DPF-regeneration service functions, actuator tests (UDS 0x2F) design, localisation, accessibility beyond one mention.
- Odometer, speed-limiter and ADAS calibration law is not researched (marked unverified in the failsafe spec).
- Mercedes SecOC/authentication on newer cars and BMW G-series coding authentication are open questions.
- Toyota 2022+ (GTS+, DoIP, ECU security) behaviour rests on vendor claims only.
- Adapter certification needs bench tests; nothing has been run on real hardware.
- Legal review (DMCA 1201, EPA, trademark and name search) is still a launch blocker; the legal doc is research, not legal advice.
- Free-tier limits (Workers, Supabase, Actions) were fetched in Nov 2026 and must be rechecked.
- Remaining forum and enthusiast sources (bimmerpost, priuschat, bmw-syndikat) are secondhand and should be corroborated by captures.
