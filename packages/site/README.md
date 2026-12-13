# @opendiag/site

The website and the web coder. Run with `pnpm --filter @opendiag/site dev`; tests with `pnpm test` from the repo root.

Each page is an `index.html` here (plus `404.html`), starting from a `src/*-main.tsx` file.

## `src/`

| Folder | What is in it |
| --- | --- |
| `components/` | Pieces of the public pages (`demo/` is the app demo on the home page) |
| `legal/` | Privacy, terms, accessibility, changelog and support |
| `data/` | Text and picture data |
| `lib/` | Small shared helpers |
| `coder/` | The web coder, by feature (below) |

## `src/coder/`

| Folder | What is in it |
| --- | --- |
| `shell/` | App frame, addresses, not-found page, main styles |
| `car/` | Talking to the car. Read only: `gate.ts` is the allowlist |
| `connect/` | Choosing an adapter and first read |
| `scan/` | Whole-car scan, faults, live sensors, battery |
| `coding/` | Features, changes, backups, simulated car, glossary |
| `garage/` | Your cars, overview, recalls |
| `service/` | Service items and service log |
| `logs/` | Recorded sensor logs |
| `records/` | On-device storage and documents |
| `report/` | Car report |
| `settings/` | Settings, about, updates, units, device data |
| `account/` | Sign in and account |
| `demo/` | Demo mode and its sample faults |
