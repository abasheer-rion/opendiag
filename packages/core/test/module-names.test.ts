import { test } from "node:test";
import assert from "node:assert/strict";
import { describeModule, loadModules } from "../src/index.ts";
import type { ModuleRow } from "../src/index.ts";

const row = (address: string, short: string, families: ModuleRow["families"], extra: Partial<ModuleRow> = {}): ModuleRow => ({
  address, short, function: "made up", families, safety: "standard", sources: [], confidence: "high", single_source: false, ...extra,
});

test("module names: unknown address is shown raw", () => {
  const n = describeModule(0x7a, [row("0x12", "AAA", ["E", "F", "G"])]);
  assert.equal(n.label, "0x7A");
  assert.equal(n.candidates.length, 0);
  assert.equal(n.safetyCritical, false);
});

test("module names: low confidence and safety-critical are shown, high confidence is not marked", () => {
  const rows = [row("0x01", "AAA", ["E", "F", "G"], { confidence: "low", safety: "safety-critical" }), row("0x02", "BBB", ["E", "F", "G"])];
  assert.equal(describeModule(1, rows).label, "AAA (0x01, low confidence) [safety-critical]");
  assert.equal(describeModule(2, rows).label, "BBB (0x02)");
});

test("module names: without a family every candidate is listed with its generations", () => {
  const rows = [row("0x40", "OLD", ["E"], { safety: "safety-critical" }), row("0x40", "NEW", ["G"], { confidence: "low" })];
  assert.equal(describeModule(0x40, rows).label, "0x40: OLD on E [safety-critical], or NEW on G (low confidence)");
  assert.equal(describeModule(0x40, rows, "G").label, "NEW (0x40, low confidence)");
  assert.equal(describeModule(0x40, rows, "F").label, "0x40");
});

test("module names: the shipped table labels the airbag and brake modules safety-critical", () => {
  const rows = loadModules();
  for (const a of [0x01, 0x29]) assert.equal(describeModule(a, rows).safetyCritical, true);
});
