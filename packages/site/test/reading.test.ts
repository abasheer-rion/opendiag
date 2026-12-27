import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const FILES = ["src/reading.css", "src/blog.css", "src/coder/library/library.css"];

test("reading: the shared reading file follows the site's CSS rules", () => {
  for (const f of FILES) {
    const css = strip(read(f));
    assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, `${f}: hex colour`);
    assert.doesNotMatch(css, /\blinear\b/, `${f}: linear`);
    assert.doesNotMatch(css, /transition:\s*all/, f);
    for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) {
      assert.match(m[1]!, /^(transform|opacity|clip-path|none)\b/, `${f}: ${m[0]}`);
      for (const t of m[1]!.matchAll(/(\d+)ms/g)) assert.ok(Number(t[1]) <= 300, `${f}: ${m[0]}`);
    }
  }
});

test("reading: nothing on the reading pages animates on load or flickers", () => {
  assert.doesNotMatch(strip(read("src/reading.css")), /@keyframes|\banimation\s*:/);
  assert.doesNotMatch(strip(read("src/coder/library/library.css")), /@keyframes|\banimation\s*:/);
  // The only keyframe in the blog file is the one-off "copied" pulse, which is transform only.
  const frames = [...strip(read("src/blog.css")).matchAll(/@keyframes[^{]+\{([\s\S]*?\})\s*\}/g)];
  for (const f of frames) assert.doesNotMatch(f[1]!, /\b(width|height|top|left|margin|padding)\b/);
});

test("reading: hover motion is off under reduced motion, in both ways the site turns it off", () => {
  const blog = read("src/blog.css");
  assert.ok(blog.slice(blog.indexOf("@media (prefers-reduced-motion: reduce) { .nr-filters")).split("\n")[0]!.includes(".nr-thumb img { transition: none; }"));
  assert.match(blog, /:root\[data-motion="reduce"\] \.nr-thumb img \{ transition: none; \}/);
  assert.match(blog, /\.nr-card a:hover \.nr-thumb img, \.nr-feature:hover \.nr-thumb img \{ transform: none; \}/);
  const lib = read("src/coder/library/library.css");
  assert.ok(lib.slice(lib.indexOf("@media (prefers-reduced-motion: reduce)")).split("\n")[0]!.includes(".lib-card:hover { transform: none; }"));
  assert.match(lib, /:root\[data-motion="reduce"\] \.lib-card:hover \{ transform: none; \}/);
});

test("reading: one 720px column at 18px on a 1.7 line, with readable code, tables and links", () => {
  const css = read("src/reading.css");
  assert.match(css, /:is\(\.nr-body, \.legal\) \{ font-size: var\(--fs-lg\); line-height: 1\.7; \}/);
  assert.match(css, /h2 \{[^}]*font-size: 26px/);
  assert.match(css, /:not\(pre\) > code/);
  assert.match(css, /\.nr-table \{[^}]*overflow-x: auto/);
  assert.match(css, /text-decoration: underline/);
  assert.match(read("src/blog.css"), /\.nr-head, \.nr-body, \.nr-end, \.nr-adjacent \{ max-width: 720px/);
  // Crumb links keep a 44px target.
  assert.match(css, /\.crumbs ol li a:not\(\.ui-btn\) \{[^}]*min-height: 44px/);
});

test("reading: posts, legal pages and the download page carry breadcrumbs; no inline styles", () => {
  const blog = read("src/Blog.tsx");
  const legal = read("src/legal/Legal.tsx");
  const crumbs = read("src/components/Crumbs.tsx");
  assert.match(blog, /<Crumbs trail=\{\[\{ label: "Home", href: "\/" \}, \{ label: "Blog", href: "\/blog\/" \}, \{ label: post\.title \}\]\} \/>/);
  assert.match(legal, /<Crumbs trail=/);
  for (const k of ["privacy", "terms", "accessibility", "changelog", "support", "download", "roadmap", "why"]) assert.match(legal, new RegExp(`${k}: "`), k);
  assert.match(crumbs, /aria-label="Breadcrumb"/);
  assert.match(crumbs, /aria-current=/);
  for (const t of [blog, legal, crumbs]) assert.doesNotMatch(t, /\sstyle=\{/);
  // Both import the shared reading file after the site file.
  assert.match(blog, /import "\.\/reading\.css";\nimport "\.\/blog\.css";/);
  assert.match(legal, /import "\.\.\/reading\.css";/);
});

test("reading: a post links to the newer and older post, and only to posts that exist", () => {
  const blog = read("src/Blog.tsx");
  assert.match(blog, /rel="prev"/);
  assert.match(blog, /rel="next"/);
  assert.match(blog, /idx > 0 \? POSTS\[idx - 1\]/);
  assert.match(blog, /className="nr-adjacent rv"/);
  assert.match(blog, /className="nr-related rv"/);
  assert.match(read("src/blog.css"), /\.nr-adjacent a\[rel="next"\] \{ grid-column: 2; text-align: right; \}/);
});

test("reading: the footer uses the header's link type and the same column", () => {
  const css = read("src/reading.css");
  assert.match(css, /\.ui-site-foot \{ max-width: 1120px; \}/);
  assert.match(css, /\.foot-links a \{[^}]*font-size: var\(--fs-nav\); font-weight: var\(--fw-button\)/);
});

test("first paint: the showcase reads reduced motion before its first draw, so the Pause row never appears and then goes", () => {
  const sc = read("src/components/Showcase.tsx");
  assert.match(sc, /useState\(reducedNow\)/);
  assert.doesNotMatch(sc, /useState\(false\);\n\s*const tabs/);
});

test("first paint: the Inter stand-in is listed after Inter in both text stacks, so a late font moves nothing", () => {
  const tokens = readFileSync(new URL("../../ui/src/tokens.css", import.meta.url), "utf8");
  assert.match(tokens, /--font-text: "Inter", "Inter Fallback"/);
  assert.match(tokens, /--font-display: "Inter", "Inter Fallback"/);
});

test("top bar: links and actions match the reference at 34px, 14px sides, 9px corners, weight 500", () => {
  const ui = readFileSync(new URL("../../ui/src/ui.css", import.meta.url), "utf8");
  assert.match(ui, /\.ui-site-head \.ui-org-button \{ height: 34px; padding-block: 0; border-radius: 9px; \}/);
  assert.match(ui, /\.ui-site-links a, \.ui-site-drawer a, \.ui-site-actions \.ui-btn \{ border-radius: 9px; font-weight: 500; \}/);
  assert.match(ui, /\.ui-site-actions \.ui-btn \{ height: 34px; padding-inline: 14px; \}/);
  // Phones keep 44px touch targets.
  assert.match(ui, /@media \(max-width: 860px\) \{ \.ui-site-links a, \.ui-site-head \.ui-org-button \{ min-height: 44px; \}/);
});
