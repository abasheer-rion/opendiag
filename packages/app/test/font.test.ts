import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const FONT = "IBM Plex Mono";

// Every place that may declare a font: app styles, app TSX (inline styles), website template.
const FILES = [
  "../src/styles.css",
  "../src/App.tsx",
  "../src/ui.tsx",
  "../src/icons.tsx",
  "../../../web/index.template.html",
];

function families(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/font-family\s*:\s*([^;}]+)/gi)) out.push(m[1]!.trim());
  // The `font:` shorthand also sets the family. Take what follows the size (and optional line height).
  for (const m of text.matchAll(/(?<![-\w])font\s*:\s*([^;}]+)/gi)) {
    const v = m[1]!.trim();
    if (v === "inherit") continue;
    out.push(v.replace(/^.*?\d+(?:\.\d+)?(?:px|rem|em|%)(?:\s*\/\s*[\d.]+(?:px|rem|em)?)?\s*/, ""));
  }
  return out;
}

test("font: only the one self-hosted family is ever declared", () => {
  for (const f of FILES) {
    for (const fam of families(readFileSync(rel(f), "utf8"))) {
      const first = fam.split(",")[0]!.trim().replace(/["']/g, "");
      assert.equal(first, FONT, `${f}: unexpected font "${fam}"`);
      assert.doesNotMatch(fam, /ui-|-apple-system|Helvetica|Arial|system-ui/i, `${f}: system stack in "${fam}"`);
    }
  }
});

test("font: no remote font requests", () => {
  for (const f of FILES) {
    const t = readFileSync(rel(f), "utf8");
    assert.doesNotMatch(t, /fonts\.googleapis|fonts\.gstatic|https?:\/\/[^"')\s]*\.(woff2?|ttf|otf)/i, f);
  }
});

test("font: two weights, swap, files and licence shipped for app and website", () => {
  for (const f of ["../src/styles.css", "../../../web/index.template.html"]) {
    const t = readFileSync(rel(f), "utf8");
    const faces = [...t.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]);
    assert.equal(faces.length, 2, f);
    assert.deepEqual(faces.map((x) => /font-weight:\s*(\d+)/.exec(x)![1]).sort(), ["400", "600"], f);
    for (const x of faces) assert.match(x, /font-display:\s*swap/);
    assert.doesNotMatch(t, /font-weight:\s*(?!400|600)\d+/, `${f}: only weights 400 and 600`);
  }
  for (const d of ["../src/fonts", "../../../web/fonts"]) {
    for (const n of ["OFL.txt", "ibm-plex-mono-latin-400-normal.woff2", "ibm-plex-mono-latin-600-normal.woff2"]) {
      assert.ok(existsSync(rel(`${d}/${n}`)), `${d}/${n}`);
    }
  }
});

test("font: no boxes or shadows in app styles", () => {
  const css = readFileSync(rel("../src/styles.css"), "utf8");
  assert.doesNotMatch(css, /box-shadow|border:\s*1px solid/);
});
