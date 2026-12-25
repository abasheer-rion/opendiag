import { test } from "node:test";
import assert from "node:assert/strict";
import { clearLead, clearLinkDeathSweep, clearPoints, rig } from "../src/car-faults.ts";

test("[SR-119] review: the clear sweeps count from the clear's own first request, so the look filed before a clear does not use up their window", async () => {
  const lead = await clearLead();
  assert.ok(lead >= 50, `the look before a clear is many requests (${lead}): a sweep counted from the start of the clear would only ever reach it`);
  const x = rig();
  try {
    const plan = await x.s.clearPlan({ kind: "car" });
    const base = x.link.requests;
    await x.s.clearRun(plan.id, "testing");
    const writes = x.link.writes.filter((w) => w.sid === 0x14).map((w) => w.n - base);
    assert.ok(writes.length > 0, "the clear sent clears");
    assert.ok(Math.min(...writes) >= lead, "no clear goes out before the look is filed");
    assert.ok(Math.max(...writes) - lead <= 220, "the last clear is inside the default window of the sweeps once it is counted from the clear's own first request");
  } finally {
    x.cleanup();
  }
  const pts = clearPoints(lead, 0, 40, 1);
  assert.ok(pts.some((k) => k < 0) && pts.includes(0) && pts.includes(40), "points inside the look and across the clear");
  // The sweep itself reaches the end of the clear: a death part way through leaves it changed, a death after the last clear leaves it done.
  const r = await clearLinkDeathSweep(220);
  assert.deepEqual(r.problems, []);
  assert.match(r.notes.join(" "), /changed x\d+/);
  assert.match(r.notes.join(" "), /done x\d+/);
});
