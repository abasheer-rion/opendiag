# Instructions for agents working in this repo

Plain words first. Read [docs/REPO-MAP.md](docs/REPO-MAP.md) before you change anything: it says where things are and which files need a safety review.

## Titles say what changed for a person

- The title of every pull request, and the first line of every commit, is one plain sentence that starts with a verb: "Show warning-lamp codes as failing, not stored".
- No file names, ids (H-019, SR-070, M-123), branch names, backticks, `Pro:` or `CI:` labels, or jargon (refactor, IPC, wasm, hash chain, mutant). 12 to 72 characters, no full stop.
- Try it: `pnpm check:pr-title "your title"`. CI runs the same check as `pr-title`. Never add the `title-exempt` label yourself: only the owner does.
- Technical depth goes in the pull request description (use the template: the "Technical details" part) and in later comments. Not in the title.
- Rules and reasons: [docs/ops/review-process.md](docs/ops/review-process.md).

## Safety

- Run `pnpm safety` before you push. A class A or B change needs a review record written by someone else ([docs/safety/PROTOCOLS.md](docs/safety/PROTOCOLS.md)). Never write your own.
- Never move, rename or delete a file under a critical path without the plan in [docs/design/repo-restructure-plan.md](docs/design/repo-restructure-plan.md): review records are tied to file paths.
- Never loosen a check or skip a test to get green.
