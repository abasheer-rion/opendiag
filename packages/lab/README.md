# lab

The write engine: plan a change, take a backup, write, check, and put the old value back if anything looks wrong. Nothing here has touched a real car. It runs against the simulator.

## Run its tests

```
node --test "packages/lab/test/*.test.ts"
```

Try it by hand: `pnpm lab`.

## What it must never do

- Write on a link that is not an armed link the ceiling allows.
- Write a module or option on the blocked list (`src/policy.ts`: emissions, airbag, brakes, steering, immobiliser, mileage, gateway, flashing).
- Go ahead without consent, a backup, and a journal entry.
- Be loosened to make a test pass. Every file here is class B.

## Key files

| Path | What |
|---|---|
| `src/engine.ts` | The write, check and put-back sequence |
| `src/plan.ts` | Builds the plan and the preview of what changes |
| `src/policy.ts` | The blocked words |
| `src/write-transport.ts` | The only place a write message is built |
| `src/journal.ts` | The record that makes recovery possible |
| `src/sim-lab.ts`, `src/twin.ts` | The simulated car it is tried on |
