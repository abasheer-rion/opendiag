import { test } from "node:test";
import assert from "node:assert/strict";
import { MODULE_FAMILIES, candidateChassis, loadChassis, loadModules, lookupModule } from "../src/index.ts";
import type { ChassisRow, ModuleRow } from "../src/index.ts";

const CONFIDENCE = ["high", "medium", "low"];
const SAFETY = ["safety-critical", "caution", "standard"];
/** Words in a module's name or function that force the safety-critical flag. */
const MUST_BE_CRITICAL = /airbag|restraint|crash|brake|steering|immobili|car access|vehicle access|stability/i;
/** The main files hold nothing taken from share-alike pages. */
const SHARE_ALIKE = /wikipedia|wikiwand|fandom|handwiki/i;
const COPYLEFT = /GPL|CC-BY-SA/;
const VIN_SHAPE = /\b[A-HJ-NPR-Z0-9]{17}\b/;

function sourceProblems(id: string, row: { sources?: { url: string; licence: string }[]; confidence?: string; single_source?: boolean }): string[] {
  const out: string[] = [];
  const sources = row.sources ?? [];
  if (!sources.length) out.push(`${id}: no source`);
  for (const s of sources) {
    if (!/^https:\/\/\S+$/.test(s.url ?? "")) out.push(`${id}: source without an https URL`);
    if (!s.licence?.trim()) out.push(`${id}: source without a licence or terms note`);
    if (SHARE_ALIKE.test(s.url ?? "")) out.push(`${id}: share-alike source in a main file`);
  }
  if (sources.length && sources.every((s) => COPYLEFT.test(s.licence ?? ""))) out.push(`${id}: only copyleft sources`);
  if (!CONFIDENCE.includes(row.confidence ?? "")) out.push(`${id}: no confidence`);
  if (typeof row.single_source !== "boolean") out.push(`${id}: single_source missing`);
  if (row.single_source === false && sources.length < 2) out.push(`${id}: claims several sources, lists fewer`);
  if (row.confidence === "high" && (sources.length < 2 || row.single_source)) out.push(`${id}: high confidence needs two sources`);
  if (VIN_SHAPE.test(JSON.stringify(row))) out.push(`${id}: something shaped like a VIN`);
  return out;
}

function lintModules(rows: ModuleRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const id = `module ${r.address} ${r.short}`;
    out.push(...sourceProblems(id, r));
    if (!/^0x[0-9A-F]{2}$/.test(r.address)) out.push(`${id}: bad address`);
    if (!r.short?.trim() || !r.function?.trim()) out.push(`${id}: no name or function`);
    if (!r.families?.length) out.push(`${id}: no family`);
    if (!SAFETY.includes(r.safety)) out.push(`${id}: no safety class`);
    if (MUST_BE_CRITICAL.test(r.function) && r.safety !== "safety-critical") out.push(`${id}: must be safety-critical`);
    for (const f of r.families ?? []) {
      if (!MODULE_FAMILIES.includes(f)) out.push(`${id}: unknown family ${f}`);
      const key = `${f}/${r.address}`;
      if (seen.has(key)) out.push(`${id}: address used twice in family ${f}`);
      seen.add(key);
    }
  }
  return out;
}

function lintChassis(rows: ChassisRow[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    const id = `chassis ${r.code}`;
    out.push(...sourceProblems(id, r));
    if (!/^[EFGIJRU][0-9]{2}$/.test(r.code) || !r.code.startsWith(r.family)) out.push(`${id}: bad code or family`);
    if (seen.has(r.code)) out.push(`${id}: listed twice`);
    seen.add(r.code);
    if (!r.models?.length) out.push(`${id}: no model name`);
    if (!Number.isInteger(r.years?.from) || (r.years.to !== null && !(r.years.to >= r.years.from))) out.push(`${id}: bad years`);
    if (r.moduleFamily !== null && (r.moduleFamily !== r.family || r.brand !== "BMW")) out.push(`${id}: wrong module family`);
    if (!Array.isArray(r.engineFamilies)) out.push(`${id}: engineFamilies missing`);
    else if (r.engineFamilies.length && !r.sources.some((s) => s.supports.includes("engine families"))) out.push(`${id}: engine families without a source`);
    if (!["enet-hsfz", "doip", "unknown"].includes(r.transport)) out.push(`${id}: bad transport`);
    if (r.transport !== "unknown") {
      if (!r.sources.some((s) => s.supports.includes("transport"))) out.push(`${id}: transport without a source`);
      if (!CONFIDENCE.includes(r.transportConfidence ?? "")) out.push(`${id}: transport without a confidence`);
    }
  }
  return out;
}

const modules = loadModules();
const chassis = loadChassis();

test("every module row has a source, confidence, safety class and a unique address per family", () => {
  assert.ok(modules.length > 0);
  assert.deepEqual(lintModules(modules), []);
});

test("every chassis row has a source, licence note, confidence and sane years", () => {
  assert.ok(chassis.length > 0);
  assert.deepEqual(lintChassis(chassis), []);
});

test("the linter catches bad rows", () => {
  const good = modules.find((r) => r.short === "DSC") as ModuleRow;
  const bad = (change: Partial<ModuleRow>) => lintModules([{ ...good, ...change }]).join("\n");
  assert.match(bad({ sources: [] }), /no source/);
  assert.match(bad({ sources: [{ url: "https://example.org/x", licence: "" }] }), /licence/);
  assert.match(bad({ sources: [{ url: "https://en.wikipedia.org/wiki/X", licence: "CC-BY-SA-4.0" }] }), /share-alike/);
  assert.match(bad({ sources: [{ url: "https://example.org/x", licence: "GPL-3.0" }], single_source: true }), /copyleft/);
  assert.match(bad({ confidence: undefined as never }), /no confidence/);
  assert.match(bad({ safety: undefined as never }), /no safety class/);
  assert.match(bad({ safety: "standard" }), /must be safety-critical/);
  assert.match(lintModules([good, good]).join("\n"), /used twice/);
  const car = chassis[0] as ChassisRow;
  assert.match(lintChassis([{ ...car, sources: [] }]).join("\n"), /no source/);
  assert.match(lintChassis([car, car]).join("\n"), /listed twice/);
});

test("airbag, brake, steering and immobiliser units are flagged", () => {
  for (const [addr, fam] of [[0x01, "E"], [0x01, "F"], [0x01, "G"], [0x29, "E"], [0x29, "F"], [0x30, "G"], [0x40, "E"], [0x40, "F"], [0x40, "G"]] as const) {
    const r = lookupModule(addr, fam, modules);
    assert.equal(r.matches[0]?.safety, "safety-critical", `${r.address} ${fam}`);
  }
});

test("the same address can mean different things per family", () => {
  assert.equal(lookupModule(0x40, "E", modules).label, "CAS (0x40)");
  assert.equal(lookupModule(0x40, "F", modules).label, "FEM (0x40)");
  assert.equal(lookupModule(0x40, "G", modules).label, "BDC (0x40)");
  const any = lookupModule(0x40, undefined, modules);
  assert.equal(any.matches.length, 3);
  assert.match(any.label, /CAS on E.*or /);
});

test("an unknown address comes back raw, with nothing borrowed from another family", () => {
  const r = lookupModule(0x72, "F", modules); // E and G have rows here, F sources disagree
  assert.equal(r.known, false);
  assert.deepEqual(r.matches, []);
  assert.equal(r.label, "unknown module at 0x72");
  assert.equal(lookupModule(0xfe, undefined, modules).known, false);
  assert.throws(() => lookupModule(0x100, "F", modules), RangeError);
  assert.throws(() => lookupModule(Number.NaN, "F", modules), RangeError);
});

test("model and year give every candidate chassis", () => {
  const codes = (m: string, y: number) => candidateChassis(m, y, chassis).map((r) => r.code).sort();
  assert.deepEqual(codes("3 Series", 2015), ["F30", "F31", "F34"]);
  assert.deepEqual(codes("bmw 3-series", 2015), codes("3", 2015));
  const changeover = codes("3 series", 2012); // old and new generation both sold
  assert.ok(changeover.includes("E92") && changeover.includes("F30"), changeover.join(","));
  assert.ok(codes("MINI Cooper", 2010).includes("R56"));
  assert.deepEqual(codes("3 series", 1950), []);
  assert.deepEqual(codes("no such car", 2015), []);
  assert.deepEqual(codes("", 2015), []);
});

test("MINI and newer-platform cars claim no module table", () => {
  for (const r of chassis.filter((c) => c.brand === "MINI" || c.family === "U" || c.family === "I")) assert.equal(r.moduleFamily, null, r.code);
});

test("years are the widest span the cited page gives", () => {
  const codes = (m: string, y: number) => candidateChassis(m, y, chassis).map((r) => r.code);
  assert.ok(codes("X3", 2024).includes("G45"), "BimmerWorld lists G45 from 2024");
  for (const [code, model] of [["F45", "2 Series Active Tourer"], ["F46", "2 Series Gran Tourer"]] as const) {
    assert.ok(codes(model, 2021).includes(code), code);
    assert.ok(!codes(model, 2022).includes(code), `${code}: the page says discontinued in 2021`);
  }
});

test("module text claims no more than its source and is not copied from it", () => {
  assert.doesNotMatch(lookupModule(0x40, "E", modules).matches[0]?.function ?? "", /immobili|start permission|keys/i);
  assert.doesNotMatch(lookupModule(0x72, "E", modules).matches[0]?.function ?? "", /exterior/i);
  const copied = ["Airbags, belt tensioners and crash detection", "Rotary controller on the centre console", "Parking sensors and parking assistant"];
  for (const r of modules) assert.ok(!copied.includes(r.function), `${r.address} ${r.short}`);
});
