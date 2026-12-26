# Rust core: decisions the owner must make

Context: [rust-core.md](rust-core.md). Each item says what is blocked until you answer. A recommended answer is given where there is one; it is a recommendation, not a decision.

1. **Install a Rust toolchain on this Mac?** Nothing is installed (no `cargo`, no `rustc`). The spike needs one. Recommended: yes, through `rustup` into the user's home with a pinned version in `rust-toolchain.toml`, no global tools beyond that. Blocks: the spike.
2. **Who is the independent Rust reviewer?** Every Rust change is class A and needs a reviewer registered in `docs/safety/reviewers.json` who did not build it. A reviewer who cannot read Rust cannot review. Blocks: phase 1.
3. **Where do the recorded frames live?** About 133,000 lines, an estimated 15 to 30 MB as text. Options: compressed file outside git with its hash in the repo (recommended), git LFS, or regenerate on every run (slower, no stored evidence). Blocks: the spike.
4. **Supply chain method: `cargo-vet` or lockfile review?** `cargo-vet` is stronger and costs ongoing audit work. Lockfile review is cheaper and weaker. Recommended: lockfile review plus `cargo-deny` and `cargo-audit` now, revisit at phase 3.
5. **Is the crypto crate choice acceptable?** RustCrypto `aes-gcm`, `scrypt`, `sha2`, `zeroize`, `subtle`. Widely used and partly audited, but the audit does not cover everything. The alternative is keeping archive sealing and opening in TypeScript on Node's crypto and moving only the file-format checks. Blocks: phase 2.
6. **Does the backup file format stay frozen?** Recommended: yes, `ODBK` v1 stays byte-compatible both ways, so no one's saved backup is stranded and rollback costs nothing.
7. **Move the ENET socket into Rust?** This is the step that makes the ceiling a wall instead of a second line inside Electron, at the price of owning socket code (time-outs, reconnect) in Rust. Recommended: yes, in phase 4. Blocks: phase 4 scope.
8. **Freeze new guard features during phases 1 to 3?** Avoids double maintenance. The cost is that new write features wait. Recommended: yes.
9. **Tauri: ever?** Not part of this decision. Say if you want it ruled out, so packaging work is not designed to keep it open.
10. **Is the web app allowed to stay on the TypeScript ceiling indefinitely?** It is read-only. Shipping WASM there adds size and little safety. Recommended: ship WASM only if the spike size is small.
11. **Spike go/no-go thresholds.** The size and speed targets in section 10.2 are working guesses. Confirm or change them before the spike so the result cannot be argued afterwards.
12. **Retire the TypeScript guards at all?** The safest option is to keep them as a permanent second implementation used only in tests and shadow checks. Costs: ongoing double maintenance. Recommended: decide at phase 5, not now.
13. **Time budget.** Section 12 gives 3 to 5 months. How much calendar time are you willing to spend before the first real car test, which this does not move?
