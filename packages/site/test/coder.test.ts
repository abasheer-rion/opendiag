import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { applyChanges, restoreChanges, UNSAVED, type StepId } from "../src/coder/coding/apply.ts";
import { BACKUPS_KEY, CAR_KEY, isBackup, loadCar, makeBackup, openStore, type KV } from "../src/coder/coding/backups.ts";
import { SimCar, type SimCarOptions } from "../src/coder/coding/car.ts";
import { FEATURES, GROUPS, SECTIONS, STATUS_LABEL, searchFeatures, sectionsOf, stockValues, validValue } from "../src/coder/coding/catalogue.ts";
import { chargeEstimate, storedFaults } from "../src/coder/demo/faults.ts";
import { FEATURE_TEXT, TERMS, describe, explain } from "../src/coder/coding/glossary.ts";

const memory = (seed: Record<string, string> = {}): KV => {
  const m = new Map(Object.entries(seed));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};
// Two modules, so there are two separate writes.
const CHANGES = { "drl-brightness": 90, welcome: 1, "digital-speed": 1 };
const go = (car: SimCar, store = openStore(memory()), changes: Record<string, number> = CHANGES, onStep?: (s: StepId) => void) =>
  applyChanges({ car, store, changes, label: "t", ...(onStep ? { onStep } : {}) });

test("coder apply: backup, write, read back", async () => {
  const car = new SimCar();
  const store = openStore(memory());
  const steps: StepId[] = [];
  const r = await go(car, store, CHANGES, (s) => steps.push(s));
  assert.equal(r.status, "done");
  assert.deepEqual(steps, ["backup", "check", "write", "verify"]);
  assert.deepEqual(car.snapshot(), { ...stockValues(), ...CHANGES });
  assert.deepEqual(store.list()[0]?.values, stockValues());
  assert.equal((await go(car, store)).status, "unchanged");
});

test("coder apply: a dropped link at every operation leaves the old values", async () => {
  const clean = new SimCar();
  await go(clean);
  assert.equal(clean.ops, 5); // two reads, two writes, one read back
  for (let at = 1; at <= clean.ops; at++) {
    const car = new SimCar(stockValues(), { dropAt: [at] });
    const r = await go(car);
    assert.equal(r.status, at <= 2 ? "stopped" : "restored", `op ${at}`);
    assert.deepEqual(car.snapshot(), stockValues(), `op ${at}`);
  }
});

test("coder apply: a second drop while restoring is retried", async () => {
  for (let at = 4; at <= 8; at++) {
    const car = new SimCar(stockValues(), { dropAt: [3, at] });
    assert.equal((await go(car)).status, "restored", `op ${at}`);
    assert.deepEqual(car.snapshot(), stockValues(), `op ${at}`);
  }
});

test("coder apply: the test switch drops mid-write and restores", async () => {
  const car = new SimCar(stockValues(), { dropOnWrite: true });
  assert.equal((await go(car, openStore(memory()), { welcome: 1 })).status, "restored");
  assert.deepEqual(car.snapshot(), stockValues());
});

test("coder apply: a link that stays dead is reported, and the backup is kept", async () => {
  const car = new SimCar(stockValues(), { deadFrom: 4 });
  const store = openStore(memory());
  const r = await go(car, store);
  assert.equal(r.status, "not-restored");
  assert.deepEqual(store.list()[0]?.values, stockValues());
  // Back online, restoring the backup recovers the car.
  const next = new SimCar(car.snapshot());
  await go(next, store, restoreChanges(next.snapshot(), store.list()[0]!));
  assert.deepEqual(next.snapshot(), stockValues());
});

test("coder apply: nothing is written when a check fails", async () => {
  const bad: [SimCarOptions, Record<string, number>][] = [
    [{ volts: 12.1 }, CHANGES],
    [{}, { mileage: 1 }],
    [{}, { airbag: 0 }],
    [{}, { "drl-brightness": 101 }],
    [{}, { "blink-count": 2 }],
  ];
  for (const [o, changes] of bad) {
    const car = new SimCar(stockValues(), o);
    assert.equal((await go(car, openStore(memory()), changes)).status, "stopped");
    assert.deepEqual(car.snapshot(), stockValues());
  }
  const lost = openStore(memory());
  lost.get = () => undefined;
  const car = new SimCar();
  assert.equal((await go(car, lost)).status, "stopped");
  assert.deepEqual(car.snapshot(), stockValues());
});

test("coder apply: a screen error at any step leaves the old values", async () => {
  for (const at of ["backup", "check", "write", "verify"] as StepId[]) {
    const car = new SimCar();
    await go(car, openStore(memory()), CHANGES, (s) => {
      if (s === at) throw new Error("boom");
    });
    assert.deepEqual(car.snapshot(), stockValues(), at);
  }
});

test("coder backups: missing, broken and damaged storage", async () => {
  const none = openStore(undefined);
  const car = new SimCar();
  const stopped = await go(car, none);
  assert.equal(stopped.status === "stopped" && stopped.reason, UNSAVED);
  assert.deepEqual(car.snapshot(), stockValues());
  assert.equal(none.persisted(), false);
  assert.equal(none.list().length, 1);
  assert.equal((await applyChanges({ car, store: none, changes: CHANGES, label: "t", allowUnsaved: true })).status, "done");

  const full = openStore({ getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } });
  assert.equal((await go(new SimCar(), full)).status, "stopped");
  assert.equal(full.persisted(), false);
  // A save that is silently dropped counts as not saved.
  const ignored = openStore({ getItem: () => null, setItem: () => {} });
  assert.equal((await go(new SimCar(), ignored)).status, "stopped");

  assert.equal(openStore(memory({ [BACKUPS_KEY]: "{nope" })).damaged, 1);
  const good = makeBackup(stockValues(), "ok");
  const edited = { ...good, id: "x", values: { ...good.values, welcome: 1 } };
  const s = openStore(memory({ [BACKUPS_KEY]: JSON.stringify([good, edited, 5, { id: "y" }]) }));
  assert.equal(s.list().length, 1);
  assert.equal(s.damaged, 3);
  assert.deepEqual(loadCar(memory({ [CAR_KEY]: '{"welcome":7}' })), stockValues());
  assert.deepEqual(loadCar(undefined), stockValues());
});

test("coder backups: two tabs keep each other's backups", () => {
  const kv = memory();
  const a = openStore(kv);
  const b = openStore(kv);
  a.add(makeBackup(stockValues(), "A"));
  b.add(makeBackup(stockValues(), "B"));
  assert.equal(openStore(kv).list().length, 2);
  assert.equal(a.list().length, 2);
});

test("coder backups: unreadable entries are copied aside, or left alone", () => {
  const raw = JSON.stringify([{ id: "old" }]);
  const kv = memory({ [BACKUPS_KEY]: raw });
  openStore(kv).add(makeBackup(stockValues(), "new"));
  assert.equal(kv.getItem(`${BACKUPS_KEY}.damaged`), raw);

  const tight = memory({ [BACKUPS_KEY]: raw });
  const s = openStore({
    getItem: tight.getItem,
    setItem: (k, v) => {
      if (k.endsWith(".damaged")) throw new Error("full");
      tight.setItem(k, v);
    },
  });
  s.add(makeBackup(stockValues(), "new"));
  assert.equal(s.persisted(), false);
  assert.equal(tight.getItem(BACKUPS_KEY), raw);
});

test("coder backups: one saved before a setting existed still reads", () => {
  const { welcome: _, ...older } = stockValues();
  const b = { ...makeBackup(older, "old"), id: "old" };
  const s = openStore(memory({ [BACKUPS_KEY]: JSON.stringify([b]) }));
  assert.equal(s.damaged, 0);
  assert.deepEqual(s.list()[0]?.values, stockValues());
  assert.ok(isBackup(s.list()[0]));
});

test("coder backups: the list is capped and keeps the first one", () => {
  const s = openStore(memory());
  for (let i = 0; i < 30; i++) s.add(makeBackup(stockValues(), String(i)));
  assert.equal(s.list().length, 20);
  assert.equal(s.list()[0]?.label, "29");
  assert.equal(s.list().at(-1)?.label, "0");
});

test("coder catalogue: every feature has one status, and only simulator ones can change", () => {
  assert.equal(new Set(FEATURES.map((f) => f.id)).size, FEATURES.length);
  for (const f of FEATURES) {
    assert.ok(STATUS_LABEL[f.status], f.id);
    assert.ok(GROUPS.some((g) => g.id === f.group), f.id);
    assert.equal(f.control !== undefined, f.status === "sim", f.id);
    if (f.status === "sim") assert.ok(validValue(f.id, f.stock), f.id);
    if (f.status === "none") assert.ok(f.reason, f.id);
    if (f.status === "hardware") assert.ok(f.parts, f.id);
  }
});

test("coder catalogue: the wish list is long and nothing on it can be changed", () => {
  const later = FEATURES.filter((f) => f.status === "later");
  assert.ok(later.length >= 80);
  assert.ok(later.every((f) => !f.control && f.stock === undefined));
  for (const f of later) assert.doesNotMatch(`${f.name} ${f.does}`, /emission|airbag|immobili|mileage|odometer|start.?stop|seat.?belt|collision|lane|video in motion/i, f.id);
});

test("coder catalogue: nothing forbidden can be changed", () => {
  const forbidden = /emission|filter|airbag|\bsrs\b|\babs\b|\bdsc\b|immobili|mileage|odometer|start.?stop|engine light|check.?engine|collision|lane|video|registration/i;
  for (const f of FEATURES.filter((x) => x.status === "sim")) assert.doesNotMatch(`${f.id} ${f.name} ${f.does}`, forbidden, f.id);
  for (const id of ["video-motion", "start-stop", "clear-emissions", "airbag", "abs-dsc", "assist-off", "immobiliser", "mileage", "exhaust-flap", "burble", "battery-registration"]) {
    assert.equal(FEATURES.find((f) => f.id === id)?.status, "none", id);
  }
});

test("coder catalogue: features with legal limits carry a warning", () => {
  for (const id of ["drl", "drl-brightness", "welcome", "brake-force", "blink-count", "lock-flash", "us-markers", "window-remote", "sport-menu", "video-motion", "led-headlights", "high-beam-assist", "fog-lamps", "exhaust-flap"]) {
    assert.ok(FEATURES.find((f) => f.id === id)?.legal, id);
  }
});

test("coder catalogue: filters and search", () => {
  assert.equal(searchFeatures("all", "").length, FEATURES.length);
  assert.ok(searchFeatures("change", "").every((f) => f.status === "sim"));
  assert.ok(searchFeatures("read", "").every((f) => f.status === "read"));
  assert.ok(searchFeatures("none", "").every((f) => f.status === "none" || f.status === "hardware"));
  assert.deepEqual(searchFeatures("all", "brake flash").map((f) => f.id), ["brake-force"]);
  assert.equal(chargeEstimate(11), 0);
  assert.equal(chargeEstimate(12.4), 75);
  assert.equal(chargeEstimate(13), 100);
});

test("coder glossary: every feature and term has an explanation", () => {
  for (const f of FEATURES) {
    const e = explain(f.id);
    assert.ok(e?.text, f.id);
    assert.equal(e.legal, f.legal, f.id);
    if (f.parts) assert.ok(e.rows.some(([, v]) => v === f.parts), f.id);
    if (f.reason) assert.ok(e.rows.some(([, v]) => v === f.reason), f.id);
  }
  assert.deepEqual(Object.keys(FEATURE_TEXT).filter((id) => !FEATURES.some((f) => f.id === id)), []);
  for (const id of Object.keys(TERMS)) assert.ok(explain(id)?.text, id);
  assert.equal(explain("toString"), undefined);
  assert.equal(storedFaults(), 5);
});

test("coder glossary: the screen reader text matches the card", () => {
  assert.match(describe("welcome"), /Usually in: .* Not tried on a real car\.$/);
  assert.doesNotMatch(describe("internet"), /real car/);
  assert.equal(describe("toString"), "");
  assert.ok(!explain("permanent-codes")!.rows.some(([k]) => k === "Note"));
});

test("coder page: no transport to a car", () => {
  for (const f of ["coding/apply", "coding/car", "coding/backups", "coding/catalogue", "demo/faults", "coding/glossary"]) {
    assert.doesNotMatch(readFileSync(new URL(`../src/coder/${f}.ts`, import.meta.url), "utf8"), /navigator\.|WebSocket|fetch\s*\(|core\/src|lab\/src/, f);
  }
});

test("coder catalogue: every feature on a coding page sits under a heading, in order, none empty", () => {
  for (const [page, names] of Object.entries(SECTIONS)) {
    const mine = FEATURES.filter((f) => f.group === page);
    assert.ok(mine.length > 0, page);
    assert.equal(new Set(names).size, names.length, page);
    for (const f of mine) assert.ok(f.section && names.includes(f.section), `${page}/${f.id}`);
    for (const n of names) assert.ok(mine.some((f) => f.section === n), `${page}/${n} is empty`);
    const shown = sectionsOf(mine);
    assert.deepEqual(shown.map((s) => s.title), names, page);
    assert.equal(shown.reduce((n, s) => n + s.items.length, 0), mine.length, page);
  }
  for (const f of FEATURES) if (!(f.group in SECTIONS)) assert.equal(f.section, undefined, f.id);
  assert.equal(GROUPS.filter((g) => g.section === "Change").every((g) => g.id in SECTIONS), true);
});

test("coder catalogue: search hides empty headings and names the page", () => {
  const r = sectionsOf(searchFeatures("all", "welcome"), true);
  assert.ok(r.length > 0 && r.every((s) => s.items.length > 0));
  assert.ok(r.some((s) => s.title === "Lighting: Welcome and leaving lights"));
  assert.deepEqual(sectionsOf([]), []);
});
