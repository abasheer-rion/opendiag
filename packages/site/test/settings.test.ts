import { test } from "node:test";
import assert from "node:assert/strict";
import { exportDevice, eraseDevice, type Keys } from "../src/coder/settings/device.ts";
import { memoryDb } from "../src/coder/records/db.ts";
import { inUnits, PENDING } from "../src/coder/demo/faults.ts";
import { checkEntry, toCsv, type LogForm } from "../src/coder/service/log.ts";
import { takeSample, toCsv as logCsv } from "../src/coder/logs/logs.ts";
import { engineComputers, headUnits, noteRows, parsePrefs } from "../src/coder/settings/prefs.ts";
import { SERVICE_ITEMS, dayNumber, serviceState, serviceStock } from "../src/coder/service/service.ts";
import { convert, convertText, defaultUnits, formatDistance, toKm, type Units } from "../src/coder/settings/units.ts";

const US: Units = { distance: "mi", temp: "F", pressure: "psi" };
const METRIC: Units = { distance: "km", temp: "C", pressure: "bar" };

test("units: defaults follow the browser's region", () => {
  assert.deepEqual(defaultUnits("en-US"), US);
  assert.deepEqual(defaultUnits("de-DE"), METRIC);
  assert.deepEqual(defaultUnits(undefined), METRIC);
  assert.equal(defaultUnits("en-GB").distance, "mi");
});

test("units: conversion for showing, and none without a preference", () => {
  assert.deepEqual(convert(100, "km", US), { value: 62, unit: "mi" });
  assert.deepEqual(convert(100, "km/h", US), { value: 62, unit: "mph" });
  assert.deepEqual(convert(90, "°C", US), { value: 194, unit: "°F" });
  assert.deepEqual(convert(101, "kPa", US), { value: 14.6, unit: "psi" });
  assert.deepEqual(convert(101, "kPa", METRIC), { value: 1.01, unit: "bar" });
  assert.deepEqual(convert(10, "psi", METRIC), { value: 0.69, unit: "bar" });
  assert.deepEqual(convert(10, "psi", { ...US, pressure: "kPa" }), { value: 68.9, unit: "kPa" });
  assert.deepEqual(convert(90, "°C"), { value: 90, unit: "°C" });
  assert.equal(convertText("60 km/h", US), "37 mph");
  assert.equal(convertText("1726 rpm", US), "1726 rpm");
  assert.equal(formatDistance(84_200, US), "52,319 mi");
});

test("units: whole miles typed in come back as typed", () => {
  for (const mi of [0, 1, 7, 999, 52_000, 1_000_000]) assert.equal(convert(toKm(mi, US), "km", US).value, mi);
});

test("units: service log, countdown, datalog and faults all use them", () => {
  const form: LogForm = { date: "2026-01-02", km: "52,000", what: "Oil", cost: "", note: "", docId: "" };
  const r = checkEntry(form, "1", US);
  assert.ok("entry" in r);
  assert.equal(r.entry.km, 83_686);
  assert.match(toCsv([r.entry], () => undefined, US), /"Mileage \(mi\)"[\s\S]*"52000"/);
  assert.match(serviceState(SERVICE_ITEMS[0]!, serviceStock(), dayNumber("2026-12-12"), US).text, /1,118 mi left/);
  assert.match(logCsv([takeSample(["pid-05", "pid-0d"], 0, 500)], US), /\(°F\) simulated|\(mph\) simulated/);
  assert.deepEqual(inUnits(PENDING, US)[0]!.freeze![2], ["Coolant", "159.8 °F"]);
});

test("prefs: bad storage falls back one setting at a time", () => {
  const p = parsePrefs('{"units":{"distance":"mi","temp":"K"},"start":"nowhere","cars":{"a":{"head":"NBT","ecu":"Not sure"},"b":1}}', "de-DE");
  assert.deepEqual(p.units, { distance: "mi", temp: "C", pressure: "bar" });
  assert.equal(p.start, "overview");
  assert.equal(p.recalls, true);
  assert.deepEqual(Object.keys(p.cars), ["a"]);
  assert.deepEqual(noteRows(p.cars.a), [["Head unit (your note)", "NBT"]]);
  assert.equal(parsePrefs("{").reduceMotion, false);
  assert.ok(headUnits("F30").includes("NBT evo") && !headUnits("E90").includes("NBT"));
  assert.ok(engineComputers("diesel").includes("Bosch EDC17"));
});

const fake = (data: Record<string, string>): Keys => ({
  get length() { return Object.keys(data).length; },
  key: (i) => Object.keys(data)[i] ?? null,
  getItem: (k) => data[k] ?? null,
  removeItem: (k) => void delete data[k],
});

test("device: the export has no sign-in, and erase leaves other keys alone", async () => {
  const data = { "opendiag.theme": "light", "opendiag.coder.session": "TOKEN", "opendiag.coder.session-code-verifier": "CODE", "other": "x" };
  const db = memoryDb();
  await db.put("docs", { id: "d", blob: new Blob(["hi"]) } as { id: string });
  const out = await exportDevice([fake(data)], db);
  assert.doesNotMatch(out, /TOKEN|CODE|"other"/);
  assert.match(out, /"opendiag\.theme": "light"/);
  assert.match(out, /"base64": "aGk="/);
  await eraseDevice([fake(data)], db);
  assert.deepEqual(Object.keys(data), ["other"]);
  assert.deepEqual(await db.all("docs"), []);
});
