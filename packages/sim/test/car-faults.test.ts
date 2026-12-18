import { test } from "node:test";
import assert from "node:assert/strict";
import { carScenarios } from "../src/car-faults.ts";

for (const [name, run] of Object.entries(carScenarios)) {
  test(`car faults: ${name}`, async () => {
    const r = await (name.endsWith("Sweep") || name === "frameChaos" ? run((name === "clearLinkDeathSweep" ? 220 : 60) as never) : run());
    assert.ok(r.runs > 0);
    assert.deepEqual(r.problems, [], `${r.name}\n${r.notes.join("\n")}`);
  });
}
