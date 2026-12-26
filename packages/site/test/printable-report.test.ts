import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { demoCar, DEMO_CAR_VIN } from "../../core/src/demo-car.ts";
import { CAR_REPORT_ORDER } from "../../core/src/car-report.ts";
import { createScanStore } from "../src/coder/car/history.ts";
import { createCarLink } from "../src/coder/car/link.ts";
import { fullScan, type ScanRecord } from "../src/coder/car/scan.ts";
import { simulatedAdapter } from "../src/coder/car/sim.ts";
import { canReport, carReportInput, carReportPage } from "../src/coder/report/car-report.ts";

const MADE = "2026-12-21T10:00:00.000Z";
const TABLE = { P0301: ["Cylinder 1 is misfiring", "medium"], P0171: ["Mixture is too lean", "medium"] } as const;

async function scanned(car = demoCar(), addresses = [0x10, 0x11, 0x12, 0x29]): Promise<ScanRecord> {
  const link = createCarLink();
  await link.connect([simulatedAdapter({ log: [], vehicle: car })]);
  const data: Record<string, string> = {};
  const store = createScanStore(() => ({ getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) }));
  return (await fullScan(link, { store, addresses })).record;
}

test("web car report: a finished scan of the practice car becomes one page that says what it read and no more", async () => {
  const r = await scanned();
  assert.ok(canReport(r));
  const html = carReportPage(r, TABLE, { made: MADE, notes: "Lamp on when cold." });
  assert.match(html, /A read-only scan/);
  assert.match(html, /Practice car\./);
  assert.ok(html.includes(DEMO_CAR_VIN));
  assert.match(html, /P0301/);
  assert.match(html, /Cylinder 1 is misfiring \(unreviewed, medium confidence\)/);
  assert.match(html, /Lamp on when cold\./);
  // The practice car lists no mileage value, so none is claimed.
  assert.match(html, /Not reported by this car/);
  assert.doesNotMatch(html, /\d km/);
  assert.doesNotMatch(html, /<script|https?:|\sstyle=|href=|src=/i);
});

test("web car report: the permanent emissions code is on the page, and every engine and module code is counted", async () => {
  const r = await scanned();
  const input = carReportInput(r, TABLE, { made: MADE });
  const total = (r.engine.stored?.length ?? 0) + (r.engine.pending?.length ?? 0) + (r.engine.permanent?.length ?? 0) + r.modules.list.reduce((n, m) => n + (m.faults?.length ?? 0) + m.notRun.length, 0);
  assert.equal(input.modules.reduce((n, m) => n + m.faults.length, 0), total, "nothing is dropped between the scan and the report");
  const html = carReportPage(r, TABLE, { made: MADE });
  assert.match(html, /Emissions, kept by the car/);
});

test("web car report: codes come out worst first in the page", async () => {
  const car = demoCar();
  car.ecus.get(0x10)!.cfg.dtcs = [{ bytes: [0x12, 0x34, 0x56], status: 0x08 }, { bytes: [0x12, 0x34, 0x57], status: 0x01 }, { bytes: [0x12, 0x34, 0x58], status: 0x04 }, { bytes: [0x12, 0x34, 0x59], status: 0x80 }];
  const r = await scanned(car, [0x10]);
  const html = carReportPage(r, TABLE, { made: MADE });
  const at = (c: string) => html.indexOf(c);
  const list = ["123457", "123459", "123458", "123456"].map(at);
  assert.ok(list.every((n) => n > 0), String(list));
  assert.deepEqual(list, [...list].sort((a, b) => a - b), "failing now, warning lamp, pending, stored");
  assert.ok(CAR_REPORT_ORDER.indexOf("active") < CAR_REPORT_ORDER.indexOf("stored"));
});

test("web car report: a scan that did not finish makes no report, and an unanswered list is not turned into no codes", async () => {
  const r = await scanned();
  assert.equal(canReport({ ...r, outcome: "cancelled" }), false);
  assert.equal(canReport({ ...r, outcome: "incomplete" }), false);
  const cut: ScanRecord = { ...r, engine: { ...r.engine, stored: null, pending: null, permanent: null }, vin: null, modules: { ...r.modules, list: r.modules.list.map((m, i) => (i === 0 ? { ...m, faults: null } : m)) } };
  const html = carReportPage(cut, TABLE, { made: MADE });
  assert.match(html, /<dt>VIN<\/dt><dd>Not read<\/dd>/);
  assert.match(html, /engine computer&#39;s stored list was not answered/);
  assert.match(html, /answered but would not list their codes/);
});

test("web car report: the screen only offers the report for a finished scan, and the file is handed to the download", () => {
  const t = readFileSync(new URL("../src/coder/scan/ScanResults.tsx", import.meta.url), "utf8");
  assert.match(t, /canReport\(record\)/);
  assert.match(t, /download\(carReportFileName\(made\), carReportPage\(record, table, \{ made, notes \}\), "text\/html"\)/);
  assert.doesNotMatch(readFileSync(new URL("../src/coder/scan/car.css", import.meta.url), "utf8").split("\n").filter((l) => /coder-notes/.test(l)).join("\n"), /#[0-9a-f]{3,8}\b|\d+ms/i);
});
