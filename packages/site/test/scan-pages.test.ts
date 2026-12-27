import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { explainCode } from "../../core/src/dtc-text.ts";
import { detailFromObd, detailFromUds } from "../../core/src/dtc-detail.ts";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { createCarLink, createScanStore } from "../src/coder/car/index.ts";
import { createSource } from "../src/coder/scan/car-ui.ts";
import { FEATURES, GROUPS } from "../src/coder/coding/catalogue.ts";
import { codesFirst, lampText, moduleJob, moduleLine, exactCode, isGeneric, lastScan, codeTotal, liveCsv, meaning, moduleCodes, rawHex, readSelection, scanText, type CodeText } from "../src/coder/scan/results.ts";

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
const make = () => {
  const kv = memory();
  const store = createScanStore(() => kv);
  return createSource({ link: createCarLink(), store, simulated: true, sampleMs: 5 });
};
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(ok(), "timed out");
};

test("scan pages: both are in the sidebar with one-word labels, and list no features", () => {
  for (const id of ["scan", "sensors"]) {
    const g = GROUPS.find((x) => x.id === id)!;
    assert.match(g.label, /^\w+$/);
    assert.ok(!FEATURES.some((f) => (f.group as string) === id));
  }
});

test("scan pages: only standard codes from the engine lists get words", () => {
  for (const code of ["P0301", "P2002", "P1234", "P3000", "P3400", "B0001", "B1000", "C0035", "U0100", "U3000"]) {
    assert.equal(isGeneric(code), explainCode(code)!.scope === "generic", code);
  }
  const table: CodeText = { P0301: ["Misfire", "high"] };
  assert.match(meaning(detailFromObd(0x03, 0x01, "stored", "0x7E0"), table)!, /^Misfire/);
  // The same two bytes from a module are the module's own number.
  const uds = detailFromUds(Uint8Array.of(0x03, 0x01, 0x00, 0x09), "0x12");
  assert.equal(meaning(uds, table), undefined);
  assert.equal(exactCode(uds), "030100");
});

test("scan pages: a scan through the demo car is saved, shown, exported and removable", async () => {
  const car = make();
  await car.connectSimulated();
  assert.equal(car.getState().link.simulated, true);
  const record = (await car.scan({ addresses: [0x12, 0x40] }))!;
  assert.equal(record.simulated, true);
  assert.equal(car.getState().scanning, undefined);
  assert.equal(car.getState().scans[0]!.id, record.id);
  assert.equal(lastScan(car.getState().scans)!.id, record.id);
  assert.equal(lastScan(car.getState().scans, "WBA00000000000000"), record.vin ? undefined : car.getState().scans[0]);
  const text = scanText(record, {});
  assert.match(text, /^SIMULATED/);
  assert.match(text, /Odometer: /);
  car.remove(record.id);
  assert.equal(car.getState().scans.length, 0);
  car.restore(record);
  assert.equal(car.getState().scans.length, 1);
  await car.disconnect();
});

test("scan pages: live values record to CSV, reset and stop", async () => {
  const car = make();
  await car.connectSimulated();
  await car.loadSensors();
  const pids = car.getState().sensors!.slice(0, 2).map((s) => s.pid);
  car.startLive(pids);
  await until(() => car.getState().live!.rows.every((r) => r.samples > 0));
  car.record(true);
  await until(() => car.getState().samples.length > 2);
  const csv = liveCsv(car.getState().samples, car.getState().live!.rows, true);
  assert.equal(csv.split("\n")[0]!.match(/simulated/g)!.length, 2);
  car.stopLive();
  assert.equal(car.getState().recording, false);
  // Starting again keeps the rows; only a clear removes them, and it can be undone.
  const rows = car.getState().samples.length;
  car.startLive(pids);
  car.record(true);
  await until(() => car.getState().samples.length > rows);
  car.record(false);
  const kept = car.getState().samples.length;
  const undo = car.clearRecording();
  assert.equal(car.getState().samples.length, 0);
  undo();
  assert.equal(car.getState().samples.length, kept);
  car.stopLive();
  car.reset();
  assert.equal(car.getState().live!.rows[0]!.low, null);
  await car.disconnect();
});

test("scan pages: no row is recorded while nothing new is read, and a scan stops live values", async () => {
  const kv = memory();
  const link = createCarLink();
  const car = createSource({ link, store: createScanStore(() => kv), simulated: true, sampleMs: 5 });
  await car.connectSimulated();
  car.startLive([0x0c]);
  car.record(true);
  await until(() => car.getState().samples.length > 0);
  let release = () => {};
  const held = link.run("hold", () => new Promise<void>((r) => (release = r)));
  await until(() => link.getState().busy === "hold");
  const rows = car.getState().samples.length;
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(car.getState().samples.length, rows);
  const scan = car.scan({ addresses: [] });
  assert.equal(car.getState().live!.running, false);
  assert.equal(car.getState().recording, false);
  assert.ok(car.getState().paused);
  release();
  await held;
  await scan;
  await car.disconnect();
  assert.equal(car.getState().problem, undefined);
});

test("scan pages: the ticked sensors survive bad storage", () => {
  assert.deepEqual(readSelection("[12,13,12]"), [12, 13]);
  for (const bad of [null, "{", "{}", '["a",999]']) assert.deepEqual(readSelection(bad), []);
});

test("scan pages: privacy covers saved scans", () => {
  assert.match(readFileSync(new URL("../src/legal/Privacy.tsx", import.meta.url), "utf8"), /Saved scans/);
});

test("an unread fault list is never counted as zero codes", () => {
  const silent = { engine: { stored: null }, modules: { list: [{ faults: null }] } } as never;
  assert.equal(moduleCodes(silent), "Not reported");
  assert.equal(codeTotal(silent), "Codes not reported");
  const part = { engine: { stored: [] }, modules: { list: [{ faults: [{}] }, { faults: null }] } } as never;
  assert.equal(moduleCodes(part), "1 (1 of 2 computers answered)");
  assert.equal(codeTotal(part), "1 codes, not all read");
});

test("raw replies keep their leading zero bytes, on screen and in the CSV", () => {
  assert.equal(rawHex(0x12, 2), "0x0012");
  const csv = liveCsv([{ at: 0, values: { 1: 18 } }], [{ pid: 1, name: "x", unit: "raw", size: 2 }], false);
  assert.match(csv, /,0x0012\n/);
});

test("scan pages: computers say what they look after, codes come first, and the warning light is shown", async () => {
  const rows = JSON.parse(readFileSync(new URL("../../core/data/vehicles/bmw-modules.json", import.meta.url), "utf8"));
  const car = make();
  await car.connectSimulated();
  const record = (await car.scan({ addresses: [0x01, 0x12, 0x29], rows, family: "F" }))!;
  await car.disconnect();
  const [airbag, engine] = record.modules.list;
  assert.equal(moduleJob(engine!, rows), "Engine computer");
  assert.match(moduleJob(airbag!, rows)!, /airbags/);
  // No table, or names that disagree: no job is guessed.
  assert.equal(moduleJob({ ...airbag!, name: undefined }, rows), undefined);
  const both = { ...airbag!, name: { address: "0x01", safetyCritical: true, label: "", candidates: [{ short: "MRS", families: ["E" as const], lowConfidence: true, safetyCritical: true }, { short: "ACSM", families: ["F" as const], lowConfidence: true, safetyCritical: true }] } };
  assert.equal(moduleJob(both, rows), undefined);
  assert.doesNotMatch(moduleLine(airbag!, "x"), new RegExp(record.vin!));
  assert.deepEqual(codesFirst(record.modules.list).map((m) => m.faults!.length), [3, 1, 0]);
  const unread = { ...airbag!, address: 0x99, faults: null };
  assert.deepEqual(codesFirst([airbag!, unread, engine!]).map((m) => m.address), [0x12, 0x99, 0x01]);
  assert.equal(lampText(record), record.engine.readiness!.sinceClear.lampOn ? "On" : "Off");
  assert.equal(lampText({ ...record, engine: { ...record.engine, readiness: null } }), "Not reported");
  const text = scanText(record, {}, undefined, rows);
  assert.match(text, /Engine warning light: (On|Off)/);
  assert.match(text, /Looks after: Engine computer/);
  assert.ok(text.indexOf("Looks after: Engine computer") < text.indexOf("Looks after: Crash"));
});

test("scan pages: the other computers' page says the names are unverified and groups the ones with no codes", async () => {
  const rows = JSON.parse(readFileSync(new URL("../../core/data/vehicles/bmw-modules.json", import.meta.url), "utf8"));
  const car = make();
  await car.connectSimulated();
  const record = (await car.scan({ addresses: [0x01, 0x12, 0x29], rows, family: "F" }))!;
  await car.disconnect();
  const root = fileURLToPath(new URL("..", import.meta.url));
  const server = await createServer({ root, configFile: `${root}vite.config.ts`, logLevel: "silent", server: { middlewareMode: true }, appType: "custom", ssr: { external: ["react", "react-dom"] } });
  try {
    const { ScanFaults } = await server.ssrLoadModule("/src/coder/scan/FromScan.tsx");
    const html = renderToStaticMarkup(createElement(ScanFaults, { group: "info", record }));
    assert.match(html, /names come from public lists and are not verified on a car/);
    assert.match(html, /No codes in: (<!-- -->)?Crash sensing[^<]*\(ACSM\)/);
  } finally {
    await server.close();
  }
});
