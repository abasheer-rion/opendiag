# Rust link gate and lease lock: shadow report (2026-12-26)

`packages/core-rs/link` is a Rust copy of the read-only link, the armed link, the per-car lock and the address and reply rules from the link-security work. The TypeScript stays authoritative. Nothing ships it. No car has run either.

## Shape

Sans-IO: the host calls `submit` or `tick`, gets a `Step` (sleep, read battery, keep-alive, send, finished) and reports back. Time, drift and adapter health are arguments. The lock takes a storage trait and a host trait (clock, process check, local time text).

## Equal to TypeScript

`packages/core/test/rs-link-record.ts` drives the TypeScript with seeded sequences; `link/tests/differential.rs` replays them. 20 seeds: 184,000 link, lock, read-only and address scenarios (3.7 million steps) and 10,000 text and number scenarios, no difference. A smaller corpus is committed; `rust-link.test.ts` fails if the TypeScript drifts from it.

## Tools

| Check | Result |
|---|---|
| Property tests | 200,000 cases each: unarmed never writes, expiry disarms, one lock holder |
| cargo-fuzz | 859,559 runs (builder), 650,796 with a new seed (review), no crash |
| Kani | 5 of 5 proofs, on the decision pieces only, not the whole state machines |
| cargo-mutants (`proofs.rs` excluded), after review | 776: 722 caught, 40 unbuildable, 11 timed out, 3 missed. The 3 change `<` to `<=` where the two cannot differ. Run it without `CARGO_TARGET_DIR`: a shared target folder gives false results |

## Known differences and gaps

- A lease file nested more than 512 deep cannot be read by Rust and can by TypeScript. Rust waits on it and never takes it over, so the car stays locked until the file is removed by hand.
- Arming refuses a permission that lists a block twice or is longer than 65,535 bytes. The TypeScript cannot express the first and does not check the second.
- A lone half of a surrogate pair in a lease reads as U+FFFD.
- The host still has to queue requests: a call out of order gets `Misuse`.
- Not ported: the pinned-adapter address book, the security panel, the socket's anomaly detection, the real-car gate in the desktop session.
- The host decides whether the link is a simulator. Rust cannot see that.
