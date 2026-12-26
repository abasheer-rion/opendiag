# sim

Practice cars and rehearsals. Builds made-up populations, a fake backend for accounts, fault sweeps, load runs and the soak test of assisted jobs. Everything here is invented: no real people, cars or services.

## Run it

```
pnpm sim:smoke            # about 20 seconds, the one CI runs
pnpm sim                  # the full rehearsal, writes docs/sim-report.md
node --test "packages/sim/test/*.test.ts"
```

## What it must never do

- Open a real network connection or use a real account.
- Contain real VINs, names or addresses.
- Be skipped or shortened to make CI green. The golden-wire check (`pnpm safety:golden`) runs these scenarios and records every kind of message they send.

## Key files

| Path | What |
|---|---|
| `src/cli.ts` | Entry point and profiles |
| `src/check-scenarios.ts` | The scenarios the safety checks replay |
| `src/backend.ts`, `src/population.ts` | The fake accounts service and the made-up people |
| `src/load.ts`, `src/assist-soak.ts` | Load and long-run tests |
| `src/car-faults.ts` | Faults injected into the practice car |
