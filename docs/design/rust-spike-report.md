# Rust core spike: report

Status: spike finished on branch `rust-spike`. Nothing merged, nothing pushed, no production code changed. Plan and criteria: [rust-core.md](rust-core.md) section 10. Open owner questions: [rust-core-open-questions.md](rust-core-open-questions.md). Counts and hashes of the recorded frames: [rust-spike-manifest.json](rust-spike-manifest.json).

## 1. Result in five lines

- The Rust ceiling gives the same answer as TypeScript on **2,022,047 of 2,022,047 frames**: accept or refuse, reason code, and the plain sentence byte for byte. Zero mismatches, in native Rust and in the WASM build run from Node.
- WASM size: **25,567 bytes raw, 11,492 bytes gzipped** (target was under 100 KB gzipped).
- Speed: native Rust is **4.4 times faster** than TypeScript per call (8.0 ns against 35 ns). The WASM build called from Node is **1.4 times slower** (50 ns). That misses the "at least as fast" criterion for the WASM path; reason and fixes in section 6.
- 11 properties held over **5,000,000 random cases each (55,000,000 in all)**, 46 seconds.
- No bug found in the TypeScript ceiling. Four findings and facts worth knowing are in section 5. Two criteria cannot be met by the builder alone (an independent Rust reader, and a CI run): section 8.

## 2. What was built

| Piece | Where | Size |
|---|---|---|
| Toolchain, project-local | `.local-rust/` (gitignored) | 1.3 GB on disk |
| Rust ceiling crate `opendiag-ceiling` | `packages/core-rs/core` | 533 lines of Rust (256 lines of TypeScript in `ceiling.ts`) |
| WASM wrapper (exposes `decide` and the sentence, nothing that sends) | `packages/core-rs/wasm` | 87 lines |
| Test harness (serde only here) and property tests | `packages/core-rs/harness` | 283 + 269 lines |
| Recorder (TypeScript) | `scripts/rs-record.ts` | class B (`scripts/**`) |
| WASM check and timing (TypeScript) | `scripts/rs-wasm-check.ts` | class B |
| Manifest | `docs/design/rust-spike-manifest.json` | counts, sha256, seeds |

The Cargo workspace is not part of pnpm (`pnpm-workspace.yaml` lists packages by name and `packages/core-rs` has no `package.json`).

### 2.1 Toolchain install (approved by the owner, 2026-12-26: "sure install rust")

- Downloaded `rustup-init` for `aarch64-apple-darwin` from `static.rust-lang.org` together with its `.sha256`. Both said `217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8`. Verified with `shasum -a 256` before running. Run from an empty folder.
- `rustup-init -y --no-modify-path --default-toolchain stable --profile minimal -t wasm32-unknown-unknown -c clippy -c rustfmt`, with `RUSTUP_HOME` and `CARGO_HOME` set to `.local-rust/rustup` and `.local-rust/cargo` inside the worktree.
- Result: `cargo 1.101.0 (6b5fa4792 2026-12-16)`, `rustc 1.101.0 (4fe83d837 2026-12-22)`. `packages/core-rs/rust-toolchain.toml` pins `1.101.0`.
- `cargo install wasm-bindgen-cli --locked` gave `wasm-bindgen-cli 0.2.131`, installed into `.local-rust/cargo/bin`. The wasm crate pins `wasm-bindgen = "=0.2.131"` so the two cannot drift.
- `~/.cargo`, `~/.rustup`, shell profiles and PATH were not touched. Nothing else was downloaded. `wasm-opt` is not installed, so "with `wasm-opt`" sizes were not measured.
- Each shell used for the spike set the two variables and PATH for that command only. To repeat: `export RUSTUP_HOME=<worktree>/.local-rust/rustup CARGO_HOME=<worktree>/.local-rust/cargo PATH=$CARGO_HOME/bin:$PATH`.
- Dependencies: the core has none (`cargo tree` shows one line). The harness uses `serde`, `serde_json` and, for tests, `proptest`. `Cargo.lock` lists 36 crates in all, committed.

### 2.2 The Rust ceiling

- `decide(frame, mode) -> Decision`. A frame is a target (a JavaScript-style number, so a fraction, NaN or 70000 is refused as in TypeScript) and bytes. A mode is `Safe` (the read-only link) or `Armed { grant, now }`. `Decision` is `Accept` or `Refuse(reason, sentence data)`.
- Reason codes are one byte, never reused. The names are the TypeScript `CeilingReason` strings.
- No allocation, no clock, no IO, no feature flags, no setting. There is no function that sends. `#![no_std]` and `#![forbid(unsafe_code)]` on the core. The wasm crate uses `#![deny(unsafe_code)]` because the wasm-bindgen macro writes `unsafe` glue; the crate itself has none.
- `frame_class` and `is_never_on_wire` are the frame class rule from `scripts/safety-golden.ts` and the list in `scripts/safety/checks.ts`, now in one place.
- `cargo fmt --check` clean. `cargo clippy --workspace --all-targets -- -D warnings` clean, and the wasm crate on the wasm target too.

## 3. Recorded frames

Files are outside git, in `/private/tmp/claude-501/s/423454222200/scratchpad/rs-frames/` (206 MB and 35 MB as text; 14.3 MB and 0.75 MB gzipped). They are scratch: copy them somewhere durable to keep them. The manifest in git holds the counts and hashes.

How the decisions are taken: `scripts/rs-record.ts` registers a module hook that rewrites `ceiling.ts` in memory as it loads so that `checkFrame` calls a tap after it decides. The file on disk is untouched, nothing is changed in production, and without the script nothing taps anything. The tap sees exactly what `SafeLink` and `ArmedLink` pass in: target, bytes, grant (or none) and clock.

### 3.1 Simulator frames: 371,634

- The same scenarios as `pnpm safety:golden`: it calls the golden script's own `record`, one scenario at a time, so each frame knows its scenario. 58 scenarios ran, the assisted soak among them. 55 put frames on the simulated car (as golden reports). The other 3 (`expertLinkCounters`, `expertLinkDropAndReconnect`, `expertLinkGatewayBusy`) use their own test transport, so they show only as link frames.
- 188,040 frames are proposals that went through a link (`src: link`, with the grant and the clock). 183,594 frames reached the simulated car (`src: wire`), judged here in read-only mode, so that frames that never passed a link are covered too.
- **The wire count equals the current golden run exactly**: `pnpm safety:golden` printed `183594 request frames, 15 frame classes`. The "133,221" in `rust-core.md` and in an old review record is out of date. 4,306 of the 371,634 are refusals (the simulator rarely proposes forbidden frames, as the design said).
- The file hash is not stable from run to run. Some scenarios (for example `frameChaos`) stamp a real monotonic clock into the grant and the clock field. Frames, counts and decisions are the same; two runs gave 371,634 frames both times. The corpus file is fully reproducible (same sha256 on two runs).

### 3.2 Hostile corpus: 1,650,413 frames, seeded

Generated by the same script from fixed seeds (listed in the manifest) in 5 seconds. Every frame runs in 16 situations: read-only, and armed with each of: no security, seed only, simulator key, clear-only, restore (all masks zero), malformed block entries, both write and clear, a grant for module 0, the clock one tick before, at, and after expiry, NaN, and minus infinity. Targets include 0, 0xFFFF, 0x10000, -1, 1.5, NaN, infinity and minus zero.

| Group | Frames | Accepted |
|---|---|---|
| every one-byte frame (256 service ids) | 16,384 | 384 |
| empty | 224 | 0 |
| every two-byte pair (256 x 256) in all 16 situations | 1,048,576 | 21,072 |
| random payloads, length 0 to 40, every service id | 153,600 | 3,002 |
| boundary lengths 1 to 41 for 16 services | 41,984 | 5,286 |
| `0x10` every sub-function, with and without extra bytes | 24,624 | 55 |
| `0x27` every sub-function, key sends, random payloads | 24,576 | 5 |
| `0x23` memory reads | 10,096 | 0 |
| `0x34` to `0x38` transfer, and `0x3D` | 20,096 | 0 |
| `0x31` routines, known ids and random | 30,672 | 0 |
| `0x2E` writes: every single-bit flip of every listed block, lengths one off, wrong module, unlisted identifiers, 200,000 random | 206,253 | 46,085 |
| `0x14` clears: all-codes, emissions, narrower, length 0 to 8, every module | 21,360 | 10 |
| ISO-TP framed payloads (single, first, consecutive, flow control) and every first byte 0x00 to 0xFF | 51,968 | 1,920 |

136,397 frames of the corpus fall in a never-on-the-wire class. **None was accepted by TypeScript or by Rust.**

## 4. Differential result

`packages/core-rs/target/release/diff sim-frames.jsonl corpus-frames.jsonl`:

```
frames compared: 2022047  rust accepted: 445147  refused: 1576900  mismatches: 0
```

It compares accept or refuse, the reason string, the plain sentence, the frame class text and the never-on-the-wire flag. Same files through the WASM build in Node (`scripts/rs-wasm-check.ts`): `2022047 frames compared, 0 mismatches` (decision, reason code, sentence).

Is the harness able to fail? Three hand-made mutants of the Rust core (an expiry `<=`, `0x34..=0x38` shortened to `0x37`, the mask test weakened) gave 14,750, 5,894 and 2,935 mismatches. A fourth mutant that only changes the reason for the emissions group (still refused) gave 5 mismatches: it is caught, but by few frames, because few corpus frames are clears of that group in a valid clear grant. A bigger weight on clears is a next-phase item.

## 5. Findings

1. **No mismatch, no TypeScript bug.** Zero reasons to change TypeScript behaviour. No TS file was edited.
2. **The golden-wire frame count in the design is stale.** It is 183,594 now (section 3.1). Update `rust-core.md` section 7 and 14 when it is next edited.
3. **ISO-TP framed bytes would pass the ceiling.** A single-frame header for a two-byte request is `0x02`, and `0x02` is an allowed "looking" service (OBD mode 2), so `02 10 02 ...` is accepted. 1,920 of the 51,968 ISO-TP corpus frames were accepted, in TypeScript and in Rust alike. This is not a hole today: the ceiling sits above ISO-TP and judges UDS payloads, never framed bytes. It is a reason to make the type system carry the difference in Rust (a payload type that is not constructible from framed bytes) before the link is ported. Also true and unchanged: the looking services accept any length and any bytes after the service id.
4. **Time.** `now` and `expiresAt` are JavaScript numbers in TypeScript, and "NaN counts as expired" is a rule the code relies on. The spike keeps `f64` in Rust to match exactly (and a property checks the NaN case). For production decide: integer milliseconds plus an explicit "clock is not valid" refusal. This changes bytes at the boundary and needs a decision before phase 1.
5. **The Rust enum has `ClearTwice`; the ceiling never produces it.** `clear-twice` is refused by `ArmedLink`, not by `checkFrame`. Kept for parity with the TypeScript type. A match that must be exhaustive will force the link port to handle it.
6. **Reproduced TypeScript behaviour that a reviewer may question** (not changed): a security key (`0x27 0x02 ...`) on a simulator grant has no length check; a clear grant is not checked against `grant.target` (it has its own module list); a refusal for "wrong module" is tested before "expired" for sessions and writes but after "expired" for clears.
7. **Property test mistakes caught by hand mutants.** Of six hand mutants run against the properties, four were caught. Two survived at first because the random properties almost never build a fully valid write or clear (an expired clear grant and an expired write were not caught). A directed property (`valid_frames_flip_at_expiry`) now catches them. Two others only changed the reason while still refusing; the properties only assert "never accepted", the differential run catches those. The lesson for review: random properties alone are weak for guards that need several things to line up.

## 6. WASM size and speed

Size (`wasm-bindgen --target nodejs`, release, `opt-level = "z"`, `lto`, `panic = "abort"`, `strip`):

| | Bytes |
|---|---|
| `.wasm` raw | 25,567 |
| `.wasm` gzip -9 | 11,492 |
| JS glue (not counted by the criterion) | 8,241 |

This includes the plain sentences and number formatting. `wasm-opt` was not available (a further download, not approved), so there is no with and without comparison. The size is far below the 100 KB target, so the toolchain is not pulling in anything large.

Speed, quiet Mac, 1,000,000 calls per run, median of 5 runs, over 252,756 frames (every 8th frame of the recorded set, half simulator and half hostile corpus):

| | ns per call |
|---|---|
| TypeScript `checkFrame` (builds the sentence text for every refusal) | 35 |
| Rust native, decision only | 8.0 |
| WASM from Node, decision only | 50 |
| WASM from Node, decision plus sentence for a refusal | 241 |

Why the WASM path is slower than TypeScript here: a bare call over the JavaScript to WASM boundary costs about 25 ns (copying the bytes into WASM memory and back; measured on a three-byte frame), and an armed call costs about 20 ns more because the wrapper rebuilds the list of blocks on every call. Native Rust is 4.4 times faster than TypeScript, so the logic is not the cost. This was not tuned. Likely fixes if speed ever matters: keep the frame in one reused buffer, build the grant view once, and add a batch call. Per the design (10.2), speed is not the reason for the move and a slower result "is a surprise worth investigating, not a no-go on its own". 50 ns is nothing next to the milliseconds one real request waits for the car.

## 7. Properties and fuzzing

`packages/core-rs/harness/tests/properties.rs`, `proptest`, `PROP_CASES=5000000` per property, release build, 46 seconds, 11 passed. Random targets (including NaN, infinity, fractions), random bytes up to 64, random grants (random modules, security, block lists with deliberately wrong lengths, clear lists, expiry), random clocks.

1. `decide` never panics, is pure, and its sentence can always be written.
2. No frame in a forbidden service (`0x34` to `0x38`, `0x3D`, `0x31`, `0x11`, `0x28`, `0x83`, `0x85`, `0x87`, `0x2F`, `0x23`, `0x2A`) is accepted, any mode.
3. `0x10` with any sub-function other than `0x01` and `0x03`, and `0x10 0x02` always, is never accepted.
4. In read-only mode a frame is accepted exactly when it is a looking service, a keep-alive or `0x10 0x01` (and the target is valid).
5. A grant for one module never passes a session, security, write or clear for another.
6. After expiry (or a clock that is not a number) no write, clear, extended-session or security frame passes.
7. A write passes exactly when the length equals the listed length and every changed bit is inside the mask.
8. A clear passes only for a listed module and the all-codes group, and never for the emissions group.
9. A key is accepted only on a simulator grant; a seed request only when the grant allows seeds.
10. Every never-on-the-wire class is refused, any mode.
11. Directed: fully valid write, clear and session frames pass one tick before expiry, fail at and after it, and fail for any other module.

`cargo-fuzz` was not tried (needs a nightly toolchain, a further download). `kani` and `cargo-mutants` were not tried (each a further `cargo install`, not approved). So "tools run in under an hour" is shown for `proptest` only.

## 8. Go / no-go against the criteria in `rust-core.md` 10.2

| Criterion | Result |
|---|---|
| Zero mismatches on accept or reject and reason across the full set and the hostile sweep | **Met.** 0 of 2,022,047, native and WASM. |
| WASM under 100 KB gzipped | **Met.** 11.5 KB. |
| Speed at least as fast as TypeScript per call | **Native met (4.4x). WASM via wasm-bindgen not met (0.7x).** Explained in section 6, not tuned, not a no-go by the design's own wording. |
| Toolchain installs and builds reproducibly on this Mac and in CI, project-local | **Met on this Mac** (project-local, pinned, nothing global). **Not shown:** CI, and a reproducible-build hash check on two runners. |
| Mutation and property tools under an hour | **Met for proptest** (46 s for 55 million cases). `cargo-mutants`, `kani`, `cargo-fuzz` **not tried** (downloads not approved). |
| The owner or an independent reviewer can read the Rust ceiling and agree | **Not shown.** The builder cannot attest this. The core is 533 lines with no macros, no generics beyond a lifetime, no dependencies, and doc comments in the plain style. A person must read it. |

Builder's view, for the owner to overrule: the technical criteria that could be tested here are met, so the spike is a **go for phase 1 (shadow mode for the ceiling)**, conditional on (a) a named independent reviewer who reads Rust (open question 2), (b) the owner accepting that the WASM path is slower per call than TypeScript until a batch API exists, and (c) the clock decision in finding 4.

## 9. How long it took against the 3 to 6 day estimate

About 1 hour of builder wall-clock time, from reading the design to this report, of which about 15 minutes were two simulator recordings and one golden run waiting on a busy Mac. That is not a fair comparison with the estimate: an AI builder, ceiling only (no link, no vault), no CI, no `kani`, no `cargo-mutants`, no `cargo-fuzz`, no reproducible-build check, no reviewer time, and a person new to Rust would be slower. A better planning figure for phase 0 on a person's calendar is the low end of the estimate (3 days), and the unmeasured items above are most of what is left of the 3 to 6 days.

## 10. What the TypeScript review process needs for Rust (map to the harness)

Nothing below was changed in this spike (all of it is in `docs/safety/` or CI, which is class A).

1. **`critical-paths.json`: add `packages/core-rs/**` as class A before any Rust lands on `main`.** Today there is no glob for it, so the Rust files would fall to the default class C and a Rust change to the guard would need no review record. This is the most important gap.
2. **`requirements.json`**: cite Rust files in `code` and tests as `packages/core-rs/harness/tests/properties.rs::name`. `scripts/safety-trace.ts` must run `cargo test` and require each cited test to be seen passing and not ignored.
3. **Static scans (`scripts/safety/lex.ts`, `static-scan.json`)** read TypeScript. Rust needs its own lexer or a grep gate: the only function that returns `Accept` for a write is `check_write`; no `unsafe` outside the wasm glue; no new `pub fn` that sends; no feature flags.
4. **Mutants** (`docs/safety/mutants.json`): the 14-plus-entry list is TypeScript text replacements. Rust needs `cargo-mutants` (unproven here) or the same text-replacement list applied to `core/src/lib.rs` (the hand mutants in section 4 are the start).
5. **Golden wire** keeps running on the TypeScript simulator. In phase 1 it also writes the recorded frames and the differential run becomes a required step.
6. **CI contract (`ci-contract.json`) and workflows**: a Rust job needs a pinned toolchain action with a hash, `--locked`, `cargo fmt --check`, `clippy -D warnings`, `cargo test`, `cargo-deny` and `cargo-audit` (not tried). Per the instruction for this spike, **no CI job was added**.
7. **Reviewers**: `reviewers.json` needs someone who reads Rust. The reviewer checklist (PROTOCOLS Part 3) needs a Rust column: the `unsafe` and `as` casts, integer and float comparisons (the NaN rule in finding 4), slice indexing that can panic (none in the core: it uses `get`, iterators, and a length check before `data[1..]`), and match arms that fall through to a wildcard.
8. **Scan allow-list for the two new scripts.** `pnpm safety` reports the findings in section 11. They need `docs/safety/static-scan.json` entries with reasons and a review record. The builder did not write either.

## 11. Gate result on this branch

`pnpm typecheck`: green (all five projects; the new scripts are not in any tsconfig project, so they were also type-checked with a temporary tsconfig that extends the root: one error found and fixed).
`pnpm safety`: **fails, as expected, on two things.** Change class is B (2 files in `scripts/**`).

1. Review record needed: `docs/safety/reviews/rust-spike.json` (template `_template.json`). Class B files: `scripts/rs-record.ts`, `scripts/rs-wasm-check.ts`.
2. Static scan findings (5), each needing a reviewed entry in `docs/safety/static-scan.json`:
   - `scripts/rs-record.ts` F-WRITE-DID: the corpus builder writes `0x2E` requests on purpose, to test the ceiling. They are only handed to `checkFrame`, never to a link.
   - `scripts/rs-record.ts` C-REQUEST-PROPERTY: it wraps `SimTransport.request`, the same way `scripts/safety-golden.ts` does, to count frames that reach the simulated car.
   - `scripts/rs-record.ts` C-WRITE-SINK: it writes the frame file with `writeSync` (outside git).
   - `scripts/rs-wasm-check.ts` C-DYNAMIC-CODE: it loads the generated WASM wrapper with `createRequire`.
   - `scripts/rs-wasm-check.ts` C-BYTES-FROM-TEXT: it turns recorded hex text into bytes to replay.

   None of these sends anything to a link or a car. If the owner does not want an allow-list change for a spike, the alternative is to keep the two scripts out of the commit.

All other gate parts passed (registers, traceability, workflows, tracked generated folders, code owners, arming sites, channels, golden-wire file, mutant list). The golden-wire check itself passed on this branch (`pnpm safety:golden`: 55 scenarios, 183,594 frames, PASS). No tests were run beyond these: no production TypeScript changed.

## 12. Next phase (phase 1, shadow ceiling), if go

1. Owner answers open questions 2 (reviewer), 3 (where recorded frames live), 8 (freeze guard features) and 11 (confirm the thresholds, now measured here), and decides the clock type (finding 4).
2. Add the class A glob for `packages/core-rs/**`, the requirement and trace changes, and a Rust gate list (section 10), in one reviewed change before any more Rust.
3. Add a non-required Rust CI job (fmt, clippy, test, differential on a stored 1 MB sample) and `cargo-deny`; then make it required with the review record.
4. Port the rest of the ceiling module (`changeSpec`, `clearSpec`, `restoreSpec`) and the allow lists, then the batch and reused-buffer WASM API.
5. Shadow: run Rust beside TypeScript in the simulator, Practice mode and the command line, log any difference, TypeScript decides. Exit: zero differences over the full set plus the assisted soak (100 clean, 200 trouble runs).
6. Raise the weight of clears, writes and sessions in the corpus, and run `cargo-mutants` and `kani` once the owner approves the downloads.

## 13. Repeat it

```
export RUSTUP_HOME=<worktree>/.local-rust/rustup CARGO_HOME=<worktree>/.local-rust/cargo PATH=$CARGO_HOME/bin:$PATH
node --expose-gc scripts/rs-record.ts all --out <folder outside the repo>
cd packages/core-rs
cargo build --release -p opendiag-harness && ./target/release/diff <folder>/sim-frames.jsonl <folder>/corpus-frames.jsonl [--bench 1000000]
PROP_CASES=5000000 cargo test --release -p opendiag-harness --test properties
cargo build --release --target wasm32-unknown-unknown -p opendiag-ceiling-wasm
wasm-bindgen --target nodejs --out-dir <wasm folder> target/wasm32-unknown-unknown/release/opendiag_ceiling_wasm.wasm
node scripts/rs-wasm-check.ts --wasm <wasm folder> --frames <folder>/sim-frames.jsonl <folder>/corpus-frames.jsonl
```
