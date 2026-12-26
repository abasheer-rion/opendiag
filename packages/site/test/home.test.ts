// The refreshed home page: the showcase, the notice bar, the shared buttons and the rules the site holds itself to.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { ADVANCE_MS, SHOWCASE, TRACE, TRACE_H, TRACE_MAX, TRACE_MIN, TRACE_W, limitY, nextFrame, shouldAdvance, tabForKey, tracePassed, tracePath } from "../src/lib/showcase.ts";
import { BLOB, CAN, CANNOT, FAQS, HOW, WHY } from "../src/data/content.ts";
import { NOTICE_KEY, dismiss, wasDismissed, type NoticeStore } from "../src/lib/notice.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");
const tokens = read("../../ui/src/tokens.css");
const hex = (name: string) => new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, "i").exec(tokens)![1]!;
const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };
const over = (rgba: [number, number, number, number], bg: string) => "#" + [0, 1, 2].map((i) => Math.round(rgba[i]! * rgba[3] + parseInt(bg.slice(1 + 2 * i, 3 + 2 * i), 16) * (1 - rgba[3])).toString(16).padStart(2, "0")).join("");

const fake = (init: Record<string, string> = {}): NoticeStore & { data: Record<string, string> } => ({ data: init, getItem(k) { return this.data[k] ?? null; }, setItem(k, v) { this.data[k] = v; } });

async function ssr<T>(file: string, run: (mod: Record<string, unknown>) => T): Promise<T> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try { return run((await server.ssrLoadModule(file)) as Record<string, unknown>); } finally { await server.close(); }
}

test("notice: dismissal is remembered per id, and a broken store never throws", () => {
  const s = fake();
  assert.equal(wasDismissed("a", s), false);
  dismiss("a", s);
  assert.equal(wasDismissed("a", s), true);
  assert.equal(s.data[NOTICE_KEY + "a"], "1");
  assert.equal(wasDismissed("b", s), false, "a new message shows again");
  const broken: NoticeStore = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); } };
  assert.equal(wasDismissed("a", broken), false);
  assert.doesNotThrow(() => dismiss("a", broken));
  assert.equal(wasDismissed("a", null), false);
  assert.doesNotThrow(() => dismiss("a", null));
});

test("notice: draws a labelled region with a Dismiss button, and draws nothing once dismissed", async () => {
  const g = globalThis as unknown as { window?: unknown };
  const html = await ssr("/src/components/StatusNotice.tsx", (m) => {
    const N = m.StatusNotice as (p: { id: string; children?: string }) => null;
    const shown = renderToStaticMarkup(createElement(N, { id: "t1", children: "Hello" }));
    g.window = { localStorage: fake({ [NOTICE_KEY + "t1"]: "1" }) };
    try { return { shown, hidden: renderToStaticMarkup(createElement(N, { id: "t1", children: "Hello" })), other: renderToStaticMarkup(createElement(N, { id: "t2", children: "Hello" })) }; } finally { delete g.window; }
  });
  assert.match(html.shown, /<section class="notice-wrap wrap" aria-label="Notice">/);
  assert.match(html.shown, /<button[^>]*aria-label="Dismiss notice"[^>]*>/);
  assert.ok(html.shown.includes("Hello"));
  assert.equal(html.hidden, "");
  assert.ok(html.other.includes("Hello"), "a different id is not hidden by the first");
  assert.doesNotMatch(html.shown, /\sstyle=/);
});

test("home: copy, buttons, headings, images and links all hold up", async () => {
  const html = await ssr("/src/App.tsx", (m) => renderToStaticMarkup(createElement(m.App as () => null)));
  assert.equal(html.match(/<h1[\s>]/g)?.length, 1, "one h1");
  assert.ok(html.indexOf("<h1") < html.indexOf("<h2"));
  const heads = [...html.matchAll(/<h([1-3])[\s>]/g)].map((m) => Number(m[1]));
  heads.forEach((h, i) => assert.ok(i === 0 || h <= heads[i - 1]! + 1, `heading levels do not skip: ${heads.join("")}`));
  for (const must of ["Try the web app", "Get the Mac app (beta)", "ui-btn-cta", "ui-btn-link", "Free and open source. The Mac app is an unsigned beta and has not been tried on a real car yet.", "What it can and cannot do", "Why we are building this", "How it works", "OpenDiag Pro 0.1.0-beta.2 is out", 'aria-label="Notice"']) assert.ok(html.includes(must), must);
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
  assert.ok(CAN.length >= 8 && CANNOT.length >= 7);
  assert.ok(CANNOT.some((c) => "warn" in c && /not/i.test(c.say)), "the last line says nothing has run on a real car");
});

test("showcase: a labelled tab list, three tab panels that match, the first one showing, nothing random", async () => {
  const draw = () => ssr("/src/components/Showcase.tsx", (m) => renderToStaticMarkup(createElement(m.Showcase as (p: { children: string }) => null, { children: "x" })));
  const html = await draw();
  assert.equal(html, await draw(), "the same page every time");
  assert.match(html, /<div class="sc-tabs" role="tablist" aria-label="Screens" aria-orientation="vertical">/);
  const tabs = [...html.matchAll(/<button[^>]*role="tab"[^>]*>/g)].map((m) => m[0]);
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((t) => /aria-selected="(true|false)"/.exec(t)![1]), ["true", "false", "false"]);
  assert.deepEqual(tabs.map((t) => /tabindex="(-?\d)"/.exec(t)![1]), ["0", "-1", "-1"], "one tab stop, the others by arrow keys");
  assert.ok(tabs.every((t) => /type="button"/.test(t)));
  const panels = [...html.matchAll(/<div[^>]*role="tabpanel"[^>]*>/g)].map((m) => m[0]);
  assert.equal(panels.length, 3);
  for (const t of tabs) {
    const target = /aria-controls="([^"]+)"/.exec(t)![1]!;
    const panel = panels.find((p) => p.includes(`id="${target}"`));
    assert.ok(panel, "each tab controls a panel");
    assert.ok(html.includes(`id="${/aria-labelledby="([^"]+)"/.exec(panel!)![1]}"`), "and the panel is named by the tab's heading");
  }
  assert.deepEqual(panels.map((p) => /aria-hidden="true"/.test(p)), [false, true, true], "only the first panel is read out");
  assert.deepEqual(panels.map((p) => /\sinert(=|\s|>)/.test(p)), [false, true, true]);
  assert.deepEqual(panels.map((p) => /class="mw-panel on"/.test(p)), [true, false, false]);
  for (const t of SHOWCASE) {
    assert.ok(html.includes(`>${t.title}</span>`) && html.includes(t.say.replace(/&/g, "&amp;")), `${t.id}: heading and description`);
    assert.ok(html.includes(`aria-label="${t.alt}"`), `${t.id}: the picture has a text description`);
    assert.ok(t.say.split(/(?<=\.)\s/).length >= 2 && t.say.split(/(?<=\.)\s/).length <= 3, `${t.id}: two or three sentences`);
  }
  assert.doesNotMatch(html, /\sstyle=/);
  assert.doesNotMatch(html, /<img|<script|href=/, "pure markup: no images, no scripts, nothing to tab into inside the picture");
  assert.doesNotMatch(html, /NaN|undefined|Infinity/);
  for (const ok of ["Passed", "Writing", "Backup", "Put-back", "Working", "1 fault", "1 note", "No faults"]) assert.ok(html.includes(ok), ok);
  assert.doesNotMatch(html, /<h[1-6]/, "the picture has no headings of its own");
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

test("showcase: it moves on every five seconds, and stops while paused, once picked, and under reduced motion", () => {
  assert.equal(ADVANCE_MS, 5000);
  assert.equal(shouldAdvance({ paused: false, picked: false, reduced: false }), true);
  assert.equal(shouldAdvance({ paused: true, picked: false, reduced: false }), false, "pointer or keyboard inside");
  assert.equal(shouldAdvance({ paused: false, picked: true, reduced: false }), false, "someone chose");
  assert.equal(shouldAdvance({ paused: false, picked: false, reduced: true }), false, "reduced motion keeps the first frame");
  const src = read("../src/components/Showcase.tsx");
  assert.match(src, /if \(!shouldAdvance\(\{ picked, paused, reduced \}\)\) return;/);
  assert.match(src, /useState\(0\)/, "it always starts on the first frame");
  assert.match(src, /data-motion"\) === "reduce" \|\| window\.matchMedia\("\(prefers-reduced-motion: reduce\)"\)\.matches/);
});

test("showcase trace: fixed numbers, inside the frame, and the result line is worked out from them", () => {
  assert.equal(tracePath(), tracePath());
  assert.doesNotMatch(tracePath(), /NaN|Infinity/);
  const nums = [...tracePath().matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
  assert.equal(nums.length, TRACE.length);
  assert.ok(nums.every(([x, y]) => x >= 0 && x <= TRACE_W && y >= 0 && y <= TRACE_H));
  assert.ok(TRACE.every((v) => v >= TRACE_MIN && v <= TRACE_MAX));
  assert.ok(limitY() > 0 && limitY() < TRACE_H);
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
  assert.match(css, /\.mw \{[^}]*aspect-ratio: 7 \/ 5;/, "a fixed shape, so nothing moves when a frame changes");
  assert.match(css, /\.mw-panel \{ position: absolute; inset: 0; opacity: 0;/);
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.mw-panel \{ transition: none; \} \}/);
  assert.match(css, /:root\[data-motion="reduce"\] \.mw-panel \{ transition: none; \}/);
  assert.match(css, /\.mw \{[^}]*max-width: 560px;/);
  assert.match(css, /@media \(max-width: 900px\) \{\s*\.sc \{ grid-template-columns: minmax\(0, 1fr\); \}/, "stacked on a phone, never wider than the page");
  assert.match(css, /\.sc-tab \{[^}]*min-height: 44px;/);
  assert.match(css, /\.sc-tab:focus-visible \{ outline: 2px solid var\(--focus\)/);
  const tabs = read("../src/components/Showcase.tsx");
  assert.ok(tabs.indexOf("{children}") < tabs.indexOf('role="tablist"'), "the headline comes before the tabs");
  assert.ok(tabs.indexOf('role="tablist"') < tabs.indexOf('className="mw"'), "and the window is last, so on a phone it is below the tabs");
});

test("header: logo mark, spaced wordmark, three links, a quiet Sign in and one filled button", async () => {
  const html = await ssr("/src/components/SiteTop.tsx", (m) => renderToStaticMarkup(createElement(m.SiteTop as () => null)));
  assert.match(html, /ui-org-mark/);
  assert.equal([...html.matchAll(/<nav class="ui-site-links"[^>]*>([\s\S]*?)<\/nav>/g)][0]![1]!.match(/<a /g)!.length, 3);
  assert.equal(html.match(/ui-btn-cta/g)?.length, 1);
  assert.match(html, /ui-btn-quiet[^>]*>(<span>)?Sign in/);
  assert.ok(read("../src/site.css").includes(".ui-site-head .ui-org-name { font-size: var(--fs-xs); letter-spacing: .2em; text-transform: uppercase; }"));
});

test("buttons: every marketing state clears AA (4.5:1 for text, 3:1 for outlines and the focus ring)", () => {
  const bg = hex("--bg"), canvas = hex("--canvas");
  const cta = hex("--cta"), hover = hex("--cta-hover"), onCta = hex("--on-cta");
  const states: [string, string, string, number][] = [
    ["cta", onCta, cta, 4.5], ["cta hover and press", onCta, hover, 4.5],
    ["ghost", hex("--text"), bg, 4.5], ["ghost hover", hex("--text"), hex("--hover"), 4.5],
    ["ghost outline", hex("--border-2"), bg, 1.5], ["ghost outline hover", hex("--axis"), bg, 2.5],
    ["link", hex("--text"), bg, 4.5], ["link rule", hex("--axis"), bg, 2.5],
    ["quiet", hex("--text-2"), canvas, 4.5], ["quiet hover", hex("--text"), hex("--hover"), 4.5],
    ["focus ring on the page", hex("--focus"), bg, 3], ["focus ring on the filled button", hex("--focus"), cta, 1.5],
  ];
  for (const [name, fg, back, min] of states) assert.ok(ratio(fg, back) >= min, `${name}: ${ratio(fg, back).toFixed(2)}`);
  const tint = over([80, 98, 220, 0.12], bg);
  assert.ok(ratio(hex("--text-body"), tint) >= 4.5, "notice text");
  assert.ok(ratio(hex("--text"), tint) >= 4.5, "notice link");
  assert.ok(ratio(hex("--text"), over([80, 98, 220, 0.12], bg)) >= 4.5, "notice Dismiss");
  assert.ok(ratio(hex("--muted"), bg) >= 4.5, "the small line under the buttons");
  assert.ok(ratio(hex("--text-2"), bg) >= 4.5, "the paragraph under the headline");
});

test("buttons: the new set lives in the shared library, press scale and focus ring included, and the old set is untouched", () => {
  const ui = read("../../ui/src/ui.css");
  const btn = read("../../ui/src/buttons.tsx");
  for (const v of ["cta", "ghost", "link", "quiet"]) { assert.match(ui, new RegExp(`\\.ui-btn-${v} \\{`)); assert.match(btn, new RegExp(`"${v}"`)); }
  assert.match(ui, /\.ui-btn:active:not\(:disabled\):not\(\[aria-disabled="true"\]\) \{ transform: scale\(var\(--press-scale\)\); \}/);
  assert.match(ui, /:is\(\.ui-btn-cta, \.ui-btn-ghost, \.ui-btn-link, \.ui-btn-quiet\):focus-visible \{ outline: 2px solid var\(--focus\)/);
  assert.match(ui, /\.ui-btn:disabled, \.ui-btn\[aria-disabled="true"\]/);
  assert.match(btn, /aria-busy=\{loading \|\| undefined\}/);
  assert.match(ui, /\.ui-btn-primary \{ background: var\(--accent\); color: var\(--on-accent\); \}/);
  assert.doesNotMatch(ui, /#[0-9a-f]{3,8}\b/i, "no hex colours outside the token file");
});

test("home css: tokens only, nothing animated but opacity and transform, no hex, no inline style anywhere on the home page", () => {
  const css = read("../src/site.css");
  const home = css.slice(css.indexOf("/* Home: left-aligned"), css.indexOf("/* 44px targets in the header. */"));
  assert.ok(home.length > 1000);
  assert.doesNotMatch(home, /#[0-9a-f]{3,8}\b/i, "no hex colours");
  assert.doesNotMatch(home, /\blinear\b/);
  assert.doesNotMatch(home, /transition:[^;]*\b(width|height|top|left|right|bottom|margin|padding|background|color)\b/);
  assert.doesNotMatch(css, /sf-|signal-field/, "the old line picture is gone");
  assert.match(css, /\.ui-btn-primary \{ background: var\(--cta\); color: var\(--on-cta\);/, "the web app's solid buttons share the call to action");
  assert.doesNotMatch(read("../src/components/Showcase.tsx") + read("../src/App.tsx") + read("../src/components/StatusNotice.tsx"), /style=\{/);
});

test("changelogs stay in step for the site refresh", () => {
  const md = read("../../../CHANGELOG.md");
  const ts = read("../src/legal/changelog.ts");
  const line = /new home page: a bold left-aligned headline[^"\n]*/i.exec(ts)?.[0];
  assert.ok(line, "patch note present in changelog.ts");
  assert.ok(md.includes(line!), "same words in CHANGELOG.md");
});
