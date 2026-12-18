import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { GROUPS } from "../src/coder/coding/catalogue.ts";
import { FEATURE_TEXT, TERMS, glossaryWords } from "../src/coder/coding/glossary.ts";
import { loadIssues } from "../src/coder/library/issues-data.ts";
import { GUIDES } from "../src/coder/library/guides.ts";
import { byLetter, carRows, searchCars, searchIssues, searchWords, sourceLabel, supportOf } from "../src/coder/library/library.ts";
import { LIBRARY_TABS, pageTitle, parseRoute } from "../src/coder/shell/route.ts";
import type { Chassis } from "../src/lib/cars.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const chassis = JSON.parse(read("../../core/data/vehicles/bmw-chassis.json")) as (Chassis & { brand: string })[];

test("library: the page and each of its tabs have an address that reads back", () => {
  assert.deepEqual(parseRoute("#library"), { page: "library" });
  for (const [id] of LIBRARY_TABS) assert.deepEqual(parseRoute(`#library/${id}`), { page: "library", part: id });
  assert.deepEqual(LIBRARY_TABS.map(([id]) => id), ["cars", "issues", "words", "guides"]);
  for (const h of ["#library/nope", "#library/cars/F30", "#library/"]) assert.equal(parseRoute(h).page, "missing", h);
  assert.equal(pageTitle(parseRoute("#library")), "Library - OpenDiag");
  assert.equal(pageTitle(parseRoute("#library/issues")), "Common issues - Library - OpenDiag");
});

test("library: it is in the sidebar of both apps, and in no section the shells do not draw", () => {
  const g = GROUPS.find((x) => x.id === "library");
  assert.ok(g);
  assert.equal(g.section, "Learn");
  for (const f of ["../src/coder/shell/Coder.tsx", "../src/coder/demo/DemoCoder.tsx"]) {
    assert.match(read(f), /"Learn"/, f);
    assert.match(read(f), /<Library part=\{route\.part\}( demo)? \/>/, f);
  }
});

test("issues: every row has a source, a confidence, a plain line and a unique id", () => {
  const rows = loadIssues();
  assert.ok(rows.length > 500);
  const ids = new Set<string>();
  for (const r of rows) {
    assert.ok(r.source, r.id);
    assert.notEqual(sourceLabel(r.source), "Source not named", `${r.id}: ${r.source}`);
    assert.match(r.confidence, /^(low|medium|high)$/, r.id);
    assert.ok(r.code && r.text.trim().length > 3, r.id);
    assert.ok(!ids.has(r.id), `duplicate ${r.id}`);
    ids.add(r.id);
  }
});

test("issues: nothing is dropped between the data files and the page", () => {
  const count = (dir: string, only?: string[]) =>
    readdirSync(new URL(`../../core/data/${dir}/`, import.meta.url))
      .filter((n) => n.endsWith(".json") && (!only || only.includes(n.replace(".json", ""))))
      .reduce((n, f) => n + (JSON.parse(read(`../../core/data/${dir}/${f}`)) as unknown[]).length, 0);
  assert.equal(loadIssues().length, count("dtc-maker") + count("dtc", ["body", "chassis", "network", "powertrain"]));
});

test("issues: a flagged row stays flagged, and its words are not changed", () => {
  const rows = loadIssues();
  const bmw = JSON.parse(read("../../core/data/dtc-maker/bmw.json")) as { code: string; address: string; text: string; confidence: string }[];
  for (const b of bmw.slice(0, 20)) {
    const r = rows.find((x) => x.make === "bmw" && x.code === b.code && x.address === b.address);
    assert.equal(r?.text, b.text);
    assert.equal(r?.confidence, b.confidence);
  }
  assert.ok(rows.some((r) => r.confidence === "low"));
});

test("issues: search needs every word, takes a code with or without a dash, and filters by make", () => {
  const rows = loadIssues();
  assert.ok(searchIssues(rows, "101F01").some((r) => r.code === "101F01"));
  assert.equal(searchIssues(rows, "101F01")[0]?.code, "101F01", "the exact code comes first");
  assert.ok(searchIssues(rows, "camera").every((r) => `${r.text} ${r.note ?? ""} ${r.code}`.toLowerCase().includes("camera")));
  assert.equal(searchIssues(rows, "zzzz nothing").length, 0);
  assert.ok(searchIssues(rows, "", "toyota").every((r) => r.make === "toyota"));
  assert.ok(searchIssues(rows, "", "toyota").length > 0);
  assert.equal(searchIssues(rows, "").length, rows.length);
  assert.ok(searchIssues(rows, "P-0301").some((r) => r.code === "P0301"));
});

test("cars: every family in the table is listed, and only the F30 has coding pages", () => {
  const rows = carRows(chassis);
  assert.equal(rows.length, chassis.length);
  assert.ok(rows.every((r) => r.years && r.support && r.link));
  assert.deepEqual(rows.filter((r) => r.page === "#lighting").map((r) => r.code), ["F30"]);
  assert.match(supportOf("E46").text, /No coding pages/);
  assert.deepEqual(searchCars(rows, "f30 3 series").map((r) => r.code), ["F30"]);
  assert.ok(searchCars(rows, "", "MINI").every((r) => r.brand === "MINI"));
  assert.ok(searchCars(rows, "", "MINI").length > 0);
  assert.equal(searchCars(rows, "xyzzy").length, 0);
});

test("words: the list is the same tables the hover cards use, sorted A to Z", () => {
  const list = glossaryWords();
  for (const id of Object.keys(TERMS)) assert.ok(list.some((w) => w.id === id), id);
  for (const id of Object.keys(FEATURE_TEXT)) assert.ok(list.some((w) => w.id === id), id);
  const titles = list.map((w) => w.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
  assert.ok(list.every((w) => w.text.length > 10));
  const groups = byLetter(list);
  assert.equal(groups.reduce((n, g) => n + g.items.length, 0), list.length);
  assert.deepEqual(groups.map((g) => g.letter), [...groups.map((g) => g.letter)].sort());
  assert.deepEqual(searchWords(list, "hard clear").map((w) => w.id).slice(0, 1), ["hard-clear"]);
  assert.equal(searchWords(list, "qqqq").length, 0);
});

test("guides: the seven asked for are there, each with steps, and every link goes to a real page", () => {
  assert.deepEqual(GUIDES.map((g) => g.id), ["connect", "read-faults", "clear-faults", "hard-clear", "log-data", "back-up", "coding-pages"]);
  const pages = new Set(["connect", "scan", "sensors", "backups", "lighting"]);
  for (const g of GUIDES) {
    assert.ok(g.steps.length >= 3, g.id);
    if (g.link) assert.ok(pages.has(g.link[1].slice(1)), g.id);
  }
});

test("library: our own rules hold for its files", () => {
  const css = read("../src/coder/library/library.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\blinear\b|transition:\s*all/i);
  for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) assert.doesNotMatch(m[1]!, /\b(width|height|top|left|right|bottom|margin|padding)\b/);
  for (const m of css.matchAll(/animation:\s*([^;}]+)/g)) {
    if (m[1]!.trim() === "none") continue;
    // Entrances fill backwards, last at most 300ms, and move only transform and opacity.
    assert.match(m[1]!, /\b(backwards|both)\b/, m[0]);
    assert.match(m[1]!, /var\(--dur-(enter|2|3)\)/, m[0]);
  }
  for (const m of css.matchAll(/@keyframes[^{]+\{([\s\S]*?)\n\}?(?=@|\n\.|$)/g)) assert.doesNotMatch(m[0], /\b(width|height|top|left|margin|padding)\s*:/);
  for (const f of ["Library.tsx", "guides.ts", "library.ts", "issues-data.ts"]) {
    const t = read(`../src/coder/library/${f}`);
    assert.doesNotMatch(t, /\sstyle=\{/, f);
    assert.doesNotMatch(t, /\bsafe(ly)?\b|brick|guarantee/i, f);
    assert.doesNotMatch(t, /burgertuning|bimmerworld|garagediag|bimmercode|bimmerlink|obdeleven|carista/i, f);
  }
});

test("library: the demo leaves out links to pages only the real coder has", () => {
  const t = read("../src/coder/library/Library.tsx");
  assert.match(t, /demo && c\.page === "#demo"/);
  assert.match(t, /demo && g\.link\[1\] === "#connect"/);
  assert.match(read("../src/coder/demo/DemoCoder.tsx"), /<Library part=\{route\.part\} demo \/>/);
  assert.doesNotMatch(t, /<h1/);
});
