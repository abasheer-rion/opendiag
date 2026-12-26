# cli

The command line. Scan a car, read fault codes, decode an order, make a report. Run it with `pnpm cli`.

## Run its tests

```
node --test "packages/cli/test/*.test.ts"
```

## What it must never do

- Write to a car or clear a fault except through the guarded clear path in `core`.
- Keep a VIN or any personal data outside the user's own folder.

## Key files

| Path | What |
|---|---|
| `src/main.ts` | Entry point and the list of commands |
| `src/session.ts` | Opening a link to a car |
| `src/dtc-cmd.ts`, `src/modules-cmd.ts`, `src/order-cmd.ts`, `src/report-cmd.ts` | One file per command group |
