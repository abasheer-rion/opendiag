import { test } from "node:test";
import assert from "node:assert/strict";
import { expertScenarios } from "../src/expert-scenarios.ts";

for (const [name, run] of Object.entries(expertScenarios)) {
  test(`expert: ${name}`, async () => {
    const r = await run();
    assert.ok(r.runs > 0);
    assert.deepEqual(r.problems, [], `${r.name}\n${r.notes.join("\n")}`);
  });
}
