# Wire framing in Rust (shadow)

ISO-TP, UDS message helpers, HSFZ (ENET) and DoIP framing from `packages/core/src/{isotp,uds,hsfz,doip}.ts`, in `packages/core-rs/framing` (design section 9, phase 2). The TypeScript stays authoritative. No product code loads the Rust; there is no runtime shadow yet (it needs the wrapper and wiring), only the offline comparison below. Not ported: `parseDtcByStatusMask` (fault decoding). No car has run either side.

## Compare

```
node scripts/rs-record-framing.ts --profile seed --out packages/core-rs/framing-diff/testdata/seed-framing.jsonl   # committed, checked by both test suites
node scripts/rs-record-framing.ts --profile full --out /tmp/full.jsonl                                           # about 170 MB, not committed
cargo run --release -p opendiag-framing-diff --bin diff-framing -- /tmp/full.jsonl                               # from packages/core-rs
```

## Results (2026-12-26)

- Differential: 629,135 cases (seed plus full), 0 mismatches.
- cargo-mutants: 332 mutants, 291 caught, 41 unviable, 0 missed.
- cargo-fuzz `framing_isotp` 5.2 million runs, `framing_streams` 14.6 million runs, 121 s each, 0 crashes.
- Kani: 6 of 6 proofs (`packages/core-rs/framing-proofs`).

## Copied from TypeScript on purpose, to fix there first

1. The ISO-TP sequence error always says "expected 1": the state is reset before the message is written. The refusal is right; the number is wrong.
2. After an HSFZ or DoIP bad header, frames cut from the same read are lost and the decoder stays failed. The caller must drop the connection.
3. A stray first or single frame resets reassembly; a bad single frame length does not.

The one difference: a payload over 4 GB is refused in Rust, where TypeScript would wrap the length field. It cannot happen over these links.
