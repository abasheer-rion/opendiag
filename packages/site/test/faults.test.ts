import assert from "node:assert/strict";
import { test } from "node:test";
import { faultsCsv } from "../src/coder/demo/faults.ts";

test("fault export says it is simulated and quotes cells", () => {
  const csv = faultsCsv("Engine memory", [{ code: "P1", text: 'A "b", c', freeze: [["Coolant", "83 °C"]] }]);
  assert.match(csv, /^"SIMULATED\. Engine memory\./);
  assert.ok(csv.includes('"P1","A ""b"", c","Coolant 83 °C"'));
});
