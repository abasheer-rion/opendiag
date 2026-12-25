import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRL_DID, PRO_CAR_VIN, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { Journal } from "../../lab/src/index.ts";
import { ProSession } from "../src/pro/session.ts";
import { applyCoding, otherCarProblem, recoverCoding, undoCoding } from "../src/pro/coding.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const OTHER_VIN = "WBA8E9C50HK000000";
const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
const level = (s: ProSession) => (light(s).cfg.dids?.[DRL_DID] ?? []) as number[];

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "pro-binding-"));
  dirs.push(dir);
  return { s: new ProSession(dir), dir };
}

/** The same simulated car, but the app now believes a different car is connected (a car swap). */
function swapCar(s: ProSession, vin = OTHER_VIN): void {
  Object.defineProperty(s, "vin", { get: () => vin, configurable: true });
  for (const e of s.pc.car.ecus.values()) e.cfg.vin = vin;
}

type Deps = Parameters<typeof undoCoding>[0];
const deps = (s: ProSession): Deps => (s as unknown as { codingDeps(ack: boolean): Deps }).codingDeps(false);
const runner = (s: ProSession) => (s as unknown as { runner: Parameters<typeof undoCoding>[1] }).runner;

test("[SR-059] [H-019] Undo of a copy saved on another car is refused and sends nothing", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  assert.equal((await s.codingApply(p.id, "Owner")).job.state, "done");
  const writes = light(s).writeCount;
  const after = [...level(s)];
  swapCar(s);
  await assert.rejects(() => s.codingUndo(p.backupId, "drl-night-dim"), /different car/);
  assert.equal(light(s).writeCount, writes, "nothing was sent");
  assert.deepEqual(level(s), after, "the module is untouched");
});

test("[SR-059] [H-019] the same car still gets its Undo", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  assert.equal((await s.codingUndo(p.backupId, "drl-night-dim")).job.state, "done");
  assert.deepEqual(level(s), drlBlock(0));
});

test("[SR-059] [H-019] undoCoding itself refuses a copy of another car, whoever calls it", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  const backup = (await s.vault.load(p.backupId)).payload as Parameters<typeof undoCoding>[3];
  const writes = light(s).writeCount;
  swapCar(s);
  const r = await undoCoding({ ...deps(s), vin: OTHER_VIN }, runner(s), "drl-night-dim", backup);
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /different car/);
  assert.equal(light(s).writeCount, writes);
});

test("[SR-059] [H-019] a change reviewed on one car is not written to another", async () => {
  const { s } = rig();
  const plan = await s.codingPlan("drl-night-dim", 2);
  swapCar(s);
  const writes = light(s).writeCount;
  const r = await applyCoding({ ...deps(s), vin: OTHER_VIN }, runner(s), plan.proposal!, (await s.vault.load(plan.proposal!.backupId)).payload as Parameters<typeof applyCoding>[3], "Owner");
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /different car/);
  assert.equal(light(s).writeCount, writes, "nothing was sent");
});

test("[SR-059] [H-019] recovery will not finish another car's open write, and leaves it open", async () => {
  const { s, dir } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const entry = await s.vault.load(p.backupId);
  const backup = entry.payload as { sha256: string; dids: { did: number; hex: string }[] };
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t-other-car", "txn_open", { module: SIM_LIGHT_MODULE, backup_sha256: backup.sha256, original: [], intended: [] });
  swapCar(s);
  const writes = light(s).writeCount;
  await assert.rejects(() => recoverCoding({ ...deps(s), vin: OTHER_VIN }), /different car/);
  assert.equal(light(s).writeCount, writes, "nothing was sent");
  assert.equal(new Journal(join(dir, "write-journal.ndjson")).openTxns().length, 1, "still open, not marked finished");
});

// ---- Second independent review (independent-review-agent-2): attacks on the car-binding check ----
const REAL = "WBA8E9C50HK123456";
const copyOf = (vin: unknown) => ({ vin }) as unknown as Parameters<typeof otherCarProblem>[1];

test("[SR-059] [H-019] AC-04: a copy with no car number, an empty number, a case or space variant, or a number of the simulator is refused", () => {
  const car = { vin: REAL };
  assert.equal(otherCarProblem(car, copyOf(REAL)), undefined, "the same car is allowed");
  for (const v of [null, undefined, "", REAL.toLowerCase(), ` ${REAL}`, `${REAL} `, `${REAL}\u0000`, REAL.slice(0, 16), PRO_CAR_VIN, 12345, {}]) {
    assert.match(otherCarProblem(car, copyOf(v)) ?? "", /different car/, `refused: ${JSON.stringify(v)}`);
  }
  // The app does not know the car's number: nothing matches, not even an empty copy number.
  assert.match(otherCarProblem({ vin: "" }, copyOf("")) ?? "", /different car/);
  assert.match(otherCarProblem({ vin: "" }, copyOf(null)) ?? "", /different car/);
  // A copy whose own number is right but whose vault record says another car, or says nothing (older vault), is refused too.
  assert.match(otherCarProblem(car, copyOf(REAL), "WBA8E9C50HK000000") ?? "", /different car/);
  assert.match(otherCarProblem(car, copyOf(REAL), null) ?? "", /different car/);
  assert.match(otherCarProblem(car, copyOf(REAL), "") ?? "", /different car/);
  assert.equal(otherCarProblem(car, copyOf(REAL), REAL), undefined);
});

test("[SR-059] [H-019] AC-04: a legacy copy without a car number field cannot be put back, and nothing is sent or left open", async () => {
  const { s, dir } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  const backup = { ...((await s.vault.load(p.backupId)).payload as object) } as Record<string, unknown>;
  delete backup.vin;
  const writes = light(s).writeCount;
  const before = [...level(s)];
  const r = await undoCoding(deps(s), runner(s), "drl-night-dim", backup as unknown as Parameters<typeof undoCoding>[3]);
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /different car/);
  assert.equal(light(s).writeCount, writes);
  assert.deepEqual(level(s), before);
  assert.equal(new Journal(join(dir, "write-journal.ndjson")).openTxns().length, 0, "no write is left open by a refusal");
  const { stoppedWrites } = await import("../src/pro/coding.ts");
  assert.equal(stoppedWrites(join(dir, "write-journal.ndjson")).length, 0, "the app does not claim a stopped write");
});

test("[SR-059] [H-019] AC-03: a copy of another module of the same car is refused before anything is sent", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  const good = (await s.vault.load(p.backupId)).payload as Parameters<typeof undoCoding>[3];
  const other = { ...good, module_addr: good.module_addr + 1 } as typeof good;
  const writes = light(s).writeCount;
  const before = [...level(s)];
  const r = await undoCoding(deps(s), runner(s), "drl-night-dim", other);
  assert.notEqual(r.job.state, "done");
  assert.equal(light(s).writeCount, writes, "nothing was sent");
  assert.deepEqual(level(s), before);
});

test("[SR-059] [H-019] AC-12: recovery of an open write whose copy is gone sends nothing and leaves the write open", async () => {
  const { s, dir } = rig();
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t-no-copy", "txn_open", { module: SIM_LIGHT_MODULE, backup_sha256: "0".repeat(64), original: [], intended: [] });
  const writes = light(s).writeCount;
  await s.recover().catch(() => undefined);
  assert.equal(light(s).writeCount, writes, "nothing was sent");
  assert.equal(new Journal(join(dir, "write-journal.ndjson")).openTxns().length, 1, "still open");
});
