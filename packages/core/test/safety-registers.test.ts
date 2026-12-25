import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Pins docs/safety/*.json: the hazard log, the requirements and the critical-path list. A broken
// reference, a cited test that no longer exists, or a requirement with no test that is not marked
// untested all fail here. Rendered docs (HAZARDS.md, REQUIREMENTS.md) are also checked for drift.
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");
const json = <T,>(p: string): T => JSON.parse(read(p)) as T;

interface Hazard { id: string; title: string; severity: string; controls: string[]; status: string; open_gaps?: string }
interface Req { id: string; hazards: string[]; code: string[]; tests: string[]; status: string; note?: string }
const hazards = json<{ hazards: Hazard[] }>("docs/safety/hazards.json").hazards;
const reqs = json<{ requirements: Req[] }>("docs/safety/requirements.json").requirements;
const crit = json<{ paths: { class: string; glob: string }[]; default_class: string }>("docs/safety/critical-paths.json");

test("hazards and requirements: ids are unique and well formed", () => {
  for (const [list, re] of [[hazards, /^H-\d{3}$/], [reqs, /^SR-\d{3}$/]] as const) {
    const ids = list.map((x) => x.id);
    assert.equal(new Set(ids).size, ids.length, "duplicate id");
    for (const id of ids) assert.match(id, re);
  }
});

test("every control names a requirement, and every requirement names a hazard, both ways", () => {
  const rid = new Set(reqs.map((r) => r.id));
  const hid = new Set(hazards.map((h) => h.id));
  for (const h of hazards) {
    assert.ok(h.controls.length > 0, `${h.id} has no control`);
    for (const c of h.controls) assert.ok(rid.has(c), `${h.id} cites missing ${c}`);
  }
  for (const r of reqs) {
    assert.ok(r.hazards.length > 0, `${r.id} controls no hazard`);
    for (const x of r.hazards) {
      assert.ok(hid.has(x), `${r.id} cites missing ${x}`);
      const h = hazards.find((q) => q.id === x)!;
      assert.ok(h.controls.includes(r.id), `${r.id} says it controls ${x} but ${x} does not list it`);
    }
  }
});

test("hazard severity and status are from the scale, and an S1 hazard is never 'accepted'", () => {
  for (const h of hazards) {
    assert.ok(["S1", "S2", "S3"].includes(h.severity), h.id);
    assert.ok(["mitigated-tested", "mitigated-unproven", "open", "accepted"].includes(h.status), h.id);
    if (h.severity === "S1") assert.notEqual(h.status, "accepted", `${h.id}: S1 cannot be accepted`);
    if (h.status === "open" || h.status === "mitigated-unproven") assert.ok(h.open_gaps, `${h.id} needs open_gaps text`);
  }
});

test("[SR-071] every requirement cites code that exists and tests that exist", () => {
  for (const r of reqs) {
    for (const f of r.code) assert.ok(existsSync(join(root, f)), `${r.id}: missing code file ${f}`);
    for (const t of r.tests) {
      const [file, title] = t.split("::");
      assert.ok(file && title, `${r.id}: test id needs file::title (${t})`);
      assert.ok(existsSync(join(root, file)), `${r.id}: missing test file ${file}`);
      assert.ok(read(file).includes(title), `${r.id}: no test titled "${title}" in ${file}`);
    }
  }
});

test("a requirement's status matches its evidence: no tests means untested or manual, never tested", () => {
  for (const r of reqs) {
    assert.ok(["tested", "partial", "untested", "manual"].includes(r.status), r.id);
    if (r.tests.length === 0) assert.ok(["untested", "manual"].includes(r.status), `${r.id} has no tests but says ${r.status}`);
    if (r.status === "tested") assert.ok(r.tests.length > 0, r.id);
    if (r.status !== "tested") assert.ok(r.note, `${r.id}: ${r.status} needs a note saying what is missing`);
  }
});

test("a hazard marked mitigated-tested has at least one control that is tested, and none that is untested", () => {
  for (const h of hazards.filter((x) => x.status === "mitigated-tested")) {
    const cs = h.controls.map((c) => reqs.find((r) => r.id === c)!);
    assert.ok(cs.some((c) => c.status === "tested"), `${h.id} has no tested control`);
    for (const c of cs) assert.notEqual(c.status, "untested", `${h.id} is marked mitigated-tested but ${c.id} is untested`);
  }
});

test("critical paths: every literal path exists, every class is known, and the safety docs are class A", () => {
  for (const p of crit.paths) {
    assert.ok(["A", "B"].includes(p.class), p.glob);
    if (!/[*?]/.test(p.glob)) assert.ok(existsSync(join(root, p.glob)), `critical path does not exist: ${p.glob}`);
  }
  assert.ok(crit.paths.some((p) => p.class === "A" && p.glob === "docs/safety/**"));
  assert.equal(crit.default_class, "C");
});

test("critical paths: every guard file named by a requirement is class A or B", () => {
  const toRe = (g: string): RegExp => new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*") + "$");
  const classOf = (f: string): string => {
    const hits = crit.paths.filter((p) => toRe(p.glob).test(f)).map((p) => p.class);
    return hits.includes("A") ? "A" : hits.includes("B") ? "B" : crit.default_class;
  };
  for (const r of reqs) for (const f of r.code) {
    if (f.startsWith("docs/") || f.startsWith(".github/") || f.includes("/test/")) continue;
    assert.notEqual(classOf(f), "C", `${r.id}: ${f} implements a requirement but is class C`);
  }
});

test("rendered documents match the data (run: node docs/safety/render.mjs)", async () => {
  const { renderHazards, renderRequirements } = (await import(join(root, "docs/safety/render.mjs"))) as { renderHazards: (h: unknown) => string; renderRequirements: (r: unknown, h: unknown) => string };
  const hz = json<unknown>("docs/safety/hazards.json");
  const rq = json<unknown>("docs/safety/requirements.json");
  assert.equal(read("docs/safety/HAZARDS.md"), renderHazards(hz), "HAZARDS.md is out of date");
  assert.equal(read("docs/safety/REQUIREMENTS.md"), renderRequirements(rq, hz), "REQUIREMENTS.md is out of date");
});
