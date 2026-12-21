// Expert slice 3: the module tree with the whole F-series list, and the Verbau scan table with SKIP rows.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ENET_EXCLUDED, SimTransport } from "../../core/src/index.ts";
import { loadModules } from "../../core/src/vehicles.ts";
import { proCar } from "../../core/src/pro/index.ts";
import { PRO_CHANNELS } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import { buildScanRows, checklistVerdict, countRows } from "../pro-ui/src/expert/scan-rules.ts";
import type { KnownModule, ScanResult } from "../pro-ui/src/expert/scan-rules.ts";
import { buildTree, findNode, visibleRows } from "../pro-ui/src/expert/model.ts";
import { initial, reduce } from "../pro-ui/src/expert/state.ts";
import type { Vehicle } from "../pro-ui/src/bridge.ts";

const root = join(import.meta.dirname, "..", "..", "..");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "pro-scan-"));
  dirs.push(d);
  return d;
};

const K = (address: number, short: string, o: Partial<KnownModule> = {}): KnownModule => ({ address, short, long: `${short} does a thing`, safety: "standard", confidence: "medium", protected: false, ...o });
const R = (address: number, answered: boolean, o: Partial<ScanResult> = {}): ScanResult => ({ address, answered, ms: answered ? 4.2 : 10, sw: answered ? "SW1" : "", hw: answered ? "HW1" : "", ...o });
const EXCL = [...ENET_EXCLUDED].sort((a, b) => a - b);

/* ----------------------------------------------------------------- the row builder */

test("rows: one row per known module, answered and silent told apart, in address order", () => {
  const rows = buildScanRows([K(0x40, "FEM"), K(0x12, "DME"), K(0x18, "EGS")], [R(0x12, true), R(0x18, false), R(0x40, true)], []);
  assert.deepEqual(rows.map((r) => [r.hex, r.status]), [["0x12", "OK"], ["0x18", "SILENT"], ["0x40", "OK"]]);
  assert.equal(rows[0]!.sw, "SW1");
  assert.equal(rows[1]!.sw, "", "a silent module has no software text");
  assert.equal(rows[1]!.ms, 10, "the wait that ran out is shown");
  assert.match(rows[1]!.reason, /not fitted, asleep or off the bus/);
  assert.deepEqual(rows.map((r) => r.known), [true, true, true]);
});

test("rows: a module that answers but is not in our table still gets a row, marked unknown, so nothing that answers is hidden", () => {
  const rows = buildScanRows([K(0x12, "DME")], [R(0x12, true), R(0x77, true)], []);
  const x = rows.find((r) => r.address === 0x77)!;
  assert.equal(x.status, "OK");
  assert.equal(x.known, false);
  assert.equal(x.short, "?");
  assert.equal(x.long, "not in our module list");
  assert.equal(x.safety, "unknown");
  // A silent address that is not in the table is not a row: there is nothing to say about it.
  assert.equal(buildScanRows([], [R(0x77, false)], []).length, 0);
});

test("rows: addresses the scan never sends to are SKIP rows, the broadcast on its own and the tester block as one", () => {
  const rows = buildScanRows([K(0x12, "DME")], [R(0x12, true)], EXCL);
  const skip = rows.filter((r) => r.status === "SKIP");
  assert.deepEqual(skip.map((r) => [r.hex, r.span, r.skippedBy]), [["0xDF", 1, "scan"], ["0xF0-0xFF", 16, "scan"]]);
  assert.ok(skip.every((r) => r.ms === null && r.sw === "" && r.hw === ""), "a skipped row carries no answer");
  assert.deepEqual(rows.map((r) => r.address), [0x12, 0xdf, 0xf0], "in address order, blocks included");
  assert.equal(countRows(rows).skip, 17);
  // A known module that sits on a reserved address is skipped too, not asked.
  const odd = buildScanRows([K(0xf4, "TESTER?")], [], EXCL).filter((r) => r.hex === "0xF4");
  assert.equal(odd[0]!.status, "SKIP");
});

test("rows: a known module the scan did not ask is SKIP, never silent", () => {
  const rows = buildScanRows([K(0x12, "DME"), K(0x18, "EGS")], [R(0x12, true)], []);
  const egs = rows.find((r) => r.address === 0x18)!;
  assert.equal(egs.status, "SKIP");
  assert.equal(egs.reason, "not asked in this scan");
});

test("rows: a read-skip rule turns an answering module into a SKIP row that shows no answer, and the answer is not kept", () => {
  const rows = buildScanRows([K(0x12, "DME"), K(0x40, "FEM")], [R(0x12, true), R(0x40, true), R(0x77, true)], [], { readSkip: new Set([0x40, 0x77]) });
  const fem = rows.find((r) => r.address === 0x40)!;
  assert.deepEqual([fem.status, fem.skippedBy, fem.ms, fem.sw], ["SKIP", "rule", null, ""]);
  assert.equal(rows.find((r) => r.address === 0x77)!.status, "SKIP");
  assert.equal(rows.find((r) => r.address === 0x12)!.status, "OK");
});

test("rows against the order: fitted and silent is FAIL, answering but not listed is WARN, and with no order the column says so", () => {
  const known = [K(0x12, "DME"), K(0x18, "EGS"), K(0x40, "FEM"), K(0x56, "XYZ")];
  const res = [R(0x12, true), R(0x18, false), R(0x40, true), R(0x56, false)];
  const none = buildScanRows(known, res, []);
  assert.deepEqual(none.map((r) => r.expected), ["-", "-", "-", "-"]);
  assert.deepEqual(none.map((r) => r.status), ["OK", "SILENT", "OK", "SILENT"], "without an order nothing can be a FAIL");
  const rows = buildScanRows(known, res, [], { expected: new Set([0x12, 0x18]) });
  assert.deepEqual(rows.map((r) => [r.hex, r.expected, r.status]), [["0x12", "yes", "OK"], ["0x18", "yes", "FAIL"], ["0x40", "no", "WARN"], ["0x56", "no", "SILENT"]]);
  assert.match(rows[1]!.reason, /order says it is fitted/);
  assert.match(rows[2]!.reason, /order does not list it/);
});

test("rows: the same address twice in the table is one row, and the protected flag and the confidence travel to the row", () => {
  const rows = buildScanRows([K(0x01, "ACSM", { protected: true, safety: "safety-critical", confidence: "low" }), K(0x01, "ACSM2")], [R(0x01, true)], []);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]!.protected, rows[0]!.safety, rows[0]!.confidence], [true, "safety-critical", "low"]);
});

/* ----------------------------------------------------------------- rule 2: skipped and silent are never clean */

test("a check may count a row as unknown or fail, never as clean unless the module answered", () => {
  const rows = buildScanRows([K(0x12, "DME"), K(0x18, "EGS"), K(0x40, "FEM"), K(0x56, "XYZ"), K(0x60, "ABC")], [R(0x12, true), R(0x18, false), R(0x40, true), R(0x56, false)], EXCL, { expected: new Set([0x56, 0x12]), readSkip: new Set([0x40]) });
  const by = Object.fromEntries(rows.map((r) => [r.hex, checklistVerdict(r)]));
  assert.equal(by["0x12"], "pass");
  assert.equal(by["0x18"], "unknown", "silent");
  assert.equal(by["0x40"], "unknown", "read-skip rule");
  assert.equal(by["0x56"], "fail", "fitted per the order and silent");
  assert.equal(by["0x60"], "unknown", "not asked");
  assert.equal(by["0xDF"], "unknown");
  assert.equal(by["0xF0-0xFF"], "unknown");
  for (const r of rows) if (r.status === "SKIP" || r.status === "SILENT") assert.notEqual(checklistVerdict(r), "pass", r.hex);
});

test("rule 2 in the code: the checklist, the clear and the coding code never import anything from the Expert window", () => {
  const files = [...readdirSync(join(root, "packages", "core", "src", "pro")).map((f) => join(root, "packages", "core", "src", "pro", f)), join(root, "packages", "desktop", "src", "pro", "coding.ts")];
  assert.ok(files.length > 10);
  for (const f of files.filter((x) => x.endsWith(".ts"))) assert.doesNotMatch(readFileSync(f, "utf8"), /pro-ui|expert\/|scan-rules|link-rules/, f);
  // The one place main uses window code is the connection rules and the scan row types, never to decide a check.
  const session = readFileSync(join(root, "packages", "desktop", "src", "pro", "session.ts"), "utf8");
  assert.doesNotMatch(session, /buildScanRows|checklistVerdict/, "main reads the car itself and never builds the display table");
});

/* ----------------------------------------------------------------- the tree */

const mod = (address: number, o: Partial<Vehicle["modules"][number]> = {}): Vehicle["modules"][number] => ({ address, hex: `0x${address.toString(16).toUpperCase().padStart(2, "0")}`, name: `M${address}`, function: "f", answered: true, faultCount: 0, activeCount: 0, permanentCount: 0, protected: false, ...o });
const vehicle = (): Vehicle => ({ vin: "WBA00000000000001", model: "m", adapter: { id: "sim", label: "s", grade: "simulator", note: "" }, battery: "12.8 V", modules: [mod(0x12), mod(0x40)] });

test("tree: the scan table is the first child of Modules, with a hint before the first scan and a count after", () => {
  const before = buildTree(vehicle());
  assert.equal(before[2]!.children![0]!.id, "modules:scan");
  assert.equal(findNode(before, "modules:scan")!.note, "F3 to scan");
  const rows = buildScanRows([K(0x12, "DME"), K(0x40, "FEM"), K(0x18, "EGS")], [R(0x12, true), R(0x40, true), R(0x18, false)], EXCL);
  const after = buildTree(vehicle(), rows);
  assert.equal(findNode(after, "modules:scan")!.note, "2 answered");
});

test("tree: every known module is in it, the silent ones in a group of their own with no panes, and none is both", () => {
  const rows = buildScanRows([K(0x12, "DME"), K(0x40, "FEM"), K(0x18, "EGS"), K(0x56, "XYZ")], [R(0x12, true), R(0x40, true), R(0x18, false), R(0x56, false)], EXCL, { expected: new Set([0x56]) });
  const t = buildTree(vehicle(), rows);
  const g = findNode(t, "modules:silent")!;
  assert.deepEqual(g.children!.map((c) => c.id), ["mod:18", "mod:56"]);
  assert.equal(g.note, "2");
  assert.deepEqual(g.children!.map((c) => c.note), ["silent", "expected, silent"]);
  assert.ok(g.children!.every((c) => !c.children?.length && c.built));
  // An answered module appears once, with its seven children, and not in the group.
  assert.equal(findNode(t, "mod:12")!.children!.length, 7);
  assert.equal(g.children!.some((c) => c.id === "mod:12"), false);
  // SKIP rows are not modules: they are in the table only.
  assert.equal(findNode(t, "mod:DF"), undefined);
  assert.equal(findNode(t, "mod:F0"), undefined);
  // No group when everything answered.
  const all = buildTree(vehicle(), buildScanRows([K(0x12, "DME")], [R(0x12, true)], EXCL));
  assert.equal(findNode(all, "modules:silent"), undefined);
});

test("tree: `g` reaches a silent module and opens its group, and the module opens a tab", () => {
  const rows = buildScanRows([K(0x12, "DME"), K(0x18, "EGS")], [R(0x12, true), R(0x18, false)], []);
  const t = buildTree(vehicle(), rows);
  let s = initial();
  for (const a of [{ t: "goto" }, { t: "char", ch: "1" }, { t: "char", ch: "8" }] as const) s = reduce(s, a, t);
  assert.equal(s.sel, "mod:18");
  assert.ok(s.open.includes("modules:silent"), "the group opens so the row is on screen");
  assert.ok(visibleRows(t, s.open).some((r) => r.node.id === "mod:18"));
  s = reduce(s, { t: "enter" }, t);
  assert.deepEqual(s.tabs, ["mod:18"]);
  // F3 is the scan table, from anywhere.
  assert.deepEqual(reduce(initial(), { t: "fn", n: 3 }, t).tabs, ["modules:scan"]);
});

/* ----------------------------------------------------------------- the session's scan: look only */

test("scan on the pretend car: every known F-series address is asked once with a tester present, no frame changes the car, none goes to a reserved address", async () => {
  const s = new ProSession(tmp());
  const reply = await s.scanRead();
  const table = loadModules().filter((m) => m.families.includes("F"));
  const knownAddrs = new Set(table.map((m) => parseInt(m.address, 16)).filter((a) => !ENET_EXCLUDED.has(a)));
  assert.deepEqual([...new Set(reply.known.map((k) => k.address))].sort((a, b) => a - b), [...knownAddrs].sort((a, b) => a - b));
  assert.equal(new Set(reply.results.map((r) => r.address)).size, reply.results.length, "each address once");
  for (const a of knownAddrs) assert.ok(reply.results.some((r) => r.address === a), `0x${a.toString(16)} asked`);
  for (const a of (s as unknown as { addresses: number[] }).addresses) assert.ok(reply.results.some((r) => r.address === a && r.answered), `0x${a.toString(16)} answered`);
  assert.deepEqual(reply.excluded, EXCL);
  assert.equal(reply.orderRead, false);
  const frames = s.frames.all();
  assert.ok(frames.some((f) => f.dir === "tx"), "the frames are in the log");
  assert.ok(frames.every((f) => !f.changes), "nothing in a scan changes the car");
  const sent = new Set(frames.filter((f) => f.dir === "tx" && f.target !== null).map((f) => f.target as number));
  for (const a of ENET_EXCLUDED) assert.equal(sent.has(a), false, `0x${a.toString(16)} was sent to`);
  // Only tester present and the two text reads: nothing else is asked.
  const asked = new Set(frames.filter((f) => f.dir === "tx").map((f) => f.decode));
  for (const d of asked) assert.match(d, /^(tester present|read data F195|read data F191)$/, d);
  assert.ok(reply.results.every((r) => (r.answered ? r.ms >= 0 : r.ms >= 0)));
  // The answered rows carry software text where the module gave it, and none says more than 32 characters.
  assert.ok(reply.results.every((r) => r.sw.length <= 32 && r.hw.length <= 32));
  assert.ok(reply.results.some((r) => r.answered && r.sw !== ""), "at least one module gave its software text");
});

test("scan: a module the table knows and the car lacks is SILENT, and the table of an offline module is SILENT too", async () => {
  const s = new ProSession(tmp());
  s.pc.car.ecus.delete(0x18);
  s.pc.car.ecus.get(0x12)!.faults.offline = true;
  const rows = buildScanRows(...(await args(s)));
  assert.equal(rows.find((r) => r.address === 0x18)!.status, "SILENT");
  assert.equal(rows.find((r) => r.address === 0x12)!.status, "SILENT");
  assert.equal(rows.find((r) => r.address === 0x12)!.sw, "");
  assert.ok(rows.some((r) => r.status === "OK"), "the others still answer");
});

async function args(s: ProSession): Promise<[KnownModule[], ScanResult[], number[]]> {
  const r = await s.scanRead();
  return [r.known, r.results, r.excluded];
}

test("scan: refused while a job runs, refused with no car, and one at a time", async () => {
  const j = new ProSession(tmp());
  (j as unknown as { active: unknown }).active = {};
  await assert.rejects(j.scanRead(), /job is running/);
  const car = new ProSession(tmp(), { openCar: () => new SimTransport(proCar().car) });
  await car.connect("enet", "169.254.1.1");
  await car.connect("sim");
  // On the real-car stage with nothing connected the scan has no link to use.
  (car as unknown as { adapter: unknown }).adapter = { id: "enet", label: "x", grade: "car", note: "" };
  (car as unknown as { carLink: unknown }).carLink = undefined;
  await assert.rejects(car.scanRead(), /Not connected/);
  const s = new ProSession(tmp());
  const first = s.scanRead();
  await assert.rejects(s.scanRead(), /already running/);
  await first;
  await assert.doesNotReject(s.scanRead());
});

test("scan: it goes through the same door as every read, with no argument and no write path", async () => {
  const d = createProDispatcher(new ProSession(tmp()));
  const ok = (await handleProIpc(d, PRO_CHANNELS.scanRead, undefined)) as { ok: boolean; data: { results: unknown[] } };
  assert.equal(ok.ok, true);
  assert.ok(ok.data.results.length > 10);
  assert.equal(((await handleProIpc(d, PRO_CHANNELS.scanRead, { range: [0, 255] })) as { ok: boolean }).ok, false, "no way to choose the addresses");
  assert.equal(((await handleProIpc(d, PRO_CHANNELS.scanRead, { target: 0xdf })) as { ok: boolean }).ok, false);
  // The reply holds no car number.
  assert.doesNotMatch(JSON.stringify(ok.data), /WBA[0-9A-Z]{14}/);
});

test("the scan pane: a stale table never stays on screen, and the pane says what silent and skip mean", () => {
  const hooks = readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", "expert", "hooks.ts"), "utf8");
  assert.match(hooks, /\[resetKey\]/, "the table starts over when the connection changes");
  const pane = readFileSync(join(import.meta.dirname, "..", "pro-ui", "src", "expert", "scan-pane.tsx"), "utf8");
  assert.match(pane, /SILENT is not clean/);
  assert.match(pane, /order is `-` because/);
  assert.match(pane, /no scan yet  F3 or s to scan/);
});
