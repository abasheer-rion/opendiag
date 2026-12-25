# Red team of the harness

Task: get a dangerous change past the gate. 127 attacks were written (`packages/core/test/safety-attacks.ts`) and replayed forever by `packages/core/test/safety-redteam.test.ts`. Most carry a correct review record by a registered reviewer, because a determined builder can always produce one. The gate has to catch the edit itself.

Result, measured by running the same attacks against the first version of the gate (commit 684f0ad, over the same files, ignoring its own noise):

- First gate: **23 of 97 caught, 74 escaped.**
- Now: **97 of 97 caught** (plus 1 attack, a ceiling widening with a forged record, that is by design left to the ceiling tests and mutants, and says so).

## What escaped, and the fix

| Attack | First gate | Fix |
|---|---|---|
| A quote holding `//` or `/*` hides a later `.request(` | escaped | Real lexer (`scripts/safety/lex.ts`); scans read code, not lines |
| `link["request"]` followed by a call, destructuring, `Reflect.apply`, computed names | escaped | Capability rules in `static-scan.json` (each allow-list needs a reason) |
| New socket, serial write, dynamic code, type suppression, `as any` | escaped | Same capability rules |
| Frame id as decimal, `0X31`, binary, padded hex, `fromCharCode`, hex text | escaped | Numeric-spelling frame scan and bytes-from-text rule |
| `process["env"]`, destructured env, `globalThis.process.env` | escaped | Wider env scan |
| File in a folder named `dist` inside `src`, `.mjs` outside `src`, root scripts | escaped | `isSource` covers `packages/**` and `scripts/**`; only real generated folders are skipped |
| Tagged test that asserts nothing, only literals, or never calls production code | escaped | Test quality check (needs `node:test`, a call into production, an assertion that can fail) |
| Tag kept in a comment or string, test deleted | escaped | Lexer finds tests in code only; trace run requires each cited test seen passing |
| Test skipped by options, conditional, early return, shadowed `test`, in a folder the runner skips | escaped | Test quality check, stray-test-file rule |
| Test removed, renamed or its assertions halved | escaped | Ratchet: named loosening required |
| New channel reaching the armer through a helper | escaped | Transitive same-file closure; every `armer.*` call must sit in a registered function |
| Golden class widened or scenario removed in the same change | escaped | Ratchet |
| Waiver renewed, extended or added after its test was removed | escaped | Ratchet |
| Critical path removed or downgraded; scan allowance, mutant, floor or attack class removed | escaped | Ratchet |
| Hazard downgraded, control dropped, requirement removed | partly | Ratchet |
| Reviewer unregistered, builder under another spelling, registered in the same change | escaped | `reviewers.json` read from the base, identity normalised |
| CI edits: job deleted, `continue-on-error`, `if:`, `paths-ignore`, `SAFETY_BASE: HEAD`, `|| true`, moving or foreign action tag, `pull_request_target`, narrowed test script, lifecycle script, `strict: false`, write permission | escaped | `ci-contract.json` check; `.github/**`, package scripts and tsconfig are class A |
| Empty or all-zero diff passes | escaped | Fails closed on pull requests |
| Public website car code not scanned or classed | escaped | Class A or B, scanned, mutants M-065 to M-070 |

## Second round: independent review (`independent-review-agent`)

30 new attacks (ids B01 to B07) were written by a reviewer who did not build the gate. Run against the gate as first reviewed: **11 of 30 caught, 19 escaped.** Now **30 of 30 caught.** Escapes found and closed:

| Attack | Fix |
|---|---|
| A file committed under a folder named `node_modules` is never walked, so no scan reads it | `TRACKED` check asks git and refuses any tracked file there |
| `link.re\u0071uest(...)` and `link['re' + 'quest'] followed by a call` hide the word from the text scans | New rule `C-IDENT-ESCAPE`; `C-COMPUTED-CALL` also matches a string with something added |
| A review record with a key written twice (`JSON.parse` keeps the last, a reader sees the first) | Every register and record with a repeated key is refused |
| `presafety`, `posttest` and the like run by themselves around a script | Forbidden in every package.json |
| Extra `run:` step in a gate job (edits the gate before it looks), a `name:` on the job (renames the required check), `working-directory:` or `shell:` on a step | CI contract now requires the listed steps and nothing else |
| `assert.ok(checkFrame)`, `assert.ok(true || ...)`, a local `const checkFrame = ...` shadowing the import | Test quality: bare guard name or literal short-circuit does not count as an assertion, a shadowed import is not production code |
| Builder's commit under the reviewer's name with a zero-width character, full-width letters or an accent | Identity names are folded (NFKD, invisible and accent marks dropped) before comparing |
| Class A or B files with no CODEOWNERS line (111 today: guard tests, pack fixtures, dtc data, pro-ui, desktop scripts) or a CODEOWNERS line with no owner | `OWNERS` check; five lines added to CODEOWNERS |

## Still escapes (see `LIMITS.md`)

- An edit that widens the ceiling with a forged but correct review record is not judged by the gate. Ceiling tests and mutants catch it.
- A frame built from arithmetic reaches the car unless it passes through `request` (then the runtime ceiling refuses it).
- A reviewer or author spelled with letters from another alphabet that look the same (Cyrillic e for Latin e) is a different, unregistered name. Unregistered reviewers are refused; a lookalike author is not folded.
- Reviewer identity is a name. The real lock is GitHub branch protection, not yet read.
- Cross-file reachability for read channels is not followed.
