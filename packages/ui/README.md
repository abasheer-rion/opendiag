# ui

The shared look: colours and spacing (tokens), buttons, tables, charts, the page frame and icons. Source only: the apps import it, there is nothing to build here.

## Run its tests

```
node --test "packages/ui/test/*.test.ts"
```

See the pieces on the gallery page of the site (`pnpm site:dev`, then the UI page).

## What it must never do

- Talk to a car or to the network.
- Hold app logic or data. It is looks only.
- Use a second font or a loud colour: the style is plain and dark ([docs/archive/design/ui/ui-spec.md](../../docs/archive/design/ui/ui-spec.md)).

## Key files

| Path | What |
|---|---|
| `src/index.ts` | What is exported |
| `src/tokens.css`, `src/ui.css`, `src/styles.css` | The tokens and styles |
| `src/tiles.tsx`, `src/table.tsx`, `src/charts.tsx` | The main building blocks |
| `src/shell.tsx`, `src/site.tsx` | The page frames |
