import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { sessionEmail } from "../src/lib/signedin.ts";
import { TARGETS, startTextReveal } from "../src/lib/reveal.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");
const tokens = read("../../ui/src/tokens.css");
const block = (sel: RegExp) => Object.fromEntries([...tokens.match(sel)![1]!.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1]!, m[2]!]));
const dark0 = block(/:root\s*\{([\s\S]*?)\n\}/);
/** Tokens that point at another token (var(--x)) resolve to its colour. */
const refs = Object.fromEntries([...tokens.matchAll(/(--[\w-]+)\s*:\s*var\((--[\w-]+)\)\s*;/g)].map((m) => [m[1]!, m[2]!]));
const dark: Record<string, string> = { ...dark0 };
for (const [k, v] of Object.entries(refs)) if (dark0[v]) dark[k] = dark0[v]!;

const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };

test("brand: the logo yellow, an amber primary with dark ink, with text, links, focus and warnings at AA contrast", () => {
  for (const t of [dark]) {
    assert.equal(t["--brand"], "#edb000");
    for (const name of ["--bg", "--canvas", "--surface", "--border"]) assert.match(t[name]!, /^#([0-9a-f]{2})\1\1$/i, `${name} is a neutral grey`);
    for (const fill of ["--accent", "--accent-hover"]) assert.ok(ratio(t["--on-accent"]!, t[fill]!) >= 4.5, fill);
    for (const name of ["--link", "--accent-text", "--warn", "--alert"]) {
      for (const bg of ["--bg", "--canvas", "--surface"]) assert.ok(ratio(t[name]!, t[bg]!) >= 4.5, `${name} on ${bg}: ${ratio(t[name]!, t[bg]!).toFixed(2)}`);
    }
    for (const bg of ["--bg", "--canvas", "--surface"]) assert.ok(ratio(t["--focus"]!, t[bg]!) >= 3, "focus ring");
    assert.notEqual(t["--warn"], t["--accent"]);
    assert.equal(t["--accent"], t["--brand-accent"]);
  }
});

test("brand: no old blue in the icons, page heads or email", () => {
  const files = ["../public/favicon.svg", "../index.html", "../blog/index.html", "../coder/index.html", "../404.html", "../../desktop/icon.svg", "../../../supabase/build_templates.py", ...readdirSync(rel("../../../supabase/templates")).map((n) => `../../../supabase/templates/${n}`)];
  for (const f of files) assert.doesNotMatch(read(f), /5b8cff|2f5fd8|8fb0ff/i, f);
});

/** Runs public/theme.js against a pretend page. */
function boot(stored: Record<string, string>) {
  const attrs: Record<string, string> = {};
  runInNewContext(read("../public/theme.js"), {
    document: { documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v) } },
    localStorage: { getItem: (k: string) => stored[k] ?? null },
  });
  return attrs;
}

test("theme: always dark, whatever the device or an old saved choice says", () => {
  assert.deepEqual(boot({ "opendiag.theme": "light" }), {});
  assert.deepEqual(boot({ "opendiag.coder.prefs": '{"reduceMotion":true}' }), { "data-motion": "reduce" });
  assert.doesNotMatch(tokens, /data-theme|prefers-color-scheme/);
  const manifest = JSON.parse(read("../public/manifest.webmanifest")) as { theme_color: string; background_color: string };
  assert.equal(manifest.theme_color, dark["--bg"]);
  assert.equal(manifest.background_color, dark["--bg"]);
});

test("theme: every page is dark before any script or style loads, and nothing offers a choice", () => {
  for (const p of ["index.html", "404.html", ...["ui", "coder", "credits", "privacy", "terms", "accessibility", "changelog", "support", "blog"].map((d) => `${d}/index.html`)]) {
    const html = read(`../${p}`);
    assert.match(html, /<meta name="color-scheme" content="dark">/, p);
    assert.match(html, new RegExp(`<meta name="theme-color" content="${dark["--bg"]}">`), p);
    assert.match(html, /<script src="\/theme\.js"><\/script>/, p);
  }
  assert.ok(!existsSync(rel("../src/coder/account/ThemePick.tsx")));
  assert.doesNotMatch(read("../src/coder/account/AccountPage.tsx"), /theme/i);
  assert.doesNotMatch(read("../src/coder/settings/Settings.tsx"), /theme/i);
});

test("signed in: read from the saved session alone", () => {
  assert.equal(sessionEmail(JSON.stringify({ access_token: "t", user: { email: "a@b.co" } })), "a@b.co");
  assert.equal(sessionEmail(JSON.stringify({ access_token: "t" })), "");
  for (const raw of [null, "", "nonsense", "{}", "null", '{"user":{"email":"a@b.co"}}']) assert.equal(sessionEmail(raw), null, String(raw));
  assert.doesNotMatch(read("../src/lib/signedin.ts"), /supabase-js|account\/client/);
});

test("anchored: the page does not bounce past its ends", () => {
  assert.match(read("../../ui/src/ui.css"), /html, body \{ overscroll-behavior: none; \}/);
});

test("text fade-in: does nothing without an observer, hides only what the script marks, and is off for reduced motion", () => {
  assert.equal(typeof startTextReveal(), "function");
  assert.match(TARGETS, /\.ui-pagehead h1/);
  const ui = read("../../ui/src/ui.css");
  assert.match(ui, /\[data-rv="wait"\] \{ opacity: 0; transform: translateY\(8px\); \}/);
  assert.match(ui, /:root\[data-motion="reduce"\] \[data-rv\] \{ opacity: 1; transform: none; \}/);
  assert.match(ui, /prefers-reduced-motion: reduce\)[\s\S]*\[data-rv\] \{ opacity: 1; transform: none; \}/);
});
