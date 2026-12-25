# Branch protection on main

The gate runs in CI, so a person who can push to main or merge without the checks can switch it off. These GitHub settings are the real lock. The nightly job `protection` runs `pnpm safety:protection`, reads them through the API and fails if any is missing.

Required on `main` (classic rule or ruleset):

- Require a pull request, at least 1 approval.
- Require review from code owners (`.github/CODEOWNERS` lists every safety path).
- Dismiss stale approvals when new commits are pushed. Require approval of the most recent push.
- Require the status checks `safety` and `test`, and require branches to be up to date.
- Include administrators (no bypass).
- Block force pushes and deletions.

Secret to add: `BRANCH_AUDIT_TOKEN`, a read-only token that can read repository administration settings. It is used only by the nightly audit. Add it as a repository secret, record it in `~/.claude/CREDENTIALS.md`, never in a file.

Status: **not verified.** The token available when this was written was invalid, so no setting has been read. Until the audit has passed once, treat every setting above as not in place.
