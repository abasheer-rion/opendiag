# Site refresh: what changed and why

Owner asks (26 Dec 2026): the website should have the energy of paritytrading.app, the top bar of Parity, and every OpenDiag button should mimic Parity's buttons, set once in the shared UI library. The brand accent is the amber of the logo, not blue.

No text, logo, picture or code is copied. Only measured sizes, spacing and behaviour.

## What was read

- The owner's Parity repo on this machine (`web/src`): the app tokens, `ui.css` buttons, `motion.tsx`, the top bar. It holds the app only. It has no marketing home, no blog and no marketing header.
- The live marketing site (paritytrading.app) in the browser: the floating header groups, `.btn`, the hero, motion variables. Measured values are below.

## Adopted

| Parity pattern | OpenDiag |
|---|---|
| Header is two fixed floating groups (brand left, links and actions right), 16px from the edges, 4px padding, 12px corners | `SiteHeader` in `packages/ui`: same shape. Links 34px tall, 14px, weight 550, 9-10px corners; a thin divider before the actions |
| Groups turn into frosted pills after the page moves, slide up and fade while reading down, return on the first scroll up, and stay shown while focus is inside | Same behaviour, opacity and transform only (the frost is a layer that fades in) |
| On a phone the wide links and the divider go | They go into a menu panel with 44px rows; the filled button stays in the bar |
| Buttons: 10px corners, weight 550, 1px edge, 46px large, scale .985 on press, arrow nudges 3px on hover, 44px on phones | One `Button` in `packages/ui`: sizes xs 28 (dense Pro tools), sm 34, md 40, lg 46; variants primary, secondary, tertiary, link, danger (old names cta, ghost, outline, quiet stay as aliases) |
| Hero: huge tight left-aligned headline, muted paragraph, filled button plus quiet one, small honest line, calm line picture | Same, with our own words and a line picture made from sine waves (`lib/signal.ts`) |
| Motion tokens (.1 to .35s, one easing) | Reuse our tokens. Nothing but transform, opacity and clip-path moves, 300ms at most |

## Skipped, with reasons

- Notice banner: the owner removed it. A test fails if one comes back.
- Colour fades on hover (Parity animates background): our library rule allows only transform, opacity and clip-path, so colour changes are instant.
- Cookie panel, auth overlay and view transitions: not needed here.
- Blog and guides: Parity has no blog code on this machine. They inherit the new header, buttons, accent and spacing; their layout is unchanged.

## Colour

Brand amber `#f5a00a`, hover `#ffb52e`, press `#e08f00`, ink `#1a1300` (tokens `--brand-accent*`). Contrast of the ink on the fill: 8.7 rest, 10.5 hover, 7.1 pressed. Amber on the page: 8.4 to 10.1. The hue sits about 12 degrees yellower than the status warn orange, and a test keeps it apart. Green, orange and red stay for status. Links, focus rings, selected marks and the web app and Pro primary buttons use the amber family. Danger buttons and the armed-write Stop button stay red.

## Home layout

1. Hero: headline, paragraph, two buttons, honest line, line picture. Nothing else.
2. What it looks like: two columns of the same height (the window has a fixed 7:5 shape and the text column stretches to it; descriptions are stacked so nothing changes the height). Both cross-fade together every 6 seconds. Tabs and arrow keys jump; the loop starts again 9 seconds later. It holds while the pointer or focus is inside, after Pause, and never moves under reduced motion. Automatic changes are not announced.
3. What it can and cannot do. 4. Why we are building this. 5. How it works, cars, help, questions.

## Buttons everywhere

Raw `<button>` and hand-made button classes (`lk-btn`, `ex-btn`, `au-btn`, and so on) are gone from the site, the web app and the Pro window. `packages/ui/test/buttons.test.ts` fails on any new one. The allow-list holds tabs, radios, tiles, grid cells and close glyphs, each with a reason. Disabled-while-guarded buttons keep their reason text, and the Stop button stays a red Button.

## Checked

Pro screens (Car, Assisted job, Expert) compared before and after in a browser: layout holds, status colours unchanged, selected choices and the Start button now amber. History, Backup and the Expert panes use the same Button and were covered by the Pro UI tests.
