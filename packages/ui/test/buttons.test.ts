// One button language: every action button comes from the Button component in this library.
// Raw <button> elements and hand-made button classes outside the library fail here unless they are
// on the allow-list below, and every entry says why it is not an action button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";

const packages = fileURLToPath(new URL("../../", import.meta.url));
const roots = ["site/src", "app/src", "desktop/pro-ui/src", "lab/src"].map((r) => join(packages, r));

function walk(dir: string, out: string[] = []): string[] {
  let names: string[] = [];
  try { names = readdirSync(dir); } catch { return out; }
  for (const n of names) {
    if (n === "node_modules" || n === "dist") continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out); else if (/\.(tsx|css)$/.test(n)) out.push(p);
  }
  return out;
}
const files = roots.flatMap((r) => walk(r));
const tsx = files.filter((f) => f.endsWith(".tsx"));
const css = files.filter((f) => f.endsWith(".css"));

/** The opening tags of every raw <button> in a source file (quote and brace aware, so `=>` does not end a tag). */
function rawButtons(src: string): string[] {
  const tags: string[] = [];
  for (const m of src.matchAll(/<button\b/g)) {
    let i = m.index! + m[0].length, depth = 0, q = "";
    for (; i < src.length; i++) {
      const c = src[i]!;
      if (q) { if (c === q) q = ""; } else if (c === '"' || c === "'" || (c === "`" )) q = c;
      else if (c === "{") depth++; else if (c === "}") depth--;
      else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
    }
    tags.push(src.slice(m.index!, i + 1));
  }
  return tags;
}

/** Controls that are not action buttons: tabs, toggles, tiles, grid cells, close glyphs. Each has a reason. */
const ALLOW: { match: RegExp; why: string }[] = [
  { match: /role="tab"/, why: "tab of a tab list (selected state, arrow keys), not an action" },
  { match: /className="faq-q"/, why: "accordion trigger (aria-expanded, arrow keys), not an action" },
  { match: /role="radio"/, why: "radio of a radio group, not an action" },
  { match: /className="(frow-b|au-show|co-choice|coder-svc-choice|app-ws app-ws-btn|pro-tile-btn|ex-fold|ex-tg|ex-tg ex-tg-insp|ex-start|ex-x|ex-x ex-intro-x|fl-code ex-hex|co-id ex-hex|dd-id ex-hex)"/, why: "disclosure, choice tile, launcher tile, show-password or close glyph: a widget part with its own shape" },
  { match: /className=\{`(coder-s\$|srs-step|dd-b ex-hex|cd-b ex-hex|cd-cell|lk-way)/, why: "chart legend toggle, step marker, hex cell, bit cell or way picker: a grid or stepper cell" },
  { match: /aria-pressed=\{mode === m\}/, why: "the Simple/Expert segmented switch" },
];

test("no raw <button> outside the library unless it is a tab, a tile or a cell on the allow-list", () => {
  const bad: string[] = [];
  for (const f of tsx) for (const tag of rawButtons(readFileSync(f, "utf8"))) {
    if (!ALLOW.some((a) => a.match.test(tag))) bad.push(`${relative(packages, f)}: ${tag.replace(/\s+/g, " ").slice(0, 110)}`);
  }
  assert.deepEqual(bad, [], "use <Button> (or <IconButton>) from @opendiag/ui, or add an allow-list entry with a reason");
  for (const a of ALLOW) assert.ok(a.why.length > 20);
});

test("no hand-made button classes: the ui-btn classes are only written by the Button component", () => {
  const bad: string[] = [];
  for (const f of tsx) {
    const src = readFileSync(f, "utf8");
    if (/className=[^>]*\bui-btn\b/.test(src)) bad.push(`${relative(packages, f)}: ui-btn class written by hand`);
    // ex-stop and pro-safe-stop stay as plain hooks on a danger Button (tests and docs find the stop control by them); they carry no style.
    for (const old of ["lk-btn", "ex-btn", "ex-link", "au-btn", "au-text", "ui-linkbtn"]) if (new RegExp(`className=[^>]*\\b${old}\\b`).test(src)) bad.push(`${relative(packages, f)}: old button class ${old}`);
  }
  assert.deepEqual(bad, []);
});

test("no stylesheet outside the library defines a button of its own", () => {
  const bad: string[] = [];
  for (const f of css) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/(^|\n)\s*(\.(?:lk-btn|ex-btn|ex-stop|ex-link|au-btn|au-text|pro-safe-stop|ui-btn[\w-]*)\b)[^{]*\{/g)) bad.push(`${relative(packages, f)}: ${m[2]}`);
  }
  assert.deepEqual(bad, [], "button looks live in packages/ui/src/ui.css only");
});

test("the one set: every size and variant the library offers is styled in the library", () => {
  const ui = readFileSync(join(packages, "ui/src/ui.css"), "utf8");
  const btn = readFileSync(join(packages, "ui/src/buttons.tsx"), "utf8");
  for (const v of ["primary", "secondary", "tertiary", "danger", "link"]) assert.match(ui, new RegExp(`\\.ui-btn-${v}\\b`));
  for (const s of ["xs", "sm", "md", "lg"]) assert.match(ui, new RegExp(`\\.ui-btn-${s} \\{`));
  assert.match(ui, /\.ui-btn:disabled/); assert.match(ui, /\.ui-btn:focus-visible/); assert.match(ui, /\.ui-btn\.is-loading/);
  assert.match(btn, /ui-spinner/);
});
