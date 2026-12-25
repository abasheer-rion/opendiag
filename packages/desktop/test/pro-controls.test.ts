import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRL_DID, PRO_CAR_VIN, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { IpcRejected, PRO_CHANNELS, parseLeaveStopped } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const lease = (dir: string) => join(dir, "vault", `lock-${PRO_CAR_VIN}.lease`);
const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
const level = (s: ProSession) => (light(s).cfg.dids?.[DRL_DID] ?? []) as number[];
type Req = (t: number, d: Uint8Array, ms?: number) => Promise<Uint8Array>;
const simLink = (s: ProSession) => (s as unknown as { simLink: { request: Req } }).simLink;

function rig() {
  const dir = mkdtempSync(join(tmpdir(), "pro-controls-"));
  dirs.push(dir);
  const s = new ProSession(dir);
  return { s, dir };
}

/** Calls `fn` just before every request the link sends. */
function onRequest(s: ProSession, fn: (d: Uint8Array) => void): void {
  const l = simLink(s);
  const req = l.request.bind(l);
  l.request = (t, d, ms) => {
    fn(d);
    return req(t, d, ms);
  };
}

test("[SR-025] the window can only close a stopped put-back with both answers, and the channel takes nothing else", () => {
  assert.deepEqual(parseLeaveStopped({ confirm: true, understood: true }), { confirm: true, understood: true, copyMissingUnderstood: false });
  assert.equal(parseLeaveStopped({ confirm: true, understood: true, copyMissingUnderstood: true }).copyMissingUnderstood, true);
  for (const bad of [undefined, null, {}, { confirm: true }, { understood: true }, { confirm: true, understood: false }, { confirm: "yes", understood: true }, { confirm: true, understood: true, extra: 1 }, { confirm: true, understood: true, copyMissingUnderstood: "yes" }, []]) {
    assert.throws(() => parseLeaveStopped(bad), IpcRejected, JSON.stringify(bad));
  }
});

test("over the channel, closing a stopped put-back without the answers is turned away and nothing changes", async () => {
  const { s, dir } = rig();
  const { Journal } = await import("../../lab/src/index.ts");
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t1", "txn_open", { module: SIM_LIGHT_MODULE });
  j.append("t1", "rollback_stopped", { reason: "x" });
  const d = createProDispatcher(s);
  for (const args of [undefined, { confirm: true }, { confirm: true, understood: false }]) {
    const r = await handleProIpc(d, PRO_CHANNELS.leaveStopped, args);
    assert.equal(r.ok, false);
  }
  assert.equal(s.status().stoppedWrites.length, 1, "still stopped");
  // Both answers are not enough when the saved copy is missing from the vault: a third one is needed.
  const noCopy = await handleProIpc(d, PRO_CHANNELS.leaveStopped, { confirm: true, understood: true });
  assert.equal(noCopy.ok, false);
  assert.match((noCopy as { error: string }).error, /not in the vault/);
  assert.equal(s.status().stoppedWrites.length, 1, "still stopped");
  const ok = await handleProIpc(d, PRO_CHANNELS.leaveStopped, { confirm: true, understood: true, copyMissingUnderstood: true });
  assert.equal(ok.ok, true);
  assert.equal(s.status().stoppedWrites.length, 0);
});

test("Cancel with nothing running says so, and does not poison the next job", async () => {
  const { s } = rig();
  assert.deepEqual(s.cancel(), { ok: true, stopping: false, message: "Nothing is running." });
  assert.equal(s.status().job, null);
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  assert.equal((await s.codingApply(p.id, "Owner")).job.state, "done", "an old Cancel does not stop a later job");
  assert.equal(s.status().job, null);
});

test("the screen can see what the job is doing: checking, then writing, then written", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const seen: string[] = [];
  onRequest(s, (d) => {
    const j = s.status().job;
    const tag = j ? `${j.phase}${d[0] === 0x2e ? "*" : ""}` : "none";
    if (seen[seen.length - 1] !== tag) seen.push(tag);
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(r.job.state, "done");
  assert.ok(seen[0] === "checking");
  assert.ok(seen.includes("writing*"), `a write was sent while the phase said writing: ${seen.join(" > ")}`);
  assert.equal(seen.filter((x) => x === "putting-back").length, 0);
  assert.equal(s.status().job, null, "gone when the job ends");
});

test("Cancel before the write: nothing is sent, and the result says exactly that", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const writes = light(s).writeCount;
  let reply: ReturnType<ProSession["cancel"]> | undefined;
  onRequest(s, () => {
    reply ??= s.cancel();
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(reply?.stopping, true);
  assert.match(reply!.message, /Nothing has been sent to the car yet/);
  assert.equal(r.job.state, "aborted");
  assert.equal(r.job.cancelled, true);
  assert.equal(r.job.reason, "Stopped by you. Nothing was written to the car.");
  assert.equal(light(s).writeCount, writes);
  assert.deepEqual(level(s), drlBlock(0));
  assert.equal(r.job.steps.filter((x) => x.state === "waiting").length, 0, "no step is left saying Waiting");
});

test("[SR-021] Cancel while the write is going: it finishes that step, the saved copy goes back and is checked, the result says so", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  let reply: ReturnType<ProSession["cancel"]> | undefined;
  // Aim at the real change, not the no-change write that goes first.
  onRequest(s, (d) => {
    if (d[0] === 0x2e && Buffer.from(d.subarray(3)).toString("hex") !== Buffer.from(drlBlock(0)).toString("hex") && !reply) reply = s.cancel();
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(reply?.stopping, true);
  assert.match(reply!.message, /saved copy will be put back/);
  assert.equal(r.job.state, "rolled-back");
  assert.equal(r.job.cancelled, true);
  assert.equal(r.job.reason, "Stopped by you after the change was written. The saved copy was put back and checked.");
  assert.deepEqual(level(s), drlBlock(0));
  assert.equal(s.status().unfinishedWrites, 0);
  assert.equal((await s.vaultList()).filter((m) => m.kind === "coding-change").length, 0, "no change was recorded");
});

test("Cancel while the saved copy is going back is refused for now, says why, and the put-back finishes and is checked", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  s.sim({ fault: "corrupt-next-write" }); // the module stores a wrong value, so the put-back has to run by itself
  const replies: ReturnType<ProSession["cancel"]>[] = [];
  let writes = 0;
  onRequest(s, (d) => {
    // The second write is the put-back.
    if (d[0] === 0x2e && ++writes === 2) replies.push(s.cancel());
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(writes >= 2, true, "the put-back was sent");
  assert.equal(replies.length, 1);
  assert.equal(replies[0]!.stopping, false);
  assert.match(replies[0]!.message, /cannot be stopped half way/);
  assert.equal(r.job.state, "rolled-back");
  assert.notEqual(r.job.cancelled, true, "the job was not stopped by Cancel, it failed by itself");
  assert.deepEqual(level(s), drlBlock(0), "back as it was, checked");
});

test("Undo is not stopped by Cancel once the saved copy is on its way back, and Cancel before that stops it with nothing sent", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const done = await s.codingApply(p.id, "Owner");
  assert.equal(done.job.state, "done");

  // Before the write: honoured.
  let first = true;
  onRequest(s, () => {
    if (first) {
      first = false;
      s.cancel();
    }
  });
  const early = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(early.job.state, "aborted");
  assert.equal(early.job.cancelled, true);
  assert.deepEqual(level(s), drlBlock(2), "still as written, nothing sent");
});

test("Undo with Cancel pressed during the put-back write: ignored, finishes, verified", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  const replies: ReturnType<ProSession["cancel"]>[] = [];
  onRequest(s, (d) => {
    if (d[0] === 0x2e) replies.push(s.cancel());
  });
  const r = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(r.job.state, "done");
  assert.equal(replies[0]!.stopping, false);
  assert.match(replies[0]!.message, /cannot be stopped half way/);
  assert.deepEqual(level(s), drlBlock(0));
});

test("[SR-057] Undo of an old backup is refused when the module holds something else, and sends nothing", async () => {
  const { s } = rig();
  const p1 = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  assert.equal((await s.codingApply(p1.id, "Owner")).job.state, "done");
  const p2 = (await s.codingPlan("drl-night-dim", 3)).proposal!;
  assert.equal((await s.codingApply(p2.id, "Owner")).job.state, "done");
  const writes = light(s).writeCount;
  const r = await s.codingUndo(p1.backupId, "drl-night-dim");
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /cannot be put back now.*did not write.*Nothing was sent/);
  assert.equal(light(s).writeCount, writes, "nothing was sent");
  assert.deepEqual(level(s), drlBlock(3), "the newer change is untouched");
  // The newest backup does match, so that one works.
  assert.equal((await s.codingUndo(p2.backupId, "drl-night-dim")).job.state, "done");
  assert.deepEqual(level(s), drlBlock(2));
});

test("[SR-057] Undo a second time is refused: the module already holds that copy", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  assert.equal((await s.codingUndo(p.backupId, "drl-night-dim")).job.state, "done");
  const writes = light(s).writeCount;
  const again = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(again.job.state, "aborted");
  assert.match(again.job.reason ?? "", /already holds this saved copy/);
  assert.equal(light(s).writeCount, writes);
});

test("[SR-057] Undo is refused when another tool changed the module after our write", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  (light(s).cfg.dids as Record<number, number[]>)[DRL_DID] = drlBlock(1) as unknown as number[];
  const writes = light(s).writeCount;
  const r = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /something has changed it since/);
  assert.equal(light(s).writeCount, writes);
});

test("[SR-058] Undo of a saved copy that no change used is refused, not guessed", async () => {
  const { s } = rig();
  const plan = (await s.codingPlan("drl-night-dim", 2)).proposal!; // reviewed, never written
  const r = await s.codingUndo(plan.backupId, "drl-night-dim");
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /no record that this saved copy was used/);
});

test("[SR-025] a stopped put-back shows up, blocks writing, closes only after both answers, sends nothing and is journalled", async () => {
  const { s, dir } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  // The module stores a wrong value, and the lock goes at the moment the put-back starts: the put-back stops on purpose.
  s.sim({ fault: "corrupt-next-write" });
  let wrote = false;
  onRequest(s, (d) => {
    if (wrote) rmSync(lease(dir), { force: true });
    if (d[0] === 0x2e) wrote = true;
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(r.job.state, "rollback-failed");
  const st = s.status();
  assert.equal(st.stoppedWrites.length, 1);
  assert.match(st.stoppedWrites[0]!.module, /./);
  assert.equal(st.unfinishedWrites, 1);

  // Writing is blocked while it is open.
  assert.notEqual((await s.codingPlan("drl-night-dim", 3)).job.state, "done");

  const sent = light(s).writeCount;
  const out = await s.leaveStopped({ confirm: true, understood: true });
  assert.equal(out.left, 1);
  assert.match(out.message, /Nothing was sent to the car/);
  assert.equal(light(s).writeCount, sent, "closing it sent nothing");
  assert.equal(s.status().stoppedWrites.length, 0);
  assert.equal(s.status().unfinishedWrites, 0);
  assert.equal(existsSync(lease(dir)), false, "lock released");

  const journal = readFileSync(join(dir, "jobs.ndjson"), "utf8");
  assert.match(journal, /closed_by_owner/);
  const wj = readFileSync(join(dir, "write-journal.ndjson"), "utf8");
  assert.match(wj, /left as found by the owner/);
  // Closing it twice finds nothing.
  assert.equal((await s.leaveStopped({ confirm: true, understood: true })).left, 0);
});

test("closing a stopped put-back is turned away while another window holds the car", async () => {
  const { s, dir } = rig();
  const { Journal } = await import("../../lab/src/index.ts");
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t1", "txn_open", { module: SIM_LIGHT_MODULE });
  j.append("t1", "rollback_stopped", { reason: "x" });
  const other = new ProSession(dir, { pid: 4242, pidAlive: () => true });
  (other as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  await assert.rejects(s.leaveStopped({ confirm: true, understood: true }), /Pro window/);
  assert.equal(s.status().stoppedWrites.length, 1, "still stopped");
});

test("Undo with a record from an older version (no written value saved) works it out again, and still refuses a mismatch", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  const entry = (await s.vault.list()).filter((m) => m.kind === "coding-backup").map((m) => m.id)[0]!;
  const backup = (await s.vault.load(entry)).payload as { sha256: string };
  // A newer record in the old shape: it names the copy and the value, nothing more.
  await s.vault.save("coding-change", "old shape", PRO_CAR_VIN, { feature: "drl-night-dim", from: { raw: 0, label: "x" }, to: { raw: 2, label: "y" }, by: "Owner", backupSha256: backup.sha256 });
  (light(s).cfg.dids as Record<number, number[]>)[DRL_DID] = drlBlock(1) as unknown as number[];
  const refused = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(refused.job.state, "aborted");
  assert.match(refused.job.reason ?? "", /something has changed it since/);
  (light(s).cfg.dids as Record<number, number[]>)[DRL_DID] = drlBlock(2) as unknown as number[];
  const ok = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(ok.job.state, "done", ok.job.reason);
  assert.deepEqual(level(s), drlBlock(0));
});

test("[SR-058] Undo with an old-shape record that does not even say what it wrote is refused, not guessed", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  await s.codingApply(p.id, "Owner");
  const entry = (await s.vault.list()).filter((m) => m.kind === "coding-backup").map((m) => m.id)[0]!;
  const backup = (await s.vault.load(entry)).payload as { sha256: string };
  await s.vault.save("coding-change", "bare", PRO_CAR_VIN, { feature: "drl-night-dim", backupSha256: backup.sha256 });
  const writes = light(s).writeCount;
  const r = await s.codingUndo(p.backupId, "drl-night-dim");
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /older version and does not say what it wrote/);
  assert.equal(light(s).writeCount, writes);
});
