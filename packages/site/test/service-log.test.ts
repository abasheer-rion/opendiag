import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateMileage, readingsFor } from "../src/coder/service/estimate.ts";
import { readEntry, type LogEntry } from "../src/coder/service/log.ts";
import type { ScanRecord } from "../src/coder/car/scan.ts";

const r = (date: string, km: number) => ({ date, km });

test("mileage: nothing to go on suggests nothing", () => {
  assert.deepEqual(estimateMileage([], "2026-12-17"), { kind: "none" });
  assert.deepEqual(estimateMileage([r("2026-12-01", 90_000)], ""), { kind: "none" });
  assert.deepEqual(estimateMileage([r("2026-12-01", 90_000)], "2026-06-01"), { kind: "none" });
});

test("mileage: one recent reading is suggested as it is", () => {
  assert.deepEqual(estimateMileage([r("2026-12-01", 90_000)], "2026-12-17"), { kind: "estimate", km: 90_000 });
});

test("mileage: two readings give a rate", () => {
  assert.deepEqual(estimateMileage([r("2026-12-07", 91_000), r("2026-08-29", 86_000)], "2026-12-17"), { kind: "estimate", km: 91_500 });
});

test("mileage: readings too close together, going backwards or absurd give no rate", () => {
  assert.deepEqual(estimateMileage([r("2026-12-05", 89_000), r("2026-12-07", 90_000)], "2026-12-17"), { kind: "estimate", km: 90_000 });
  assert.deepEqual(estimateMileage([r("2026-09-01", 95_000), r("2026-12-07", 90_000)], "2026-12-17"), { kind: "estimate", km: 90_000 });
  assert.deepEqual(estimateMileage([r("2026-11-01", 9_000), r("2026-12-07", 90_000)], "2026-12-17"), { kind: "estimate", km: 90_000 });
});

test("mileage: an old reading is only the last known value", () => {
  assert.deepEqual(estimateMileage([r("2024-01-01", 60_000), r("2025-06-01", 75_000)], "2026-12-17"), { kind: "last", km: 75_000 });
});

test("mileage: readings belong to one car", () => {
  const e = (id: string, km: number | undefined, car?: string): LogEntry => ({ id, date: "2026-12-01", what: "x", note: "", ...(km === undefined ? {} : { km }), ...(car ? { car } : {}) });
  const s = (vin: string | null, km: number | null, simulated = false) => ({ vin, simulated, started: "2026-12-02T12:00:00", odometer: { km } }) as unknown as ScanRecord;
  const entries = [e("a", 1000, "one"), e("b", 2000, "two"), e("c", 3000), e("d", undefined, "one")];
  const scans = [s("VIN1", 4000), s("VIN2", 5000), s("VIN1", 6000, true), s("VIN1", null)];
  assert.deepEqual(readingsFor({ id: "one", vin: "VIN1" }, 2, entries, scans).map((x) => x.km), [1000, 4000]);
  assert.deepEqual(readingsFor({ id: "one" }, 1, entries, scans).map((x) => x.km), [1000, 3000]);
  assert.deepEqual(readingsFor(undefined, 0, entries, scans).map((x) => x.km), [3000]);
});

test("log: an entry may name its car", () => {
  const ok = { id: "a", date: "2026-12-01", what: "Oil change", note: "", car: "one" };
  assert.deepEqual(readEntry(ok), ok);
  assert.equal(readEntry({ ...ok, car: 5 }), undefined);
});

test("mileage: a suggestion that was saved unchanged is not a reading", () => {
  const entry = { id: "a", date: "2026-12-17", what: "Brakes", note: "", km: 75_000, kmGuess: true };
  assert.deepEqual(readEntry(entry), entry);
  assert.deepEqual(readingsFor(undefined, 0, [entry], []), []);
  assert.deepEqual(readingsFor(undefined, 0, [{ ...entry, kmGuess: false }], []), [r("2026-12-17", 75_000)]);
});
