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
| Hero: huge tight left-aligned headline, muted paragraph, filled button plus quiet one, small honest line, a large framed product picture | Same, with our own words. Owner direction: the picture is a drawn OpenDiag dashboard in practice mode (`components/HeroDash.tsx`, `lib/dash.ts`, `dash.css`), laid out like a product-demo hero: text left, window right, cropped a little by the page edge, caption "Product demo · sample data" |
| Motion tokens (.1 to .35s, one easing) | Reuse our tokens. Nothing but transform, opacity and clip-path moves, 300ms at most |

## Skipped, with reasons

- Notice banner: the owner removed it. A test fails if one comes back.
- Colour fades on hover (Parity animates background): our library rule allows only transform, opacity and clip-path, so colour changes are instant.
- Cookie panel, auth overlay and view transitions: not needed here.
- Blog and guides: Parity has no blog code on this machine. They inherit the new header, buttons, accent and spacing; their layout is unchanged.

## Colour

Brand amber `#f5a00a`, hover `#ffb52e`, press `#e08f00`, ink `#1a1300` (tokens `--brand-accent*`). Contrast of the ink on the fill: 8.7 rest, 10.5 hover, 7.1 pressed. Amber on the page: 8.4 to 10.1. The hue sits about 12 degrees yellower than the status warn orange, and a test keeps it apart. Green, orange and red stay for status. Links, focus rings, selected marks and the web app and Pro primary buttons use the amber family. Danger buttons and the armed-write Stop button stay red.

## Home layout

1. Hero: headline, paragraph, two buttons, honest line, and the dashboard picture (beside the text from 1024px, under it and full width below that; fixed 16:11 shape so nothing shifts). Six value tiles, a data-log trace and a battery test result update from a seeded simulation once a second and the trace slides by transform. It stops off screen, in a hidden tab and under reduced motion (still picture). Labelled "Sample data, practice mode". The Logging frame in the showcase shows profiles and a results list instead, so it does not repeat the hero.
2. What it looks like: two columns of the same height (the window has a fixed 7:5 shape and the text column stretches to it; descriptions are stacked so nothing changes the height). Both cross-fade together every 6 seconds. Tabs and arrow keys jump; the loop starts again 9 seconds later. It holds while the pointer or focus is inside, after Pause, and never moves under reduced motion. Automatic changes are not announced.
3. What it can and cannot do.
4. Why we are building this: one large sentence with an amber rule, the rest in a quiet column.
5. How it works: four numbered steps (demo, plug in, scan and review, code with a backup) on a line that draws in once when the section first scrolls into view (scaleX on wide screens, scaleY per step on phones). Each step has a small drawing that pops in once. Without script or under reduced motion the finished picture shows.
6. Cars: four cards with own line drawings (generic body shapes, not real models). BMW F30 is the one Supported car, with an amber edge and chip; the others carry a dashed outline and a Planned chip, and list only generic engine codes and live data. Where there is a pointer, a card lifts 4px and its wheels turn half a turn; the "what works today" lines slide in. A caption says the drawings are generic.
7. What we will never do: a band of large type (flash a control unit, change the mileage, hide an emissions or airbag fault), links to SAFETY.md and LIMITS.md.
8. Help build it: five path cards (Mac beta, add a car's data, review the safety docs, translate, star the repository), each with an icon tile and one button, then a short list of first jobs linking to the good-first-issue label. No counts anywhere.
9. Open source: licence, a Read the code button and a tree of the real top-level folders, each linking to GitHub.
10. Questions: an accordion with real buttons (aria-expanded, aria-controls, labelled regions), a search box, an "n of m" line, and arrow, Home and End keys between questions. The answer opens by clip-path and opacity; no height is animated.

Scroll motion is one hook (`components/Draw.tsx`): the element is marked "wait" before the first paint and "in" the first time it is on screen, once. The rules are in `src/sections.css` and tested in `test/sections.test.ts`.

## Buttons everywhere

Raw `<button>` and hand-made button classes (`lk-btn`, `ex-btn`, `au-btn`, and so on) are gone from the site, the web app and the Pro window. `packages/ui/test/buttons.test.ts` fails on any new one. The allow-list holds tabs, radios, tiles, grid cells and close glyphs, each with a reason. Disabled-while-guarded buttons keep their reason text, and the Stop button stays a red Button.

## Checked

Pro screens (Car, Assisted job, Expert) compared before and after in a browser: layout holds, status colours unchanged, selected choices and the Start button now amber. History, Backup and the Expert panes use the same Button and were covered by the Pro UI tests.

## Reading pages (blog, guides, legal, Mac app)

Read on the live reference site (its blog index and a post, computed styles): 1120px wide frame, 720px article column, 18px text on a 1.7 line, 26px section headings, a 16:9 picture with a 12-14px corner and a faint edge, grey meta line (label, author, date, minutes), underlined links, a thin progress bar under the top edge, quiet breadcrumbs, small footer links. It has no scroll-driven reveals: pages show text at once.

| Reference | OpenDiag |
|---|---|
| Breadcrumbs Home / Blog / Title | Same on posts, the blog list, legal pages and the Mac app page (`Crumbs`, 44px links) |
| 720px column, 18px/1.7, h2 26px, h3 22px | One shared rule for blog bodies and legal pages (`src/reading.css`); 17px and 22px h2 on phones |
| Inline code, code blocks, tables | Chip for inline code, bordered scrolling blocks and tables, muted table heads; focusable when they scroll |
| Tidy header: plain title, dek, label, byline | Balanced title up to 48px, dek 22px, label and byline 15px |
| Index cards: picture, title, one line, meta; underline on hover | Same; the picture also zooms 3% over 300ms (transform only, off under reduced motion) |
| Reading progress bar | Already there; kept (transform only) |
| (none) | Newer and older post links under each post |
| Footer small links | Footer links use the header link type, same 1120px column |
| Guides cards | Library cards lift 2px on hover and underline the title; entry text 18px on a 1.7 line, 68ch |

Reveals: headings, paragraphs and cards already fade up once as they enter (opacity and 8px rise, 250ms, off under reduced motion). The newer/older links and Related posts join them. The hero picture does not wait for a reveal.

Left as is on purpose: our filters stay rounded rectangles (the reference uses pills), links use the amber family, and the mobile bar keeps 44px touch targets (the reference uses 34px).

## Top bar and button comparison (1280 and 390)

Measured both: logo block 46px tall here and 44px there (fixed: 34px button), links and actions 34px tall with 14px sides (action padding was 12px, fixed), corners 9px (were 8 and 10, fixed), weight 500 (was 550, fixed). Hero buttons already matched (46px large, 44px on phones, 10px corners, 550). The mobile hero now starts 40px under the bar instead of 32px.

## First paint (CPU 4x, Slow 4G, reloads with cache off)

- Layout shift: 0.000 over 6 seconds. First paint 1.6-2.3s, and the headline is the largest paint.
- Found and fixed: text below the fold moved 44px about 20ms after the first frame, because the Pause row was removed after mount when the computer asks for reduced motion. The state is now read before the first draw. Re-measured: one layout from the first frame to the end.
- Found and fixed: the page text could reflow when Inter arrived (about 1.9s here). A local stand-in sized like Inter (`Inter Fallback`, reads Arial, downloads nothing) now sits behind Inter.
- Showcase weight: no pictures. CSS 10.2 KB (2.6 KB gzipped), markup about 17 KB in the page, its code is part of the 17.7 KB home script (5.4 KB gzipped). Whole home page: about 196 KB on the wire, 81 KB of it the two fonts.

## Pro window with the shared buttons

Served with `node scripts/pro.ts --web` and read in a browser, Simple and Expert: Car, Faults, Airbag, Assisted job, Coding, Backups, History, Backup file, Settings; Expert panes Faults, Live values, Coding, Raw frames, Scan, Link, Rules, plus Commands and Keys. No clipped labels on any button. Every disabled button has its reason beside it (read only, name needed, passphrase length). Status colours unchanged. No fixes were needed.
