# Moving the safety core to Rust

Status: phase 0 (spike) done. Phase 1 status (2026-12-26): the Rust ceiling runs in shadow beside the TypeScript one in tests and the simulator, no differences found; TypeScript decides everything; not merged until reviewed ([rust-core-phase1.md](rust-core-phase1.md)). Owner decision of 2026-12-25: yes to a Rust core, decide now, speed up the process first, then start the rewrite. Open owner decisions are in [rust-core-open-questions.md](rust-core-open-questions.md). Binding rules for any change to the files named here: [../safety/PROTOCOLS.md](../safety/PROTOCOLS.md).

## 1. What this is, in one paragraph

The code that decides "may this frame reach the car" and "is this saved file intact" moves from TypeScript to one small Rust crate. The screens stay TypeScript. TypeScript stays the reference, and keeps its authority, until the Rust crate gives the same answer as TypeScript on every recorded frame and an independent reviewer has signed it off. Nothing is deleted until then, and every phase can be rolled back by switching one setting off.

## 2. What Rust fixes, and what it does not

Rust fixes:
- Whole classes of memory and type mistakes, with no `any`, no silent `undefined`, no prototype tricks. Matching on an enum must cover every case or the build fails (a new refusal reason cannot be forgotten).
- One implementation for the website, the Mac app and the command line. Today the ceiling is TypeScript run by three hosts.
- A core that can be fuzzed, model-checked and mutation-tested with mature tools.
- A core that does not depend on Node's `crypto` or on the npm tree for its safety path (see section 8).

Rust does NOT fix (said plainly, because it is easy to hope otherwise):
- **Wrong protocol assumptions.** If our reading of ISO 14229 or of BMW F-series behaviour is wrong, the Rust code is wrong the same way, just faster.
- **Guessed limits.** Every number in `docs/safety/LIMITS.md` (battery floor, time-outs, write gap, lease length) is still a guess. Rust makes them type-safe guesses.
- **No real car has run any of it.** `docs/tested.md` says nothing ran on a real adapter. A rewrite does not change that. A rewrite also resets the evidence: the TypeScript code has had its tests, mutants, red-team list and review records; the Rust code starts at zero until the differential suite proves it equal.
- **The host still owns the socket.** In the browser and in a plain Electron main process, JavaScript opens the connection. Rust can refuse a frame, but it cannot stop JavaScript that never asks. See section 6 for the only real fix.
- **A wrong requirement.** The registers (`hazards.json`, `requirements.json`) are the specification. Rust does not check them.

Honest summary: this is a risk reduction for implementation bugs, paid for with a migration risk. It is not a safety proof.

## 3. Exact scope

Sizes are real line counts at `origin/main` (2026-12-25). All paths are under `packages/core/src` unless stated.

### 3.1 Moves to Rust (the "core")

| Area | TypeScript today | Lines | Notes |
|---|---|---|---|
| Frame ceiling, grants, clear and write checks | `pro/ceiling.ts` | 256 | Pure function `checkFrame` plus `changeSpec`, `clearSpec`, `restoreSpec`. Spike target. |
| Frame classes (service id plus sub-function class) | `frameClass` in `scripts/safety-golden.ts` and the service lists in `pro/lists.ts` | about 20 plus 151 | Spike target. The class function today lives in a script, not in the library. It moves into the core so both sides share one definition. |
| Refusal reasons and plain wording | `pro/nrc.ts`, strings in `ceiling.ts` | 238 | Wording must stay byte-equal (UI shows it, tests assert it). |
| Link layer: read-only link, armed link, link kind, disarm causes, TTLs | `pro/safe-link.ts` | 548 | Biggest piece. Becomes a sans-IO state machine (section 5). |
| Real-car gate, protected modules | `pro/gate.ts` | 109 | |
| Pre and post checks, battery floor (the pure decision part) | `pro/checks.ts` | 104 | `checks-lib.ts` (650) stays TS for now: it orchestrates reads. |
| ISO-TP framing | `isotp.ts` | 163 | |
| UDS request and response parsing | `uds.ts` | 122 | |
| ENET framing (HSFZ) and DoIP framing | `hsfz.ts`, `doip.ts` | 55 + 67 | Framing only, no sockets. |
| Vault entries, hash chain, checksum | `pro/vault.ts`, `backup.ts` | 165 + 158 | Storage is a host trait, not Rust file code (section 5). |
| Encrypted backup file | `pro/backup-archive.ts`, `pro/passphrase.ts` | 212 + 43 | scrypt plus AES-256-GCM, format `ODBK` v1. Existing files must still open. |
| Backup bundle checks | `pro/backup-bundle.ts` | 187 | `entryProblem`, restore planning. |
| History store and hash chain | `pro/history-store.ts` | 528 | `history-view.ts` (401) is display shaping and stays TS. |
| Job state machine, rollback, cancel | `pro/jobs.ts` | 267 | `assist.ts` (800) and `clear.ts` (475) stay TS in wave 1; they call the core. Revisit in wave 3. |
| Lease lock | `pro/lock.ts` | 331 | Storage and process-liveness are host traits. |
| Frame log record format | `pro/frame-log.ts` | 221 | Only if the log stays hash-linked; see open questions. |

Total TypeScript to port: about **3,750 lines** across 17 files (sum of the table's file sizes). Expect **5,500 to 8,000 lines of Rust** including types, host traits and unit tests, because Rust is more explicit and the existing TS tests have to be re-expressed.

### 3.2 Stays TypeScript

- Every screen, route and style: `packages/app`, `packages/site`, `packages/ui`, `packages/desktop/pro-ui`.
- Adapter discovery, BLE and ELM327 handling (`ble.ts`, `elm327.ts`, `discovery.ts`, `tcp.ts`, `net.ts`): transport plumbing, no safety decisions. They hand bytes to the core and get bytes back.
- Fault text, DTC data and packs (`dtc*.ts`, `pack*.ts`): data, not guards.
- Job orchestration in `pro/assist.ts`, `pro/clear.ts`, `pro/checks-lib.ts`, `pro/srs.ts` (842), `pro/history-view.ts`: stays TS in waves 1 and 2, calling the Rust core for every decision.
- The Electron main process wiring in `packages/desktop/src` (about 4,950 lines under `src/pro`): it calls the native library instead of the TS modules, otherwise unchanged.
- The simulator `packages/sim` and the safety scripts in `scripts/`: they stay TS and become the differential test driver.
- Site, supabase, cloud code: untouched. No cloud resources are created by this plan.

## 4. How the core is exposed

One crate, `opendiag-core`, with a deliberately small surface. Proposed layout (not yet created):

```
rust/
  Cargo.toml            workspace, resolver 2, edition 2021 or newer, pinned MSRV
  rust-toolchain.toml   exact toolchain version
  core/                 pure Rust, no_std-friendly where practical, no IO, no threads, no clock
  wasm/                 wasm-bindgen wrapper, for the web app
  node/                 napi-rs wrapper, for the Electron Pro app
  fuzz/                 cargo-fuzz targets
```

### 4.1 The API shape

A C-like API: opaque handles, plain data in, plain data out, no callbacks into JavaScript that the core waits on. The shape, described in words, not final signatures:

- `ceiling_check(grant_handle, target, bytes, now) -> verdict` where a verdict is `ok` or `refused(reason_code, plain_text)`.
- `grant_change(...)`, `grant_clear(...)`, `grant_restore(...)` build a grant from saved and intended blocks. The core owns the grant; JavaScript holds only a number.
- `link_new(kind)` where kind is `read-only` or `simulator` or `real`. Real vs simulated is decided by the kind the host passes at construction, never by a name or a setting (AC-16).
- `link_submit(link, target, bytes, now) -> action`, where an action is `send(bytes)` or `refuse(reason)`. `link_on_reply(link, bytes, now) -> event`. `link_tick(link, now) -> event` for time-outs, keep-alive and disarm.
- `vault_seal(entry) -> text`, `vault_check(text) -> ok or problem`. `history_append(...)`, `history_check(...)`.
- `archive_seal(plain, meta, passphrase)`, `archive_open(bytes, passphrase)`, `archive_peek(bytes)`.

### 4.2 What is deliberately NOT exported

- **No raw send.** There is no function that takes bytes and returns "put these on the wire" without passing the ceiling. Every path to a `send` action goes through `ceiling_check` inside the core. This is the Rust version of AC-01.
- **No way to build an armed link from outside.** `arm` is reachable only through a grant that the core itself built. There is no constructor that takes a "trusted" flag.
- **No setting, flag, environment variable or feature switch that loosens a check.** Cargo features must never change guard behaviour (CI checks the feature set; section 7).
- **No clock inside the core.** Time comes in as an argument, so tests and the simulator control it, and a jumped clock cannot make "no limit" (the existing code is already written so a non-number counts as expired; the Rust types make time a plain integer and expiry `now >= expires_at`).

### 4.3 Targets

- **WASM** via `wasm-bindgen`, for the web app. The website's car code (`packages/site/src/coder/car`, `connect`, `coding`) keeps its one allow-list today (AC-34). In Rust that allow-list is simply the read-only link kind.
- **Native library** via `napi-rs`, for the Electron Pro app. Loaded in the main process only.
- **Tauri**: optional later shell. Out of scope for the decision; the core must not depend on Electron, so the option stays open. Tauri would remove the Node and JS bridge for the core entirely but means rebuilding packaging, signing and update code (`packages/desktop/scripts/pro-*.ts`) and is a separate decision.

## 5. The JS and Rust boundary

Design rule: **sans-IO.** The core never opens a file, a socket or a timer. The host (TypeScript) does the IO and feeds the core bytes and the current time. This keeps the core testable, makes the WASM build simple, and removes the async boundary problem: no Rust future is ever awaited from JavaScript.

Consequences:
- `ArmedLink.request` today is an `async` method that awaits the transport. In the new design the host loop is: ask the core what to do, do it, tell the core what happened. The ordering rules (write, read-back, put-back, disarm on drift, keep-alive) live in the core's state machine, not in the host loop.
- Storage (`VaultStorage`, `LeaseStorage`) stay host traits implemented in TS. The core says "write this text under this name, whole"; the host does an atomic write. The core must not trust that the host did it, so a read-back is requested as a separate action (this is the existing rule).
- Errors cross the boundary as typed values, never as thrown strings. The plain-language sentence travels with the reason code.
- Anything that comes from JavaScript is untrusted input to the core: lengths, targets, and times are all validated again inside.

What the boundary can and cannot promise:
- **Inside Electron, with the socket moved into the native library**, the UI can not bypass the ceiling: JavaScript never holds a handle that sends. This needs the TCP code (`tcp.ts`) for ENET to move into the Rust node module. Plain `std::net` blocking sockets on a worker thread are enough; no async runtime is needed. This is phase 4 and is the main safety gain over today.
- **Before that move, and always in the browser,** JavaScript owns the socket and a compromised page could write bytes directly. The ceiling is then a second line, not a wall. The web app is read-only by design, and the existing static scans (`scripts/safety/`) still apply to TS.

## 6. Build and CI plan

All of this is new CI. The pipeline is contracted in `docs/safety/ci-contract.json`, so each addition is a class A change and a named loosening-or-extension in a review record.

| Check | Tool | Gate |
|---|---|---|
| Format and lint | `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` | every PR |
| Unit and property tests | `cargo test`, `proptest` for the ceiling | every PR |
| Dependency licences and bans | `cargo-deny` (licences, advisories, duplicate versions, unknown registries and git sources banned) | every PR |
| Known vulnerabilities | `cargo-audit` | every PR plus nightly |
| Supply chain review | `cargo-vet` if the owner accepts the work (open question), else a committed `Cargo.lock` plus a reviewed diff of it on every change | every PR |
| MSRV | one pinned toolchain in `rust-toolchain.toml`; CI also builds on the stated MSRV | every PR |
| Reproducible builds | `--locked`, `--frozen` offline vendor, fixed `SOURCE_DATE_EPOCH`, `RUSTFLAGS=--remap-path-prefix`; CI builds twice on two runners and compares hashes of the WASM and the native library | release only |
| Fuzzing | `cargo-fuzz` targets: ceiling input (any bytes, any grant), ISO-TP and ENET parsers, archive opener, vault and history checkers | short run per PR, long run nightly |
| Undefined behaviour | `cargo miri test` on the core (needs nightly; run nightly only) | nightly |
| Model checking | `kani` for the ceiling's key properties (see 6.1) if it builds on this Mac; otherwise `proptest` alone | spike decides |
| Mutation testing | `cargo-mutants`, one run per class A crate file; mapped into `docs/safety/mutants.json` | quick set per PR, full nightly |
| No unsafe | `#![forbid(unsafe_code)]` in the core. The wrapper crates need FFI glue; any `unsafe` there is listed in `docs/safety/` with a reason and checked by `cargo-geiger` or a grep gate | every PR |

### 6.1 Ceiling properties for proptest and kani

Properties to state once and check forever:
1. No frame whose first byte is in {0x34..0x38, 0x3D, 0x31, 0x11, 0x28, 0x83, 0x85, 0x87, 0x2F, 0x23, 0x2A} is ever `ok`, for any grant.
2. `0x10 0x02` and every `0x10` sub-function other than 0x01 and 0x03 is never `ok`.
3. With no grant, only the "looking" services, keep-alive and `0x10 0x01` are `ok`.
4. A grant for module A never passes a frame for module B.
5. After `expires_at`, no write, clear, extended-session or security frame is `ok`.
6. A write passes only if the length equals the listed length and every changed bit is inside the mask.
7. `0x14` passes only for a listed module and group `0xFFFFFF`, and never for `0xFFFF33`.
8. Result is a pure function: same inputs, same verdict.

### 6.2 Dependency policy

- **Minimum crates.** Allowed in the core: `aes-gcm`, `scrypt`, `sha2`, `zeroize`, `subtle` (RustCrypto, constant-time compare and wipe), plus `serde` and `serde_json` only if the JSON shapes must be read in Rust (open question: canonical bytes). Wrappers add `wasm-bindgen` or `napi` and `napi-derive`. Nothing else without a written reason in a PR.
- **No `unsafe` in the core** (`forbid`). Wrapper unsafe is listed with a justification.
- **No build scripts that fetch anything; no git dependencies; no proc-macro crates beyond the two wrappers' own.**
- **Every dependency has a row** in a new `docs/safety/rust-deps.json`: name, version pinned exactly, why, who reviewed, date. A lockfile change without a row fails the gate.
- Crypto choice. Today `backup-archive.ts` uses Node's `scrypt` and `aes-256-gcm` (OpenSSL under Node). Rust gets RustCrypto `scrypt` and `aes-gcm`. These are widely used and have had public audits of parts of the stack, but "audited" is not a blanket claim: the owner should know the audit scope is limited (open question). The file format (`ODBK` v1, scrypt N 2^15 to 2^18, r 8, p 1) is frozen: Rust must open every file TS ever wrote and TS must open every file Rust writes, until TS is retired. Key and passphrase buffers are zeroized.

## 7. Differential testing: how we prove equal

Correction to the brief: there is no `packages/*/golden-wire.json`. The golden file is `docs/safety/golden-wire.json` (8.7 KB) and it stores **frame classes and reasons per scenario**, not frames. The "133,000 frames" are the count the golden run reports ("52 scenarios, 133221 frames, 15 classes", cited in `docs/safety/reviews/pro-package.json`). They are produced on demand by `scripts/safety-golden.ts`; they are not stored anywhere today.

So step one of the plan is to **record them**:

1. Add a recorder (TS, class B script, not production code) that runs the same scenarios as `safety-golden.ts` plus `assistedSoak` and writes every request frame as a line: `scenario, step, target, hex bytes, grant summary, clock value, TS verdict, TS reason`. Expected size: 133,221 lines, roughly 15 to 30 MB as text. Store compressed outside git, with its hash recorded in the repo (open question: where). Regenerate deterministically (seeded).
2. Add hostile inputs the simulator never produces: the sweep of all 256 service ids by all 256 sub-functions by every grant shape, the cases in `packages/core/test/safety-redteam.test.ts` and `safety-attacks.ts`, and the fuzzers' corpora (`pro-adversarial`, `pro-assist-fuzz`, `pro-assist-hostile`). The simulator alone cannot test refusals well because it rarely sends forbidden frames.
3. The Rust test binary replays every line through `ceiling_check` and compares: **accept or reject, the reason code, and the plain sentence, byte for byte.** One mismatch fails the run and is a finding. There is no tolerance.
4. For the parsers (ISO-TP, UDS, ENET), the same idea: recorded bytes in, parsed structure out, compared as canonical JSON.
5. For vault, history and archive: TS writes a corpus (valid, tampered, truncated, wrong passphrase, wrong car) and Rust must give the same verdict on every file; then the reverse (Rust writes, TS opens). The hash chain head must be identical for the same entries.
6. Time-dependent behaviour (lease, TTL, keep-alive) is replayed with the recorded fake clock.

What this does and does not show: it shows Rust equals TypeScript on the recorded and generated inputs. It does not show either is right. Where TS has a bug, Rust must reproduce it until the bug is fixed in TS first (under the normal protocol), so the suites never diverge silently.

## 8. How the safety harness extends to Rust

- **Registers.** `requirements.json` already cites `code` files and `tests` as `file::title`. Rust files are added to `code`; Rust tests are cited as `rust/core/tests/ceiling.rs::name`. `scripts/safety-trace.ts` is extended to run `cargo test` and require each cited Rust test to be seen passing (not ignored). This is a class A change to the harness.
- **critical-paths.json.** Add `rust/core/**` as class A. Unknown stays class A. The wrapper crates (`rust/wasm`, `rust/node`) are class A too: they are the boundary.
- **Mutation.** `cargo-mutants` mutants are listed in `docs/safety/mutants.json` (14 entries today) by name. Rust mutants must be killed by a Rust test; the existing TS mutants stay until TS retires.
- **Gate scans.** `scripts/safety-gate.ts` scans for `request(` call sites and armed-link construction in TS. Rust equivalents: a grep gate that the only constructor of an armed link is in one file, the only `send` action is produced in one function, and `unsafe` appears only in listed places.
- **CODEOWNERS and review records.** Every Rust change is class A, so each needs an independent review record from a reviewer registered in `docs/safety/reviewers.json`. The reviewer has to read Rust, which is a real constraint (open question: who).
- **Golden wire.** `safety-golden` keeps running on the TS simulator; once Rust is in the loop, it runs a second time with the Rust core in the link and the class sets must be identical.
- **CI contract.** New jobs and pinned actions go into `docs/safety/ci-contract.json`. The Rust toolchain is installed by a pinned action with a checked hash, not `latest`.
- The gate for this change (`pnpm safety`) is reported by the builder; no review record is written for this docs-only design change by its author.

## 9. Phased migration, with rollback at each phase

TypeScript stays authoritative until phase 3 passes. A rollback in every phase is "switch the setting off and ship"; no data format changes before phase 3, so there is nothing to migrate back.

| Phase | Work | Exit test | Rollback |
|---|---|---|---|
| 0. Spike | Port ceiling plus frame classes only; replay recorded frames; measure (section 10). | Go/no-go criteria in 10.2 | Delete the `rust/` folder. No production code changed. |
| 1. Shadow, ceiling and frame classes | Core runs beside TS in the simulator, Practice mode and the CLI. Both decide; TS result is used; any difference is logged as a finding and the run is marked. | Zero differences over the full differential suite plus a soak (`assist-soak` 100 clean and 200 trouble runs, counts recorded) | Turn shadow off |
| 2. Shadow, parsers, vault, history, archive | Same shadow idea for framing, vault, history and archive reads. Archive writing stays TS. | Cross-open corpus equal both ways | Turn shadow off |
| 3. Rust authoritative for decisions | Rust decision is used; TS decision still computed and compared; a mismatch refuses the frame (fail closed) and logs. Independent review record required. | Independent review with no open S1 or S2; full `pnpm safety:all` plus the Rust gates green; at least one first-car stage 0 rehearsal on Rust | Setting flips authority back to TS; TS code still present |
| 4. Link and job state machine; socket in Rust | `safe-link.ts` and `jobs.ts` replaced by the sans-IO core; ENET socket owned by the native module. | Soak equal; red-team list green; real-car mode still default off | Ship previous build; TS link still in the tree for one release |
| 5. Retire TS guards | Remove TS copies only after one full release of phase 4 with no mismatch and the owner's sign-off. | No mismatch in field logs | Revert the removal commit |

Rules for the whole migration: no phase ships without a signed review record; TS and Rust must pass the same new test whenever a rule changes during the migration (double maintenance, see risks); the real-car switch (AC-17) stays default off throughout.

## 10. The spike

### 10.1 Definition

Time-boxed. Branch only, no production code touched, no release.

1. Port `pro/ceiling.ts` (256 lines) and the frame-class function (about 20 lines) to a Rust crate with the refusal wording copied byte for byte.
2. Build the recorder (section 7 step 1) and produce the frame set (133,221 frames, 52 scenarios, 15 classes) plus the hostile sweep.
3. Run every frame through both TS and Rust. Report every mismatch (count, first ten, class).
4. Build for WASM; report the `.wasm` size raw and gzipped, with and without `wasm-opt`. Time 1,000,000 `ceiling_check` calls in the browser engine and in Node, against the TS function, with real numbers.
5. Try `kani` and `cargo-mutants` on the ceiling only, to see whether they build and run on this Mac; report time taken.
6. Write the proptest properties of 6.1.

### 10.2 Go / no-go for the spike

Go to phase 1 only if all hold:
- **Zero mismatches** on accept or reject and on reason code across the full frame set and the hostile sweep. Any mismatch is explained; a Rust-side mismatch must be fixed, a TS-side one is a finding to fix in TS first. Unexplained mismatch is a no-go.
- **WASM size** for the ceiling alone under 100 KB gzipped (a ceiling this small should be a few tens of KB; if it is hundreds of KB the toolchain is wrong or something is pulling in std formatting). The full core target is under 400 KB gzipped, with the website's current JS bundle weight as the comparison. These are working targets, not measured facts.
- **Speed** at least as fast as TS per call. It should be much faster, but speed is not the reason for the move; a slower result is a surprise worth investigating, not a no-go on its own.
- **Toolchain** installs and builds reproducibly on this Mac and in CI without global installs outside a pinned, project-local toolchain.
- **Mutation and property tools** run on the ceiling in under an hour per run.
- The owner or an independent reviewer can read the Rust ceiling and agree with it. If nobody but the author can read it, that is a no-go (section 11, learning curve).

## 11. Risks

| Risk | Detail | Mitigation |
|---|---|---|
| Toolchain missing here | `cargo --version` and `rustc --version` both returned "command not found" in this environment (checked 2026-12-25). Nothing in this plan was compiled. | Phase 0 installs Rust through a pinned `rustup` into the project or user home, not globally; owner approval needed (open question). |
| WASM size | Crypto and formatting can bloat. | Spike measures; keep crypto out of the web build (web app is read-only and never opens archives); `opt-level = "z"`, `lto`, `panic = "abort"`. |
| Async and IO boundary | Today's link is `async` and awaits sockets. | Sans-IO design (section 5). |
| Build complexity on this Mac | The Mac sometimes freezes; Rust builds, miri and fuzzing are heavy. | Long jobs run in the background to a file; fuzz and miri run in CI, not locally; incremental builds. |
| Learning curve | The owner and reviewers read TS today. A reviewer must read Rust for every class A change. | Keep the core small and plain; no macros, no generics beyond need; comments in the plain style already used; budget a reviewer. |
| Double maintenance | Every rule change during the migration is made twice. | Freeze new guard features during phases 1 to 3; changes go in TS first, Rust follows, differential suite enforces. |
| napi packaging in Electron | Native addons need building per architecture, unpacking from the asar (`asar: true` in `pro-package.ts`; native files must sit outside the archive), and a rebuild on each Electron upgrade (ABI). napi-rs uses N-API, which is ABI-stable, which helps. | Spike of packaging in phase 4, not before; test `pro-smoke.ts`. |
| Code signing and notarization | A `.node` file is a native binary in the bundle. It must be signed with the app (hardened runtime) and notarized. The entitlements file allows only `allow-jit` and `allow-unsigned-executable-memory`; a test fails if a key is added. Loading a native module may need `disable-library-validation` if it is signed differently. That key is deliberately absent and adding it is a security loosening. | Sign the `.node` with the same identity as the app, so library validation passes with no new entitlement; verify in `pro-sign-notarize.sh`; the asar-integrity fuse and the sealed archive must still cover it. Not tried; unverified. |
| Update and fuses | The update code and fuses (`pro-fuses.ts`) assume a JS-only app. | Review in phase 4. |
| Evidence reset | TS has history of tests and reviews; Rust starts empty. | Differential suite and a full review record before authority moves. |
| Hidden dependence on Node behaviour | Sorting, number parsing, JSON key order, string comparison semantics. | Differential corpus includes them; canonical bytes rules written down before porting vault and history. |
| Supply chain | Crates are code from strangers. | Section 6.2. |

## 12. Effort estimate (honest ranges)

One person who already knows this codebase, new to Rust, working with an AI builder and an independent reviewer. These are guesses, not measurements, and the spike narrows them.

| Phase | Range |
|---|---|
| 0 Spike (tooling, recorder, ceiling, measurements) | 3 to 6 working days |
| 1 Ceiling and frame classes in shadow | 1 to 2 weeks |
| 2 Parsers, vault, history, archive | 3 to 5 weeks |
| 3 Authority plus independent review | 2 to 4 weeks |
| 4 Link, job machine, socket, packaging and signing | 4 to 8 weeks |
| 5 Retire TS | 1 to 2 weeks |
| **Total** | **about 3 to 5 months of focused work**, longer if the Mac freezes or the reviewer is not available |

Packaging, signing and napi (phase 4) is the most likely to overrun.

## 13. Immediate next steps (after the owner answers the open questions)

1. Owner approves a project-local Rust toolchain install (no global installs).
2. Build the frame recorder in TypeScript and commit its hash file (class B).
3. Run the spike per section 10 on a branch.
4. Write the spike report with real numbers, then decide go or no-go.

## 14. Facts checked while writing this

- `cargo --version`: not installed here (command not found). `rustc`: same.
- `packages/core/src/pro/` is 7,498 lines in 27 files (396 KB on disk). `packages/desktop/src/pro` is 4,946 lines.
- Requirements register: 107 entries. Hazards register: 56. Mutants: 14.
- Golden-wire file: `docs/safety/golden-wire.json`, 8,697 bytes, class lists only.
- The "133,000 frames" figure comes from `docs/safety/reviews/pro-package.json` (133,221 frames, 52 scenarios, 15 classes). The frames themselves are not stored.
