import { test } from "node:test";
import assert from "node:assert/strict";
import { GAUGES, LIVE_PIDS, Recording, freshness, pickGauges, reportHtml, reportText } from "../src/index.ts";
import type { HealthReport } from "../src/index.ts";

const VIN = "WBA00000000000001";
const base: HealthReport = {
  at: new Date("2026-12-10T14:02:00Z"),
  source: "simulator",
  vin: VIN,
  vehicle: [{ label: "Maker", value: "BMW" }],
  scope: "addresses 0x00 to 0x7F were tried",
  modules: [
    { name: "Engine (0x12)", faults: [{ code: "P0301", state: "stored", meaning: `<b>misfire</b> ${VIN.toLowerCase()}`, trust: "our wording" }] },
    { name: "Brakes (0x29)", faults: [], unreadable: true },
    { name: "Body (0x40)", faults: [] },
  ],
  readiness: null,
};

test("report: the VIN is hidden unless asked for, wherever it turns up", () => {
  for (const out of [reportText(base), reportHtml(base)]) {
    assert.doesNotMatch(out, new RegExp(VIN, "i"));
    assert.match(out, /VIN hidden|VIN: hidden/);
  }
  assert.match(reportText(base, { includeVin: true }), new RegExp(`VIN: ${VIN}`));
  // A VIN-shaped value is hidden even when the VIN itself could not be read.
  assert.doesNotMatch(reportText({ ...base, vin: undefined }), new RegExp(VIN, "i"));
});

test("report: says simulator, keeps unreadable apart from no faults, and states its limits", () => {
  const text = reportText(base);
  assert.match(text, /SIMULATOR/);
  assert.match(text, /NOT READABLE\n {2}Brakes \(0x29\)/);
  assert.match(text, /NO FAULTS LISTED\n {2}Body \(0x40\)\n\n/);
  assert.match(text, /READINESS CHECKS\n {2}Not read\./);
  assert.match(text, /does not mean the car is fine/);
  assert.match(text, /not been tried on a real car/);
});

test("report: the web page escapes text and loads nothing", () => {
  const html = reportHtml(base);
  assert.match(html, /&lt;b&gt;misfire/);
  assert.doesNotMatch(html, /<script|<b>|src=|href=/);
});

test("gauges: one per allowed live value, and a saved choice cannot add others", () => {
  assert.deepEqual(GAUGES.map((g) => g.pid), [...LIVE_PIDS]);
  assert.deepEqual(pickGauges([0x0c, 0x0c, 0x99, "5", 0x05]).map((g) => g.pid), [0x0c, 0x05]);
});

test("gauges: a reading goes stale after 2 s and stopped after 10 s", () => {
  assert.equal(freshness(0, 2_000), "live");
  assert.equal(freshness(0, 2_001), "stale");
  assert.equal(freshness(0, 10_000), "stale");
  assert.equal(freshness(0, 10_001), "stopped");
});

test("recording: CSV leaves a missed reading empty and marked, and stops when full", () => {
  const rec = new Recording(pickGauges([0x0c, 0x05]), 3);
  rec.add(1_000, new Map([[0x0c, 800], [0x05, 90]]));
  rec.add(1_500, new Map([[0x05, 90]]));
  rec.add(4_000, new Map());
  rec.add(4_500, new Map([[0x0c, 900]]));
  assert.equal(rec.full, true);
  assert.deepEqual(rec.toCsv().trimEnd().split("\n"), [
    "time_utc,seconds,Engine speed (rpm),Engine speed status,Coolant temperature (°C),Coolant temperature status",
    "1970-01-01T00:00:01.000Z,0.0,800,ok,90,ok",
    "1970-01-01T00:00:01.500Z,0.5,,no answer,90,ok",
    "1970-01-01T00:00:04.000Z,3.0,,no answer,,no answer",
  ]);
});
