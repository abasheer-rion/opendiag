# Rust safety tools: what they found

Follow-on to `rust-spike-report.md`. Owner approval for the downloads: chat, 2026-12-26. How they are installed: `docs/ops/rust-tools.md`. Branch `rust-safety-tools`. All numbers are from this Mac (11 cores, load average 10 to 20 from other jobs, so times are slow and noisy). No real car has run any of this.

## In one table

| Tool | Result | Bound or limit |
|---|---|---|
| cargo-mutants 27.1.0 | 128 mutants of the ceiling: 120 caught, 8 did not compile, **0 survived**, 0 timed out. 8 min wall. | Only what it generates: function replacements and operator flips. It cannot turn one `refuse(..)` inside a function into an accept. |
| Refusal-to-accept mutants (our script) | All 37 `refuse(..)` calls turned into accept one at a time: **37 killed**, 0 survived. About 2 min. | The tests that kill them are the workspace tests (property, exhaustive, oracle, committed seed frames). |
| cargo-fuzz 0.13.2, two targets | 550,092,984 runs (invariants) and 538,744,922 runs (oracle agreement), 661 s each, address sanitizer on. **0 crashes.** | Frame bytes, mode (12 fixed situations), clock and target vary. The grants in those 12 situations are fixed. |
| Kani 0.69.0 (model checker) | **8 of 8 proof harnesses verified**, 0 failed, 0 timed out. 2 min 18 s together; the slowest, the write proof, 16 to 22 s. Runs on Apple silicon. | Frames up to 6 bytes, any grant of the bounded shape below. Longer frames are not proved. |
| cargo-deny 0.22.3 | Licences, bans, sources, advisories: **ok**, no ignores. | Both manifests (workspace, fuzz crate). One licence exception, written down. |
| cargo-audit 0.23.0 | 1691 advisories checked against 38 crates (workspace) and 13 (fuzz): **nothing found**, no ignores. | Database commit `bc59f0e1`, 2026-12-24. |
| CI job `rust` | Added to the required `test` check. Local run of its stages: fmt 0.7 s, clippy 1.7 s, tests 6 s, differential 21 s, deny 2.4 s, audit 0.7 s (warm caches). Not run on GitHub. | See "What CI covers". |

No survivor and no proof failure means the existing tests were already enough for these tools: no new test was needed to kill a mutant. Two new tests were added for other reasons (below). Nothing was documented as an equivalent mutant because none survived.

## Mutation testing

- cargo-mutants, `--package opendiag-ceiling --test-workspace=true`: tests run across the whole workspace, so a mutant in the ceiling is judged by all of them. 125 mutants with `fmt`/Display excluded (117 caught, 8 unviable), then 128 with nothing excluded (120 caught, 8 unviable). The 8 unviable: whole-function replacements such as `decide -> Decision with Default::default()`, which do not compile because `Decision` has no default. Not equivalent mutants, just not buildable.
- The class that matters most, "a refusal turned into an accept", is not something cargo-mutants makes inside a function. `tools/mutate-accept.py` does it by text in scratch copies: each of the 37 `refuse(..)` sites in `core/src/lib.rs` becomes `Decision::Accept`, then `cargo test --workspace` runs. All 37 fail the tests. Target met: every accept-instead-of-refuse mutant is killed.
- It is a text tool, so it finds `refuse(` calls by name. A refusal built another way would be missed. The older `tools/mutate.py` from the spike review (every operator, release builds, recorded frames) is still there.

## Fuzzing

- Target 1 (`decide_invariants`): never panics, is pure, and any accepted frame must be one of the allowed shapes: no forbidden service, no programming session, a key only for a simulator grant, a write only inside the grant (module, time, listed block, exact length, mask), a clear only of all codes for a listed module, and in read-only mode only the short list.
- Target 2 (`decide_vs_oracle`): `decide` and a table-driven second statement of the rules (`packages/core-rs/oracle`, test code only, never a dependency of the core) must agree on accept or refuse and on the reason.
- Seed: 855 files, 5,585 bytes, built from 400,795 recorded frames (manifest in `fuzz/MANIFEST.json`). Coverage stopped growing early (255 and 286 edges) because the function is small.
- Sanity: with `0x23` changed to accept in a scratch copy, both targets crashed within seconds. So a green run means something.
- Limits: the oracle was written by the same builder (from the TypeScript and the design note, not copied from the Rust), so it is a second statement, not an independent author. Grant shapes are fixed in the fuzzer, and are covered by Kani and the property tests instead.
- The nightly is used only here. `fuzz/` is its own workspace and is not built by the stable toolchain or by CI.

## Kani proofs

Harnesses in `packages/core-rs/proofs/src/proofs.rs`. Each says: for every frame of 0 to 6 bytes with any content, any target (NaN and infinities included), any clock and expiry, and read-only or armed with any grant of this shape, the property holds. The shape: up to 2 listed blocks (any identifier, any length number, 2-byte masks and saved copies with any content), up to 2 clear modules, any grant module, any security level.

| Proof | Says | Result |
|---|---|---|
| forbidden services | 0x34 to 0x38, 0x3D, 0x23, 0x31, 0x11, 0x28, 0x83, 0x85, 0x87, 0x2F, 0x2A are never accepted | proved, 6 s |
| programming session | 0x10 0x02 is never accepted, whatever follows | proved, 5 s |
| security key | 0x27 with an even sub-function is accepted only for an armed simulator-key grant, right module, in time | proved, 6 s |
| writes | 0x2E is accepted only inside the grant: armed, right module, before expiry, listed block, exact length, only mask bits differ from the saved copy | proved, 16 s |
| clears | 0x14 is accepted only as all-codes of a listed module, with a clear grant, in time | proved, 8 s |
| allowlist | anything accepted starts with a listed service, and in read-only mode a smaller list still | proved, 10 s |
| total | no panic, overflow or bad index; a refusal always carries a reason code 1 to 25 | proved, 13 s |
| bad target | NaN, infinities, fractions, negatives, 65536 and up are refused | proved, 7 s |

Honest reading of that:

- **Proved** means exhaustive within the bounds above, by CBMC, and the loop-unwinding checks all passed (so the loop bound is not hiding anything inside the bounds). It is not bounded by test count.
- **Bounded** is the frame length (6 bytes) and the grant size (2 blocks of 2 bytes, 2 clear modules). Longer frames and bigger grants are not covered by the proofs. For frames longer than 6 bytes the code has no loop over the frame bytes (the write loop runs over the block length, which must equal the grant's own 2-byte arrays first), and the fuzzers and property tests run frames up to 40 bytes and more, but that is an argument and tests, not a proof.
- **Not proved:** the plain sentences, equality with the TypeScript, the WASM wrapper, the host code that builds a grant, and Kani/CBMC themselves.
- **Not empty:** four proofs of the "if accepted then" kind carry a cover check that an accepted frame exists (all satisfied), so they are not true only because nothing is ever accepted.
- **Can fail:** with `0x23` and the programming-session refusal changed to accept in a scratch copy, 3 of the 8 proofs failed.
- Nothing timed out. Kani wrote nothing to `~/.kani`.

## Dependencies

- `deny.toml`: licences allowed are Apache-2.0, MIT and Unicode-3.0 (what the 38 crates use); multiple versions warn; wildcards denied except path dependencies on our own crates; sources only the crates.io index, no git dependencies.
- One exception, written in the file: `libfuzzer-sys` (fuzz crate only, never shipped) carries libFuzzer's NCSA licence, permissive and OSI approved. Allowed for that crate alone.
- Both advisory tools came back clean, so there is nothing to ignore. `cargo audit` runs with `--deny warnings`, so an unmaintained or yanked crate would also fail.

## What CI covers (and does not)

The `rust` job runs on every pull request that changes a Rust, ceiling, recorder or CI-wiring file (list in `scripts/ci-run.ts`, `RUST_RELATED`), and on every push to main. A pull request that changes none of them still runs the job and each step reports "skipped" (never a missing check). An empty or unreadable file list runs everything. It is part of the required `test` check, so a failed, skipped or cancelled `rust` job fails the pull request.

Runs: formatting (workspace and the fuzz sources), clippy with warnings as errors, `cargo test --workspace` (unit, property, exhaustive, oracle agreement, and a committed seed of 591 recorded TypeScript decisions replayed with zero mismatches), then the full fixed-seed hostile corpus regenerated by `scripts/rs-record.ts corpus` (1,694,184 frames, same bytes on two runs here, sha256 `3382d5fe...`) and compared with the Rust decision, reason and sentence (**1,694,220 frames compared, 0 mismatches**, 21 s in all with a warm build), then cargo-deny and cargo-audit.

Not in CI: the simulator-scenario recording (about 4 minutes, 371,634 frames, partly wall-clock dependent), mutation, fuzzing and Kani. They are slower, need the nightly or a 117 MB bundle, and are run here on demand. The Kani proofs only mean something for the code as it is today: a change to the ceiling needs them rerun by hand until a CI job exists.

## Independent review (rust-safety-tools, 2026-12-26)

Everything re-run from scratch by a separate reviewer, same commands, new seeds. Record: `docs/safety/reviews/rust-safety-tools.json`.

| Re-run | Result (reviewer) | Builder's number |
|---|---|---|
| cargo-mutants | 128 mutants: 120 caught, 8 unviable, 0 missed, 0 timeouts, 164 s | same counts, 8 min |
| Refusal-to-accept script | 37 of 37 killed, 45 s | same |
| cargo-fuzz, committed seed, new seeds | invariants 695,077,146 runs (seed 777), oracle 670,177,787 runs (seed 31337), 661 s each, 0 crashes | 550 M and 539 M |
| cargo-fuzz, empty corpus, seed 4242 | 170,432,601 and 161,820,835 runs, 181 s each, 0 crashes | not run |
| Kani | 8 of 8 proved, 4 of 4 covers satisfied, 1 m 41 s | 2 m 18 s |
| cargo-deny, cargo-audit | clean, advisory database at the same commit `bc59f0e1` | same |

Each tool was shown to catch a bug, by injecting one into a scratch copy of the ceiling (the repository was not touched):

| Injected bug | Kani | Fuzz (both targets) | `cargo test --workspace` |
|---|---|---|---|
| clock check `<` turned into `<=` | 3 proofs fail | crash in seconds | fails |
| clear accepts `14 00 ff ff` (only the last byte checked) | 1 fails | crash in seconds | fails |
| write mask ignores the top bit | 1 fails | crash in seconds | fails |
| flash service accepted only when the frame is 8 bytes or longer | **passes (8 of 8)** | crash in seconds | fails |
| writes always refused (a vacuous proof) | **exit 0**, cover "0 of 1 satisfied" | n/a | n/a |

Two lessons, both now handled. The 8-byte bug is past Kani's 6-byte bound, so the proofs cannot see it: the bound in this report is real, and the fuzz targets and the tests are what cover longer frames. A vacuous proof does not fail Kani: it exits 0 and only prints the cover line, so `tools/kani-check.py` now fails on an unsatisfied cover, a missing proof or a missing cover. cargo-deny failed with `MIT` taken off the allowed list (exit 4); cargo-audit failed (exit 1) on a lock file with smallvec 0.6.9 (RUSTSEC-2021-0003, RUSTSEC-2019-0009).

Problems found and fixed in the review (details in the record): the install script created and filled a `.local-rust` next to a copy of itself anywhere (now refuses outside the repository); the differential stage ran `rm -rf` on whatever `OPENDIAG_FRAMES_DIR` named (now makes a fresh folder inside it and removes only that); the differential stage passed with any non-empty corpus (now needs at least 1.6 million lines); the path filter missed a `ceiling*` file next to `ceiling.ts` and four files the corpus labels import (now covered, with a test that follows the imports); a misleading comment in `deny.toml`.

## Mapping to the safety harness

Same table is in `docs/safety/PROTOCOLS.md`, Part 1c.

## Not done

- The Rust ceiling is still not wired into any product code. This work only checks it.
- Kani for the Linux x86_64 bundle: the digest is pinned from GitHub's release data, but nothing was installed or run on Linux.
- The CI job has not run on GitHub. The first real run is the real test: expect to fix the toolchain install, the `cargo install` times, or a path.
- Kani, mutants and fuzz are manual. Nightly CI for them is a follow-up (nightly.yml was not edited).
