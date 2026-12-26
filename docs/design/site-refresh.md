# Site refresh: before and after

Owner ask (26 Dec 2026): refresh the main website so its buttons and energy are like paritytrading.app. We copy the feel and the button style. No text, logo, picture or code is copied.

## What the reference does (measured at 1280 and 390 wide)

- Near-black page, a faint blue-violet glow at the top, one hero picture made of thin flowing lines.
- Headline: about 61px, weight 650, letter spacing -0.04em, left-aligned, white. One muted paragraph under it.
- Primary button: solid blue (rgb 62 108 230), white text, 46px tall, 10px corners, weight 550. Secondary: text with an underline.
- A small muted line under the buttons.
- Header: logo mark and spaced wordmark on the left, three text links, a quiet "Log in" and a filled "Sign up" (34px, 9px corners).
- A dismissible notice bar: blue-tinted rounded panel, outline "Dismiss" button.
- On a phone the header keeps only the essentials and the buttons go full width.

## Before (this repo, main)

| Part | Before |
|---|---|
| Hero | Centred, 18-character headline at weight 400, screenshot inside the hero, two neutral buttons |
| Buttons | Neutral light fill, 6px corners, 40 to 48px tall. No blue call to action |
| Header | Five links, GitHub, Sign in and Try demo, plain name |
| Notice | None |
| Graphic | None |
| Home sections | Cards, cars, help, questions. No "how it works" |

## After

| Part | After |
|---|---|
| Hero | Left-aligned, up to 64px, weight 650, -0.04em. One paragraph, one primary, one underlined link, one small honest line |
| Buttons | New set in `packages/ui`: `cta` (solid blue-violet, 10px corners), `ghost` (outline), `link` (underlined text), `quiet` (plain text). Press scale .97 over 150ms, focus ring, disabled, loading |
| Header | Logo mark, spaced wordmark, three links (Web app, Mac app, Blog), quiet Sign in, filled "Try the web app" |
| Notice | `StatusNotice`: dismissible, remembers in this browser, labelled region, takes no extra space once gone, no layout jump |
| Graphic | 150 seeded thin lines plus one stepped "reading" trace, inline SVG, three groups drifting by transform only, off for reduced motion |
| Home sections | What it does, How it works (new), Cars, Help, Questions on one spacing and type scale |

## Decisions

- Corners are 10px, like the reference and our "rounded rectangle" rule, not full pills.
- New tokens only: `--cta`, `--cta-hover`, `--on-cta`, `--glow`, `--glow-soft`, `--notice-bg`, `--notice-border`, `--fw-display`. No hex outside the token file.
- The app and the Pro window keep their current buttons. The new variants are additions, so nothing there changes. Moving them is a later, separate step with its own screenshots.
- Copy stays honest: BMW F30 first, open source, Mac app is an unsigned beta, not yet tried on a real car.
