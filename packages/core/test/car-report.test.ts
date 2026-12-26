import { test } from "node:test";
import assert from "node:assert/strict";
import { CAR_REPORT_ORDER, buildCarReport, carReportFileName, carReportFromScan, carReportHtml, cleanNotes, MAX_REPORT_NOTES } from "../src/car-report.ts";
import type { CarReportInput, CarReportModule } from "../src/car-report.ts";
import type { HistoryRecord, ModuleEntry, ScanBody } from "../src/pro/history-store.ts";

const VIN = "WBA8E9C50HK123456";
const fault = (code: string, status: number, o: { permanent?: boolean; text?: string } = {}) => ({ code, status, text: o.text ?? `meaning of ${code}`, permanent: o.permanent ?? false });
const mod = (address: number, name: string, faults: CarReportModule["faults"], o: Partial<CarReportModule> = {}): CarReportModule => ({ address, name, answered: true, faultsRead: true, faults, ...o });
const input = (o: Partial<CarReportInput> = {}): CarReportInput => ({
  scanned: "2026-12-20T09:30:00.000Z",
  made: "2026-12-21T10:00:00.000Z",
  practice: false,
  vin: VIN,
  complete: true,
  modules: [],
  notRead: [],
  mileage: null,
  ...o,
});

test("car report: codes are listed worst first, then by module and code", () => {
  const r = buildCarReport(
    input({
      modules: [
        mod(0x60, "Instrument cluster", [fault("930001", 0x08), fault("930002", 0x04)]),
        mod(0x12, "Engine", [fault("P0420", 0x09), fault("P0300", 0x22)]),
        mod(0x00, "Gateway", [fault("A00001", 0x80), fault("A00000", 0x01), fault("A00002", 0x50)]),
      ],
    }),
  );
  // 0x01 failing now, 0x09 failing now, 0x80 lamp, 0x22 failed earlier, 0x04 pending, 0x08 stored, 0x50 not re-checked
  assert.deepEqual(
    r.rows.map((x) => `${x.kind}:${x.module}:${x.code}`),
    ["active:Gateway:A00000", "active:Engine:P0420", "lamp:Gateway:A00001", "intermittent:Engine:P0300", "pending:Instrument cluster:930002", "stored:Instrument cluster:930001", "unchecked:Gateway:A00002"],
  );
  const order = r.rows.map((x) => CAR_REPORT_ORDER.indexOf(x.kind));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "never out of order");
  // The page keeps that order top to bottom.
  const html = carReportHtml(r);
  const at = (c: string) => html.indexOf(`>${c}<`) > -1 ? html.indexOf(`>${c}<`) : html.indexOf(`>${c}`);
  const places = r.rows.map((x) => at(x.code));
  assert.ok(places.every((p) => p > 0));
  assert.deepEqual(places, [...places].sort((a, b) => a - b));
});

test("car report: an emissions code the car keeps is never hidden, and airbag, brake and immobiliser codes are listed like any other", () => {
  const r = buildCarReport(
    input({
      modules: [
        mod(0x12, "Engine", [fault("P0420", 0x08, { permanent: true }), fault("P0171", 0x04)]),
        mod(0x2e, "Airbag", [fault("93A001", 0x09, { text: "Driver airbag circuit" })]),
        mod(0x34, "Brakes", [fault("5E0001", 0x08, { text: "Wheel speed sensor" })]),
        mod(0x44, "Immobiliser", [fault("A80101", 0x08, { text: "Key not recognised" })]),
      ],
    }),
  );
  const html = carReportHtml(r);
  for (const c of ["P0420", "P0171", "93A001", "5E0001", "A80101"]) assert.match(html, new RegExp(c));
  assert.match(html, /Emissions, kept by the car/);
  assert.equal(r.rows.length, 5);
});

test("car report: nothing is invented when data is missing", () => {
  const r = buildCarReport(
    input({
      vin: null,
      modules: [mod(0x12, "Engine", []), { address: 0x30, name: "Steering", answered: false, faultsRead: false, faults: [] }, { address: 0x40, name: "Doors", answered: true, faultsRead: false, faults: [] }],
      notRead: [{ address: 0x50, why: "the link was lost while reading it" }],
      mileage: null,
      mileageWhy: "The car did not give a mileage reading.",
    }),
  );
  const html = carReportHtml(r);
  assert.match(html, /<dt>VIN<\/dt><dd>Not read<\/dd>/);
  assert.match(html, /Not reported by this car/);
  assert.doesNotMatch(html, /\d[\d,.]* km/, "no mileage figure appears");
  assert.match(html, /<dt>Car<\/dt><dd>Not given<\/dd>/);
  assert.match(html, /No codes were listed by the modules that were read/);
  // A module that did not answer, or answered without a list, is not turned into "no codes".
  assert.match(html, /Steering<\/td><td>Not read: did not answer/);
  assert.match(html, /0x50<\/td><td>Unknown<\/td><td>Not read: the link was lost/);
  assert.match(html, /answered but would not list their codes:<\/strong> Doors/);
  assert.match(html, /<td>Not given<\/td><td>Not given<\/td><td>0 listed<\/td>/);
  assert.equal(r.rows.length, 0);
  assert.equal(r.found.length, 2);
});

test("car report: the mileage is shown only as the car gave it, with its source", () => {
  const r = buildCarReport(input({ mileage: { km: 123456.7, source: "standard mileage value (mode 01, A6) from the engine computer" } }));
  const html = carReportHtml(r);
  assert.match(html, /123,456\.7 km/);
  assert.match(html, /As the car reported it\. Source: standard mileage value/);
});

test("car report: it says it is a read-only scan and gives no advice about airbag, brake or immobiliser settings", () => {
  const r = buildCarReport(
    input({
      modules: [mod(0x2e, "Airbag", [fault("93A001", 0x09)]), mod(0x34, "ABS", [fault("5E0001", 0x09)]), mod(0x44, "Immobiliser", [fault("A80101", 0x09)])],
      notes: "Customer says the lamp comes on when cold.",
    }),
  );
  const html = carReportHtml(r);
  assert.match(html, /A read-only scan\./);
  assert.match(html, /Nothing was changed, cleared or coded/);
  assert.match(html, /a record, not a diagnosis/);
  // Strip the car's own words and the owner's notes: what is left is ours, and it advises nothing.
  const ours = html.replace(/<style>[\s\S]*?<\/style>/, "").replace(/<td[^>]*>[\s\S]*?<\/td>/g, "").replace(/<div class="notes">[\s\S]*?<\/div>/, "");
  assert.doesNotMatch(ours, /\b(should|must|recommend|replace|repair|fix|bypass|disable|delete|remove|reset|switch off|turn off|safe to drive|fine to drive|will not return|guarantee)/i);
  assert.doesNotMatch(ours, /\b(airbag|srs|abs|immobili[sz]er)\b/i, "our own words never discuss changing those systems");
});

test("car report: one page, no script, no request, no link, no inline style, and a print stylesheet", () => {
  const html = carReportHtml(buildCarReport(input({ modules: [mod(0x12, "Engine", [fault("P0300", 0x09)])], notes: "x" })));
  assert.doesNotMatch(html, /<script|<link|<img|<iframe|<object|<embed|<form|<a\s|src=|href=|url\(|@import|https?:|\/\/|\son[a-z]+=|\sstyle=/i);
  assert.match(html, /http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"/);
  assert.match(html, /@media print/);
  assert.match(html, /@page\{size:A4/);
  assert.match(html, /break-after:page/);
  assert.equal((html.match(/<section>/g) ?? []).length, 4, "one section per page: car, modules, codes, notes");
});

test("car report: everything the car or the owner typed is escaped, and notes are capped", () => {
  const evil = `<script>alert(1)</script>"'&`;
  const r = buildCarReport(input({ carName: evil, modules: [mod(0x12, evil, [fault("P0300", 0x09, { text: evil })], { partNumber: evil })], notes: evil + "\u0007" + "z".repeat(MAX_REPORT_NOTES + 50) }));
  const html = carReportHtml(r);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(cleanNotes("a\u0000b\r\nc").length, 4);
  assert.ok(cleanNotes("z".repeat(10_000)).length === MAX_REPORT_NOTES);
  assert.doesNotMatch(html, /\u0007/);
});

test("car report: a practice car and a scan that did not finish are both said plainly", () => {
  const html = carReportHtml(buildCarReport(input({ practice: true, complete: false, modules: [mod(0x12, "Engine", [])] })));
  assert.match(html, /Practice car\.<\/strong> Nothing on this page was read from a real car/);
  assert.match(html, /This scan did not finish/);
  const ok = carReportHtml(buildCarReport(input()));
  assert.doesNotMatch(ok, /Practice car|did not finish/);
});

const entry = (address: number, answered: boolean, codes: { code: string; status: number; permanent?: boolean }[], ident: Record<string, string> = {}): ModuleEntry => ({
  address,
  hex: `0x${address.toString(16)}`,
  name: `Module ${address.toString(16)}`,
  answered,
  ident,
  faults: codes.map((c) => ({ code: c.code, raw: c.code, status: c.status, statusHex: "0x00", flags: [], active: false, pending: false, permanent: c.permanent ?? false, text: `text ${c.code}` })),
});
const rec = (body: Partial<ScanBody> & { modules: ModuleEntry[] }, mode: HistoryRecord["mode"] = "real-car"): HistoryRecord<ScanBody> =>
  ({ schema: 1, seq: 3, kind: "scan", t: "2026-12-20T09:30:00.000Z", vin: VIN, appVersion: "0.1.0", mode, safety: { state: "safe", realCarMode: true, writesEnabled: false, link: "read-only", ceiling: "on" }, body: { scanId: "s", trigger: "scan", complete: true, odometer: { status: "unknown" }, notRead: [], coding: [], codingUnread: [], ...body }, prev: "0", sha: "0" }) as HistoryRecord<ScanBody>;

test("car report from a Pro scan: the scan's own time, VIN, mileage and source are used and nothing else", () => {
  const i = carReportFromScan(
    rec({
      odometer: { status: "read", km: 80500.5, module: 0x12, source: "standard mileage value (mode 01, A6) from the engine computer" },
      modules: [entry(0x12, true, [{ code: "P0420", status: 0x08, permanent: true }], { F187: "1234567", F189: "SW-9" }), entry(0x60, false, [])],
      notRead: [{ address: 0x70, why: "the link was lost while reading it" }],
      complete: false,
    }),
    { made: "2026-12-21T10:00:00.000Z", notes: "Bring it back in a week." },
  );
  assert.equal(i.vin, VIN);
  assert.equal(i.scanned, "2026-12-20T09:30:00.000Z");
  assert.equal(i.practice, false);
  assert.equal(i.complete, false);
  assert.deepEqual(i.mileage, { km: 80500.5, source: "standard mileage value (mode 01, A6) from the engine computer" });
  const r = buildCarReport(i);
  const html = carReportHtml(r);
  assert.match(html, /1234567/);
  assert.match(html, /SW-9/);
  assert.match(html, /Bring it back in a week\./);
  assert.match(html, /Module 60<\/td><td>Not read: did not answer/);
  assert.equal(r.rows[0]?.permanent, true);
});

test("car report from a Pro scan: no mileage and a practice car stay that way", () => {
  const i = carReportFromScan(rec({ odometer: { status: "unknown", why: "The car did not give a mileage reading. Not every car lists this value." }, modules: [entry(0x12, true, [])] }, "practice"), { made: "2026-12-21T10:00:00.000Z" });
  assert.equal(i.mileage, null);
  assert.equal(i.practice, true);
  const html = carReportHtml(buildCarReport(i));
  assert.match(html, /Not reported by this car\.<br><span class="soft">The car did not give a mileage reading/);
  assert.doesNotMatch(html, /\d km/);
});

test("car report: a mileage without a recorded source is not given a made-up one", () => {
  const i = carReportFromScan(rec({ odometer: { status: "read", km: 10, module: 0x12 }, modules: [] }), { made: "2026-12-21T10:00:00.000Z" });
  assert.match(i.mileage?.source ?? "", /source not recorded/);
});

test("car report: the file name carries the date and no VIN", () => {
  assert.equal(carReportFileName("2026-12-21T10:00:00.000Z"), "opendiag-car-report-2026-12-21.html");
});
