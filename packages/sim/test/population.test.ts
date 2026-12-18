import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeVin, vinCheckDigit } from "../../core/src/vin.ts";
import { generatePopulation, isSyntheticVin } from "../src/population.ts";

test("same seed gives the same population, a different seed does not", () => {
  const a = JSON.stringify(generatePopulation({ seed: 7, users: 200 }));
  assert.equal(a, JSON.stringify(generatePopulation({ seed: 7, users: 200 })));
  assert.notEqual(a, JSON.stringify(generatePopulation({ seed: 8, users: 200 })));
});

test("every VIN has a valid check digit, is marked synthetic, and nothing looks like a real person", () => {
  const p = generatePopulation({ seed: 1, users: 1500 });
  assert.ok(p.cars.length > 1500);
  for (const c of p.cars) {
    if (!c.vin) continue;
    assert.equal(c.vin[8], vinCheckDigit(c.vin), c.vin);
    assert.ok(isSyntheticVin(c.vin));
    assert.equal(decodeVin(c.vin).ok, true, c.vin);
  }
  for (const u of p.users) assert.match(u.email, /^user\d{5}@example\.invalid$/);
});

test("the mess is really in there, and covers every family and fuel", () => {
  const p = generatePopulation({ seed: 2, users: 3000 });
  for (const k of ["missingKm", "duplicateVin", "nastyName", "skewed", "offline", "halfOnboarded", "noVin", "corruptBackup", "partialScan"]) assert.ok((p.stats[k] ?? 0) > 0, k);
  assert.deepEqual([...new Set(p.cars.map((c) => c.family))].sort(), ["E", "F", "G"]);
  assert.deepEqual([...new Set(p.cars.map((c) => c.fuel))].sort(), ["diesel", "electric", "hybrid", "petrol"]);
  assert.ok(p.cars.some((c) => c.km === undefined));
});
