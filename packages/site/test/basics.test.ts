import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const HOST = "https://opendiag.endyland.com";
const PAGES = ["", "coder/", "blog/", "credits/", "privacy/", "terms/", "accessibility/", "changelog/", "support/", "roadmap/", "why/", "ui/"];

test("basics: security.txt has a private contact and has not run out", () => {
  const t = read("public/.well-known/security.txt");
  assert.match(t, /^Contact: https:\/\/github\.com\/abasheer-rion\/opendiag\/security\/advisories\/new$/m);
  const until = Date.parse(t.match(/^Expires: (.+)$/m)![1]!);
  assert.ok(until > Date.now() && until < Date.now() + 366 * 24 * 3600e3, "renew Expires");
});

test("basics: manifest icons exist", () => {
  const m = JSON.parse(read("public/manifest.webmanifest")) as { icons: { src: string }[] };
  assert.ok(m.icons.length >= 3);
  for (const i of m.icons) assert.ok(existsSync(new URL(`../public${i.src}`, import.meta.url)), i.src);
});

test("basics: headers cover this host only", () => {
  const h = read("public/_headers");
  assert.match(h, /Strict-Transport-Security: max-age=\d{8,}\n/);
  assert.doesNotMatch(h, /includeSubDomains|preload/i);
  for (const name of ["X-Content-Type-Options", "X-Frame-Options", "Referrer-Policy", "Cross-Origin-Opener-Policy"]) assert.ok(h.includes(name), name);
});

test("basics: every page describes itself and says when JavaScript is off", () => {
  for (const p of PAGES) {
    const h = read(`${p}index.html`);
    assert.ok(h.includes(`<link rel="canonical" href="${HOST}/${p}">`), p);
    assert.ok(h.includes(`<meta property="og:url" content="${HOST}/${p}">`), p);
    for (const tag of ['name="description"', 'property="og:title"', 'property="og:description"', 'property="og:image"', 'rel="manifest"', "<noscript>"]) assert.ok(h.includes(tag), `${p} ${tag}`);
  }
  assert.ok(read("404.html").includes("<noscript>"));
  for (const p of PAGES.filter((x) => x !== "ui/")) assert.ok(read("public/sitemap.xml").includes(`<loc>${HOST}/${p}</loc>`), p);
});

test("basics: every page has an error screen", () => {
  for (const f of ["main", "coder-main", "blog-main", "legal-main", "credits-main", "ui-main"]) assert.match(read(`src/${f}.tsx`), /<Crash>/, f);
});

// A missing closing brace once put every later rule inside a phones-only block, unnoticed by every test.
test("basics: every stylesheet closes the blocks it opens", async () => {
  const { readdirSync } = await import("node:fs");
  const root = new URL("../../", import.meta.url);
  const files = readdirSync(root, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".css") && !/node_modules|dist/.test(f));
  assert.ok(files.length > 0);
  for (const f of files) {
    const css = readFileSync(new URL(f, root), "utf8").replace(/\/\*[\s\S]*?\*\/|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "");
    let depth = 0;
    for (const c of css) { depth += c === "{" ? 1 : c === "}" ? -1 : 0; assert.ok(depth >= 0, `${f} closes a block it never opened`); }
    assert.equal(depth, 0, `${f} leaves ${depth} block(s) open`);
  }
});
