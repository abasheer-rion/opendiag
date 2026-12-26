# core

The car code. Everything that talks to a car, or decides whether a message may be sent to one, lives here. Every other package builds on it. It uses no other package.

## Run its tests

```
node --test "packages/core/test/*.test.ts"
```

The tests of the scripts (`ci-speed.test.ts`, `pr-title.test.ts`) and of the safety gate (`safety-*.test.ts`) also live in `test/`.

## What it must never do

- Send a message to a car that the hard ceiling (`src/pro/ceiling.ts`) does not allow. No flag, setting or data pack loosens it.
- Flash, reprogram, reset modules or touch airbag, immobiliser, mileage or emissions faults ([SAFETY.md](../../SAFETY.md)).
- Hold data from a carmaker's tools. Every data entry needs a source and a licence ([CONTRIBUTING.md](../../CONTRIBUTING.md)).
- Open a network port or phone home.

Most of this folder is class B and the guard files are class A: see [docs/REPO-MAP.md](../../docs/REPO-MAP.md).

## Key files

| Path | What |
|---|---|
| `src/index.ts` | What the other packages may import |
| `src/uds.ts`, `src/obd.ts`, `src/isotp.ts` | The message formats |
| `src/doip.ts`, `src/hsfz.ts`, `src/elm327.ts`, `src/ble.ts` | The ways to reach a car |
| `src/scan.ts`, `src/dtc.ts`, `src/vin.ts` | Scanning, fault codes, VIN |
| `src/sim.ts`, `src/demo-car.ts` | The practice car |
| `src/pro/` | OpenDiag Pro rules: ceiling, lock, vault, jobs, checks, history |
| `data/` | Fault code text, car and module tables (read by the app and the site) |
