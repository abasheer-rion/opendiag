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

## Link security red team (branch `link-security`)

Task: get a wrong answer, a wrong adapter, a wrong address or a foreign call past the link. Each scenario is replayed by a test, and by a mutant that removes the control. None of this has met a real adapter or car.

| Scenario | Control | Replayed by | Mutant |
|---|---|---|---|
| Spoofed responder: a frame from a module we never asked | Unknown source is flagged and never given to a request | `link-anomaly.test.ts` (never asked) | M-133 |
| Spoofed tester: a frame that says it is from this Mac | Flagged | `link-anomaly.test.ts` (claims to come from this computer) | M-136 |
| Two different answers to one question, in one packet or one after the other | Link closed, request fails, never retried | `link-anomaly.test.ts` (two different answers; a different second answer) | M-134 |
| Impossible value (car number of control bytes, empty or oversized answer, negative answer with no code) | Refused, never retried | `link-trust.test.ts`, `link-anomaly.test.ts` | M-132, M-135 |
| Adapter swap: another adapter or car on a known address | Refused until the owner says yes; nothing sent to a module | `pro-link-security.test.ts` (different car or adapter) | M-130, M-140 |
| Adapter and car name different cars | Refused | `pro-link-security.test.ts`, `link-trust.test.ts` | M-131 |
| Car changes mid-session | Re-read before each write job; link closed | `pro-link-security.test.ts` (mid-session) | M-139, M-142 |
| DNS rebinding: a name that answers local, then public, or mixes both | Names refused in the app; a resolver, if ever used, runs once and every answer must pass | `link-trust.test.ts` (pinning) | M-128 |
| Connect to a public address, loopback, a wrong port, IPv4-mapped or unique-local IPv6 | Refused before any socket opens | `link-anomaly.test.ts`, `link-trust.test.ts`, `pro-link-security.test.ts` | M-127, M-137, M-141 |
| Two networks reach the adapter (a VPN, a second adapter) | Refused unless the owner names one; bound to the one chosen | `link-trust.test.ts`, `pro-link-security.test.ts` | M-129 |
| Malicious page talking to a local port | The app opens no listening port; the preview helper checks Host and Origin | `link-security-scan.test.ts`, `pro-electron-hardening.test.ts` | none (source scan) |
| IPC from a foreign frame, sub-frame or other scheme and host | Sender check | `pro-electron-hardening.test.ts` | M-143 |
| Odd argument shapes on every channel, prototype tricks | Each channel parses its own shape | `pro-electron-hardening.test.ts` | none (existing parse tests) |
| Path traversal through the page address, or a symbolic link as the backup file | Resolved inside the app folder only; symbolic links refused | `pro-electron-hardening.test.ts`, `pro-link-security.test.ts` | M-144, M-145 |
| Link warning while a write job is armed | Disarm, Real car mode off, notice red, guard refuses the next step | `pro-link-security.test.ts` (a warning from the link) | M-138, M-137 |
| A stranger answering as an empty address after a scan (timed out, so "late answer") | Late answers are believed for a limited time, and an address that was asked but never answered is a stranger | `link-anomaly.test.ts` (red team), `pro-link-redteam.test.ts` (unexpected-source) | M-146, M-147 |
| A hostile gateway on a real link and session: wrong source, tester spoof, two answers (same packet, later), duplicate, impossible negative, blank car number, ack flood | Writing off for the connection, Real car mode off, no write frame after | `pro-link-redteam.test.ts` | M-133 to M-136, M-146 |
| A blank car number (all zeros) offered as the car's | Refused, never pinned | `pro-link-security.test.ts` (red team) | M-148 |
| The who-are-you question goes out on every network | Bound to the one network the adapter is on | `pro-link-security.test.ts` (red team) | M-150 |
| An older or different package manager runs dependency install scripts | pnpm pinned to 10.x, native add-ons off by name | `link-security-scan.test.ts` (red team) | M-149 |
| Poisoned lockfile, moving action tag, install script, git dependency | Scan test on the lockfile, workflows and manifests | `link-security-scan.test.ts` | none (source scan) |

Still escapes (see `docs/design/pro-link-security.md`): a device that forwards every frame unchanged, a first connection to a rogue adapter that relays honestly, a module that lies plausibly, a missing timing rule (no car timings measured).
