import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const files = {
  app: join(here, "..", "src", "app.css"),
  ui: join(here, "..", "..", "ui", "src", "ui.css"),
};

const LAYOUT = /^(width|height|min-width|max-width|min-height|max-height|top|left|right|bottom|margin|padding|font-size|inset|all)\b/;

function stripComments(s: string): string {
  return s.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** Properties named by transition declarations and inside @keyframes bodies. */
function animatedProps(css: string): string[] {
  const out: string[] = [];
  for (const m of css.matchAll(/transition(?:-property)?\s*:\s*([^;}]+)/g)) {
    for (const part of (m[1] as string).split(/,(?![^(]*\))/)) {
      const name = part.trim().split(/\s+/)[0] as string;
      if (name) out.push(name);
    }
  }
  for (const k of css.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    for (const d of (k[1] as string).matchAll(/([\w-]+)\s*:/g)) out.push(d[1] as string);
  }
  return out;
}

for (const [name, path] of Object.entries(files)) {
  const css = stripComments(readFileSync(path, "utf8"));

  test(`motion (${name}): no layout property is animated or transitioned`, () => {
    const props = animatedProps(css);
    assert.ok(props.length > 0, "expected some motion");
    for (const p of props) assert.ok(!LAYOUT.test(p), `animates layout property: ${p}`);
    assert.doesNotMatch(css, /transition\s*:\s*all\b/);
  });

  test(`motion (${name}): has a reduced-motion block`, () => {
    assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  });

  test(`motion (${name}): nothing longer than 300ms and no linear easing`, () => {
    for (const m of css.matchAll(/(\d*\.?\d+)(ms|s)\b/g)) {
      const ms = m[2] === "s" ? Number(m[1]) * 1000 : Number(m[1]);
      assert.ok(ms <= 300, `duration over 300ms: ${m[0]}`);
    }
    assert.doesNotMatch(css, /(?:transition|animation)[^;}]*\blinear\b/);
  });
}

test("motion (app): timings live in one place (the library tokens), as CSS variables", () => {
  const tokens = stripComments(readFileSync(join(here, "..", "..", "ui", "src", "tokens.css"), "utf8"));
  for (const v of ["--dur-press", "--dur-enter", "--dur-exit", "--dur-screen", "--stagger"]) assert.match(tokens, new RegExp(`${v}:`));
  for (const f of [files.app, files.ui]) {
    const css = stripComments(readFileSync(f, "utf8"));
    const rest = css.replace(/:root\s*\{[^}]*\}/g, "").replace(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*$/, "");
    assert.doesNotMatch(rest, /\d(ms|s)\b/, f);
  }
});
