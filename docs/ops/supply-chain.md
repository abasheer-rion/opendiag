# Supply chain policy

Applies to everything built from this repository, including OpenDiag Pro.

## Dependencies

- Runtime and dev dependencies are few on purpose. A new one needs a reason in the pull request and a look at what it pulls in.
- Versions are exact or caret ranges in `package.json`; `pnpm-lock.yaml` fixes the real version and a sha512 hash for every package. `pnpm install --frozen-lockfile` is what CI runs, so a changed lockfile is a visible diff.
- No dependency from a git address, a tarball address or a file path. No install-time scripts in our own packages. A test checks all of this (`packages/core/test/link-security-scan.test.ts`).
- Upgrades are reviewed by reading the changelog and the diff of the lockfile. A lockfile change with no `package.json` change is suspicious and gets a second look.

## Audit

`pnpm audit` asks the registry for known problems. It needs the network, so it is a manual step before a release, not part of the app and not part of CI. Run it, read each finding, and write down in the release notes what was fixed, what was judged not reachable, and why. On the build for this branch the registry was not reachable from the build machine, so the audit was a lockfile review instead: 192 packages, every one with a sha512 hash, none from git or a tarball, links only to our own workspace packages.

## CI

- Every GitHub Action is pinned to a full commit hash (a test fails on a moving tag). Tags are kept in a comment.
- The workflow token is read-only. No `pull_request_target`.
- Changes to workflows, scripts, `package.json` and the lockfile are critical-path changes and need an independent review record (`docs/ops/review-process.md`).

## Release channel

- The download page lists a SHA-256 checksum for each file. Owners compare it before opening.
- The app is ad-hoc signed and not notarized until the owner does the signing step (`docs/ops/pro-release.md`). Its archive is checked at start by an Electron integrity fuse.
- The update check is manual and reads a signed manifest. A bad or missing signature is ignored.
- The Electron version is a security dependency. Keep it current and rebuild.
