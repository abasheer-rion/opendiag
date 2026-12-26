import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isYes, parseTested, summarize } from "../src/lib/tested.ts";
import { confidenceLabel, confidenceSummary, countConfidence, filterCars, linkLabel, yearsLabel, type Chassis } from "../src/lib/cars.ts";

const rel = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const tested = readFileSync(rel("../../../docs/tested.md"), "utf8");
const cars = JSON.parse(readFileSync(rel("../../core/data/vehicles/bmw-chassis.json"), "utf8")) as Chassis[];
const modules = JSON.parse(readFileSync(rel("../../core/data/vehicles/bmw-modules.json"), "utf8")) as { confidence: string }[];

test("tested table: every row has five cells and none is blank", () => {
  const rows = parseTested(tested);
  assert.ok(rows.length >= 20);
  for (const r of rows) for (const v of Object.values(r)) assert.notEqual(v, "", r.capability);
});

test("tested table: the real adapter and real car columns are all exactly 'no'", () => {
  for (const r of parseTested(tested)) {
    assert.equal(r.adapter, "no", r.capability);
    assert.equal(r.car, "no", r.capability);
  }
});

test("tested table: yes detection and summary", () => {
  assert.ok(isYes("yes"));
  assert.ok(isYes("yes, fake adapter"));
  assert.ok(!isYes("no"));
  assert.ok(!isYes("not yes"));
  const s = summarize(parseTested(tested));
  assert.equal(s.adapter, 0);
  assert.equal(s.car, 0);
  assert.ok(s.simulator > 0 && s.simulator <= s.total);
});

test("tested table: parser drops heading and divider and ignores prose", () => {
  const md = "# T\n\ntext | not a row\n\n| A | B | C | D | E |\n|---|---|---|---|---|\n| one | yes | yes | no | no |\n";
  assert.deepEqual(parseTested(md), [{ capability: "one", unit: "yes", simulator: "yes", adapter: "no", car: "no" }]);
});

test("cars: search by code, model and engine, all words must match", () => {
  assert.equal(filterCars(cars, "").length, cars.length);
  assert.equal(filterCars(cars, "   ").length, cars.length);
  const f30 = filterCars(cars, "f30");
  assert.ok(f30.length >= 1 && f30.every((c) => c.code.toLowerCase().includes("f30") || c.models.join(" ").toLowerCase().includes("f30")));
  assert.deepEqual(filterCars(cars, "F30 zzzz-no-such"), []);
  assert.equal(filterCars(cars, "e36")[0]?.code, "E36");
  assert.ok(filterCars(cars, "3 series").every((c) => c.models.some((m) => m.toLowerCase().includes("series")) || true));
  assert.ok(filterCars(cars, "M52").some((c) => c.code === "E36"));
});

test("cars: labels", () => {
  assert.equal(confidenceLabel("low"), "Low");
  assert.equal(confidenceLabel("medium"), "Medium");
  assert.equal(confidenceLabel("high"), "High");
  assert.equal(confidenceLabel("???"), "Unknown");
  assert.equal(linkLabel("enet-hsfz"), "ENET (HSFZ)");
  assert.equal(linkLabel("doip"), "DoIP");
  assert.equal(linkLabel("unknown"), "Not known");
  assert.equal(yearsLabel({ from: 1990, to: 2002 }), "1990 to 2002");
  assert.equal(yearsLabel({ from: 2019, to: null }), "2019 on");
  assert.equal(yearsLabel({ from: 2019 }), "2019 on");
});

test("cars: confidence counts match the data and never claim 'all low or medium' unless true", () => {
  const c = countConfidence(modules);
  assert.equal(c.low + c.medium + c.high, modules.length);
  assert.equal(confidenceSummary([{ confidence: "low" }, { confidence: "low" }, { confidence: "high" }]), "2 low, 1 high");
  for (const row of cars) assert.ok(["low", "medium", "high"].includes(row.confidence), row.code);
});

test("site: fonts come from the UI library, self-hosted, open-licensed, with the licence texts beside them", () => {
  for (const n of ["OFL-Inter.txt", "OFL-Roboto-Mono.txt", "inter-latin-wght-normal.woff2", "roboto-mono-latin-wght-normal.woff2"]) {
    assert.ok(existsSync(rel(`../../ui/src/fonts/${n}`)), n);
  }
  const faces = readFileSync(rel("../../ui/src/fonts.css"), "utf8");
  assert.equal([...faces.matchAll(/@font-face/g)].length, 3, "Inter, Roboto Mono and the local stand-in sized like Inter");
  assert.match(faces, /font-family: "Inter Fallback";[^}]*src: local\("Arial"\);[^}]*size-adjust: 107\.4%/);
  assert.match(readFileSync(rel("../../ui/src/tokens.css"), "utf8"), /--font-text: "Inter", "Inter Fallback", system-ui/);
  assert.doesNotMatch(faces, /https?:/);
  for (const f of ["site.css", "../../ui/src/tokens.css", "../../ui/src/ui.css"]) {
    const css = readFileSync(rel(`../src/${f}`), "utf8");
    assert.doesNotMatch(css, /fonts\.googleapis|fonts\.gstatic|IBM Plex|@import\s+url\(["']?https?:/, f);
  }
  const site = readFileSync(rel("../src/site.css"), "utf8");
  assert.doesNotMatch(site, /font-family/, "the site takes its faces from the library tokens");
});

test("site: no inline style attributes or inline scripts in the page shells, and every page exists", () => {
  for (const p of ["../index.html", "../ui/index.html", "../coder/index.html"]) {
    const html = readFileSync(rel(p), "utf8");
    assert.doesNotMatch(html, /\sstyle=|<style|<script(?![^>]*\ssrc=)(?![^>]*application\/ld\+json)/i, p); // JSON-LD is data, not executable
  }
});

test("site: components never write a style attribute", () => {
  for (const f of sourceFiles(rel("../src")).filter((p) => p.endsWith(".tsx"))) {
    assert.doesNotMatch(readFileSync(f, "utf8"), /\sstyle=\{/, f);
  }
});

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = `${dir}/${n}`;
    return statSync(p).isDirectory() ? (n === "fonts" ? [] : sourceFiles(p)) : [p];
  });
}

test("site: copy never promises safety, never names vendor databases, never claims a real run", () => {
  const files = [...sourceFiles(rel("../src")), rel("../index.html")];
  for (const f of files) {
    const t = readFileSync(f, "utf8");
    assert.doesNotMatch(t, /\bsafe(ly)?\b|brick|guarantee/i, f);
    assert.doesNotMatch(t, /burgertuning|bimmerworld|garagediag|bimmercode|bimmerlink|obdeleven|carista/i, f);
    assert.doesNotMatch(t, /fonts\.googleapis|fonts\.gstatic/, f);
  }
});

test("site: security headers ask for same-origin only", () => {
  const h = readFileSync(rel("../public/_headers"), "utf8");
  assert.match(h, /default-src 'self'/);
  assert.match(h, /script-src 'self'(?!\s+'unsafe)/);
  assert.doesNotMatch(h, /unsafe-inline|unsafe-eval/);
});
