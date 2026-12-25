import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRL_DID, PRO_CAR_VIN, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { block, eq, level, original, rig } from "../../sim/src/car-faults.ts";
import { ProSession } from "../src/pro/session.ts";

// Moments inside the write step, where the job's own checks between steps cannot help: only the link and the lock stand
// between the event and the car. Each test fires the event right after the canary write, before the change.

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const hexOf = (b: ArrayLike<number>): string => Buffer.from(Uint8Array.from(b)).toString("hex");
const changeWrites = (x: ReturnType<typeof rig>) => x.link.writes.filter((w) => w.sid === 0x2e && w.hex.endsWith(hexOf(level(2))));

test("[SR-021] Stop pressed in the middle of the write step: the change is never sent, and the car ends as it was", async () => {
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    assert.ok(plan.proposal);
    x.s.watch({ engine: (ev) => void (ev === "canary_ok" && x.s.cancel()) });
    const done = await x.s.codingApply(plan.proposal.id, "Tester");
    assert.notEqual(done.job.state, "done");
    assert.equal(changeWrites(x).length, 0, "no frame carried the new value");
    assert.ok(eq(block(x.s), original()));
  } finally {
    x.cleanup();
  }
});

test("[SR-014] Real car mode switched off in the middle of the write step: writing is off at once and the change is never sent", async () => {
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    assert.ok(plan.proposal);
    x.s.watch({ engine: (ev) => void (ev === "canary_ok" && x.s.setRealCar(false)) });
    const done = await x.s.codingApply(plan.proposal.id, "Tester");
    assert.notEqual(done.job.state, "done");
    assert.equal(changeWrites(x).length, 0, "no frame carried the new value");
    assert.ok(eq(block(x.s), original()));
  } finally {
    x.cleanup();
  }
});

test("[SR-041] the car's lock lost between the canary and the change: the change is never sent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-guard-"));
  dirs.push(dir);
  const t = { ms: Date.now() };
  const s = new ProSession(dir, { pid: 111, pidAlive: (p) => p === 111, lockNow: () => t.ms, lockTtlMs: 30_000 });
  const lease = join(dir, "vault", `lock-${PRO_CAR_VIN}.lease`);
  const lamp = s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
  const plan = await s.codingPlan("drl-night-dim", 2);
  assert.ok(plan.proposal);
  s.watch({ engine: (ev) => void (ev === "canary_ok" && rmSync(lease, { force: true })) });
  const before = lamp.writeCount;
  const done = await s.codingApply(plan.proposal.id, "Tester");
  assert.notEqual(done.job.state, "done");
  assert.equal(lamp.writeCount, before + 1, "only the canary went in");
  assert.deepEqual(lamp.cfg.dids?.[DRL_DID], drlBlock(0));
  s.close();
});

test("[SR-041] the car's lock lost just as a bad write is found: the engine puts nothing back without the lock", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pro-guard-"));
  dirs.push(dir);
  const t = { ms: Date.now() };
  const s = new ProSession(dir, { pid: 111, pidAlive: (p) => p === 111, lockNow: () => t.ms, lockTtlMs: 30_000 });
  const lease = join(dir, "vault", `lock-${PRO_CAR_VIN}.lease`);
  const lamp = s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
  const plan = await s.codingPlan("drl-night-dim", 2);
  assert.ok(plan.proposal);
  s.watch({
    engine: (ev) => {
      // The module stores the change wrongly, and the other window takes the car at the moment the engine would put the copy back.
      if (ev === "canary_ok") lamp.faults.corruptNextWrites = 1;
      if (ev === "fault") rmSync(lease, { force: true });
    },
  });
  const before = lamp.writeCount;
  const done = await s.codingApply(plan.proposal.id, "Tester");
  assert.notEqual(done.job.state, "done");
  assert.equal(lamp.writeCount, before + 2, "the canary and the bad write went in; the put-back did not, because the lock was gone");
  s.close();
});
