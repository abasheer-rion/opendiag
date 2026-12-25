import { test } from "node:test";
import assert from "node:assert/strict";
import { assistedClean, assistedSoak } from "../src/assist-soak.ts";

// Every step of a job is saved to disk and flushed (the safety rule), so these runs are disk-bound.
// The default size finishes in about a minute. The full 200 and 100 run with OPENDIAG_FULL_SOAK=1
// (the standard and soak profiles of `pnpm sim` also run the 200).
const FULL = process.env.OPENDIAG_FULL_SOAK === "1";
const TROUBLE = FULL ? 200 : 40;
const CLEAN = FULL ? 100 : 20;

test(`[SR-065][SR-090] assisted job soak: ${TROUBLE} runs with random trouble, the car always ends whole and the report is always true`, { timeout: 900_000 }, async () => {
  const r = await assistedSoak(TROUBLE);
  assert.equal(r.runs, TROUBLE);
  assert.deepEqual(r.problems.slice(0, 10), []);
  console.log(r.notes.join("\n"));
});

test(`[SR-065] assisted job: ${CLEAN} clean runs in a row all end done with every stage green`, { timeout: 900_000 }, async () => {
  const r = await assistedClean(CLEAN);
  assert.equal(r.runs, CLEAN);
  assert.deepEqual(r.problems.slice(0, 10), []);
  console.log(r.notes.join("\n"));
});
