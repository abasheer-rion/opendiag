import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const src = fileURLToPath(new URL("../src/", import.meta.url));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "");
const tokens = strip(readFileSync(join(src, "tokens.css"), "utf8"));
const ui = strip(readFileSync(join(src, "ui.css"), "utf8"));

const defined = (css: string) => new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!));
const used = (css: string) => new Set([...css.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]!));

test("tokens: every var(--x) used in ui.css is defined in tokens.css", () => {
  const have = defined(tokens);
  const missing = [...used(ui)].filter((v) => !have.has(v) && !/^--c$/.test(v));
  assert.deepEqual(missing, [], `undefined in tokens.css: ${missing.join(", ")}`);
});

test("tokens: --c (series colour) is only ever set by the ser-N and swatch classes", () => {
  const setters = [...ui.matchAll(/([^{}]+)\{[^{}]*--c\s*:/g)].map((m) => m[1]!.trim());
  assert.ok(setters.length > 0);
  for (const s of setters) assert.match(s, /^(\.ser-\d|\.sw-[\w-]+)/);
});

test("tokens: every var(--x) used in tokens.css itself is defined", () => {
  const have = defined(tokens);
  for (const v of used(tokens)) assert.ok(have.has(v), `undefined: ${v}`);
});

test("tokens: both themes define the same colour names", () => {
  const dark = tokens.match(/:root\s*\{([\s\S]*?)\n\}/)![1]!;
  const light = tokens.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/)![1]!;
  const colourNames = (b: string) => [...b.matchAll(/(--[\w-]+)\s*:\s*(?:#|rgb)/g)].map((m) => m[1]!);
  const l = new Set(colourNames(light));
  for (const n of colourNames(dark)) {
    if (n.startsWith("--series") || n === "--scrim") continue;
    assert.ok(l.has(n), `light theme lacks ${n}`);
  }
});

test("tokens: dark is the default theme and the series palette has eight colours in both themes", () => {
  assert.match(tokens, /:root\s*\{\s*color-scheme:\s*dark/);
  for (const block of [tokens.match(/:root\s*\{([\s\S]*?)\n\}/)![1]!, tokens.match(/:root\[data-theme="light"\]\s*\{([\s\S]*?)\n\}/)![1]!]) {
    for (let i = 1; i <= 8; i++) assert.match(block, new RegExp(`--series-${i}:\\s*#[0-9a-f]{6}`, "i"));
  }
});

test("motion: ui.css has a reduced-motion block that shortens animations and transitions", () => {
  const m = ui.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*)\}\s*$/);
  assert.ok(m, "reduced-motion block must exist (at the end of ui.css)");
  assert.match(m![1]!, /animation-duration/);
  assert.match(m![1]!, /transition-duration/);
});

test("motion: no raw durations in components, no linear, no transition: all", () => {
  const rest = ui.replace(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]*$/, "");
  assert.doesNotMatch(rest, /\d(ms|s)\b/, "durations must come from tokens (var(--dur-*))");
  assert.doesNotMatch(rest, /\blinear\b/);
  assert.doesNotMatch(rest, /transition\s*:\s*all\b/);
});

test("motion: only transform, opacity and clip-path are transitioned or keyframed", () => {
  const ok = new Set(["transform", "opacity", "clip-path"]);
  for (const m of ui.matchAll(/transition(?:-property)?\s*:\s*([^;}]+)/g)) {
    for (const part of m[1]!.split(/,(?![^(]*\))/)) {
      const name = part.trim().split(/\s+/)[0]!;
      if (name && !/^(var\(|\d)/.test(name)) assert.ok(ok.has(name), `transitions ${name}`);
    }
  }
  for (const k of ui.matchAll(/@keyframes\s+[\w-]+\s*\{((?:[^{}]*\{[^{}]*\})*)\s*\}/g)) {
    for (const d of k[1]!.matchAll(/([\w-]+)\s*:/g)) assert.ok(ok.has(d[1]!), `keyframes animate ${d[1]}`);
  }
});

test("motion: timings follow the rules (press .97 over 150ms, pop .95, exit shorter than enter, stagger 30ms)", () => {
  assert.match(tokens, /--press-scale:\s*\.97/);
  assert.match(tokens, /--pop-scale:\s*\.95/);
  assert.match(tokens, /--dur-press:\s*150ms/);
  assert.match(tokens, /--stagger:\s*30ms/);
  const ms = (n: string) => Number(tokens.match(new RegExp(`--${n}:\\s*(\\d+)ms`))![1]);
  assert.ok(ms("dur-exit") <= ms("dur-enter") * 0.85 && ms("dur-exit") >= ms("dur-enter") * 0.75, "exit should be about 80% of enter");
  for (const n of ["dur-1", "dur-2", "dur-3", "dur-4", "dur-press", "dur-enter", "dur-exit"]) assert.ok(ms(n) <= 300, `${n} over 300ms`);
});

test("source: no inline style attributes, no Mercury values, no money or good/bad colours", () => {
  const files = readdirSync(src).filter((f) => /\.(tsx?|css)$/.test(f));
  for (const f of files) {
    const text = readFileSync(join(src, f), "utf8");
    if (f.endsWith(".tsx")) assert.doesNotMatch(text, /\sstyle=\{/, `${f} writes a style attribute`);
    assert.doesNotMatch(text, /mercury|--ds-/i, `${f} mentions Mercury`);
    assert.doesNotMatch(text, /\bMoney\b|--good\b|--bad\b/, `${f} has money or good/bad`);
  }
});

test("fonts: Inter and Roboto Mono are self-hosted with their OFL texts, and no other family is declared", () => {
  for (const f of ["inter-latin-wght-normal.woff2", "roboto-mono-latin-wght-normal.woff2", "OFL-Inter.txt", "OFL-Roboto-Mono.txt"]) assert.ok(existsSync(join(src, "fonts", f)), f);
  const faces = readFileSync(join(src, "fonts.css"), "utf8");
  assert.deepEqual([...faces.matchAll(/font-family:\s*"([^"]+)"/g)].map((m) => m[1]).sort(), ["Inter", "Roboto Mono"]);
  assert.doesNotMatch(faces, /https?:\/\//);
  assert.match(readFileSync(join(src, "fonts", "OFL-Inter.txt"), "utf8"), /SIL OPEN FONT LICENSE/i);
  assert.match(readFileSync(join(src, "fonts", "OFL-Roboto-Mono.txt"), "utf8"), /SIL OPEN FONT LICENSE/i);
});
