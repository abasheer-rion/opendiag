import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DRL_DID, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import type { Backup } from "../../core/src/index.ts";
import { PRO_CHANNELS } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";
import type { ArmOptions } from "../../core/src/pro/index.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
const level = (s: ProSession) => (light(s).cfg.dids?.[DRL_DID] ?? []) as number[];
type Req = (t: number, d: Uint8Array, ms?: number) => Promise<Uint8Array>;
const simLink = (s: ProSession) => (s as unknown as { simLink: { request: Req } }).simLink;

function rig(opts: { arm?: Partial<ArmOptions>; twinTweak?: ConstructorParameters<typeof ProSession>[1] extends infer O ? (O extends { twinTweak?: infer F } ? F : never) : never } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pro-safe-"));
  dirs.push(dir);
  const s = new ProSession(dir, opts);
  return { s, dir };
}
function onRequest(s: ProSession, fn: (d: Uint8Array) => void): void {
  const l = simLink(s);
  const req = l.request.bind(l);
  l.request = (t, d, ms) => {
    fn(d);
    return req(t, d, ms);
  };
}
/** The write that changes the block, not the no-change write that goes first. */
const isChange = (d: Uint8Array) => d[0] === 0x2e && Buffer.from(d.subarray(3)).toString("hex") !== Buffer.from(drlBlock(0)).toString("hex");

test("the app starts in green read-only safe mode, and Stop says there is nothing to stop", async () => {
  const { s } = rig();
  const v = s.status().safeMode;
  assert.equal(v.state, "safe");
  assert.equal(v.label, "Read-only safe mode");
  assert.equal(v.canStop, false);
  const d = createProDispatcher(s);
  const r = await handleProIpc(d, PRO_CHANNELS.disarm, undefined);
  assert.equal(r.ok, true);
  assert.equal((r as { data: { disarmed: boolean } }).data.disarmed, false);
  assert.equal((await handleProIpc(d, PRO_CHANNELS.disarm, { extra: 1 })).ok, false, "the channel takes no arguments");
});

test("while a write is going the strip is yellow with time left, and after the job it is green again", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const seen: ReturnType<ProSession["status"]>["safeMode"][] = [];
  onRequest(s, (d) => {
    if (isChange(d)) seen.push(s.status().safeMode);
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(r.job.state, "done");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.state, "armed");
  assert.ok(seen[0]!.remainingMs > 0 && seen[0]!.remainingMs <= 120_000);
  assert.equal(seen[0]!.canStop, true);
  assert.equal(s.status().safeMode.state, "safe", "armed link ended with the job");
});

test("Stop during a job: writing goes off at once, the job stops, the saved copy goes back, and the strip says so in red", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  let reply: ReturnType<ProSession["disarm"]> | undefined;
  onRequest(s, (d) => {
    if (isChange(d) && !reply) reply = s.disarm();
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(reply?.disarmed, true);
  assert.equal(r.job.state, "rolled-back");
  assert.deepEqual(level(s), drlBlock(0), "the saved copy is back");
  assert.equal(s.status().unfinishedWrites, 0);
  assert.equal(s.status().safeMode.state, "stopped");
  assert.match(s.status().safeMode.line, /stopped it/);
});

test("the time runs out mid-job: the next write is refused, the saved copy still goes back, the module ends as it was", async () => {
  const clock = { t: 0 };
  const { s } = rig({ arm: { now: () => clock.t, ttlMs: 1000 } });
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  onRequest(s, (d) => {
    if (d[0] === 0x2e && clock.t === 0) clock.t += 5000; // the time is gone after the first (no-change) write
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.notEqual(r.job.state, "done");
  assert.equal(light(s).writeCount, 1, "only the no-change write went in; the change was refused at the link");
  assert.deepEqual(level(s), drlBlock(0), "the module still holds the saved copy");
  assert.equal(s.status().unfinishedWrites, 0);
  assert.equal(s.status().safeMode.state, "stopped");
  assert.match(s.status().safeMode.line, /time allowed/);
});

test("the dry run on a copy: a copy that misbehaves stops the job before anything is sent to the car", async () => {
  const { s } = rig({ twinTweak: (ecu) => void (ecu.faults.corruptNextWrites = 1) });
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(r.job.state, "aborted");
  assert.equal(light(s).writeCount, 0, "the car was never written");
  assert.equal(r.job.steps.find((x) => x.id === "rehearse")?.state, "failed");
  assert.equal(r.job.steps.some((x) => x.id === "write" && x.state === "ok"), false);
  assert.equal(s.status().safeMode.state, "safe");
});

test("a stopped put-back whose saved copy is in the vault needs only the usual two answers", async () => {
  const { s, dir } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const entry = (await s.vaultList()).find((m) => m.kind === "coding-backup")!;
  const sha = ((await (s as unknown as { vault: { load(id: string): Promise<{ payload: Backup }> } }).vault.load(entry.id)).payload).sha256;
  const { Journal } = await import("../../lab/src/index.ts");
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t1", "txn_open", { module: SIM_LIGHT_MODULE, backup_sha256: sha });
  j.append("t1", "rollback_stopped", { reason: "x" });
  assert.equal(p.backupId.length > 0, true);
  const fresh = await s.statusFresh();
  assert.equal(fresh.stoppedWrites[0]!.copyMissing, false);
  const r = await s.leaveStopped({ confirm: true, understood: true });
  assert.equal(r.left, 1);
  assert.equal(r.copyMissing, 0);
});

test("a stopped put-back whose saved copy is missing is refused with two answers, closed with the third, and says it was missing", async () => {
  const { s, dir } = rig();
  const { Journal } = await import("../../lab/src/index.ts");
  const j = new Journal(join(dir, "write-journal.ndjson"));
  j.append("t1", "txn_open", { module: SIM_LIGHT_MODULE, backup_sha256: "f".repeat(64) });
  j.append("t1", "rollback_stopped", { reason: "x" });
  assert.equal((await s.statusFresh()).stoppedWrites[0]!.copyMissing, true);
  await assert.rejects(s.leaveStopped({ confirm: true, understood: true }), /not in the vault/);
  assert.equal(s.status().stoppedWrites.length, 1);
  const r = await s.leaveStopped({ confirm: true, understood: true, copyMissingUnderstood: true });
  assert.equal(r.left, 1);
  assert.equal(r.copyMissing, 1);
  assert.match(r.message, /saved copy was not in the vault/);
  assert.ok(j.records().some((x) => x.ev === "terminal" && x.copy_missing === true), "the journal says the copy was missing");
});

test("[SR-088] the keep-alive keeps a slow module in its session, and a module that goes silent switches writing off", async () => {
  const { s } = rig({ arm: { keepAliveMs: 5 } });
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  let alive = 0;
  let silent = false;
  const l = simLink(s);
  const req = l.request.bind(l);
  l.request = async (t, d, ms) => {
    if (d[0] === 0x3e) {
      alive++;
      if (silent) throw new Error("timeout");
    }
    if (isChange(d)) await new Promise((r) => setTimeout(r, 60)); // a slow step while the module waits in its extended session
    return req(t, d, ms);
  };
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(r.job.state, "done");
  assert.ok(alive >= 1, "at least one keep-alive went out during the slow step");
  // Now a module that stops answering the keep-alive.
  silent = false;
  const plan2 = await s.codingPlan("drl-night-dim", 0);
  const p2 = plan2.proposal!;
  assert.ok(p2, JSON.stringify(plan2.job.steps.map((x) => [x.id, x.state, x.detail])));
  l.request = async (t, d, ms) => {
    if (d[0] === 0x3e) throw new Error("timeout");
    if (isChange(d) || d[0] === 0x2e) await new Promise((r2) => setTimeout(r2, 60));
    return req(t, d, ms);
  };
  const r2 = await s.codingApply(p2.id, "Owner");
  assert.notEqual(r2.job.state, "done");
  assert.equal(s.status().unfinishedWrites, 0);
});

test("[SR-015] while a write is going, nothing else in the window can start: no new connection, no recovery, no second job", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const tried: Promise<unknown>[] = [];
  const results: string[] = [];
  onRequest(s, (d) => {
    if (!isChange(d) || tried.length > 0) return;
    const calls: [string, () => Promise<unknown>][] = [
      ["connect", () => s.connect("sim")],
      ["recover", () => s.recover()],
      ["undo", () => s.codingUndo("nope", "drl-night-dim")],
      ["real-car-on", async () => s.setRealCar(true, true)],
    ];
    for (const [name, call] of calls) tried.push(Promise.resolve().then(call).then(() => results.push(`${name}: allowed`), (e: Error) => results.push(`${name}: ${e.message}`)));
  });
  const r = await s.codingApply(p.id, "Owner");
  await Promise.all(tried);
  assert.equal(r.job.state, "done", "the job itself was not disturbed");
  assert.equal(results.length, 4);
  for (const x of results) assert.doesNotMatch(x, /allowed/, x);
  assert.match(results[0]!, /job is running/);
  assert.match(results[1]!, /job is running|nothing/i);
});
