import { test } from "node:test";
import assert from "node:assert/strict";
import { type Vehicle } from "../src/coder/garage/garage.ts";
import { addLog, addSample, CHANNEL_GROUPS, dialPath, dialScale, dialShare, GAUGES, indexAt, orderIds, readSelection, linePath, MAX_LOGS, MAX_SAMPLES, range, readLogs, SIGNALS, simValue, takeSample, toCsv, type Sample } from "../src/coder/logs/logs.ts";
import { buildReport, reportText } from "../src/coder/report/report.ts";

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

test("report: only what was typed in, never readings", () => {
  const car: Vehicle = { id: "a", code: "F30", model: "320i", year: 2017, fuel: "petrol", tune: "stock" };
  const r = buildReport(car);
  assert.deepEqual(r.sections.map((s) => s.title), ["Car"]);
  assert.match(reportText(r), /Nothing has been read/);
});

test("logs: only the chosen sensors are sampled and charted", () => {
  const chosen = readSelection(JSON.stringify(["pid-11", "boost", "pid-0c"]));
  assert.deepEqual(chosen, ["pid-0c", "boost", "pid-11"]);
  const s = takeSample(chosen, 0, 1000);
  assert.deepEqual(Object.keys(s.values).sort(), [...chosen].sort());
  assert.equal(range([s], "pid-0d"), undefined);
  assert.ok(SIGNALS.some((x) => x.name === "Lambda") && simValue("lambda", 3) > 0.7 && simValue("lambda", 3) < 1.3);
  assert.equal(toCsv([s]).split("\n")[0]!.split(",").length, 2 + chosen.length);
});

test("logs: a saved choice of sensors is cleaned up and never empty", () => {
  assert.deepEqual(readSelection(null), orderIds(GAUGES));
  for (const bad of ["{", "{}", "[]", '["nope"]', "[1,2]", "null"]) assert.deepEqual(readSelection(bad), orderIds(GAUGES), bad);
  assert.deepEqual(readSelection('["pid-0c","pid-0c","nope","pid-04"]'), ["pid-0c", "pid-04"]);
  assert.deepEqual(readSelection(JSON.stringify(SIGNALS.map((s) => s.id))).length, SIGNALS.length);
});

test("logs: dials fill from empty to full and stay in range", () => {
  assert.equal(dialPath(0), "");
  assert.match(dialPath(0.5), /^M[\d. ]+A40 40 0 0 1 [\d. ]+$/);
  assert.match(dialPath(1), /A40 40 0 1 1/);
  assert.equal(dialPath(5), dialPath(1));
  const samples = [0, 500, 1000].map((at) => takeSample(["pid-0c", "pid-1f"], 0, at));
  for (const id of ["pid-0c", "pid-1f"]) {
    const scale = dialScale(id, samples);
    assert.ok(scale[0] < scale[1], id);
    for (const x of samples) assert.ok(dialShare(x.values[id], scale) >= 0 && dialShare(x.values[id], scale) <= 1);
  }
  assert.equal(dialShare(undefined, [0, 1]), 0);
});
