import { test } from "node:test";
import assert from "node:assert/strict";
import { assistedClean, assistedSoak } from "../src/assist-soak.ts";

test("assisted job soak: 200 runs with random trouble, the car always ends whole and the report is always true", { timeout: 600_000 }, async () => {
  const r = await assistedSoak(200);
  assert.equal(r.runs, 200);
  assert.deepEqual(r.problems.slice(0, 10), []);
  console.log(r.notes.join("\n"));
});

test("assisted job: 100 clean runs in a row all end done with every stage green", { timeout: 600_000 }, async () => {
  const r = await assistedClean(100);
  assert.equal(r.runs, 100);
  assert.deepEqual(r.problems.slice(0, 10), []);
  console.log(r.notes.join("\n"));
});
