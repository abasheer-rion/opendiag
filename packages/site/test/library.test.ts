import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { GROUPS } from "../src/coder/coding/catalogue.ts";
import { FEATURE_TEXT, TERMS, glossaryWords } from "../src/coder/coding/glossary.ts";
import { loadIssues } from "../src/coder/library/issues-data.ts";
import { FEATURED, GUIDES, REAL_ONLY_LINKS, guideFor } from "../src/coder/library/guides.ts";
import {
  KINDS, baseEntries, byMake, carRows, entryDetail, entryHref, featuredEntries, issueEntries, parseEntryPart, searchEntries, sections, sourceLabel, supportOf,
} from "../src/coder/library/library.ts";
import { SYSTEMS } from "../src/coder/library/systems.ts";
import { WORD_PAGES, WORD_TOPICS } from "../src/coder/library/words.ts";
import { LIBRARY_TABS, pageTitle, parseRoute } from "../src/coder/shell/route.ts";
import type { Chassis } from "../src/lib/cars.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const chassis = JSON.parse(read("../../core/data/vehicles/bmw-chassis.json")) as (Chassis & { brand: string })[];
const issues = loadIssues();
const cars = carRows(chassis);
const base = (demo = false) => baseEntries(glossaryWords(), cars, demo);
const everything = (demo = false) => [...base(demo), ...issueEntries(issues)];

test("library: the index, its older tab addresses and every entry have an address that reads back", () => {
  assert.deepEqual(parseRoute("#library"), { page: "library" });
  for (const [id] of LIBRARY_TABS) assert.deepEqual(parseRoute(`#library/${id}`), { page: "library", part: id });
  assert.deepEqual(parseRoute("#library/word/dtc"), { page: "library", part: "word/dtc" });
  assert.deepEqual(parseRoute("#library/car/f30"), { page: "library", part: "car/f30" });
  assert.deepEqual(parseRoute("#library/issue/bmw-12-101f01"), { page: "library", part: "issue/bmw-12-101f01" });
  assert.deepEqual(parseRoute("#library/guide/start-here"), { page: "library", part: "guide/start-here" });
  for (const h of ["#library/nope", "#library/word", "#library/word/", "#library/thing/dtc", "#library/word/A B", "#library/word/dtc/x", "#library/cars/F30"]) assert.equal(parseRoute(h).page, "missing", h);
  assert.equal(pageTitle(parseRoute("#library")), "Library - OpenDiag");
  assert.equal(pageTitle(parseRoute("#library/issues")), "Common issues - Library - OpenDiag");
  assert.equal(pageTitle(parseRoute("#library/word/dtc"), entryDetail("word/dtc")), "What is a fault code? - Library - OpenDiag");
  assert.equal(entryDetail("car/f30"), "F30: what OpenDiag knows");
  assert.equal(entryDetail("issue/bmw-12-101f01"), "Issue 101F01");
});

test("library: a trailing slash opens the index, not a missing page", () => {
  assert.deepEqual(parseRoute("#library/"), { page: "library" });
  assert.equal(parseRoute("#library/").page, "library");
  // Only the Library has this: other pages keep treating a stray slash as unknown.
  assert.equal(parseRoute("#scan/").page, "missing");
  assert.deepEqual(parseRoute("#library/", "overview", GROUPS.filter((g) => g.id !== "library")), { page: "missing" });
});

test("library: it is in the sidebar of both apps, and in no section the shells do not draw", () => {
  const g = GROUPS.find((x) => x.id === "library");
  assert.ok(g);
  assert.equal(g.section, "Learn");
  for (const f of ["../src/coder/shell/Coder.tsx", "../src/coder/demo/DemoCoder.tsx"]) {
    const t = read(f);
    assert.match(t, /"Learn"/, f);
    assert.match(t, /<Library part=\{route\.part\}/, f);
    // The page has its own heading, so the shell's page header stays away from it.
    assert.match(t, /group !== "library" && <PageHeader/, f);
    assert.match(t, /entryDetail\(route\.part\)/, f);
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
  const rows = issueEntries(issues);
  assert.ok(searchEntries(rows, "101F01").some((r) => r.code === "101F01"));
  assert.equal(searchEntries(rows, "101F01")[0]?.code, "101F01", "the exact code comes first");
  assert.ok(searchEntries(rows, "camera").every((r) => r.find.includes("camera")));
  assert.equal(searchEntries(rows, "zzzz nothing").length, 0);
  assert.ok(byMake(rows, "toyota").every((r) => r.make === "toyota"));
  assert.ok(byMake(rows, "toyota").length > 0);
  assert.equal(searchEntries(rows, "").length, rows.length);
  assert.ok(searchEntries(rows, "P-0301").some((r) => r.code === "P0301"));
});

test("issues: each belongs to one system, the systems are all listed, and no row is left out", () => {
  const ids = new Set<string>(SYSTEMS.map(([id]) => id));
  assert.ok(issues.every((i) => ids.has(i.system)), "every issue names a known system");
  assert.equal(issueEntries(issues).length, issues.length);
  assert.ok(new Set(issues.map((i) => i.system)).size >= 5);
  assert.equal(issues.find((i) => i.code === "P0301")?.system, "engine");
  assert.equal(issues.find((i) => i.code === "U0001")?.system, "network");
  const slugs = issueEntries(issues).map((e) => e.slug);
  assert.equal(new Set(slugs).size, slugs.length, "one address per issue");
});

test("cars: every family in the table is listed, and only the F30 has coding pages", () => {
  assert.equal(cars.length, chassis.length);
  assert.ok(cars.every((r) => r.years && r.support && r.link));
  assert.deepEqual(cars.filter((r) => r.page === "#lighting").map((r) => r.code), ["F30"]);
  assert.match(supportOf("E46").text, /No coding pages/);
  const entries = base().filter((e) => e.kind === "car");
  assert.equal(entries.length, chassis.length);
  assert.deepEqual(searchEntries(entries, "f30 3 series").map((r) => r.code), ["F30"]);
  assert.ok(byMake(entries, "mini").every((r) => r.make === "mini"));
  assert.ok(byMake(entries, "mini").some((r) => r.kind === "car"));
  assert.equal(searchEntries(entries, "xyzzy").length, 0);
  // Cars are grouped by family, and the group names are the section headings.
  assert.equal(entries.find((e) => e.code === "F30")?.group, "BMW F-series");
  assert.equal(entries.find((e) => e.code === "R56")?.group, "MINI R-series");
});

test("words: the list is the same tables the hover cards use, sorted A to Z", () => {
  const list = glossaryWords();
  for (const id of Object.keys(TERMS)) assert.ok(list.some((w) => w.id === id), id);
  for (const id of Object.keys(FEATURE_TEXT)) assert.ok(list.some((w) => w.id === id), id);
  const titles = list.map((w) => w.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
  assert.ok(list.every((w) => w.text.length > 10));
  assert.deepEqual(searchEntries(base().filter((e) => e.kind === "word"), "hard clear").map((w) => w.slug).slice(0, 1), ["hard-clear"]);
  assert.equal(searchEntries(base(), "qqqq").length, 0);
});

test("words: every one has the three texts, a topic, and links that all lead somewhere", () => {
  const list = glossaryWords();
  const ids = new Set(list.map((w) => w.id));
  for (const w of list) {
    const p = WORD_PAGES[w.id];
    assert.ok(p, `${w.id} has no page text`);
    assert.ok((WORD_TOPICS as readonly string[]).includes(p.topic), w.id);
    for (const [k, min] of [["simple", 25], ["like", 25], ["precise", 80]] as const) assert.ok(p[k].length >= min && /[.]$/.test(p[k]), `${w.id}.${k}`);
    assert.ok(p.related.length >= 2, w.id);
    for (const r of p.related) assert.ok(ids.has(r) && r !== w.id, `${w.id} -> ${r}`);
    assert.ok(!p.heading || /^What .*\?$/.test(p.heading), w.id);
  }
  for (const id of Object.keys(WORD_PAGES)) assert.ok(ids.has(id), `${id} is not a word`);
  for (const t of WORD_TOPICS) assert.ok(list.some((w) => WORD_PAGES[w.id]?.topic === t), t);
});

test("entries: every kind has all three sections, one address each, and related links that resolve", () => {
  const all = everything();
  const keys = new Set(all.map((e) => e.key));
  assert.equal(keys.size, all.length, "one address per entry");
  for (const k of KINDS) assert.ok(all.some((e) => e.kind === k), k);
  for (const e of all) {
    assert.match(e.slug, /^[a-z0-9][a-z0-9-]*$/, e.key);
    assert.deepEqual(parseEntryPart(`${e.kind}/${e.slug}`), { kind: e.kind, slug: e.slug });
    assert.equal(parseRoute(entryHref(e)).part, e.key);
    assert.ok(e.simple.length > 15, `${e.key} simple`);
    assert.ok(e.like && e.like.length > 15, `${e.key} like`);
    assert.ok(e.precise.length > 0 || (e.steps && e.steps.length > 0), `${e.key} precise`);
    assert.ok(e.heading && e.topic && e.group && e.excerpt, e.key);
    assert.ok(e.cta.title && e.cta.text && e.cta.label && e.cta.href.startsWith("#"), e.key);
    for (const r of e.related) assert.ok(keys.has(r), `${e.key} -> ${r}`);
  }
  // The heading is "What is X?" for words, "X: what OpenDiag knows" for cars, the code and title for issues.
  assert.match(all.find((e) => e.key === "word/dtc")!.heading, /^What is a fault code\?$/);
  assert.equal(all.find((e) => e.key === "car/f30")!.heading, "F30: what OpenDiag knows");
  assert.match(all.find((e) => e.kind === "issue")!.heading, /^[A-Z0-9]+: \S/);
  assert.ok(all.filter((e) => e.kind === "word").every((e) => /^What .*\?$/.test(e.heading)));
});

test("entries: sources are named honestly, and a bulletin gets a link", () => {
  const withLink = issueEntries(issues).find((e) => e.sources.some((s) => s.href));
  assert.ok(withLink);
  assert.ok(withLink.sources.every((s) => !s.href || s.href.startsWith("https://")));
  for (const e of issueEntries(issues).slice(0, 200)) assert.ok(e.sources.length > 0, e.key);
  assert.ok(base().filter((e) => e.kind === "car").every((e) => e.sources.length === 1 && !e.sources[0]!.href));
  assert.ok(base().filter((e) => e.kind === "car").every((e) => /Confidence: (low|medium|high)/.test(e.precise.join(" "))));
});

test("index: words by topic, cars by family, issues by system, then guides, with three featured guides", () => {
  const parts = sections(everything());
  assert.deepEqual(parts.filter((p) => p.kind === "word").map((p) => p.group), [...WORD_TOPICS]);
  assert.deepEqual(parts.filter((p) => p.kind === "issue").map((p) => p.group), SYSTEMS.map(([, n]) => n).filter((n) => parts.some((p) => p.kind === "issue" && p.group === n)));
  assert.deepEqual(parts.filter((p) => p.kind === "car").map((p) => p.group).slice(0, 3), ["BMW E-series", "BMW F-series", "BMW G-series"]);
  assert.equal(parts.at(-1)?.kind, "guide");
  assert.deepEqual(parts.map((p) => p.kind).filter((k, i, a) => a.indexOf(k) === i), ["word", "car", "issue", "guide"]);
  assert.equal(parts.reduce((n, p) => n + p.items.length, 0), everything().length);
  const featured = featuredEntries(everything());
  assert.deepEqual(featured.map((e) => e.title), ["Start here", "Coding and what it changes", "Clearing faults, soft and hard"]);
  assert.equal(FEATURED.length, 3);
  assert.ok(featured.every((e) => e.kind === "guide"));
  // The empty search lists everything, and a search only keeps what matches.
  assert.equal(searchEntries(everything(), "  ").length, everything().length);
  assert.ok(searchEntries(everything(), "fault code").some((e) => e.key === "word/dtc"));
});

test("guides: each has steps, a comparison and related words, and every link goes to a real page", () => {
  assert.deepEqual(GUIDES.map((g) => g.id), ["start-here", "connect", "read-faults", "clear-faults", "hard-clear", "log-data", "back-up", "history-and-backup", "coding-pages"]);
  const pages = new Set(["connect", "scan", "sensors", "backups", "lighting", "demo"]);
  const words = new Set(glossaryWords().map((w) => w.id));
  for (const g of GUIDES) {
    assert.ok(g.steps.length >= 3, g.id);
    assert.ok(g.like.length > 20, g.id);
    for (const r of g.related) assert.ok(words.has(r), `${g.id} -> ${r}`);
    if (g.link) assert.ok(pages.has(g.link[1].slice(1)), g.id);
  }
  for (const f of FEATURED) assert.ok(GUIDES.some((g) => g.id === f.id && !g.real), f.id);
});

test("guides: the demo never names the real app's Pro mode, its Mac app, or pages it lacks", () => {
  const demo = base(true);
  assert.ok(!demo.some((e) => e.key === "guide/hard-clear"), "a guide about a real-only feature stays out of the demo");
  assert.ok(base(false).some((e) => e.key === "guide/hard-clear"));
  for (const e of [...demo, ...issueEntries(issues)]) {
    const text = [e.heading, e.excerpt, e.simple, e.like, ...e.precise, ...(e.steps ?? []), e.note, e.cta.text, e.cta.label].join(" ");
    assert.doesNotMatch(text, /\bPro\b|Mac app|Pro mode/, e.key);
    assert.ok(!REAL_ONLY_LINKS.includes(e.cta.href), `${e.key} links to ${e.cta.href} in the demo`);
  }
  for (const g of GUIDES) {
    const d = guideFor(g, true);
    assert.ok(d.steps.length >= 3 || g.real, g.id);
    assert.ok(!d.realNote, g.id);
    assert.ok(!d.link || !REAL_ONLY_LINKS.includes(d.link[1]), g.id);
  }
  // The real app keeps the extras, and the words never name Pro in either place.
  const clear = base(false).find((e) => e.key === "guide/clear-faults")!;
  assert.ok(clear.steps!.length === 4);
  assert.match(clear.note!, /Pro mode/);
  for (const p of Object.values(WORD_PAGES)) assert.doesNotMatch(`${p.simple} ${p.like} ${p.precise}`, /\bPro\b|Mac app/);
});

test("library: our own rules hold for its files", () => {
  const css = read("../src/coder/library/library.css");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|\blinear\b|transition:\s*all/i);
  for (const m of css.matchAll(/transition:\s*([^;}]+)/g)) {
    assert.doesNotMatch(m[1]!, /\b(width|height|top|left|right|bottom|margin|padding|background|border|color)\b/);
    assert.match(m[1]!, /^(transform|opacity|clip-path|none)\b/, m[0]);
  }
  // Nothing moves on load: the page and its cards are there in the first frame.
  assert.doesNotMatch(css, /@keyframes|\banimation\s*:/);
  assert.match(css, /max-width: 1000px/);
  assert.match(css, /repeat\(3, minmax\(0, 1fr\)\)/);
  assert.match(css, /repeat\(2, minmax\(0, 1fr\)\)/);
  assert.match(css, /\.lib-wait \{ min-height: 60vh; \}/);
  for (const f of ["Library.tsx", "guides.ts", "library.ts", "issues-data.ts", "words.ts", "systems.ts"]) {
    const t = read(`../src/coder/library/${f}`);
    assert.doesNotMatch(t, /\sstyle=\{/, f);
    assert.doesNotMatch(t, /\bsafe(ly)?\b|brick|guarantee/i, f);
    assert.doesNotMatch(t, /burgertuning|bimmerworld|garagediag|bimmercode|bimmerlink|obdeleven|carista|parity/i, f);
  }
});

test("library: the page is built the way the layout asks, and holds still while data loads", () => {
  const t = read("../src/coder/library/Library.tsx");
  // Breadcrumb, one h1, search and make under the subtitle, then featured cards, then the sections.
  assert.match(t, /<h1 className="lib-title">Learn the words and cars of OpenDiag<\/h1>/);
  assert.match(t, /entries\. Each has a simple explanation, an everyday comparison and a precise definition\./);
  assert.ok(t.indexOf("lib-sub") < t.indexOf("<SearchInput") && t.indexOf("<SearchInput") < t.indexOf("lib-featured") && t.indexOf("lib-featured") < t.indexOf("parts.map"));
  for (const h of ["In simple words", "Think of it like this", "The precise version", "Related terms"]) assert.ok(t.includes(h), h);
  assert.ok(t.indexOf("In simple words") < t.indexOf("Think of it like this") && t.indexOf("Think of it like this") < t.indexOf("The precise version") && t.indexOf("The precise version") < t.indexOf("Related terms") && t.indexOf("Related terms") < t.indexOf("lib-cta"));
  assert.match(t, /Home<\/a>/);
  // The issue rows arrive late, so a block of fixed height stands in for the page until they have.
  assert.match(t, /className="lib-wait"/);
  assert.match(t, /whole card|<a className=\{big \? "lib-card big" : "lib-card"\} href=\{entryHref\(e\)\}>/);
});

test("library: the featured cards sit under a heading, so the outline never jumps from h1 to h3", () => {
  const t = read("../src/coder/library/Library.tsx");
  assert.match(t, /<h2 id="lib-featured" className="sr-only">/);
});

test("guides: History and backup is a Pro-only guide with steps, a report layout, banned words kept out and no way to read it as editing mileage", () => {
  const g = GUIDES.find((x) => x.id === "history-and-backup")!;
  assert.equal(g.title, "History and backup");
  assert.equal(g.real, true);
  assert.ok(g.steps.length >= 8);
  const heads = (g.parts ?? []).map((p) => p.heading);
  for (const h of ["What a mileage drop can mean", "The printable car report", "What never goes on a report", "Where to keep the file"]) assert.ok(heads.includes(h), h);
  const text = JSON.stringify(g);
  assert.doesNotMatch(text, /\bsafe(ly)?\b|brick|guarantee|bimmercode|bimmerlink|obdeleven|carista/i);
  assert.doesNotMatch(text, /\b(edit|alter|correct|reset|roll back|adjust)\w*\b[^.]{0,30}mileage|mileage[^.]{0,30}\b(edit|altered|corrected|reset|rolled back|adjusted)\b/i);
  // Honest about the limits: no recovery for a lost passphrase, and nothing tried on a real car.
  assert.match(text, /cannot be recovered/);
  assert.match(text, /has been tried on a real car/);
  // It reaches the page: a real-app entry with its parts, left out of the demo.
  const real = base(false).find((e) => e.key === "guide/history-and-backup")!;
  assert.equal(real.parts?.length, 4);
  assert.ok(!base(true).some((e) => e.key === "guide/history-and-backup"));
  assert.match(read("../src/coder/library/Library.tsx"), /e\.parts\?\.map/);
  assert.doesNotMatch(read("../src/coder/library/library.css"), /#[0-9a-f]{3,8}\b/i);
});

test("guides: History and backup describes the real printable report, and the older changelog line stays as it was", () => {
  const g = GUIDES.find((x) => x.id === "history-and-backup")!;
  const rep = g.parts!.find((p) => p.heading === "The printable car report")!;
  const text = rep.lines.join(" ");
  assert.match(text, /Save the car report/);
  assert.match(text, /read-only scan/);
  assert.match(text, /Emissions codes are on it like any other/);
  assert.match(text, /Not reported by this car/);
  assert.match(text, /Nothing in the notes is read from the car/);
  assert.doesNotMatch(JSON.stringify(g), /does not print this report yet|to follow by hand, using/);
  assert.doesNotMatch(JSON.stringify(g), /press (the )?print|Print report button/i);
  assert.match(g.steps.join(" "), /Warning lamp requested[^.]*serious/);
  assert.match(g.steps.join(" "), /Save the car report/);
  const root = read("../../../CHANGELOG.md");
  const site = read("../src/legal/changelog.ts");
  for (const t of [root, site]) {
    // The 25 December entry was true on 25 December and stays. The newer entry says the report now exists.
    assert.match(t, /does not print a report yet/);
    assert.match(t, /printable car report/i);
    assert.doesNotMatch(t, /with a printable report layout/);
  }
});
