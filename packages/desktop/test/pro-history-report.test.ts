import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport } from "../../core/src/index.ts";
import { PRO_CAR_VIN, proCar } from "../../core/src/pro/index.ts";
import { IpcRejected, PRO_CHANNELS, parseHistoryReport } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p: string): string => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};

function rig(real: boolean, save?: string) {
  const dir = tmp("rep-");
  const pc = proCar();
  const pick = { save };
  const s = new ProSession(dir, { files: { pickSave: async () => pick.save, pickOpen: async () => undefined }, ...(real ? { openCar: () => new SimTransport(pc.car) } : {}), history: { archive: { logN: 10, minLogN: 10 } } });
  return { s, pc, dir, pick, d: createProDispatcher(s) };
}

test("pro car report: one web page of the newest finished scan, with the VIN, the mileage and its source, written where the owner picked", async () => {
  const out = join(tmp("rep-out-"), "report.html");
  const { s, pc } = rig(true, out);
  await s.connect("enet", "127.0.0.1");
  pc.state.odometerKm = 84213.4;
  await s.historyScan();
  const r = await s.historyReport({ notes: "Customer says it hesitates when cold." });
  assert.equal(r.ok, true, r.message);
  assert.ok(existsSync(out));
  const html = readFileSync(out, "utf8");
  assert.match(html, /A read-only scan/);
  assert.ok(html.includes(PRO_CAR_VIN), "the VIN is on the report");
  assert.match(html, /84,213\.4 km/);
  assert.match(html, /standard mileage value \(mode 01, A6\) from the engine computer/);
  assert.match(html, /Customer says it hesitates when cold\./);
  assert.doesNotMatch(html, /<script|https?:|\sstyle=|href=|src=/i);
  assert.match(r.message, /print it, or choose Save as PDF/);
});

test("pro car report: a car that gave no mileage gets no mileage on the page", async () => {
  const out = join(tmp("rep-out-"), "report.html");
  const { s, pc } = rig(true, out);
  // The engine computer no longer lists the standard mileage value.
  for (const e of pc.car.ecus.values()) if (e.cfg.livePids) delete (e.cfg.livePids as Record<number, unknown>)[0xa6];
  await s.connect("enet", "127.0.0.1");
  await s.historyScan();
  const r = await s.historyReport({ notes: "" });
  assert.equal(r.ok, true, r.message);
  const html = readFileSync(out, "utf8");
  assert.match(html, /Not reported by this car/);
  assert.doesNotMatch(html, /\d km/);
});

test("pro car report: it refuses with no scan, and a place that is already taken, and never replaces a file", async () => {
  const none = rig(false);
  await assert.rejects(none.s.historyReport({ notes: "" }), (e: unknown) => e instanceof IpcRejected && /no whole-car scan/.test(e.message));
  const out = join(tmp("rep-out-"), "report.html");
  const taken = rig(true, out);
  await taken.s.connect("enet", "127.0.0.1");
  writeFileSync(out, "mine");
  await taken.s.historyScan();
  await assert.rejects(taken.s.historyReport({ notes: "" }), (e: unknown) => e instanceof IpcRejected && /already there/.test(e.message));
  assert.equal(readFileSync(out, "utf8"), "mine");
});

test("pro car report: cancelling the dialog writes nothing", async () => {
  const { s } = rig(true, undefined);
  await s.connect("enet", "127.0.0.1");
  await s.historyScan();
  const r = await s.historyReport({ notes: "" });
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
});

test("pro car report: the channel is on the fixed list, takes only notes, caps them and sends no frame to the car", async () => {
  assert.equal(PRO_CHANNELS.historyReport, "pro:history-report");
  assert.deepEqual(parseHistoryReport({ notes: "  a\u0007b  " }), { notes: "ab" });
  assert.deepEqual(parseHistoryReport({}), { notes: "" });
  assert.throws(() => parseHistoryReport({ notes: "x".repeat(2001) }), IpcRejected);
  assert.throws(() => parseHistoryReport({ notes: 5 }), IpcRejected);
  assert.throws(() => parseHistoryReport({ path: "/etc/passwd" }), IpcRejected);
  const out = join(tmp("rep-out-"), "report.html");
  const { s, d } = rig(true, out);
  await s.connect("enet", "127.0.0.1");
  await s.historyScan();
  const before = JSON.stringify(s.logRead(0).entries);
  await d.invoke(PRO_CHANNELS.historyReport, { notes: "ok" });
  assert.equal(JSON.stringify(s.logRead(0).entries), before, "making the report adds no frame to the log");
  assert.equal(readFileSync(out, "utf8").includes("ok"), true);
});

test("pro car report: the report code never reaches the link, the transport or the ceiling", () => {
  const t = readFileSync(join(import.meta.dirname, "..", "..", "core", "src", "car-report.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(t, /\bmakeArmed\b|\barmer\b|\bwriteDid\b|\bapplyCoding\b|\brunClear\b|ArmedLink|from "[^"]*\/(?:ceiling|link|transport|net|tcp)\.ts"|node:/);
});
