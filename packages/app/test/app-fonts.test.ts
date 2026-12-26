import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const ALLOWED = new Set(["Inter", "Inter Fallback", "Roboto Mono"]);
const UI = "../../ui/src";

function families(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/font-family\s*:\s*([^;}]+)/gi)) out.push(m[1]!.trim());
  for (const m of text.matchAll(/(?<![-\w])font\s*:\s*([^;}]+)/gi)) {
    const v = m[1]!.trim();
    if (v === "inherit") continue;
    out.push(v.replace(/^.*?\d+(?:\.\d+)?(?:px|rem|em|%)(?:\s*\/\s*[\d.]+(?:px|rem|em)?)?\s*/, ""));
  }
  return out;
}

const CSS = [`${UI}/tokens.css`, `${UI}/ui.css`, `${UI}/fonts.css`, "../src/app.css"];

test("fonts (app): faces are declared through tokens, only Inter and Roboto Mono lead", () => {
  for (const f of CSS) {
    for (const fam of families(readFileSync(rel(f), "utf8"))) {
      // `var(--font-text)` style references are fine; real declarations must start with an allowed family.
      if (/^var\(/.test(fam)) continue;
      const first = fam.split(",")[0]!.trim().replace(/["']/g, "");
      assert.ok(ALLOWED.has(first), `${f}: unexpected font "${fam}"`);
    }
  }
  const tokens = readFileSync(rel(`${UI}/tokens.css`), "utf8");
  assert.match(tokens, /--font-text:\s*"Inter"/);
  assert.match(tokens, /--font-mono:\s*"Roboto Mono"/);
});

test("fonts (app): no remote font requests anywhere", () => {
  for (const f of CSS) {
    assert.doesNotMatch(readFileSync(rel(f), "utf8"), /fonts\.googleapis|fonts\.gstatic|https?:\/\/[^"')\s]*\.(woff2?|ttf|otf)/i, f);
  }
});

test("fonts (app): the font files and both licence texts ship with the library", () => {
  const files = readdirSync(rel(`${UI}/fonts`));
  for (const n of ["OFL-Inter.txt", "OFL-Roboto-Mono.txt"]) assert.ok(files.includes(n), n);
  assert.ok(files.some((f) => /^inter.*\.woff2$/i.test(f)), "an Inter woff2");
  assert.ok(files.some((f) => /roboto-mono.*\.woff2$/i.test(f)), "a Roboto Mono woff2");
  const css = readFileSync(rel(`${UI}/fonts.css`), "utf8");
  for (const m of css.matchAll(/url\(["']?([^)"']+)["']?\)/g)) assert.ok(existsSync(rel(`${UI}/${m[1]}`)), m[1]);
  for (const x of css.matchAll(/@font-face\s*\{[^}]*\}/g)) if (!/Inter Fallback/.test(x[0])) assert.match(x[0], /font-display:\s*swap/);
});

test("fonts (app): the old font is gone from the app", () => {
  assert.ok(!existsSync(rel("../src/fonts")), "packages/app/src/fonts should be moved to _to_delete");
});
