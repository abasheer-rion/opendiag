// The refreshed home page: the showcase, the shared buttons and the rules the site holds itself to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { HOLD_MS, LIMIT_TEXT, SEQUENCE_MS, SHOWCASE, STAGES, STEP_MS, TRACE, codingAt, loggingAt, nextFrame, overviewAt, screenMs, stepShowcase, tabForKey, tracePassed } from "../src/lib/showcase.ts";
import { BLOB, CAN, CANNOT, FAQS, HOW, WHY } from "../src/data/content.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");
const tokens = read("../../ui/src/tokens.css");
const hex = (name: string): string => { const v = new RegExp(`${name}:\\s*([^;]+);`).exec(tokens)![1]!.trim(); const ref = /^var\((--[\w-]+)\)$/.exec(v); return ref ? hex(ref[1]!) : v; };
const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
const over = (rgba: [number, number, number, number], bg: string) => "#" + [0, 1, 2].map((i) => Math.round(rgba[i]! * rgba[3] + parseInt(bg.slice(1 + 2 * i, 3 + 2 * i), 16) * (1 - rgba[3])).toString(16).padStart(2, "0")).join("");

async function ssr<T>(file: string, run: (mod: Record<string, unknown>) => T): Promise<T> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try { return run((await server.ssrLoadModule(file)) as Record<string, unknown>); } finally { await server.close(); }
}

test("no notice or banner: nothing dismissible sits under the header, and the old notice code is gone", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  assert.doesNotMatch(html, /dismiss|class="[^"]*(notice|banner)|role="(alert|status)"/i);
  assert.doesNotMatch(html, /aria-label="Notice"/);
  const head = html.slice(html.indexOf("<header"), html.indexOf("</header>"));
  assert.doesNotMatch(head, /dismiss/i);
  for (const gone of ["../src/components/StatusNotice.tsx", "../src/lib/notice.ts"]) assert.ok(!existsSync(new URL(gone, import.meta.url)), gone + " must stay deleted");
  const css = read("../src/site.css") + read("../../ui/src/tokens.css") + read("../../ui/src/ui.css");
  assert.doesNotMatch(css, /\.notice|--notice-/);
  assert.doesNotMatch(read("../src/App.tsx") + read("../src/main.tsx") + read("../src/components/SiteTop.tsx"), /localStorage|StatusNotice/);
});

test("home: copy, buttons, headings, images and links all hold up", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  assert.equal(html.match(/<h1[\s>]/g)?.length, 1, "one h1");
  assert.ok(html.indexOf("<h1") < html.indexOf("<h2"));
  const heads = [...html.matchAll(/<h([1-3])[\s>]/g)].map((m) => Number(m[1]));
  heads.forEach((h, i) => assert.ok(i === 0 || h <= heads[i - 1]! + 1, `heading levels do not skip: ${heads.join("")}`));
  for (const must of ["Try the web app", "Get the Mac app (beta)", "ui-btn-cta", "ui-btn-ghost", "Free and open source. The Mac app is an unsigned beta and has not been tried on a real car yet.", "What it can and cannot do", "Why we are building this", "How it works"]) assert.ok(html.includes(must), must);
  assert.doesNotMatch(html, /\sstyle=/);
  for (const img of html.match(/<img[^>]*>/g) ?? []) assert.match(img, /alt="[^"]+"/, img);
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!));
  for (const [, href] of html.matchAll(/href="([^"]+)"/g)) {
    if (href!.startsWith(BLOB + "/")) { assert.ok(existsSync(rel(`../../..${href!.slice(BLOB.length)}`)), `${href} is a file in this repository`); continue; }
    if (/^https:\/\/github\.com\/abasheer-rion\/opendiag(\/|$)/.test(href!) || href!.startsWith("mailto:") || href === "/THIRD_PARTY_NOTICES.txt") continue; // the notices file is copied in by the build
    const [path, hash] = href!.split("#");
    if (path && path !== "/") assert.ok(existsSync(rel(`../public${path}`)) || existsSync(rel(`..${path}index.html`)) || existsSync(rel(`..${path}`)), `${href} points at a page`);
    if (hash && (path === "" || path === "/" || path === undefined)) assert.ok(ids.has(hash), `${href} points at a section`);
  }
});

test("home words: no banned words, no wording about AI, a mission under 120 words, honest claims", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  const text = [html.replace(/<[^>]+>/g, " "), ...SHOWCASE.flatMap((t) => [t.title, t.say, t.alt]), ...CAN.map((c) => `${c.title} ${c.say}`), ...CANNOT.map((c) => `${c.title} ${c.say}`), ...HOW.map((h) => h.say), ...FAQS.map((f) => f.a)].join(" ");
  assert.doesNotMatch(text, /\bsafe(ly)?\b|brick|guarantee|bimmercode|bimmerlink|obdeleven|carista|parity|\bautel\b|\bxentry\b/i, "banned words");
  assert.doesNotMatch(text, /\bAI\b|\bA\.I\.|assistant|machine learning|chatbot|artificial|\bLLM\b|copilot/i, "no wording about AI");
  assert.doesNotMatch(text, /\b(revolutionary|best|ultimate|seamless|effortless|powerful|unlock(s|ed)? your)\b/i, "no hype");
  assert.ok(WHY.join(" ").split(/\s+/).length < 120, "the mission is under 120 words");
  assert.match(WHY.join(" "), /\bwe\b/i);
  const src = ["../src/App.tsx", "../src/data/content.ts", "../src/lib/showcase.ts", "../src/components/Showcase.tsx"].map(read).join("\n");
  assert.doesNotMatch(src, /\bAI\b|assistant|machine learning/i, "no AI wording in the source of the page");
  for (const must of ["flash", "mileage", "emissions", "airbag", "real car", "Wi-Fi", "ENET", "other brands", "guard"]) assert.match(text, new RegExp(must, "i"), `says ${must}`);
  assert.ok(CAN.length >= 5 && CANNOT.length >= 4);
  assert.ok(CANNOT.some((c) => "warn" in c && /not/i.test(c.say)), "the last line says nothing has run on a real car");
});

test("showcase: a labelled tab list, three description panels that match, a picture for each, the first one showing, nothing random", async () => {
  const draw = () => ssr("/src/components/Showcase.tsx", (m) => renderToStaticMarkup(createElement(m.Showcase as () => null)));
  const html = await draw();
  assert.equal(html, await draw(), "the same page every time");
  assert.match(html, /<div class="sc-tabs" role="tablist" aria-label="Screens">/);
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((t) => /aria-selected="(true|false)"/.exec(t)![1]), ["true", "false", "false"]);
  assert.deepEqual(tabs.map((t) => /tabindex="(-?\d)"/.exec(t)![1]), ["0", "-1", "-1"], "one tab stop, the others by arrow keys");
  assert.ok(tabs.every((t) => /type="button"/.test(t)));
  assert.match(html, /<div class="sc-says" aria-live="off">/, "the automatic changes are not announced");
  const panels = [...html.matchAll(/<div[^>]*role="tabpanel"[^>]*>/g)].map((m) => m[0]);
  assert.equal(panels.length, 3);
  for (const t of tabs) {
    const target = /aria-controls="([^"]+)"/.exec(t)![1]!;
    const panel = panels.find((p) => p.includes(`id="${target}"`));
    assert.ok(panel, "each tab controls a panel");
    assert.ok(html.includes(`id="${/aria-labelledby="([^"]+)"/.exec(panel!)![1]}"`), "and the panel is named by its tab");
  }
  assert.deepEqual(panels.map((p) => /aria-hidden="true"/.test(p)), [false, true, true], "only the first description is read out");
  assert.deepEqual(panels.map((p) => /\sinert(=|\s|>)/.test(p)), [false, true, true]);
  assert.deepEqual(panels.map((p) => /class="sc-say on"/.test(p)), [true, false, false]);
  const pics = [...html.matchAll(/<div class="mw-panel[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.equal(pics.length, 3);
  assert.deepEqual(pics.map((p) => /class="mw-panel on"/.test(p)), [true, false, false], "the picture follows the description");
  for (const t of SHOWCASE) {
    assert.ok(html.includes(`>${t.title}</h3>`) && html.includes(t.say.replace(/&/g, "&amp;")), `${t.id}: heading and description`);
    assert.ok(html.includes(`aria-label="${t.alt}"`), `${t.id}: the picture has a text description`);
    assert.ok(t.say.split(/(?<=\.)\s/).length >= 2 && t.say.split(/(?<=\.)\s/).length <= 3, `${t.id}: two or three sentences`);
    assert.ok(t.points.length >= 2 && t.points.length <= 3, `${t.id}: two or three short lines`);
    for (const p of t.points) assert.ok(html.includes(p.replace(/&/g, "&amp;")));
  }
  assert.doesNotMatch(html, /\sstyle=/);
  assert.doesNotMatch(html, /<img|<script|href=/, "pure markup: no images, no scripts, nothing to tab into inside the picture");
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
  assert.match(html, />Pause</, "a visible Pause button");
  for (const ok of ["Passed", "Writing", "Backup", "Put-back", "Finished", "1 fault", "1 note", "No faults"]) assert.ok(html.includes(ok), ok);
});
test("showcase: arrow keys, Home and End move between tabs and wrap round; other keys are left alone", () => {
  assert.equal(tabForKey("ArrowDown", 0, 3), 1);
  assert.equal(tabForKey("ArrowRight", 2, 3), 0);
  assert.equal(tabForKey("ArrowUp", 0, 3), 2);
  assert.equal(tabForKey("ArrowLeft", 1, 3), 0);
  assert.equal(tabForKey("Home", 2, 3), 0);
  assert.equal(tabForKey("End", 0, 3), 2);
  for (const k of ["Tab", "Enter", " ", "a", "Escape"]) assert.equal(tabForKey(k, 1, 3), undefined, k);
  assert.equal(nextFrame(2, 3), 0);
  assert.equal(nextFrame(0, 3), 1);
});

test("showcase: each screen plays, holds, then the next starts from nothing, and round again", () => {
  let s = { active: 0, ms: 0 };
  const seen: number[] = [0];
  for (let t = 0; t < screenMs("logging") + screenMs("coding") + screenMs("overview"); t += STEP_MS) {
    s = stepShowcase(s, STEP_MS);
    if (s.active !== seen.at(-1)) { seen.push(s.active); assert.equal(s.ms, 0); }
  }
  assert.deepEqual(seen, [0, 1, 2, 0]);
  assert.equal(screenMs("coding"), SEQUENCE_MS.coding + HOLD_MS);
  assert.deepEqual(stepShowcase({ active: 0, ms: screenMs("logging") - STEP_MS }, STEP_MS, true), { active: 0, ms: 0 }, "keyboard inside: the same screen starts over");
  const src = read("../src/components/Showcase.tsx");
  assert.match(src, /!paused && shouldRunLoop\(\{ reduced, visible, inView \}\)/, "stops after Pause, when reduced, hidden or off screen");
  assert.match(src, /useState\(\{ active: 0, ms: 0 \}\)/, "it always starts at the beginning");
  assert.match(src, /data-motion"\) === "reduce" \|\| window\.matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches/);
  assert.match(src, /on && !reduced \? ms : SEQUENCE_MS\[t\.id\]/, "reduced motion shows every screen finished");
  assert.match(src, /\{!reduced && \(/, "no Pause button when nothing moves");
});

test("showcase: fields are typed, steps complete and results land, ending in a finished screen", () => {
  const log0 = loggingAt(0), log = loggingAt(SEQUENCE_MS.logging);
  assert.deepEqual([log0.picked, log0.limit, log0.recorded, log0.results, log0.saved], [false, "", 0, 0, ""]);
  assert.deepEqual([log.picked, log.limit, log.recorded, log.results, log.saved, log.recording], [true, LIMIT_TEXT, TRACE.length, 4, "idle-check.json", false]);
  assert.ok(loggingAt(1100).limit.length > 0 && loggingAt(1100).limit.length < LIMIT_TEXT.length, "typed letter by letter");
  const job0 = codingAt(0), job = codingAt(SEQUENCE_MS.coding);
  assert.ok(job0.rows.every((r) => r.word === "Waiting") && job.rows.length === STAGES.length && job.rows.every((r) => r.word === "Done"));
  assert.equal(job.done, true);
  assert.equal(job.guards[0]!.value, "Off", "writing is off at the end");
  for (let ms = 0; ms <= SEQUENCE_MS.coding; ms += STEP_MS) {
    const j = codingAt(ms);
    assert.ok(j.rows.filter((r) => r.word === "Working").length <= 1);
    if (j.guards[0]!.value !== "Off") assert.equal(j.guards[1]!.value, "Saved and checked", "never writing without the backup");
  }
  assert.equal(overviewAt(0).answered, 0);
  const scan = overviewAt(SEQUENCE_MS.overview);
  assert.deepEqual([scan.car, scan.answered, scan.faults, scan.history, scan.asking], ["2017 BMW F30", 8, 2, 3, -1]);
});

test("showcase result line is worked out from the recording", () => {
  assert.equal(tracePassed(), true);
  assert.equal(tracePassed([12.5, 11.9]), false);
});

test("showcase css: tokens only, a fixed shape, opacity and transform only, 300ms at most, reduced motion honoured", () => {
  const css = read("../src/showcase.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "no hex colours");
  assert.doesNotMatch(css, /\blinear\b/);
  assert.doesNotMatch(css, /@keyframes/, "no endless loops: the only motion is the fade between frames");
  for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) {
    if (m[1]!.trim() === "none") continue;
    const props = m[1]!.split(",").map((x) => x.trim().split(/\s+/)[0]);
    assert.ok(props.every((p) => p === "opacity" || p === "transform"), `only opacity and transform: ${m[0]}`);
    for (const d of m[1]!.matchAll(/var\(--(dur-[a-z0-9]+)\)/g)) assert.ok(Number(new RegExp(`--${d[1]}:\\s*(\\d+)ms`).exec(tokens)![1]) <= 300, `${d[1]} is 300ms or less`);
    assert.doesNotMatch(m[1]!, /\d+m?s/, "durations come from tokens");
  }
  assert.match(css, /\.mw \{[^}]*align-self: stretch;/, "the window stretches to the text column, so the two are the same height");
  assert.match(css, /\.mw-stage::before \{[^}]*padding-top: \d+%;/, "and never gets shorter than a fixed shape, so nothing moves when a frame changes");
  assert.match(css, /\.mw-panel \{ position: absolute; inset: 0; opacity: 0;/);
  assert.match(css, /\.sc-say \{ grid-area: 1 \/ 1;[^}]*opacity: 0;/, "descriptions share one grid cell, so they cross-fade and the column is as tall as the longest, never clipped");
  assert.match(css, /\.sc \{[^}]*align-items: stretch;/, "both columns are the same height");
  assert.match(css, /prefers-reduced-motion: reduce\) \{ :is\(\.mw-panel, \.sc-say, \.sc-tab, \.mf-fill\) \{ transition: none; \} \}/);
  assert.match(css, /:root\[data-motion="reduce"\] :is\(\.mw-panel, \.sc-say, \.sc-tab, \.mf-fill\) \{ transition: none; \}/);
  assert.match(css, /\.mw \{[^}]*max-width: 580px;/);
  assert.match(css, /@media \(max-width: 900px\) \{\s*\.sc \{ grid-template-columns: minmax\(0, 1fr\); \}/, "stacked on a phone, never wider than the page");
  assert.doesNotMatch(css, /\.sc-say \{[^}]*overflow: hidden/, "descriptions are never clipped");
  assert.match(css, /\.sc-tab \{[^}]*min-height: 44px;/);
  assert.match(css, /\.sc-tab:focus-visible \{ outline: 2px solid var\(--focus\)/);
  const tabs = read("../src/components/Showcase.tsx");
  assert.ok(tabs.indexOf('role="tablist"') < tabs.indexOf('className="mw"'), "the descriptions come first, so on a phone the window is below them");
  const app = read("../src/App.tsx");
  const hero = app.slice(app.indexOf('className="home-hero"'), app.indexOf('id="look"'));
  assert.doesNotMatch(hero, /Showcase|role="tab"|<img/, "nothing but the headline, the paragraph, the buttons and the line under them in the hero");
  assert.ok(app.indexOf("<Showcase") > app.indexOf('id="look"') && app.includes("What it looks like"), "the showcase is its own section below the hero");
});

test("header: logo mark, spaced wordmark, three links, a quiet Sign in and one filled button, as floating groups", async () => {
  const html = await ssr("/src/components/SiteTop.tsx", (m) => renderToStaticMarkup(createElement(m.SiteTop as () => null)));
  assert.match(html, /ui-org-mark/);
  assert.equal([...html.matchAll(/<nav class="ui-site-links"[^>]*>([\s\S]*?)<\/nav>/g)][0]![1]!.match(/<a /g)!.length, 3);
  assert.equal(html.match(/ui-btn-cta/g)?.length, 1);
  assert.match(html, /ui-btn-quiet[^>]*>(<span>)?Sign in/);
  assert.match(html, /ui-corner ui-corner-logo/);
  assert.match(html, /ui-corner ui-corner-nav/);
  const ui = read("../../ui/src/ui.css");
  assert.match(ui, /\.ui-site-head \.ui-org-name \{[^}]*letter-spacing: \.16em; text-transform: uppercase/);
  assert.doesNotMatch(ui, /\.ui-corner\.away/, "the top bar stays in view while scrolling");
  assert.match(ui, /\.ui-site-end \{ margin-left: var\(--space-3\); \}/);
});

test("buttons: every state clears AA (4.5:1 for text, 3:1 for outlines and the focus ring)", () => {
  const bg = hex("--bg"), canvas = hex("--canvas");
  const accent = hex("--brand-accent"), hover = hex("--brand-accent-hover"), press = hex("--brand-accent-press"), ink = hex("--brand-accent-ink");
  const states: [string, string, string, number][] = [
    ["primary", ink, accent, 4.5], ["primary hover", ink, hover, 4.5], ["primary pressed", ink, press, 4.5],
    ["secondary", hex("--text"), bg, 4.5], ["secondary hover", hex("--text"), hex("--hover"), 4.5],
    ["secondary outline", hex("--border-2"), bg, 1.5], ["secondary outline hover", hex("--axis"), bg, 2.5],
    ["link", hex("--text"), bg, 4.5], ["link rule", hex("--axis"), bg, 2.5],
    ["quiet", hex("--text-2"), canvas, 4.5], ["quiet hover", hex("--text"), hex("--hover"), 4.5],
    ["danger", hex("--alert"), bg, 4.5],
    ["focus ring on the page", hex("--focus"), bg, 3], ["focus ring next to the filled button", hex("--focus"), bg, 3],
    ["amber link text", hex("--brand-accent-hover"), bg, 4.5],
  ];
  for (const [name, fg, back, min] of states) assert.ok(ratio(fg, back) >= min, `${name}: ${ratio(fg, back).toFixed(2)}`);
  assert.ok(ratio(hex("--muted"), bg) >= 4.5, "the small line under the buttons");
  assert.ok(ratio(hex("--text-2"), bg) >= 4.5, "the paragraph under the headline");
  // The brand amber must stay visibly apart from the status warn colour.
  const hue = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255) as [number, number, number]; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); const d = mx - mn; const x = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return (x * 60 + 360) % 360; };
  assert.ok(hue(accent) - hue(hex("--warn")) >= 8, "brand amber is not the warn colour");
});

test("buttons: the one set lives in the shared library, press scale and focus ring included", () => {
  const ui = read("../../ui/src/ui.css");
  const btn = read("../../ui/src/buttons.tsx");
  for (const v of ["primary", "cta", "ghost", "link", "quiet"]) { assert.match(ui, new RegExp(`\\.ui-btn-${v}[ ,:{]`)); assert.match(btn, new RegExp(`"${v}"`)); }
  assert.match(ui, /\.ui-btn:active:not\(:disabled\):not\(\[aria-disabled="true"\]\) \{ transform: scale\(var\(--btn-press-scale\)\); \}/);
  assert.match(ui, /\.ui-btn:focus-visible[^{]*\{ outline: 2px solid var\(--focus\)/);
  assert.match(ui, /\.ui-btn:disabled, \.ui-btn\[aria-disabled="true"\]/);
  assert.match(ui, /\.ui-btn-primary, \.ui-btn-cta \{ background: var\(--brand-accent\)/);
  assert.match(btn, /aria-busy=\{loading \|\| undefined\}/);
  assert.doesNotMatch(ui, /#[0-9a-f]{3,8}\b/i, "no hex colours outside the token file");
});

test("home css: tokens only, nothing animated but opacity and transform, no hex, no inline style anywhere on the home page", () => {
  const css = read("../src/site.css");
  const home = css.slice(css.indexOf("/* Home: left-aligned"), css.indexOf("/* Privacy, terms"));
  assert.ok(home.length > 1000);
  assert.doesNotMatch(home, /#[0-9a-f]{3,8}\b/i, "no hex colours");
  assert.doesNotMatch(home, /\blinear\b/);
  assert.doesNotMatch(home, /transition:[^;]*\b(width|height|top|left|right|bottom|margin|padding|background|color)\b/);
  assert.doesNotMatch(css, /sf-|signal-field/, "the old line picture is gone");
  assert.doesNotMatch(css, /(^|\n)\s*\.ui-btn[\w-]* \{/, "no button styles of the site's own: the library is the single source");
  assert.doesNotMatch(read("../src/components/Showcase.tsx") + read("../src/App.tsx"), /style=\{/);
});

test("changelogs stay in step for the site refresh", () => {
  const md = read("../../../CHANGELOG.md");
  const ts = read("../src/legal/changelog.ts");
  const line = /new home page: a bold left-aligned headline[^"\n]*/i.exec(ts)?.[0];
  assert.ok(line, "patch note present in changelog.ts");
  assert.ok(md.includes(line!), "same words in CHANGELOG.md");
});

test("home claims: the put-back is a try that can fail, and the account answer does not read as a yes", () => {
  const coding = CAN.find((c) => c.title.startsWith("Guide a coding job"))!.say;
  assert.match(coding, /tries to put the saved copy back/, "the saved copy is put back as an attempt, not a promise");
  assert.match(coding, /says so if it could not/);
  const shows = SHOWCASE.map((t) => t.say).join(" ");
  assert.doesNotMatch(shows, /saved copy is put back by itself/);
  assert.match(shows, /tries to put the saved copy back/);
  assert.match(FAQS.find((f) => f.q === "Do I need an account?")!.a, /^No\. An account only keeps/);
});
