# desktop

The Mac app (Electron) and OpenDiag Pro. The plain app from `packages/app` runs inside it, and Pro adds the screens and guarded jobs in `src/pro` and `pro-ui`. Packaging and release scripts are here too.

## Run it

```
pnpm desktop:dev                              # the Mac app with the practice car
pnpm --filter @opendiag/desktop pro           # OpenDiag Pro
pnpm --filter @opendiag/desktop pro:smoke     # the launch smoke test
node --test "packages/desktop/test/*.test.ts"
```

Releasing: [docs/ops/pro-release.md](../../docs/ops/pro-release.md). Owner steps only.

## What it must never do

- Load anything from the internet or from `file://`. The window loads only its own address (`src/security.ts`).
- Add a call between the window and the car that is not in the contract (`src/contract.ts`, `src/pro/contract.ts`). Unknown calls are refused.
- Print, log or commit a signing key or password.
- Weaken a check to ship faster. `src/` is class B and the guard files in it are class A.

## Key files

| Path | What |
|---|---|
| `src/main.ts`, `src/preload.cts` | The window and what it may call |
| `src/security.ts` | What the window may load |
| `src/handlers.ts`, `src/contract.ts` | The read-only calls |
| `src/pro/` | Pro: sessions, jobs, history, update check |
| `pro-ui/` | Pro screens (React) |
| `scripts/` | Build, package, smoke test, release and signing |
