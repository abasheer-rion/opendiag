// The home sections below the showcase: how it works, cars, never, help, open source and the questions accordion.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { CARS, FAQS, FIRST_ISSUES, HELP, HOW, NEVER, REPO_TREE, WHY } from "../src/data/content.ts";
import { countLine, faqFocus, filterFaqs, toggled } from "../src/lib/faq.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");
const tokens = read("../../ui/src/tokens.css");

async function html(): Promise<string> {
  const server = await createServer({ root: rel(".."), configFile: false, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] }, plugins: [(await import("@vitejs/plugin-react")).default()] });
  try { const m = (await server.ssrLoadModule("/src/App.tsx")) as { App: () => null }; return renderToStaticMarkup(createElement(m.App)); } finally { await server.close(); }
}

test("sections: every section renders, with its own heading, and none is a plain text block", async () => {
  const h = await html();
  for (const id of ["why", "how", "cars", "never", "help", "open", "faq"]) assert.match(h, new RegExp(`<section id="${id}"`), id);
  assert.match(h, /class="why-pull/);
  assert.equal(h.match(/class="flow-step"/g)?.length, HOW.length);
  assert.equal(HOW.length, 4);
  assert.equal(h.match(/class="car-card rv"/g)?.length, CARS.length);
  assert.equal(h.match(/class="help-card rv"/g)?.length, HELP.length);
  assert.equal(h.match(/class="never-big"/g)?.length, NEVER.length);
  assert.equal(h.match(/class="faq-q"/g)?.length, FAQS.length);
  assert.doesNotMatch(h, /\sstyle=/, "no inline styles");
  assert.doesNotMatch(h, /<details/, "the questions are an accordion, not bare details");
  const heads = [...h.matchAll(/<h([1-3])[\s>]/g)].map((m) => Number(m[1]));
  heads.forEach((x, i) => assert.ok(i === 0 || x <= heads[i - 1]! + 1, `heading levels do not skip: ${heads.join("")}`));
});

test("cars: the F30 is the only supported car, the rest say planned, and nothing implies more", () => {
  assert.deepEqual(CARS.filter((c) => c.status === "Supported").map((c) => c.name), ["BMW F30"]);
  for (const c of CARS.filter((c) => c.status === "Planned")) {
    assert.ok(c.works.every((w) => /generic|standard/i.test(w)), `${c.name} lists only the generic part`);
    assert.match(c.note, /nothing|no model-specific/i);
  }
  assert.match(CARS[0]!.note, /not yet tried on a real car/i);
  assert.ok(CARS.every((c) => ["saloon", "touring", "coupe", "suv"].includes(c.shape)));
});

test("sections: no banned words, no wording about AI, no counts, no maker's marks", async () => {
  const h = await html();
  const text = [h.replace(/<[^>]+>/g, " "), ...CARS.flatMap((c) => [c.name, c.say, c.note, ...c.works]), ...HELP.flatMap((x) => [x.title, x.say, x.linkText]), ...NEVER.flatMap((n) => [n.big, n.say]), ...FIRST_ISSUES.map((f) => f.title), ...REPO_TREE.map((r) => r.what), ...HOW.map((x) => x.say), ...WHY].join(" ");
  assert.doesNotMatch(text, /\bsafe(ly)?\b|brick|guarantee|bimmercode|bimmerlink|obdeleven|carista|parity|\bautel\b|\bxentry\b/i, "banned words");
  assert.doesNotMatch(text, /\bAI\b|\bA\.I\.|assistant|machine learning|chatbot|artificial|\bLLM\b|copilot/i, "no wording about AI");
  assert.doesNotMatch(text, /\b\d[\d,]*\s*(stars|contributors|users|downloads|owners)\b/i, "no made-up counts");
  assert.equal(WHY.join(" ").split(/\s+/).length < 120, true);
});

test("help: every path has a clear button with a real link, and the first-job list goes to the issue labels", async () => {
  const h = await html();
  for (const x of HELP) assert.ok(h.includes(`href="${x.link}"`), x.link);
  assert.ok(h.includes("labels/good%20first%20issue"));
  assert.equal(h.match(/class="first-tag"/g)?.length, FIRST_ISSUES.length);
});

test("faq: search narrows the list by every word, in questions and answers", () => {
  assert.equal(filterFaqs(FAQS, "").length, FAQS.length);
  assert.equal(filterFaqs(FAQS, "   ").length, FAQS.length);
  assert.deepEqual(filterFaqs(FAQS, "free").map((f) => f.q), ["Is it free?"]);
  assert.deepEqual(filterFaqs(FAQS, "vin anywhere").map((f) => f.q), ["Does it send my VIN anywhere?"]);
  assert.deepEqual(filterFaqs(FAQS, "account").map((f) => f.q), ["Does it send my VIN anywhere?", "Do I need an account?"]);
  assert.equal(filterFaqs(FAQS, "zzzz").length, 0);
  assert.equal(countLine(0, 6), "No question matches. Ask it on GitHub.");
  assert.equal(countLine(6, 6), "6 questions");
  assert.equal(countLine(2, 6), "2 of 6 questions");
});

test("faq: arrow keys, Home and End move between questions, and Enter or Space are left to the button", () => {
  assert.equal(faqFocus("ArrowDown", 0, 6), 1);
  assert.equal(faqFocus("ArrowDown", 5, 6), 0);
  assert.equal(faqFocus("ArrowUp", 0, 6), 5);
  assert.equal(faqFocus("Home", 3, 6), 0);
  assert.equal(faqFocus("End", 3, 6), 5);
  assert.equal(faqFocus("Enter", 3, 6), null);
  assert.equal(faqFocus(" ", 3, 6), null);
  assert.equal(faqFocus("ArrowDown", 0, 0), null);
  assert.deepEqual(toggled([], "a"), ["a"]);
  assert.deepEqual(toggled(["a", "b"], "a"), ["b"]);
});

test("faq: buttons carry the accordion roles and each answer is a labelled region", async () => {
  const h = await html();
  assert.equal(h.match(/aria-expanded="false" aria-controls="faq-a-/g)?.length, FAQS.length, "all start closed");
  assert.equal(h.match(/aria-controls="faq-a-\d"/g)?.length, FAQS.length);
  assert.equal(h.match(/role="region" aria-labelledby="faq-q-\d"/g)?.length, FAQS.length);
  assert.match(read("../src/components/Faq.tsx"), /onKeyDown=\{onKey\}/);
  assert.match(read("../src/components/Faq.tsx"), /aria-live="polite"/);
});

test("sections css: tokens only, motion limited to transform, opacity and clip-path in 300ms or less, once, reduced motion honoured", () => {
  const css = read("../src/sections.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "no hex colours");
  assert.doesNotMatch(css, /\blinear\b/);
  assert.doesNotMatch(css, /\bstyle=/);
  for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) {
    if (/^none\b/.test(m[1]!.trim())) continue;
    const props = m[1]!.split(",").map((x) => x.trim().split(/\s+/)[0]);
    assert.ok(props.every((p) => ["opacity", "transform", "clip-path", "grid-template-rows", "visibility"].includes(p!)), `allowed properties: ${m[0]}`);
    for (const d of m[1]!.matchAll(/var\(--(dur-[a-z0-9]+)\)/g)) assert.ok(Number(new RegExp(`--${d[1]}:\\s*(\\d+)ms`).exec(tokens)![1]) <= 300, `${d[1]} is 300ms or less`);
    assert.doesNotMatch(m[1]!, /\b[1-9]\d{2,}ms\b/, "durations come from tokens");
  }
  for (const m of css.matchAll(/animation:\s*([a-z-]+)\s+var\(--(dur-[a-z0-9]+)\)[^;]*/g)) {
    assert.match(m[0], /backwards/, `entrances fill backwards: ${m[0]}`);
    assert.ok(Number(new RegExp(`--${m[2]}:\\s*(\\d+)ms`).exec(tokens)![1]) <= 300);
  }
  for (const m of css.matchAll(/@keyframes [\w-]+ \{([^@]*?\})\s*\}?/g)) assert.doesNotMatch(m[1]!, /\b(width|height|top|left|margin|padding)\s*:/, "keyframes move only transform and opacity");
  assert.doesNotMatch(css, /animation:[^;]*infinite/, "nothing loops");
  assert.match(css, /\.flow\[data-draw="wait"\]::before \{ transform: scaleX\(0\); \}/, "the line starts undrawn only once script has marked it");
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  assert.match(css, /:root\[data-motion="reduce"\]/);
  assert.match(css, /@media \(hover: hover\) and \(pointer: fine\)/, "lift and reveal only where there is a pointer");
  assert.match(css, /\.faq-panel \{[^}]*clip-path: inset\(0 0 100% 0\)/, "the answer opens by clip-path, never by animating height");
  assert.doesNotMatch(css, /transition:[^;}]*\b(height|max-height)\b/);
  assert.match(css, /\.car-link \{[^}]*min-height: 44px/);
  assert.match(css, /\.faq-q \{[^}]*min-height: 60px/);
  assert.match(css, /\.car-art \{[^}]*aspect-ratio: 20 \/ 8/, "the picture has a fixed shape, so nothing shifts");
});

test("sections: the scroll hook marks wait then in once, and leaves reduced motion and no-script alone", () => {
  const src = read("../src/components/Draw.tsx");
  assert.match(src, /useLayoutEffect/, "marked before the first paint");
  assert.match(src, /reduced\(\)/);
  assert.match(src, /dataset\.draw = "wait"/);
  assert.match(src, /dataset\.draw = "in"[\s\S]*io\.disconnect\(\)/, "once");
  assert.doesNotMatch(read("../src/components/Sections.tsx"), /\sstyle=/);
});
