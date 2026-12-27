import { test } from "node:test";
import assert from "node:assert/strict";
import { demoService, ladderRows, ownService, scanFaults } from "../src/coder/garage/glance.ts";
import { dayNumber, serviceLevel, serviceStock } from "../src/coder/service/service.ts";
import { bottomProfile, ground, lowerHull } from "../src/lib/ground.ts";
import type { LogEntry } from "../src/coder/service/log.ts";
import type { ScanRecord } from "../src/coder/car/scan.ts";

const TODAY = dayNumber("2026-12-27");

test("service thresholds: red past due, yellow within 2,000 km or 30 days, green otherwise", () => {
  assert.equal(serviceLevel(-1, 400), "overdue");
  assert.equal(serviceLevel(9000, -1), "overdue");
  assert.equal(serviceLevel(2000, undefined), "soon");
  assert.equal(serviceLevel(undefined, 30), "soon");
  assert.equal(serviceLevel(2001, 31), "ok");
  assert.equal(serviceLevel(0, 0), "soon");
});

test("demo service: three items, most urgent first, one of each colour", () => {
  assert.deepEqual(demoService(serviceStock(), TODAY).map((r) => r.level), ["overdue", "soon", "ok"]);
});

const entry = (id: string, what: string, date: string, km?: number, car = "one"): LogEntry => ({ id, what, date, note: "", car, ...(km === undefined ? {} : { km }) });
const car = { id: "one" };

test("own car service: only logged work, the latest of each kind, nothing made up", () => {
  assert.deepEqual(ownService(car, 1, [], [], TODAY), []);
  assert.deepEqual(ownService(car, 2, [entry("x", "Oil change", "2026-01-01", 10, "two")], [], TODAY), []);
  const rows = ownService(car, 1, [
    entry("a", "Oil change", "2024-01-01", 40_000),
    entry("b", "Oil change", "2026-10-01", 80_000),
    entry("c", "Inspection", "2023-01-01"),
    entry("d", "Tyres", "2026-05-05", 82_000),
  ], [], TODAY);
  assert.deepEqual(rows.map((r) => [r.name, r.level, r.note]), [["Inspection", "overdue", undefined], ["Oil change", "ok", undefined], ["Tyres", undefined, "2026-05-05"]]);
});

test("own car service: distance counts from the newest reading, and without one there is no colour", () => {
  assert.equal(ownService(car, 1, [entry("a", "Brakes", "2026-01-01", 10_000), entry("b", "Tyres", "2026-12-01", 61_000)], [], TODAY)[0]!.level, "overdue");
  assert.deepEqual(ownService(car, 1, [entry("a", "Brakes", "2026-01-01")], [], TODAY), [{ key: "a", name: "Brakes", note: "2026-01-01" }]);
});

test("own car service: an old mileage never turns a distance item green", () => {
  assert.deepEqual(ownService(car, 1, [entry("a", "Brakes", "2020-01-01", 10_000)], [], TODAY), [{ key: "a", name: "Brakes", note: "2020-01-01" }]);
  assert.equal(ownService(car, 1, [entry("a", "Brakes", "2026-12-01", 10_000)], [], TODAY)[0]!.level, "ok");
  assert.equal(ownService(car, 1, [entry("a", "Brakes", "2020-01-01", 10_000), entry("b", "Tyres", "2021-01-01", 61_000)], [], TODAY)[0]!.level, "overdue");
});

test("faults: only codes the scan read, at most seven, none without a scan", () => {
  const d = (code: string, module = "Engine") => ({ code, module, rawHex: "" });
  const scan = (stored: unknown, faults: unknown) => ({ engine: { stored }, modules: { list: [{ faults }] } }) as unknown as ScanRecord;
  assert.deepEqual(scanFaults(undefined, {}), []);
  assert.deepEqual(scanFaults(scan(null, null), {}), []);
  assert.deepEqual(scanFaults(scan([d("P0301")], null), { P0301: ["Misfire", "high"] }).map((f) => f.code), ["P0301"]);
  assert.equal(scanFaults(scan(Array.from({ length: 9 }, (_, i) => d(`P030${i}`)), []), {}).length, 7);
});

test("ladder: each step moves up one row and loops; one or two faults stand still", () => {
  assert.deepEqual(ladderRows(["a"], 5), ["a"]);
  assert.deepEqual(ladderRows(["a", "b"], 5), ["a", "b"]);
  assert.deepEqual(ladderRows(["a", "b", "c", "d", "e"], 0), ["e", "a", "b", "c"]);
  assert.deepEqual(ladderRows(["a", "b", "c", "d", "e"], 1), ["a", "b", "c", "d"]);
  assert.deepEqual(ladderRows(["a", "b", "c", "d", "e"], 5), ladderRows(["a", "b", "c", "d", "e"], 0));
});

test("car floor: the tyres are found from the outline of the pixels", () => {
  // Two "tyres" at columns 2 and 17, the body well above them between.
  const w = 20, h = 20;
  const alpha = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) alpha[(x === 2 ? 17 : x === 17 ? 15 : 8) * w + x] = 255;
  const points = bottomProfile(alpha, w, h);
  assert.deepEqual(lowerHull(points).filter(([x]) => x === 2 || x === 17).length, 2);
  const g = ground(points, w, h)!;
  assert.deepEqual(g.contacts, [[2, 18], [17, 16]]);
  for (const [x, y] of g.contacts) assert.ok(((x - g.floor.cx) / g.floor.rx) ** 2 + ((y - g.floor.cy) / g.floor.ry) ** 2 < 1, "tyre on the stand");
  assert.equal(ground([], w, h), undefined);
});
