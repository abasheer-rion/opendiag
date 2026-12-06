// The demo car is made up. These tests pin our own invented data, not anything about a real BMW.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEMO_CAR_CODING_MODULE,
  DEMO_CAR_ENGINE,
  DEMO_CAR_MODULES,
  DEMO_CAR_ORDER_DID,
  DEMO_CAR_VIN,
  DEMO_PACK,
  DiagClient,
  SimTransport,
  WriteBlockedError,
  blockBytes,
  chassisFromOrder,
  createBackup,
  decodeOption,
  decodeVin,
  demoCar,
  demoLive,
  encodeDtc,
  explainCode,
  loadModules,
  parseVehicleOrder,
  readObdFreezeFrame,
  readReadiness,
  readOnly,
  verifyBackupHash,
} from "../src/index.ts";

const fixed = (ms: number) => () => ms;
const clientAt = (ms: number) => new DiagClient(new SimTransport(demoCar({ clock: fixed(ms) })));

test("demo car: obviously fake VIN with a valid check digit, BMW maker, model year 2015", () => {
  assert.match(DEMO_CAR_VIN, /^WBA0+/);
  const d = decodeVin(DEMO_CAR_VIN);
  assert.ok(d.ok);
  assert.equal(d.maker?.make, "BMW");
  assert.equal(d.checkDigit.matches, true);
  assert.ok(d.modelYear.candidates.includes(2015));
});

test("demo car: 15 modules on addresses that exist in the F-family module table", async () => {
  assert.equal(DEMO_CAR_MODULES.length, 15);
  const table = loadModules();
  for (const m of DEMO_CAR_MODULES) {
    const hex = "0x" + m.address.toString(16).toUpperCase().padStart(2, "0");
    assert.ok(table.some((r) => r.address === hex && r.short === m.short && r.families.includes("F")), `${m.short} ${hex}`);
  }
  const alive = await clientAt(0).scanUds(Array.from({ length: 0x70 }, (_, i) => i + 0x10));
  assert.deepEqual(alive, DEMO_CAR_MODULES.map((m) => m.address).filter((a) => a >= 0x10));
});

test("demo car: faults across several modules, every one has text in our own fault data", async () => {
  const c = clientAt(0);
  let total = 0;
  const modules = new Set<number>();
  for (const m of DEMO_CAR_MODULES) {
    const got = await c.readUdsDtcs(m.address);
    assert.deepEqual(got.map((d) => d.code), m.faults.map((f) => f.code));
    for (const [i, d] of got.entries()) {
      const meaning = explainCode(d.code);
      assert.equal(meaning?.level, 2, `${d.code} has its own line`);
      assert.equal(d.flags?.includes("pending"), m.faults[i]?.kind === "pending");
      total++;
      modules.add(m.address);
    }
  }
  assert.ok(total >= 5 && total <= 8);
  assert.ok(modules.size >= 4);
});

test("encodeDtc handles all four letters", () => {
  assert.deepEqual(encodeDtc("P0301"), [0x03, 0x01]);
  assert.deepEqual(encodeDtc("C0035"), [0x40, 0x35]);
  assert.deepEqual(encodeDtc("B0020"), [0x80, 0x20]);
  assert.deepEqual(encodeDtc("U0186"), [0xc1, 0x86]);
  assert.throws(() => encodeDtc("X1234"));
});

test("demo car: freeze frame and readiness on the engine module", async () => {
  const t = new SimTransport(demoCar({ clock: fixed(0) }));
  const f = await readObdFreezeFrame(t, DEMO_CAR_ENGINE);
  assert.equal(f?.dtc, "P0301");
  assert.deepEqual(f?.values.map((v) => v.name), ["Engine load", "Coolant temperature", "Engine speed", "Vehicle speed"]);
  assert.equal(f?.values.find((v) => v.pid === 0x0c)?.value, 1726);
  const r = await readReadiness(t, DEMO_CAR_ENGINE);
  assert.equal(r.sinceClear.lampOn, true);
  assert.equal(r.sinceClear.storedFaultCount, 1);
  const open = r.sinceClear.monitors.filter((m) => m.available && !m.complete).map((m) => m.name);
  assert.ok(open.length >= 1);
});

test("demo car: live values move smoothly with the clock and stay in a sane range", () => {
  let prev = demoLive(0);
  assert.ok(prev.speedKmh < 1);
  for (let t = 0.5; t <= 240; t += 0.5) {
    const v = demoLive(t);
    assert.ok(Math.abs(v.speedKmh - prev.speedKmh) < 3, "speed jumps");
    assert.ok(Math.abs(v.rpm - prev.rpm) < 120, "rpm jumps");
    assert.ok(Math.abs(v.coolantC - prev.coolantC) < 1, "coolant jumps");
    assert.ok(Math.abs(v.volts - prev.volts) < 0.2, "voltage jumps");
    assert.ok(v.rpm > 600 && v.rpm < 4000 && v.volts > 13.4 && v.volts < 14.4 && v.coolantC >= 49 && v.coolantC < 91);
    prev = v;
  }
  assert.ok(demoLive(60).speedKmh > 70);
});

test("demo car: the same request gives different numbers at different times", async () => {
  let now = 0;
  const c = new DiagClient(new SimTransport(demoCar({ clock: () => now })));
  const first = await c.readPid(0x0c, DEMO_CAR_ENGINE);
  const volt1 = await c.readPid(0x42, DEMO_CAR_ENGINE);
  now = 20_000;
  const second = await c.readPid(0x0c, DEMO_CAR_ENGINE);
  now = 25_000;
  const volt2 = await c.readPid(0x42, DEMO_CAR_ENGINE);
  assert.notEqual(first?.value, second?.value);
  assert.notEqual(volt1?.value, volt2?.value);
  assert.equal((await c.supportedPids(DEMO_CAR_ENGINE)).includes(0x0c), true);
});

test("demo car: the made-up order parses and agrees with the VIN", async () => {
  const raw = await clientAt(0).readDataByIdentifier(DEMO_CAR_CODING_MODULE, DEMO_CAR_ORDER_DID);
  const order = parseVehicleOrder(raw);
  assert.equal(order.vin, DEMO_CAR_VIN);
  assert.equal(order.seriesHint, "F30");
  assert.equal(order.errors.length, 0);
  const ch = chassisFromOrder(order);
  assert.equal(ch.candidates[0]?.code, "F30");
  assert.equal(ch.vin?.checkDigitMatches, true);
  assert.deepEqual(ch.notes, []);
});

test("demo car: the coding backup verifies, a tampered copy does not, and writes stay blocked", async () => {
  const mk = async (ambient: number) => {
    const c = new DiagClient(readOnly(new SimTransport(demoCar({ clock: fixed(0), ambient }))));
    return createBackup(c, { target: DEMO_CAR_CODING_MODULE, blocks: [{ did: 0x3000, length: 64 }], pack: DEMO_PACK.pack_id });
  };
  const a = await mk(1);
  const b = await mk(2);
  assert.equal(a.verified, true);
  assert.equal(await verifyBackupHash(a), true);
  const opt = DEMO_PACK.coding[0];
  assert.ok(opt);
  assert.equal(decodeOption(opt, blockBytes(a, 0x3000) as Uint8Array).value, "Standard");
  assert.equal(decodeOption(opt, blockBytes(b, 0x3000) as Uint8Array).value, "Extended");
  const tampered = structuredClone(a);
  const first = tampered.dids[0];
  assert.ok(first);
  first.hex = "ff" + first.hex.slice(2);
  assert.equal(await verifyBackupHash(tampered), false);
  const guarded = readOnly(new SimTransport(demoCar()));
  await assert.rejects(async () => guarded.request(DEMO_CAR_ENGINE, Uint8Array.of(0x14, 0xff, 0xff, 0xff)), WriteBlockedError);
  await assert.rejects(async () => guarded.request(DEMO_CAR_CODING_MODULE, Uint8Array.of(0x2e, 0x30, 0x00, 0x01)), WriteBlockedError);
});
