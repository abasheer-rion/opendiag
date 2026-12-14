import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { THEME_COLOR, THEME_KEY, getTheme, getThemeChoice, parseChoice, setTheme } from "../../ui/src/theme.ts";
import { sessionEmail } from "../src/lib/signedin.ts";
import { TARGETS, startTextReveal } from "../src/lib/reveal.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const read = (p: string) => readFileSync(rel(p), "utf8");
const tokens = read("../../ui/src/tokens.css");
const block = (sel: RegExp) => Object.fromEntries([...tokens.match(sel)![1]!.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{6})\b/gi)].map((m) => [m[1]!, m[2]!]));
const dark = block(/:root\s*\{([\s\S]*?)\n\}/);
const light = block(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/);

const lum = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((a, c, i) => a + c * [0.2126, 0.7152, 0.0722][i]!, 0);
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x! + 0.05) / (y! + 0.05); };

test("brand: yellow, with text, links, focus and warnings at AA contrast in both themes", () => {
  for (const t of [dark, light]) {
    assert.equal(t["--accent"], "#edb000");
    for (const fill of ["--accent", "--accent-hover"]) assert.ok(ratio(t["--on-accent"]!, t[fill]!) >= 4.5, fill);
    for (const name of ["--link", "--accent-text", "--warn", "--alert"]) {
      for (const bg of ["--bg", "--canvas", "--surface"]) assert.ok(ratio(t[name]!, t[bg]!) >= 4.5, `${name} on ${bg}: ${ratio(t[name]!, t[bg]!).toFixed(2)}`);
    }
    assert.ok(ratio(t["--accent-text"]!, t["--accent-soft"]!) >= 4.5);
    for (const bg of ["--bg", "--canvas", "--surface"]) assert.ok(ratio(t["--focus"]!, t[bg]!) >= 3, "focus ring");
    assert.notEqual(t["--warn"], t["--accent"]);
  }
});

test("brand: no old blue in the icons, page heads or email", () => {
  const files = ["../public/favicon.svg", "../index.html", "../blog/index.html", "../coder/index.html", "../404.html", "../../desktop/icon.svg", "../../../supabase/build_templates.py", ...readdirSync(rel("../../../supabase/templates")).map((n) => `../../../supabase/templates/${n}`)];
  for (const f of files) assert.doesNotMatch(read(f), /5b8cff|2f5fd8|8fb0ff/i, f);
});

/** Runs public/theme.js against a pretend page. */
function boot(stored: Record<string, string>, deviceLight: boolean) {
  const attrs: Record<string, string> = {};
  runInNewContext(read("../public/theme.js"), {
    document: { documentElement: { setAttribute: (k: string, v: string) => void (attrs[k] = v) }, querySelector: () => ({ setAttribute: (_: string, v: string) => void (attrs.bar = v) }) },
    localStorage: { getItem: (k: string) => stored[k] ?? null },
    matchMedia: () => ({ matches: deviceLight }),
  });
  return attrs;
}

test("theme: follows the device until one is picked, before first paint", () => {
  assert.equal(parseChoice(null), "system");
  assert.equal(boot({}, true)["data-theme"], "light");
  assert.equal(boot({}, false)["data-theme"], "dark");
  assert.equal(boot({ [THEME_KEY]: "dark" }, true)["data-theme"], "dark");
  assert.equal(boot({ [THEME_KEY]: "dark", "opendiag.coder.prefs": '{"systemTheme":"dark"}' }, true)["data-theme"], "light");
  assert.equal(boot({ "opendiag.coder.prefs": '{"reduceMotion":true}' }, false)["data-motion"], "reduce");
  assert.equal(boot({}, true).bar, THEME_COLOR.light);
  assert.equal(THEME_COLOR.light, light["--bg"]);
  assert.equal(THEME_COLOR.dark, dark["--bg"]);
});

test("theme: a picked theme is kept, and System forgets it", () => {
  const data = new Map<string, string>();
  const g = globalThis as Record<string, unknown>;
  g.localStorage = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) };
  g.document = { documentElement: { setAttribute() {} } };
  try {
    setTheme("light");
    assert.equal(getTheme(), "light");
    setTheme("system");
    assert.equal(getThemeChoice(), "system");
    assert.equal(data.size, 0);
  } finally {
    delete g.localStorage;
    delete g.document;
  }
});

test("theme: every page runs theme.js, and only the account page offers the choice", () => {
  for (const p of ["", "ui/", "coder/", "credits/", "privacy/", "terms/", "accessibility/", "changelog/", "support/", "blog/"]) {
    const html = read(`../${p}index.html`);
    assert.match(html, /<script src="\/theme\.js"><\/script>/, p);
    assert.doesNotMatch(html, /data-theme=/, p);
  }
  assert.ok(!existsSync(rel("../src/components/ThemeToggle.tsx")));
  assert.match(read("../src/coder/account/AccountPage.tsx"), /<ThemePick \/>[\s\S]*<ThemePick \/>/, "signed in and signed out");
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
