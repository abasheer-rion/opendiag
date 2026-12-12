import assert from "node:assert/strict";
import { test } from "node:test";
import { DTC_GENERIC, explainDtc } from "../src/data/dtc-generic.ts";
import { faultText } from "../src/data/dtc-text.ts";
import { BODY, ENGINE, SimSession, backupLabel, moduleName } from "../src/data/session.ts";
import { WriteBlockedError } from "../src/data/core.ts";

/** A session whose clock we control, so live numbers are repeatable. */
function sessionAt() {
  const clock = { ms: 1_000_000 };
  return { s: new SimSession({ clock: () => clock.ms }), clock };
}

test("dictionary: about 40 own-words entries, no duplicates", () => {
  assert.ok(DTC_GENERIC.length >= 40);
  assert.equal(new Set(DTC_GENERIC.map((d) => d.code)).size, DTC_GENERIC.length);
  for (const d of DTC_GENERIC) {
    assert.equal(d.source, "own-words");
    assert.ok(["high", "medium", "low"].includes(d.confidence));
    assert.match(d.code, /^[PCBU][0-9A-F]{4}$/);
    assert.ok(d.meaning.length > 5);
  }
  assert.equal(explainDtc("p0301")?.code, "P0301");
  assert.equal(explainDtc("P9999"), undefined);
});

test("fault text: our own fault data first, starter list second, unknown stays unknown", () => {
  assert.equal(faultText("C0035")?.meaning, "Left front wheel speed sensor circuit problem");
  assert.equal(faultText("U0186")?.reviewed, false);
  assert.equal(faultText("P9999"), undefined);
});

test("session: vin and module scan finds 15 modules with fault counts", async () => {
  const { s } = sessionAt();
  assert.match(await s.readVin(), /^WBA000/);
  const mods = await s.scan();
  assert.equal(mods.length, 15);
  const counts = Object.fromEntries(mods.filter((m) => m.faultCount).map((m) => [m.address, m.faultCount]));
  assert.deepEqual(counts, { 0x12: 3, 0x29: 1, 0x30: 1, 0x63: 1 });
  assert.ok(mods.every((m) => m.name.includes("(0x")), "every module has a table name");
});

test("session: faults carry plain-English meaning, stored/pending and the car's status lines", async () => {
  const f = await sessionAt().s.faults(ENGINE);
  assert.deepEqual(f.map((x) => [x.code, x.kind]), [["P0301", "stored"], ["P0171", "pending"], ["P0011", "stored"]]);
  assert.equal(f[0]?.info?.meaning, "Cylinder 1 is misfiring");
  assert.ok(f[1]?.info?.meaning);
  assert.equal(f[0]?.rawHex, "030100");
  assert.ok((f[0]?.statusLines.length ?? 0) >= 2);
  const dsc = await sessionAt().s.faults(0x29);
  assert.equal(dsc[0]?.info?.meaning, "Left front wheel speed sensor circuit problem");
});

test("session: freeze frame belongs to the engine fault that caused it, other faults have none", async () => {
  const { s } = sessionAt();
  const rows = await s.freezeFrame(ENGINE, "P0301");
  assert.deepEqual(rows.map((r) => r.name), ["Engine load", "Coolant temperature", "Engine speed", "Vehicle speed"]);
  assert.equal(rows.find((r) => r.name === "Engine speed")?.value, "1726 rpm");
  assert.deepEqual(await s.freezeFrame(ENGINE, "P0171"), []);
  assert.deepEqual(await s.freezeFrame(0x29, "C0035"), []);
});

test("session: readiness shows the lamp and unfinished checks", async () => {
  const r = await sessionAt().s.readiness();
  assert.equal(r.lampOn, true);
  assert.equal(r.storedFaultCount, 1);
  assert.ok(r.monitors.some((m) => m.state === "not finished"));
  assert.ok(r.monitors.some((m) => m.state === "complete"));
});

test("session: live data rows, and the numbers move as time passes", async () => {
  const { s, clock } = sessionAt();
  const first = await s.live();
  assert.deepEqual(first.map((r) => r.name), [
    "Engine speed", "Vehicle speed", "Coolant temperature", "Control module voltage", "Engine load", "Throttle position", "Intake air temperature",
  ]);
  assert.match(first[0]?.value ?? "", /^\d+ rpm$/);
  clock.ms += 45_000;
  const later = await s.live();
  const by = (rows: typeof first, name: string) => rows.find((r) => r.name === name)?.value;
  for (const name of ["Engine speed", "Vehicle speed", "Coolant temperature", "Control module voltage"]) {
    assert.notEqual(by(first, name), by(later, name), name);
  }
});

test("session: settings decode with the demo pack; module without coding gives null", async () => {
  const s = sessionAt().s;
  const rows = await s.settings(BODY);
  assert.deepEqual(rows?.map((r) => [r.label, r.value, r.checksumOk]), [
    ["Ambient light colours available", "Standard", true],
    ["Welcome light on unlock", "Off", true],
  ]);
  assert.equal(await s.settings(ENGINE), null);
});

test("session: backups list, verify and compare", async () => {
  const s = sessionAt().s;
  const a = await s.makeBackup();
  assert.equal(a.verified, true);
  assert.deepEqual(await s.verifyBackup(a), { hashOk: true, matchesCar: true });
  s.simulateAmbient(2);
  const b = await s.makeBackup();
  assert.equal(s.backups.length, 2);
  assert.deepEqual(await s.verifyBackup(a), { hashOk: true, matchesCar: false });
  const c = s.compare(a, b);
  assert.deepEqual(c.settings, [{ label: "Ambient light colours available", before: "Standard", after: "Extended" }]);
  assert.equal(c.diffs[0]?.status, "changed");
  const same = s.compare(a, a);
  assert.equal(same.diffs[0]?.status, "same");
  assert.equal(same.settings.length, 0);
  const tampered = structuredClone(a);
  const first = tampered.dids[0];
  assert.ok(first);
  first.hex = "ff" + first.hex.slice(2);
  assert.equal((await s.verifyBackup(tampered)).hashOk, false);
});

test("session: changing the pretend setting does not restart the car's live numbers", async () => {
  const { s, clock } = sessionAt();
  clock.ms += 30_000;
  const before = await s.live();
  s.simulateAmbient(2);
  assert.deepEqual(await s.live(), before);
});

test("session: every write is refused by the read-only guard", async () => {
  const s = sessionAt().s;
  await assert.rejects(async () => s.transport.request(ENGINE, Uint8Array.of(0x14, 0xff, 0xff, 0xff)), WriteBlockedError);
  await assert.rejects(async () => s.transport.request(BODY, Uint8Array.of(0x2e, 0x30, 0x00, 0x01)), WriteBlockedError);
  await assert.rejects(async () => s.transport.request(ENGINE, Uint8Array.of(0x04)), WriteBlockedError);
});

test("session: vehicle facts come from the offline decode of the made-up VIN and order", async () => {
  const facts = await sessionAt().s.vinFacts();
  const by = Object.fromEntries(facts.map((x) => [x.label, x.value]));
  assert.equal(by.Maker, "BMW AG");
  assert.equal(by["Model year"], "2015");
  assert.equal(by["Check digit"], "matches");
  assert.equal(by["Chassis candidate"], "F30");
});

test("session: the order summary is labelled simulator-only and lists options with our own descriptions", async () => {
  const o = await sessionAt().s.orderSummary();
  assert.match(o.origin, /simulator/i);
  assert.equal(o.build, "April 2015");
  assert.equal(o.chassis[0]?.code, "F30");
  assert.deepEqual(o.options.map((x) => x.code), ["255", "258", "851", "0Q9"]);
  assert.equal(o.options[0]?.text, "leather steering wheel");
  assert.equal(o.options[3]?.text, "no description in our table");
});

test("session: module names come from the F table, safety-critical labelled, unknown stays raw", async () => {
  const s = sessionAt().s;
  const mods = await s.scan();
  const by = Object.fromEntries(mods.map((m) => [m.address, m]));
  assert.match(by[0x12]?.name ?? "", /^DME \(0x12/);
  assert.equal(by[0x12]?.safetyCritical, false);
  assert.match(by[0x29]?.name ?? "", /^DSC \(0x29.*\[safety-critical\]/);
  assert.equal(moduleName(0x7a).label, "0x7A");
  assert.match(backupLabel(await s.makeBackup()), /^FEM \(0x40/);
});

test("session: permanent codes are their own list, without the pending ones", async () => {
  const p = await sessionAt().s.permanent();
  assert.deepEqual(p.map((f) => [f.code, f.kind]), [["P0301", "permanent"]]);
});
