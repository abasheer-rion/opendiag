# Contributing

## Clean-room rule (hard requirement)

Do not submit anything derived from proprietary tools or their data: no ISTA/E-Sys/XENTRY/Techstream files, no leaked SGBD/PRG/CAFD/ODX, no decompiled code, no keygens. Contributions must come from public standards, public documentation, your own captures from your own vehicle, or open-source projects with compatible licenses.

Every data-pack entry needs a `source` and `license` field.

## Workflow

1. Open an issue before large changes.
2. Fork, branch, keep PRs small.
3. CI must pass. Anything that writes to a vehicle must have simulator tests.
4. Anything touching the write pipeline needs two reviews.

## Titles and commit messages: plain words

The title of a pull request, and the first line of every commit, says what changed for a person, in ordinary words, as one sentence that starts with a verb: "Show warning-lamp codes as failing, not stored". No file names, ids (H-019, SR-070), branch names, backticks or jargon. 12 to 72 characters, no full stop at the end.

Technical depth goes below the first line of a commit, in the pull request description (use the template) and in later comments. A bad title fails the `pr-title` check. Try yours first: `pnpm check:pr-title "Your title"`. The owner can exempt a pull request with the label `title-exempt`. The rules and reasons are in [docs/ops/review-process.md](docs/ops/review-process.md). Nothing is forced on your machine: there is no git hook, the helper is only there to try a title.

Where things are: [docs/REPO-MAP.md](docs/REPO-MAP.md).

## Reporting vehicle results

Say the car (model, year, chassis), the adapter, and the exact steps. Never post VINs.

## License

By contributing you agree your work is licensed under Apache-2.0.
