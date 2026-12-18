import { test } from "node:test";
import assert from "node:assert/strict";
import { checkScenarios } from "../src/check-scenarios.ts";

for (const [name, run] of Object.entries(checkScenarios)) {
  test(`checklists: ${name}`, async () => {
    const r = await (name.endsWith("Sweep") ? run(60) : run());
    assert.ok(r.runs > 0);
    assert.deepEqual(r.problems, [], `${r.name}\n${r.notes.join("\n")}`);
  });
}
