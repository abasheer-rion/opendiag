# ops

How things are built, checked, released and run. Owner steps are marked as such. Nothing here has been done unless the page says so.

## Run its tests

None. CI changes are tested by `packages/core/test/ci-speed.test.ts` and `pr-title.test.ts`.

## What it must never do

- Hold a secret value. Refer to keys by name only. Storage rules are in the dev box rules.
- Describe a change to DNS, tunnels or domains without recording the setting before it ([dns-before-opendiag.txt](../archive/ops/dns-before-opendiag.txt) is such a record).

## Key files

| Path | What |
|---|---|
| `review-process.md` | Who reviews what, and how merged work is titled |
| `ci-speed.md` | How CI is split and what it risks |
| `pro-release.md` | Owner steps to release the Mac app |
| `website.md` | Build and deploy the site |
| `staging-runbook.md` | A plan for a staging copy. Nothing created yet. |
| `dns-before-opendiag.txt` | DNS records before the OpenDiag subdomain was added |
