import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRL_DID, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { Journal } from "../../lab/src/index.ts";
import { ProSession } from "../src/pro/session.ts";
import { applyCoding, recoverCoding, undoCoding } from "../src/pro/coding.ts";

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
