import { test } from "node:test";
import assert from "node:assert/strict";
import { stockValues } from "../src/coder/catalogue.ts";
import { DEMO, type Vehicle } from "../src/coder/garage.ts";
import { addLog, addSample, CHANNEL_GROUPS, indexAt, linePath, MAX_LOGS, MAX_SAMPLES, range, readLogs, SIGNALS, simValue, takeSample, toCsv, type Sample } from "../src/coder/logs.ts";
import { buildReport, reportText } from "../src/coder/report.ts";

test("logs: every known sensor moves within a sane range", () => {
  for (const s of SIGNALS) for (let t = 0; t < 120; t += 7) assert.ok(Number.isFinite(simValue(s.id, t)), s.name);
  assert.deepEqual(CHANNEL_GROUPS.flatMap((g) => g.ids).sort(), SIGNALS.map((s) => s.id).sort());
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

test("logs: cursor, scale and line follow the readings", () => {
  const samples = [0, 500, 1000].map((at) => takeSample(["pid-0c", "boost"], 0, at));
  assert.equal(indexAt(samples, 0.6), 1);
  assert.equal(indexAt(samples, 99), 2);
  const [lo, hi] = range(samples, "pid-0c")!;
  assert.ok(lo < hi);
  assert.equal(range(samples, "pid-0d"), undefined);
  assert.match(linePath(samples, "pid-0c"), /^M0 [\d.]+L500 [\d.]+L1000 [\d.]+$/);
});

test("logs: saved logs are capped and bad storage is ignored", () => {
  const log = { at: 1, samples: [takeSample(["pid-0c"], 0, 500)] };
  let all = readLogs(null);
  for (let i = 0; i <= MAX_LOGS; i++) all = addLog(all, log);
  assert.equal(all.length, MAX_LOGS);
  assert.deepEqual(readLogs(JSON.stringify(all)), all);
  for (const bad of ["{", "{}", "[1]", '[{"at":1,"samples":[{"at":1,"seconds":0,"values":{"a":"x"}}]}]']) assert.deepEqual(readLogs(bad), []);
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
