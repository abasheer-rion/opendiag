import { test } from "node:test";
import assert from "node:assert/strict";
import { chassisYears, DEMO, readGarage, readVin, writeGarage, type Vehicle } from "../src/coder/garage.ts";

const CODES = ["F30", "G20"];
const own: Vehicle = { id: "a", code: "G20", model: "330e", year: 2021, fuel: "hybrid", tune: "stock" };

test("garage: empty or damaged storage gives the demo car", () => {
  for (const raw of [null, "{nope", "null", '{"cars":5}', '{"cars":[{"id":"x","code":"Z9"}]}']) {
    assert.deepEqual(readGarage(raw, CODES), { cars: [DEMO], current: "demo" });
  }
});

test("garage: an added car replaces the demo car and survives a reload", () => {
  const raw = writeGarage({ cars: [DEMO, own], current: "a" });
  assert.deepEqual(readGarage(raw, CODES), { cars: [own], current: "a" });
  assert.equal(raw.includes(DEMO.vin!), false);
});

test("garage: years of a chassis, newest first", () => {
  const c = { code: "F30", models: [], years: { from: 2012, to: 2014 }, engineFamilies: [], transport: "", confidence: "" };
  assert.deepEqual(chassisYears(c, 2026), [2014, 2013, 2012]);
});

test("garage: a VIN is checked and its maker read", () => {
  assert.equal(readVin(" wba00000000000001 ").problem, undefined);
  assert.match(readVin("WBA123").problem!, /17 characters/);
  assert.match(readVin("JTD00000000000001").problem!, /not a BMW/);
});
