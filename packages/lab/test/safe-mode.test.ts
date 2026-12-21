import { test } from "node:test";
import assert from "node:assert/strict";
import { SimTransport, WRAPS, fromHex, readOnly } from "../../core/src/index.ts";
import type { Backup, DiagTransport } from "../../core/src/index.ts";
import { SafeLink, arm, changeSpec } from "../../core/src/pro/index.ts";
import { LAB_MODULE, LAB_PACK, LabEngine, LabPlanner, WriteTransport, consentFor, intendedFor, rehearse } from "../src/index.ts";
import { Journal } from "../src/index.ts";
import { labVehicle } from "../src/index.ts";
import { isChange, makeRig, quickArm } from "./helpers.ts";

const T = LAB_MODULE;
const AMBIENT = { id: "ambient-colour-count", raw: 2 };

/** The permission a real job would be armed with: only the bits this change flips. */
const specFor = (backup: Backup, changes: { id: string; raw: number }[]) => {
  const { original, intended } = intendedFor(LAB_PACK, backup, changes);
  return changeSpec(T, original, intended, "sim-key");
};
/** The same blocks with no bit allowed to change. */
const tightSpec = (backup: Backup) => {
  const saved = new Map(backup.dids.map((d) => [d.did, fromHex(d.hex)]));
  return changeSpec(T, saved, saved, "sim-key");
};

test("the write door takes only an armed link: a plain link, a read-only link and a made-up object are all refused", () => {
  const sim = new SimTransport(labVehicle({ unlock: true }));
  assert.throws(() => WriteTransport.open(sim as never), TypeError);
  assert.throws(() => WriteTransport.open(readOnly(sim) as never), TypeError);
  assert.throws(() => WriteTransport.open(new SafeLink(sim) as never), TypeError);
  assert.throws(() => WriteTransport.open({ name: "fake", open: async () => {}, close: async () => {}, request: async () => new Uint8Array() } as never), TypeError);
  const armed = quickArm(sim);
  assert.doesNotThrow(() => WriteTransport.open(armed));
  armed.end();
});

test("the engine cannot be handed a plain link either", () => {
  const sim = new SimTransport(labVehicle({ unlock: true }));
  const j = new Journal(":memory:-not-used");
  assert.throws(() => new LabEngine({ transport: sim as never, pack: LAB_PACK, journal: j, config: { allowedModules: [T] } }), TypeError);
});

test("the planner works on a read-only link and sends no write, no session and no unlock", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const sim = new SimTransport(labVehicle({ unlock: true }));
  const sent: number[] = [];
  const spy = { name: sim.name, [WRAPS]: sim as DiagTransport, open: () => sim.open(), close: () => sim.close(), request: (t: number, d: Uint8Array) => (sent.push(d[0]!), sim.request(t, d)) };
  const planner = new LabPlanner({ link: new SafeLink(spy), pack: LAB_PACK, journal: r.journal, config: { allowedModules: [T] } });
  const plan = await planner.plan({ target: T, backup, changes: [AMBIENT] });
  assert.equal(plan.preview.changes[0]?.after, "Extended");
  assert.equal(sent.some((s) => s === 0x2e || s === 0x27 || s === 0x31 || s === 0x11), false);
});

test("canary: the module stores something else when the bytes it already held are written back, so the job stops and the module is as it was", async () => {
  const r = makeRig();
  const backup = await r.backup();
  r.ecu.faults.corruptNextWrites = 1; // the first write is the canary
  const req = { target: T, backup, changes: [AMBIENT] };
  const out = await r.engine.apply(req, consentFor((await r.engine.plan(req)).preview, "t"));
  assert.notEqual(out.state, "COMMITTED");
  assert.equal(await r.stateHash(), backup.sha256, "the module holds the saved copy");
  assert.equal(r.sent.filter(isChange(backup)).length, 0, "the real change was never sent");
  assert.equal(r.journal.records().some((x) => x.ev === "canary_ok"), false);
});

test("canary: a module that refuses even the no-change write stops the job before anything is changed", async () => {
  const r = makeRig();
  const backup = await r.backup();
  r.ecu.faults.nrcOnWrite = 0x22;
  r.ecu.faults.nrcOnWriteTimes = 1;
  const req = { target: T, backup, changes: [AMBIENT] };
  const out = await r.engine.apply(req, consentFor((await r.engine.plan(req)).preview, "t"));
  assert.ok(out.state === "ABORTED" || out.state === "ROLLED_BACK");
  assert.equal(r.sent.filter(isChange(backup)).length, 0);
  assert.equal(await r.stateHash(), backup.sha256);
});

test("the permission is enforced under the engine: a change outside the listed bits is refused at the link and switches writing off", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const sim = new SimTransport(labVehicle({ unlock: true }));
  const armed = arm(sim, tightSpec(backup), { keepAliveMs: false, gapMs: 0, sleep: async () => undefined });
  const e = new LabEngine({ transport: armed, pack: LAB_PACK, journal: r.journal, config: { allowedModules: [T], keyProvider: (await import("../../core/src/index.ts")).simTestKey } });
  const req = { target: T, backup, changes: [AMBIENT] };
  const plan = await e.plan(req);
  const out = await e.apply(req, consentFor(plan.preview, "t"));
  assert.notEqual(out.state, "COMMITTED");
  assert.equal(armed.armed, false, "writing is off");
  assert.ok(armed.status().refused >= 1);
  assert.equal(await r.stateHash(), backup.sha256);
});

test("dry run on a copy: the same permission, the same engine, and it lands on the intended state and back on the saved copy", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const out = await rehearse({ pack: LAB_PACK, backup, target: T, changes: [AMBIENT], spec: specFor(backup, [AMBIENT]) });
  assert.deepEqual(out.problems, []);
  assert.equal(out.ok, true);
  assert.ok(out.frames > 5);
  assert.notEqual(out.intendedSha256, backup.sha256);
});

test("dry run on a copy: a copy that stores the wrong bytes stops the job", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const out = await rehearse({ pack: LAB_PACK, backup, target: T, changes: [AMBIENT], spec: specFor(backup, [AMBIENT]), tweak: (ecu) => void (ecu.faults.corruptNextWrites = 1) });
  assert.equal(out.ok, false);
  assert.ok(out.problems.length > 0);
});

test("dry run on a copy: a permission that is too narrow for the job shows up as a mismatch, before the car is touched", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const spec = tightSpec(backup);
  const out = await rehearse({ pack: LAB_PACK, backup, target: T, changes: [AMBIENT], spec });
  assert.equal(out.ok, false);
  assert.equal(r.writes(), 0, "nothing was sent to the rig's module");
});

test("dry run on a copy: the put-back alone (Undo) works from what the module holds now", async () => {
  const r = makeRig();
  const backup = await r.backup();
  const out = await rehearse({ pack: LAB_PACK, backup, target: T, changes: [], spec: specFor(backup, [AMBIENT]) });
  assert.equal(out.ok, true, out.problems.join(" "));
});
