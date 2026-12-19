import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BackupMirror, DRL_DID, GuardedReadLink, MemoryStorage, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import type { ArmOptions } from "../../core/src/pro/index.ts";
import { ProSession } from "../src/pro/session.ts";

const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
const level = (s: ProSession) => (light(s).cfg.dids?.[DRL_DID] ?? []) as number[];
type Req = (t: number, d: Uint8Array, ms?: number) => Promise<Uint8Array>;
const simLink = (s: ProSession) => (s as unknown as { simLink: { request: Req } }).simLink;

function rig(opts: { arm?: Partial<ArmOptions> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "pro-mvp-"));
  dirs.push(dir);
  return { s: new ProSession(dir, opts), dir };
}
function onRequest(s: ProSession, fn: (d: Uint8Array, target: number) => void): void {
  const l = simLink(s);
  const req = l.request.bind(l);
  l.request = (t, d, ms) => {
    fn(d, t);
    return req(t, d, ms);
  };
}
const isChange = (d: Uint8Array) => d[0] === 0x2e && Buffer.from(d.subarray(3)).toString("hex") !== Buffer.from(drlBlock(0)).toString("hex");

/* ------------------------------------------------------------------ (a) clearing goes through the armed link */

test("clear: the strip goes yellow with the clear scope while it runs, green after, and the arm step says it cannot be undone", async () => {
  const { s } = rig();
  const plan = await s.clearPlan({ kind: "module", address: 0x63 });
  assert.match(plan.cannotUndo ?? "", /cannot be undone/);
  const seen: ReturnType<ProSession["status"]>["safeMode"][] = [];
  onRequest(s, (d) => void (d[0] === 0x14 && seen.push(s.status().safeMode)));
  const run = await s.clearRun(plan.id, "other");
  assert.equal(run.job.state, "done");
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.state, "armed");
  assert.equal(seen[0]!.scope, "clear");
  assert.match(run.job.steps.find((x) => x.id === "arm")!.detail ?? "", /cannot be undone/);
  assert.equal(s.status().safeMode.state, "safe");
});

test("clear: Stop after the first module leaves the rest alone and the job stops", async () => {
  const { s } = rig();
  const plan = await s.clearPlan({ kind: "car" });
  const sent: number[] = [];
  onRequest(s, (d, t) => {
    if (d[0] !== 0x14) return;
    sent.push(t);
    if (sent.length === 1) s.disarm();
  });
  const run = await s.clearRun(plan.id, "other");
  assert.equal(sent.length, 1, "only the first module was sent a clear");
  assert.notEqual(run.job.state, "done");
  assert.equal(s.status().safeMode.state, "stopped");
});

test("clear: the time running out mid-job stops the rest, and the report says why", async () => {
  const clock = { t: 0 };
  const { s } = rig({ arm: { now: () => clock.t, ttlMs: 1000 } });
  const plan = await s.clearPlan({ kind: "car" });
  const sent: number[] = [];
  onRequest(s, (d, t) => {
    if (d[0] !== 0x14) return;
    sent.push(t);
    clock.t += 5000;
  });
  const run = await s.clearRun(plan.id, "other");
  assert.equal(sent.length, 1);
  assert.ok(run.report, "a report is still written");
  assert.match(run.report!.lines.join(" "), /time allowed/);
  assert.ok(run.report!.modules.some((m) => m.state === "refused"));
});

test("clear: a safety module in a forged plan is never cleared, never armed, and nothing is sent to it", async () => {
  const { s } = rig();
  const plan = await s.clearPlan({ kind: "car" });
  const forged = { ...plan, modules: plan.modules.map((m) => (m.address === 0x29 ? { ...m, willClear: true } : m)) };
  (s as unknown as { plans: Map<string, unknown> }).plans.set(plan.id, forged);
  const sent: number[] = [];
  onRequest(s, (d, t) => void (d[0] === 0x14 && sent.push(t)));
  const run = await s.clearRun(plan.id, "other");
  assert.equal(run.job.state, "aborted");
  assert.deepEqual(sent, []);
});

test("clear: nothing in the Pro app builds a clear link of its own", () => {
  const dir = join(import.meta.dirname, "..", "src", "pro");
  for (const f of readdirSync(dir)) {
    const text = readFileSync(join(dir, f), "utf8");
    assert.doesNotMatch(text, /readOnlyExcept\(/, f);
    assert.doesNotMatch(text, /new ClearingClient\(/, f);
  }
});

/* ------------------------------------------------------------------ (b) checks hold the read-only link */

test("checks: the job environment hands the checklists a read-only link", () => {
  const { s } = rig();
  const env = (s as unknown as { env: { link: unknown } }).env;
  assert.ok(env.link instanceof GuardedReadLink);
});

/* ------------------------------------------------------------------ (d) outside copy, battery, car list */

test("outside copy: a review saves the copy and the car list in a second folder, and clearing saves its snapshot there too", async () => {
  const { s, dir } = rig();
  await s.codingPlan("drl-night-dim", 2);
  const folder = join(dir, "backup-copies");
  const names = readdirSync(folder);
  assert.ok(names.some((n) => /-coding-backup-/.test(n)), "the saved copy");
  assert.ok(names.some((n) => /-car-context-/.test(n)), "the car list");
  const listed = await s.mirror.list();
  assert.ok(listed.length >= 2 && listed.every((x) => x.ok));
  const plan = await s.clearPlan({ kind: "module", address: 0x63 });
  await s.clearRun(plan.id, "other");
  assert.ok(readdirSync(folder).some((n) => /-fault-snapshot-/.test(n)));
  // The vault holds the car list too, with the modules that answered.
  const ctx = (await s.vaultList()).filter((m) => m.kind === "adaptations" && /Car list/.test(m.label));
  assert.equal(ctx.length, 1);
});

test("outside copy: if the second copy cannot be saved the review stops, and nothing is written", async () => {
  const { s } = rig();
  const store = new MemoryStorage();
  store.write = () => {
    throw new Error("disk full");
  };
  (s as unknown as { mirror: BackupMirror }).mirror = new BackupMirror(store);
  const r = await s.codingPlan("drl-night-dim", 2);
  assert.equal(r.proposal, undefined);
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason ?? "", /extra copy could not be saved/);
  assert.deepEqual(level(s), drlBlock(0));
});

test("battery: it falls after the no-change write, so the real change is refused at the link and the module keeps the saved copy", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  let dropped = false;
  onRequest(s, (d) => {
    if (d[0] === 0x2e && !isChange(d) && !dropped) {
      dropped = true;
    } else if (dropped && s.pc.state.volts > 11.5 && d[0] === 0x22) {
      // After the no-change write and its read-back, the battery sags before the real write.
      s.pc.state.volts = 11.0;
    }
  });
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(dropped, true);
  assert.notEqual(r.job.state, "done");
  assert.deepEqual(level(s), drlBlock(0), "the module still holds the saved copy");
  assert.equal(s.status().unfinishedWrites, 0);
  const sm = s.status().safeMode;
  assert.equal(sm.state, "stopped");
  assert.match(sm.line, /battery/i);
});

test("battery: a steady battery lets the same write through", async () => {
  const { s } = rig();
  const p = (await s.codingPlan("drl-night-dim", 2)).proposal!;
  const r = await s.codingApply(p.id, "Owner");
  assert.equal(r.job.state, "done");
  assert.deepEqual(level(s), drlBlock(2));
});
