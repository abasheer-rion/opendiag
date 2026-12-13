import { test } from "node:test";
import assert from "node:assert/strict";
import { stockValues } from "../src/coder/catalogue.ts";
import { DEMO, type Vehicle } from "../src/coder/garage.ts";
import { addSample, DEFAULT_SIGNALS, MAX_SAMPLES, SIGNALS, simValue, takeSample, toCsv, type Sample } from "../src/coder/logs.ts";
import { buildReport, reportText } from "../src/coder/report.ts";

test("logs: every known sensor moves within a sane range", () => {
  for (const s of SIGNALS) for (let t = 0; t < 120; t += 7) assert.ok(Number.isFinite(simValue(s.id, t)), s.name);
  assert.ok(DEFAULT_SIGNALS.every((id) => SIGNALS.some((s) => s.id === id)));
  assert.ok(simValue("pid-0c", 3) > 500);
});

test("logs: the file has one column per recorded sensor and stays capped", () => {
  const a = takeSample(["pid-0c"], 0, 500);
  const b = takeSample(["pid-0c", "pid-0d"], 0, 1000);
  const [head, first] = toCsv([a, b]).split("\n");
  assert.match(head!, /^time,seconds,Engine speed \(rpm\) simulated,Vehicle speed/);
  assert.ok(first!.endsWith(","));
  let all: Sample[] = [];
  for (let i = 0; i <= MAX_SAMPLES; i++) all = addSample(all, a);
  assert.equal(all.length, MAX_SAMPLES);
});

test("report: the demo car is marked simulated", () => {
  const text = reportText(buildReport(DEMO, stockValues(), [], 12.6));
  assert.match(text, /SIMULATED[\s\S]*P0301[\s\S]*All stock/);
});

test("report: a real car carries no made-up readings", () => {
  const own: Vehicle = { id: "a", code: "F30", model: "320i", year: 2017, fuel: "petrol", tune: "stock" };
  const text = reportText(buildReport(own, stockValues(), [], 12.6));
  assert.doesNotMatch(text, /P0301|12\.6|Service/);
});
