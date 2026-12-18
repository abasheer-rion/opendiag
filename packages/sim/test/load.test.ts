import { test } from "node:test";
import assert from "node:assert/strict";
import { PROFILES, percentile, runLoad } from "../src/load.ts";

test("percentiles", () => {
  const s = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(percentile(s, 50), 50);
  assert.equal(percentile(s, 95), 95);
  assert.equal(percentile(s, 99), 99);
  assert.equal(percentile([], 99), 0);
});

test("a tiny run is repeatable and finds no rule violations", async () => {
  const p = { ...PROFILES.smoke!, users: 40, rounds: 2 };
  const a = await runLoad(p);
  const b = await runLoad(p);
  assert.deepEqual(a.violations, []);
  assert.equal(a.actions, b.actions);
  assert.deepEqual(a.ops, b.ops);
  assert.ok(a.actions > 200);
});

test("a budget that cannot be met fails the run", async () => {
  const p = { ...PROFILES.smoke!, users: 20, rounds: 1, budgets: { ...PROFILES.smoke!.budgets, p95Ms: 1 } };
  const r = await runLoad(p);
  assert.equal(r.pass, false);
  assert.equal(r.budgets[0]!.pass, false);
});
