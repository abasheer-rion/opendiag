import assert from "node:assert/strict";
import { test } from "node:test";
import { smokeProblems } from "../scripts/smoke-verdict.ts";
import { DesktopSession, createDispatcher } from "../src/handlers.ts";

test("the start check passes on what the demo car really answers", async () => {
  const d = createDispatcher(new DesktopSession());
  await d.invoke("session:connect", { adapter: "demo" });
  const vehicle = await d.invoke("vehicle:info", undefined);
  const scan = await d.invoke("scan:run", { quick: true });
  await d.invoke("session:disconnect", undefined);
  assert.deepEqual(smokeProblems({ text: "OpenDiag", vehicle, scan }, []), []);
});

test("the start check fails on a blank page, no VIN, an empty or cut-short scan, or a logged error", () => {
  const good = { text: "OpenDiag", vehicle: { vin: "1".repeat(17) }, scan: { complete: true, modules: [{}] } };
  assert.deepEqual(smokeProblems(good, []), []);
  for (const bad of [
    { ...good, text: " " },
    { ...good, vehicle: { vin: "" } },
    { ...good, scan: { complete: true, modules: [] } },
    { ...good, scan: { complete: false, modules: [{}] } },
  ])
    assert.equal(smokeProblems(bad, []).length, 1, JSON.stringify(bad));
  assert.equal(smokeProblems(undefined, []).length, 3);
  assert.equal(smokeProblems(good, ["Refused to load"]).length, 1);
});
