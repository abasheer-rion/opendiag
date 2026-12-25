import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport, applyChecksum, asciiBytes, readField } from "../../core/src/index.ts";
import type { SimEcu } from "../../core/src/index.ts";
import { PRO_ADAPTERS, CAR_DRL_DID, CAR_FEM_ADDRESS, PRO_CAR_PACK, PRO_CAR_VIN, REAL_CAR_ACK, F_SERIES_ACK, STAGE_MESSAGE, proCar } from "../../core/src/pro/index.ts";
import type { ProCar } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, parseRealCar, IpcRejected } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const OPT = PRO_CAR_PACK.coding[0]!;
const FEATURE = "drl-night-dim-car";

/** A made-up block that matches the candidate layout, with a valid checksum. The layout itself is a guess. */
function carBlock(level: number): number[] {
  const b = new Uint8Array(OPT.block.length);
  for (let i = 0; i < 30; i++) b[i] = (i * 7 + 5) & 0xff;
  b[OPT.field.byte_offset] = ((b[OPT.field.byte_offset] ?? 0) & ~0x03) | (level & 3);
  applyChecksum(OPT.integrity!.checksum, b);
  return [...b];
}

interface Rig {
  s: ProSession;
  pc: ProCar;
  fem: SimEcu;
  dir: string;
  level(): number;
  /** The whole stored block, to compare with what it was. */
  block(): number[];
}

/** A pretend "real" car: the demo modules, a body module that holds the candidate block, reached through the real-car path. */
function carRig(o: { block?: boolean; software?: string; vin?: string; secured?: boolean } = {}): Rig {
  const dir = mkdtempSync(join(tmpdir(), "pro-car-"));
  dirs.push(dir);
  const pc = proCar();
  pc.car.ecus.delete(0x6b); // the made-up light module is not on a real car
  const fem = pc.car.ecus.get(CAR_FEM_ADDRESS)!;
  const dids = fem.cfg.dids as Record<number, number[]>;
  dids[0xf187] = [...asciiBytes("FEM-PART")];
  dids[0xf195] = [...asciiBytes(o.software ?? "SW-FEM-UNDER-TEST")];
  if (o.vin) fem.cfg.vin = o.vin;
  if (o.block !== false) {
    dids[CAR_DRL_DID] = carBlock(0);
    fem.cfg.writableDids = [CAR_DRL_DID];
  }
  if (o.secured) fem.cfg.securityLevel = 1;
  const s = new ProSession(dir, { openCar: () => new SimTransport(pc.car) });
  const stored = () => (fem.cfg.dids as Record<number, number[]>)[CAR_DRL_DID] ?? [];
  return { s, pc, fem, dir, level: () => readField(Uint8Array.from(stored()), OPT.field), block: () => [...stored()] };
}

async function connected(o: Parameters<typeof carRig>[0] = {}, on = true): Promise<Rig> {
  const r = carRig(o);
  await r.s.connect("enet", "127.0.0.1");
  if (on) r.s.setRealCar(true, true);
  return r;
}

const reasonOf = (job: { reason?: string }) => job.reason ?? "";

test("the simulator stays the default: no real car, Real car mode off, writes only on the pretend car", () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-car-"));
  dirs.push(dir);
  const s = new ProSession(dir);
  const st = s.status();
  assert.equal(st.stage, "simulator");
  assert.equal(st.realCarMode, false);
  assert.equal(st.adapter.grade, "simulator");
  assert.throws(() => s.setRealCar(true), /needs a real car/);
});

test("connecting to a real car reads its number and finds its modules, with Real car mode off", async () => {
  const { s } = await connected({}, false);
  const st = s.status();
  assert.equal(st.stage, "car");
  assert.equal(st.connected, true);
  assert.equal(st.vin, PRO_CAR_VIN);
  assert.equal(st.realCarMode, false);
  assert.equal(st.writesEnabled, false);
  const v = await s.vehicle();
  assert.equal(v.model, "BMW, real car");
  assert.ok(v.modules.some((m) => m.address === CAR_FEM_ADDRESS));
  assert.ok(!v.modules.some((m) => m.address === 0x6b), "the made-up light module is not on a real car");
});

test("the real car lists the unverified entry, and plainly says so", async () => {
  const { s } = await connected({}, false);
  const list = await s.codingList();
  assert.deepEqual(list.map((f) => f.id), [FEATURE]);
  const f = list[0]!;
  assert.equal(f.confidence, "unverified");
  assert.equal(f.confidenceWord, "Unverified");
  assert.equal(f.needsAck, true);
  assert.deepEqual(f.current, { raw: 0, label: "Full brightness" });
});

test("with Real car mode off, nothing is written to a real car and nothing is cleared", async () => {
  const { s, fem, pc } = await connected({}, false);
  const r = await s.codingPlan(FEATURE, 2, true);
  assert.equal(r.job.state, "aborted");
  assert.equal(reasonOf(r.job), STAGE_MESSAGE);
  const p = await s.clearPlan({ kind: "module", address: 0x63 });
  const run = await s.clearRun(p.id, "other");
  assert.equal(reasonOf(run.job), STAGE_MESSAGE);
  assert.equal(fem.writeCount, 0);
  assert.equal(pc.car.ecus.get(0x63)!.cfg.dtcs!.length, 1, "the code is still stored");
  assert.deepEqual((await s.vaultList()).map((m) => m.kind), ["coding-backup"], "only the read-only backup taken when the car connected");
});

test("a session on the ENET adapter that never connected refuses everything with the same message", async () => {
  const { dir } = carRig();
  const { PRO_ADAPTERS } = await import("../../core/src/pro/index.ts");
  const s = new ProSession(dir + "-x", { adapter: PRO_ADAPTERS.find((a) => a.id === "enet")! });
  dirs.push(dir + "-x");
  const r = await s.codingPlan(FEATURE, 2, true);
  assert.equal(r.job.state, "aborted");
  assert.equal(reasonOf(r.job), STAGE_MESSAGE);
});

test("[SR-014] Real car mode: needs a car, needs an explicit yes, and goes off again on every connection", async () => {
  const { s } = await connected({}, false);
  const d = createProDispatcher(s);
  await assert.rejects(d.invoke(PRO_CHANNELS.realCar, { on: true }), /explicit yes/);
  await assert.rejects(d.invoke(PRO_CHANNELS.realCar, { on: "yes", confirm: true }), /true or false/);
  await assert.rejects(d.invoke(PRO_CHANNELS.realCar, { on: true, confirm: true, extra: 1 }), /unknown field/);
  await assert.rejects(d.invoke(PRO_CHANNELS.realCar, { on: true, confirm: true }), /F-series/);
  const on = (await d.invoke(PRO_CHANNELS.realCar, { on: true, confirm: true, fSeries: true })) as { realCarMode: boolean; writesEnabled: boolean };
  assert.deepEqual([on.realCarMode, on.writesEnabled], [true, true]);
  await s.connect("enet", "127.0.0.1");
  assert.equal(s.status().realCarMode, false, "a new connection starts with it off");
  s.setRealCar(true, true);
  await s.connect("sim");
  assert.equal(s.status().realCarMode, false);
  assert.equal(s.status().stage, "simulator");
  assert.deepEqual(parseRealCar({ on: false }), { on: false, fSeries: false });
});

test("[SR-083] the channel list stays a fixed list of named jobs", () => {
  assert.ok(PRO_ALLOWED.includes("pro:real-car"));
  for (const c of PRO_ALLOWED) assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS, c);
});

test("[SR-081] connect takes only local network addresses, and the simulator takes none", async () => {
  const d = createProDispatcher(carRig().s);
  for (const bad of [{ adapter: "enet" }, { adapter: "enet", host: "8.8.8.8" }, { adapter: "sim", host: "127.0.0.1" }, { adapter: "enet", host: "127.0.0.1", port: 0 }, { adapter: "enet", host: "127.0.0.1", extra: 1 }]) {
    await assert.rejects(d.invoke(PRO_CHANNELS.connect, bad), IpcRejected);
  }
});

test("an unverified entry without the owner's agreement is refused before anything is read or sent", async () => {
  const { s, fem } = await connected();
  const r = await s.codingPlan(FEATURE, 2, false);
  assert.equal(r.job.state, "aborted");
  assert.match(reasonOf(r.job), new RegExp(REAL_CAR_ACK));
  assert.equal(r.proposal, undefined);
  assert.equal(fem.writeCount, 0);
  assert.deepEqual((await s.vaultList()).map((m) => m.kind), ["coding-backup"], "only the read-only backup taken when the car connected");
});

test("the agreement is needed again at the write, even after a reviewed plan", async () => {
  const { s, fem } = await connected();
  const { proposal } = await s.codingPlan(FEATURE, 2, true);
  assert.ok(proposal);
  const r = await s.codingApply(proposal.id, "Owner", false);
  assert.equal(r.job.state, "aborted");
  assert.match(reasonOf(r.job), new RegExp(REAL_CAR_ACK));
  assert.equal(fem.writeCount, 0);
});

test("[SR-012] a simulated entry is never written to a real car, whatever else is switched on", async () => {
  const { s, fem } = await connected();
  const r = await s.codingPlan("drl-night-dim", 2, true);
  assert.equal(r.job.state, "aborted");
  assert.match(reasonOf(r.job), /simulated data/);
  assert.equal(fem.writeCount, 0);
  assert.deepEqual((await s.vaultList()).map((m) => m.kind), ["coding-backup"], "only the read-only backup taken when the car connected");
});

test("[SR-004][SR-087] an unverified entry works end to end on a real car: backup, review, write, read back, undo", async () => {
  const { s, fem, level } = await connected();
  const plan = await s.codingPlan(FEATURE, 2, true);
  assert.equal(plan.job.state, "done", reasonOf(plan.job));
  const p = plan.proposal!;
  assert.equal(p.from.label, "Full brightness");
  assert.equal(p.to.label, "Dimmed to 50%");
  assert.ok(p.bytes.some((b) => b.kind === "field") && p.bytes.some((b) => b.kind === "checksum"));
  assert.equal(p.feature.confidence, "unverified");
  assert.equal(level(), 0, "the review sent nothing");
  assert.equal(fem.writeCount, 0);
  const sw = plan.job.checklist![0]!.results.find((x) => x.id === "version")!;
  assert.equal(sw.verdict, "pass");
  assert.match(sw.reason, /SW-FEM-UNDER-TEST.*not on any tested list/);

  const done = await s.codingApply(p.id, "Owner", true);
  assert.equal(done.job.state, "done", reasonOf(done.job));
  assert.equal(level(), 2);
  assert.equal(fem.writeCount, 2, "the no-change write first, then the change");

  const undone = await s.codingUndo(p.backupId, FEATURE, true);
  assert.equal(undone.job.state, "done", reasonOf(undone.job));
  assert.equal(level(), 0);
  assert.deepEqual((await s.vaultList()).map((m) => m.kind), ["coding-backup", "coding-backup", "adaptations", "coding-change", "coding-change"]);
});

test("[SR-020] the saved copy is on disk and checked before the write is allowed", async () => {
  const { s } = await connected();
  const { proposal } = await s.codingPlan(FEATURE, 1, true);
  const first = (await s.vaultList()).find((m) => m.id === proposal!.backupId);
  assert.equal(first?.kind, "coding-backup");
  assert.equal(first?.ok, true);
  assert.notEqual((await s.vaultList())[0]?.id, proposal!.backupId, "the read-only backup taken at connect comes first");
});

test("[SR-005] failure injection: the module stores a wrong value, the saved copy goes back and is proven", async () => {
  const { s, fem, level } = await connected();
  const { proposal } = await s.codingPlan(FEATURE, 3, true);
  fem.faults.corruptNextWrites = 1;
  const r = await s.codingApply(proposal!.id, "Owner", true);
  assert.equal(r.job.state, "rolled-back");
  assert.equal(r.done, undefined);
  assert.equal(level(), 0, "back to what it was");
  assert.equal(s.status().unfinishedWrites, 0, "the journal is closed");
  const kinds = (await s.vaultList()).map((m) => m.kind);
  assert.ok(kinds.includes("coding-backup"), "the restore file is still there");
  assert.ok(!kinds.includes("coding-change"), "no change was recorded");
});

test("[SR-022][SR-024] failure injection: the module refuses to take the value back, the restore file stays and recovery finishes it", async () => {
  const { s, fem, block } = await connected();
  const original = block();
  const { proposal } = await s.codingPlan(FEATURE, 3, true);
  fem.faults.corruptNextWrites = 99;
  const r = await s.codingApply(proposal!.id, "Owner", true);
  assert.equal(r.job.state, "rollback-failed");
  assert.notDeepEqual(block(), original, "the module is left holding a wrong block, and we say so");
  assert.equal(s.status().unfinishedWrites, 1, "the open write is remembered");
  const saved = (await s.vaultList()).find((m) => m.kind === "coding-backup");
  assert.ok(saved?.ok, "the restore file is left in place and checks out");
  // Nothing else may be written until it is sorted out.
  const again = await s.codingPlan(FEATURE, 1, true);
  assert.notEqual(again.job.state, "done");
  delete fem.faults.corruptNextWrites;
  const rec = await s.recover();
  assert.equal(rec.length, 1);
  assert.deepEqual(block(), original, "recovery put the saved copy back");
  assert.equal(s.status().unfinishedWrites, 0);
});

test("failure injection: a link that drops mid-write is put back", async () => {
  const { s, fem, level } = await connected();
  const { proposal } = await s.codingPlan(FEATURE, 2, true);
  fem.faults.dropNextReplies = 1;
  const r = await s.codingApply(proposal!.id, "Owner", true);
  assert.ok(["done", "rolled-back"].includes(r.job.state), r.job.state);
  assert.ok(level() === 2 || level() === 0);
  if (r.job.state === "rolled-back") assert.equal(level(), 0);
});

test("[SR-045] a module that wants an unlock is never written: no key is known for a real car", async () => {
  const { s, fem, level } = await connected({ secured: true });
  const { proposal } = await s.codingPlan(FEATURE, 2, true);
  assert.ok(proposal, "the review is read only, so it still works");
  const r = await s.codingApply(proposal.id, "Owner", true);
  assert.notEqual(r.job.state, "done");
  assert.equal(fem.writeCount, 0);
  assert.equal(level(), 0);
});

test("a block the module does not have stops at the saved copy with nothing changed", async () => {
  const { s, fem } = await connected({ block: false });
  const list = await s.codingList();
  assert.ok("error" in list[0]!.current);
  const r = await s.codingPlan(FEATURE, 2, true);
  assert.equal(r.job.state, "aborted");
  // The pre-flight checklist finds it before the plan reads or saves anything.
  assert.equal(r.job.steps.find((x) => x.id === "preflight")?.state, "failed");
  const bad = r.job.checklist![0]!.results.find((x) => x.blocks)!;
  assert.equal(bad.id, "block");
  assert.match(bad.reason, /does not have this block/);
  assert.equal(fem.writeCount, 0);
  assert.deepEqual(await s.vaultList(), []);
});

test("[SR-013] the wrong car is refused: the module and the engine must give the same number", async () => {
  const { s, fem } = await connected({ vin: "WBA00000000000099" });
  const r = await s.codingPlan(FEATURE, 2, true);
  assert.equal(r.job.state, "aborted");
  assert.match(reasonOf(r.job), /does not match from two modules/);
  assert.equal(fem.writeCount, 0);
});

test("[SR-033] the battery, ignition, engine and parked checks still guard a real car", async () => {
  for (const [mutate, re] of [
    [(r: Rig) => (r.pc.state.volts = 11.9), /too low/],
    [(r: Rig) => (r.pc.state.rpm = 800), /Running/],
    [(r: Rig) => (r.pc.state.speed = 30), /moving/],
  ] as const) {
    const r = await connected();
    mutate(r);
    const out = await r.s.codingPlan(FEATURE, 2, true);
    assert.equal(out.job.state, "aborted");
    assert.match(reasonOf(out.job), re);
    assert.equal(r.fem.writeCount, 0);
  }
});

test("a battery that drops after the review stops the write", async () => {
  const { s, fem, pc } = await connected();
  const { proposal } = await s.codingPlan(FEATURE, 2, true);
  pc.state.volts = 11.5;
  const r = await s.codingApply(proposal!.id, "Owner", true);
  assert.equal(r.job.state, "aborted");
  assert.equal(fem.writeCount, 0);
});

test("[SR-010] safety modules stay read only on a real car, with Real car mode on", async () => {
  const { s, pc } = await connected();
  const v = await s.vehicle();
  const by = (a: number) => v.modules.find((m) => m.address === a)!;
  for (const a of [0x01, 0x29, 0x30, 0x0d]) assert.equal(by(a).protected, true, `0x${a.toString(16)}`);
  for (const a of [0x01, 0x29, 0x30, 0x40]) {
    const p = await s.clearPlan({ kind: "module", address: a });
    assert.ok(p.refused, `0x${a.toString(16)} is refused`);
    const run = await s.clearRun(p.id, "other");
    assert.equal(run.job.state, "aborted");
  }
  assert.equal(pc.car.ecus.get(0x29)!.cfg.dtcs!.length, 1, "the brake module still holds its code");
  assert.equal(pc.car.ecus.get(0x30)!.cfg.dtcs!.length, 1, "the steering module still holds its code");
});

test("[SR-053] a hard clear on a real car leaves safety modules alone and never hides an emissions code", async () => {
  const { s, pc } = await connected();
  const plan = await s.clearPlan({ kind: "car" });
  const left = plan.modules.filter((m) => !m.willClear && m.skip && /Safety|Read only/.test(m.skip)).map((m) => m.address);
  assert.ok(left.includes(0x29) && left.includes(0x30));
  const run = await s.clearRun(plan.id, "repair done");
  assert.equal(run.job.state, "done", reasonOf(run.job));
  assert.equal(run.report!.counts["not-clearable"], 1, "the permanent emissions code is still shown");
  assert.equal(run.report!.counts["came-back"], 1, "a code whose cause remains comes back and is reported");
  assert.equal(pc.car.ecus.get(0x29)!.cfg.dtcs!.length, 1);
  assert.ok((await s.vaultList()).some((m) => m.kind === "fault-snapshot"), "a snapshot was saved first");
  assert.ok(!(await s.vaultList()).some((m) => m.kind === "adaptations"), "no made-up learned values are read on a real car");
});

test("the simulator controls do nothing to a real car", async () => {
  const { s } = await connected();
  await assert.rejects(handleProIpc(createProDispatcher(s), PRO_CHANNELS.sim, { battery: 9 }).then((r) => (r.ok ? Promise.resolve() : Promise.reject(new Error(r.error)))), /do nothing to a real car/);
});

test("a car that gives no number is not connected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-car-"));
  dirs.push(dir);
  const pc = proCar();
  pc.setIgnition(false);
  const s = new ProSession(dir, { openCar: () => new SimTransport(pc.car) });
  await assert.rejects(s.connect("enet", "127.0.0.1"), /did not give the car's number/);
  assert.equal(s.status().stage, "simulator", "a failed connection leaves the session on the simulator");
});

test("[SR-013] Real car mode refuses unless the owner says the car is an F-series", async () => {
  const { s } = await connected({}, false);
  assert.throws(() => s.setRealCar(true), /F-series/);
  assert.throws(() => s.setRealCar(true, false), /F-series/);
  assert.equal(s.status().realCarMode, false);
  assert.equal(s.status().writesEnabled, false);
  assert.equal(s.status().fSeriesAck, F_SERIES_ACK);
});

test("[SR-013] Real car mode refuses when no body module (FEM) answered the scan, even if the owner ticked", async () => {
  const r = carRig();
  r.pc.car.ecus.delete(CAR_FEM_ADDRESS);
  await r.s.connect("enet", "127.0.0.1");
  assert.equal(r.s.status().bodyModuleFound, false);
  assert.throws(() => r.s.setRealCar(true, true), /did not answer the scan/);
  assert.equal(r.s.status().realCarMode, false);
  const p = await r.s.clearPlan({ kind: "car" });
  const run = await r.s.clearRun(p.id, "other");
  assert.equal(run.job.state, "aborted", "writes stay refused");
});

test("[SR-014] a write job re-checks the body module each time: if it stops answering after switch-on, nothing is written", async () => {
  const { s, pc } = await connected();
  pc.car.ecus.delete(CAR_FEM_ADDRESS);
  await assert.rejects(s.codingPlan(FEATURE, 1, true), /did not answer|F-series/);
  const p = await s.clearPlan({ kind: "car" });
  await assert.rejects(s.clearRun(p.id, "other"), /did not answer/);
});

test("[SR-014] switching Real car mode off in the middle of a job stops the rest of that job", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-car-"));
  dirs.push(dir);
  const pc = proCar();
  pc.car.ecus.delete(0x6b);
  const inner = new SimTransport(pc.car);
  let s!: ProSession;
  let armed = false;
  let flipped = false;
  const sent: number[] = [];
  const link = {
    name: "spy",
    open: () => inner.open(),
    close: () => inner.close(),
    request: async (...a: Parameters<typeof inner.request>) => {
      const r = await inner.request(...a);
      if (flipped) sent.push(a[1][0] ?? -1);
      else if (armed && s.runner.isBusy) {
        flipped = true;
        s.setRealCar(false);
      }
      return r;
    },
  } as unknown as SimTransport;
  s = new ProSession(dir, { openCar: () => link });
  await s.connect("enet", "127.0.0.1");
  s.setRealCar(true, true);
  const plan = await s.clearPlan({ kind: "car" });
  armed = true;
  const run = await s.clearRun(plan.id, "repair done");
  assert.ok(flipped, "the switch was flipped during the job");
  assert.notEqual(run.job.state, "done");
  assert.equal(reasonOf(run.job), STAGE_MESSAGE);
  assert.ok(!sent.includes(0x14), "no clear was sent after Real car mode went off");
  assert.equal(s.status().realCarMode, false);
});

test("closing a stopped put-back on a real car sends nothing, switches Real car mode off, and every later write starts its checks again", async () => {
  const { s, fem, dir, block } = await connected();
  const { Journal } = await import("../../lab/src/index.ts");
  const original = block();
  const { proposal } = await s.codingPlan(FEATURE, 3, true);
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t-stopped", "txn_open", { module: CAR_FEM_ADDRESS, backup_sha256: "0".repeat(64) });
  j.append("t-stopped", "rollback_stopped", { reason: "The module no longer holds a value this window wrote." });
  assert.equal(s.status().stoppedWrites.length, 1);
  assert.equal(s.status().stoppedWrites[0]!.address, CAR_FEM_ADDRESS);

  const sent = fem.writeCount;
  // Its saved copy is not in the vault, so closing it needs a second, separate answer.
  await assert.rejects(s.leaveStopped({ confirm: true, understood: true }), /not in the vault/);
  assert.equal(s.status().stoppedWrites.length, 1, "nothing was closed");
  const out = await s.leaveStopped({ confirm: true, understood: true, copyMissingUnderstood: true });
  assert.equal(out.left, 1);
  assert.equal(out.realCarModeOff, true);
  assert.match(out.message, /Real car mode is now off/);
  assert.equal(fem.writeCount, sent, "nothing was sent to the car");
  assert.deepEqual(block(), original);
  assert.equal(s.status().realCarMode, false);
  assert.equal(s.status().writesEnabled, false);
  assert.equal(s.status().stoppedWrites.length, 0);

  // The review made before it is still there, but writing it is refused until the owner switches the mode on again.
  const refused = await s.codingApply(proposal!.id, "Owner", true);
  assert.notEqual(refused.job.state, "done");
  assert.equal(fem.writeCount, sent, "still nothing sent");
  assert.throws(() => s.setRealCar(true, false), /Tick that this car is one/);
  s.setRealCar(true, true);
  const again = await s.codingPlan(FEATURE, 3, true);
  assert.ok(again.proposal, "after switching on again, a fresh review passes its checks");
  assert.equal((await s.codingApply(again.proposal!.id, "Owner", true)).job.state, "done");
});

test("closing a stopped put-back needs the car to be connected", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-car-"));
  dirs.push(dir);
  const s = new ProSession(dir, { adapter: PRO_ADAPTERS.find((a) => a.id === "enet")! });
  await assert.rejects(s.leaveStopped({ confirm: true, understood: true }), /Connect to the car first/);
});

test("Cancel on a real car works the same: before the write nothing is sent; during it the saved copy goes back and is checked", async () => {
  const { s, fem, block } = await connected();
  const original = block();
  const { proposal } = await s.codingPlan(FEATURE, 2, true);
  const before = fem.writeCount;
  const link = (s as unknown as { link: { request: (t: number, d: Uint8Array, ms?: number) => Promise<Uint8Array> } }).link;
  const req = link.request.bind(link);
  let replied = false;
  // Aim at the real change, not the no-change write that goes first.
  const changes = (d: Uint8Array) => d[0] === 0x2e && Buffer.from(d.subarray(3)).toString("hex") !== Buffer.from(original).toString("hex");
  link.request = (t, d, ms) => {
    if (changes(d) && !replied) {
      replied = true;
      s.cancel();
    }
    return req(t, d, ms);
  };
  const r = await s.codingApply(proposal!.id, "Owner", true);
  assert.equal(r.job.state, "rolled-back");
  assert.equal(r.job.cancelled, true);
  assert.equal(fem.writeCount, before + 3, "the no-change write, the change, and the put-back");
  assert.deepEqual(block(), original);
  assert.equal(s.status().unfinishedWrites, 0);
});

test("[SR-013] the F-series state is only as good as the last scan: if the body module is no longer on the list, a write is refused before anything is sent", async () => {
  const { s, fem } = await connected();
  const { proposal } = await s.codingPlan(FEATURE, 2, true);
  assert.ok(proposal);
  // A new scan finds no body module. The owner's earlier tick must not carry over.
  (s as unknown as { carModules: number[] }).carModules = [];
  await assert.rejects(s.codingApply(proposal.id, "Owner", true), /F-series/);
  assert.equal(fem.writeCount, 0);
});
