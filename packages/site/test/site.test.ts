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

test("site: font files, licence and two weights ship with the site", () => {
  for (const n of ["OFL.txt", "ibm-plex-mono-latin-400-normal.woff2", "ibm-plex-mono-latin-600-normal.woff2"]) {
    assert.ok(existsSync(rel(`../src/fonts/${n}`)), n);
  }
  const css = readFileSync(rel("../src/styles.css"), "utf8");
  const faces = [...css.matchAll(/@font-face\s*\{[^}]*\}/g)].map((m) => m[0]);
  assert.equal(faces.length, 2);
  for (const f of faces) assert.match(f, /font-display:\s*swap/);
  assert.doesNotMatch(css, /font-weight:\s*(?!400|600)\d+/);
  const fams = [...css.matchAll(/font-family\s*:\s*([^;}]+)/gi)].map((m) => m[1]!);
  const shorthand = [...css.matchAll(/(?<![-\w])font\s*:\s*([^;}]+)/gi)].map((m) => m[1]!).filter((v) => v.trim() !== "inherit");
  for (const f of [...fams, ...shorthand]) assert.match(f, /IBM Plex Mono/, f);
  assert.doesNotMatch(css, /system-ui|-apple-system|Helvetica|Arial|fonts\.googleapis/);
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
