import { test } from "node:test";
import assert from "node:assert/strict";
import { demoCar, DEMO_CAR_VIN } from "../../core/src/demo-car.ts";
import { exportDevice, eraseDevice, type Keys } from "../src/coder/settings/device.ts";
import { memoryDb } from "../src/coder/records/db.ts";
import { ConnectError } from "../src/coder/connect/session.ts";
import { Adapter, parseMessages, StillWaiting } from "../src/coder/car/elm.ts";
import { allowedLine } from "../src/coder/car/gate.ts";
import { createScanStore, forgetScans, SCANS_KEY, UNREADABLE_KEY } from "../src/coder/car/history.ts";
import { createCarLink, NotConnected, releaseOnPageHide, releaseOnSignOut } from "../src/coder/car/link.ts";
import { listSensors, startLive } from "../src/coder/car/live.ts";
import { fullScan, type ScanRecord } from "../src/coder/car/scan.ts";
import { simulatedAdapter, type SimAdapterOptions } from "../src/coder/car/sim.ts";

const ADDRESSES = [0x10, 0x11, 0x12, 0x29];

function memory(data: Record<string, string> = {}, room = Infinity) {
  return {
    data,
    get length() { return Object.keys(data).length; },
    key: (i: number) => Object.keys(data)[i] ?? null,
    getItem: (k: string) => data[k] ?? null,
    setItem(k: string, v: string) {
      if (v.length > room) throw new Error("full");
      data[k] = v;
    },
    removeItem: (k: string) => void delete data[k],
  };
}

async function connected(options: SimAdapterOptions = {}) {
  const log: string[] = [];
  const link = createCarLink();
  await link.connect([simulatedAdapter({ log, ...options })]);
  const storage = memory();
  return { link, log, storage, store: createScanStore(() => storage) };
}

test("[SR-098] gate: reads and setup pass; writes, clears, resets, sessions and routines do not", () => {
  for (const ok of ["ATZ", "ATSH6F1", "ATCEA12", "ATCRA612", "ATFCSD12300000", "0100", "020000", "03", "07", "0902", "0A", "1902FF", "1904030100FF", "1906030100FF", "22F190", "3E00", "1001"]) {
    assert.ok(allowedLine(ok + "\r"), ok);
  }
  for (const no of ["04", "14FFFFFF", "1101", "1003", "1002", "2701", "2E300001", "2F0100", "31010203", "3400", "3601", "3700", "8502", "1901", "0801", "3E80", "ATCAF0", "ATSH612", "ATPP", "ATPP2CSV01", "ATMA", "22F190\r04", "0100 ", "ATFCSD12000000"]) {
    assert.ok(!allowedLine(no + "\r"), no);
  }
  assert.ok(!allowedLine("03"), "needs its carriage return");
});

test("adapter: multi-frame answers, several computers, and a cut answer", () => {
  assert.deepEqual(parseMessages(["014", "0:490201574241", "1:30303041303546", "2:30303030303031"]).map((m) => m.length), [20]);
  assert.equal(parseMessages(["4100BE3FA813", "410098180001"]).length, 2);
  assert.throws(() => parseMessages(["014", "0:490201574241"]), /incomplete/);
});

test("adapter: a module request is never sent without the module address set", async () => {
  const log: string[] = [];
  const a = new Adapter(await simulatedAdapter({ log, reply: (c) => (c.startsWith("ATCEA") ? "?" : undefined) })());
  await a.init();
  await assert.rejects(a.request({ module: 0x12 }, Uint8Array.of(0x3e, 0)), /does not accept/);
  await assert.rejects(a.request({ obd: 0x6f1 }, Uint8Array.of(0x3e, 0)));
  assert.ok(!log.includes("3E00"));
  await assert.rejects(a.request({ obd: 0x7e0 }, Uint8Array.of(0x04)), /refused/);
  assert.ok(!log.includes("04"));
});

test("link: connects once, reports a simulated car, releases on page hide and sign-out", async () => {
  const { link } = await connected();
  assert.equal(link.getState().status, "connected");
  assert.ok(link.getState().simulated);
  await assert.rejects(link.connect([simulatedAdapter()]), ConnectError);
  const page = new EventTarget();
  releaseOnPageHide(link, page);
  page.dispatchEvent(new Event("pagehide"));
  assert.equal(link.getState().ended, "page-hidden");
  await assert.rejects(link.run("x", async () => 1), NotConnected);

  await link.connect([simulatedAdapter()]);
  let auth: (e: string) => void = () => {};
  releaseOnSignOut(link, { onAuthStateChange: (cb) => ((auth = cb), { data: { subscription: { unsubscribe() {} } } }) });
  auth("TOKEN_REFRESHED");
  assert.equal(link.getState().status, "connected");
  auth("SIGNED_OUT");
  assert.equal(link.getState().ended, "signed-out");
});

test("link: failures are named, and cancel stops a waiting connect", async () => {
  const fails = async (options: SimAdapterOptions, kind: string, signal?: AbortSignal) => {
    const link = createCarLink();
    await assert.rejects(link.connect([simulatedAdapter(options)], signal ? { signal } : {}), (e) => e instanceof ConnectError && e.kind === kind);
    assert.equal(link.getState().status, "disconnected");
  };
  await fails({ reply: (c) => (c === "ATZ" ? "?" : undefined) }, "no-adapter");
  await fails({ reply: (c) => (c === "0100" ? "UNABLE TO CONNECT" : undefined) }, "car-off");
  await fails({ reply: (c) => (c === "0100" ? "UNPLUG" : undefined) }, "unplugged");
  const control = new AbortController();
  setTimeout(() => control.abort(), 5);
  await fails({ reply: (c) => (c === "0100" ? null : undefined) }, "cancelled", control.signal);
});

test("scan: reads the engine and each module, saves it, and only sends what the list allows", async () => {
  const { link, log, store } = await connected();
  const stages = new Set<string>();
  const { record, saved } = await fullScan(link, { store, addresses: ADDRESSES, onProgress: (p) => stages.add(p.stage) });
  assert.ok(saved);
  assert.equal(record.outcome, "complete");
  assert.ok(record.simulated);
  assert.equal(record.vin, DEMO_CAR_VIN);
  assert.deepEqual(record.odometer, { km: null, why: "not-supported" });
  assert.deepEqual(record.engine.stored?.map((d) => d.code), ["P0301", "P0171", "P0011"]);
  assert.equal(record.engine.permanent?.length, 1);
  assert.equal(record.engine.freeze?.dtc, "P0301");
  assert.ok(record.engine.readiness?.sinceClear.lampOn);
  assert.equal(record.engine.calibrationIds, null);
  assert.equal(record.modules.status, "done");
  assert.deepEqual(record.modules.list.map((m) => m.address), [0x10, 0x12, 0x29]);
  const dme = record.modules.list[1]!;
  assert.equal(dme.identification.find((i) => i.name === "serial")?.text, "SIM0000123");
  assert.equal(dme.identification.find((i) => i.name === "vin")?.text, DEMO_CAR_VIN);
  const p0301 = dme.faults![0]!;
  assert.equal(p0301.udsHex, "030100");
  assert.equal(p0301.bits.length, 8);
  assert.ok(p0301.snapshot?.rawHex.startsWith("04 03 01 00"));
  assert.ok(p0301.extended?.rawHex.startsWith("06 03 01 00"));
  assert.ok(stages.has("modules"));
  assert.equal(store.list()[0]?.id, record.id);
  for (const c of log) assert.ok(allowedLine(c + "\r"), c);
  assert.equal(log.filter((c) => c.startsWith("ATSH")).at(-1), "ATSH7DF", "left in plain OBD");
  // The connection is still good afterwards.
  assert.ok((await listSensors(link)).some((s) => s.pid === 0x0c));
});

test("scan: an adapter that refuses extended addressing still gives the engine", async () => {
  for (const refused of ["ATCEA12", "ATCEA10", "ATCRA610", "ATFCSH6F1", "ATFCSM1"]) {
    const { link, store } = await connected({ reply: (c) => (c === refused ? "?" : undefined) });
    const { record } = await fullScan(link, { store, addresses: refused === "ATCEA12" ? [0x12] : [0x10] });
    assert.equal(record.modules.status, "adapter-cannot", refused);
    assert.equal(record.outcome, "complete");
    assert.equal(record.vin, DEMO_CAR_VIN);
    assert.equal((await listSensors(link)).length > 0, true, refused);
  }
});

test("scan: not on 500k CAN, and nothing answering, are said as such", async () => {
  const a = await connected({ reply: (c) => (c === "ATDPN" ? "A3" : undefined) });
  assert.equal((await fullScan(a.link, { store: a.store, addresses: ADDRESSES })).record.modules.status, "not-can-500");
  const b = await connected();
  assert.equal((await fullScan(b.link, { store: b.store, addresses: [0x11] })).record.modules.status, "none-answered");
});

test("scan: unplug keeps what was read and ends the connection", async () => {
  const { link, store } = await connected({ reply: (c, to) => (c === "1902FF" && to.module === 0x29 ? "UNPLUG" : undefined) });
  const { record, saved } = await fullScan(link, { store, addresses: ADDRESSES });
  assert.ok(saved);
  assert.equal(record.outcome, "unplugged");
  assert.equal(record.modules.status, "partial");
  assert.ok(record.modules.list.find((m) => m.address === 0x12)?.faults?.length);
  assert.equal(store.list()[0]?.outcome, "unplugged");
  assert.equal(link.getState().ended, "unplugged");
});

test("scan: cancel stops, saves the partial scan and leaves the car connected", async () => {
  const { link, log, store } = await connected();
  const control = new AbortController();
  const { record } = await fullScan(link, { store, addresses: ADDRESSES, signal: control.signal, onProgress: (p) => p.stage === "modules" && p.found === 1 && control.abort() });
  assert.equal(record.outcome, "cancelled");
  assert.equal(record.modules.status, "partial");
  assert.equal(record.vin, DEMO_CAR_VIN);
  assert.equal(store.list().length, 1);
  assert.equal(link.getState().status, "connected");
  assert.equal(link.getState().busy, undefined);
  assert.ok(!log.includes("ATCEA29"));
});

test("scan: 'please wait' then the answer, and codes that never failed are kept apart", async () => {
  const car = demoCar();
  car.ecus.get(0x10)!.cfg.dtcs = [{ bytes: [0x12, 0x34, 0x56], status: 0x50 }];
  const { link, store } = await connected({ vehicle: car, reply: (c, to) => (c === "1902FF" && to.module === 0x10 ? "7F1978\r007\r0:5902FF123456\r1:50" : undefined) });
  const m = (await fullScan(link, { store, addresses: [0x10] })).record.modules.list[0]!;
  assert.deepEqual(m.faults, []);
  assert.equal(m.notRun[0]?.udsHex, "123456");
});

test("live: current, low, high, count and reset; unplug ends it", async () => {
  let n = 0;
  let pull = false;
  const { link } = await connected({ reply: (c) => (c === "0105" ? (pull ? "UNPLUG" : `4105${(0x50 + (n++ % 3)).toString(16)}`) : c === "010D" ? "NO DATA" : undefined) });
  const live = startLive(link, [0x05, 0x0d], { intervalMs: 1 });
  await new Promise((r) => setTimeout(r, 40));
  const [temp, speed] = live.getSnapshot().rows;
  assert.equal(temp!.low, 40);
  assert.equal(temp!.high, 42);
  assert.ok(temp!.samples >= 3);
  assert.deepEqual([speed!.current, speed!.low, speed!.samples], [null, null, 0]);
  live.reset();
  assert.equal(live.getSnapshot().rows[0]!.samples, 0);
  pull = true;
  await assert.rejects(live.done, NotConnected);
  assert.equal(live.getSnapshot().running, false);
});

const scanAt = (id: string, started: string) => ({ id, started } as ScanRecord);

test("history: newest first, bounded, and never silently lost", () => {
  const storage = memory({ [SCANS_KEY]: "{broken" });
  const store = createScanStore(() => storage, 2);
  for (const n of ["1", "3", "2"]) assert.ok(store.save(scanAt(n, n)).saved);
  assert.deepEqual(store.list().map((r) => r.id), ["3", "2"]);
  assert.equal(storage.data[UNREADABLE_KEY], "{broken");

  const small = memory({}, 30);
  const tight = createScanStore(() => small);
  tight.save(scanAt("a", "1"));
  assert.deepEqual(tight.save(scanAt("b", "2")), { saved: true, dropped: 1 });
  const none = createScanStore(() => undefined);
  assert.equal(none.save(scanAt("c", "3")).saved, false);
  assert.equal(none.list()[0]?.id, "c");
});

test("history: scans are in the Settings export and go with erase", async () => {
  const storage = memory();
  createScanStore(() => storage).save(scanAt("kept-scan", "1"));
  const db = memoryDb();
  assert.match(await exportDevice([storage as Keys], db), /kept-scan/);
  await eraseDevice([storage as Keys], db);
  assert.deepEqual(storage.data, {});
});

test("adapter: 'please wait' and then nothing is its own failure, after one longer wait", async () => {
  const log: string[] = [];
  let asked = 0;
  const a = new Adapter(await simulatedAdapter({ log, reply: (c) => (c === "03" ? (asked++ ? "NO DATA" : "7F0378") : undefined) })());
  await a.init();
  await assert.rejects(a.request({ obd: 0x7e0 }, Uint8Array.of(0x03)), StillWaiting);
  assert.deepEqual(log.slice(log.indexOf("03")), ["03", "ATAT0", "ATSTFF", "03", "ATST32", "ATAT1"]);
  for (const c of log) assert.ok(allowedLine(c + "\r"), c);
});

test("scan: a module that only says 'please wait' is found, and its list is an error, not silence", async () => {
  const { link, store } = await connected({ reply: (c, to) => (to.module === 0x10 && (c === "1902FF" || c === "3E00") ? `7F${c.slice(0, 2)}78` : undefined) });
  const { record } = await fullScan(link, { store, addresses: [0x10] });
  const m = record.modules.list[0]!;
  assert.equal(m.faults, null);
  assert.match(m.errors.join(), /faults: .*more time/);
});

test("adapter: before CAN, codes in several messages are all kept", async () => {
  for (const [protocol, codes] of [["A3", 4], ["A6", 3]] as const) {
    const { link, store } = await connected({ reply: (c) => (c === "ATDPN" ? protocol : c === "03" ? (protocol === "A3" ? "43030101710011\r43042000000000" : "4303030101710011\r43010420") : undefined) });
    const { record } = await fullScan(link, { store, addresses: [] });
    assert.equal(record.engine.stored?.length, codes, protocol);
  }
});

test("scan: disconnect, sign-out and page hide are a stop, not an unplug", async () => {
  for (const why of ["user", "signed-out", "page-hidden"] as const) {
    const { link, store } = await connected();
    const { record } = await fullScan(link, { store, addresses: ADDRESSES, onProgress: (p) => { if (p.stage === "modules" && p.found === 1) void link.disconnect(why); } });
    assert.equal(record.outcome, "cancelled", why);
    assert.equal(store.list()[0]?.outcome, "cancelled", why);
  }
});

test("scan: nothing is saved, and nothing pushed out, until something has been read", async () => {
  const { link, storage } = await connected();
  const store = createScanStore(() => storage, 1);
  store.save(scanAt("old", "1"));
  const control = new AbortController();
  control.abort();
  await fullScan(link, { store, addresses: ADDRESSES, signal: control.signal });
  assert.deepEqual(store.list().map((r) => r.id), ["old"]);
  const { dropped } = await fullScan(link, { store, addresses: [] });
  assert.equal(dropped, 1);
});

test("scan: erasing this browser's data during a scan does not bring it back", async () => {
  const { link, storage, store } = await connected();
  let erasing: Promise<void> | undefined;
  await fullScan(link, { store, addresses: ADDRESSES, onProgress: (p) => { if (p.stage === "modules") erasing ??= eraseDevice([storage as Keys], memoryDb()); } });
  await erasing;
  assert.deepEqual(storage.data, {});
  assert.deepEqual(store.list(), []);
});

test("an erase also drops a scan the browser refused to save", () => {
  const store = createScanStore(() => ({ getItem: () => null, setItem: () => { throw new Error("full"); } }));
  store.save({ id: "a", started: "2026-12-13T00:00:00Z" } as never);
  assert.equal(store.list().length, 1);
  forgetScans();
  assert.equal(store.list().length, 0);
});
