import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PRO_ADAPTERS, STAGE_MESSAGE } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, PRO_FORBIDDEN_WORDS, IpcRejected } from "../src/pro/contract.ts";
import { createProDispatcher, handleProIpc } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

function rig(adapter = PRO_ADAPTERS[0]) {
  const dir = mkdtempSync(join(tmpdir(), "pro-test-"));
  dirs.push(dir);
  const s = new ProSession(dir, adapter ? { adapter } : {});
  const d = createProDispatcher(s);
  const call = <T = any>(c: string, a?: unknown) => d.invoke(c, a) as Promise<T>;
  return { s, d, call, dir };
}
const drlNow = async (call: ReturnType<typeof rig>["call"]) => (await call("pro:coding-list"))[0].current.label as string;

test("the channel list is fixed, named jobs only, with no raw action in any name", () => {
  assert.deepEqual([...PRO_ALLOWED].sort(), [
    "pro:assist-answer", "pro:assist-start", "pro:assist-stop", "pro:assist-view", "pro:backup-export", "pro:backup-import", "pro:backup-list", "pro:backup-now", "pro:backup-preview", "pro:cancel", "pro:check-results", "pro:checks", "pro:clear-plan", "pro:clear-run", "pro:coding-apply", "pro:coding-list", "pro:coding-plan", "pro:coding-undo", "pro:coding-view",
    "pro:connect", "pro:disarm", "pro:fault-record", "pro:faults", "pro:find-adapters", "pro:history-compare", "pro:history-prune", "pro:history-report", "pro:history-scan", "pro:history-status", "pro:history-view", "pro:leave-stopped", "pro:link-read", "pro:log-export", "pro:log-list", "pro:log-live", "pro:log-open", "pro:log-profiles", "pro:log-read", "pro:log-start", "pro:log-stop", "pro:look-frame", "pro:profile-drop", "pro:profile-list", "pro:profile-save", "pro:real-car", "pro:recover", "pro:rules-read", "pro:rules-save", "pro:scan-read", "pro:sim", "pro:sources-read", "pro:srs-history", "pro:srs-read", "pro:status", "pro:update-check", "pro:update-open", "pro:value-probe", "pro:value-read", "pro:value-stop", "pro:vault", "pro:vehicle",
  ]);
  for (const c of PRO_ALLOWED) assert.doesNotMatch(c, PRO_FORBIDDEN_WORDS, c);
  assert.ok(Object.isFrozen(PRO_ALLOWED));
});

test("unknown channels and stray fields are refused", async () => {
  const { d } = rig();
  for (const n of ["faults:clear", "pro:raw", "pro:write", "uds", "", "__proto__", undefined, 1]) await assert.rejects(d.invoke(n, {}), IpcRejected);
  await assert.rejects(d.invoke(PRO_CHANNELS.faults, { target: 0x12, service: 0x2e }), /unknown field/);
  await assert.rejects(d.invoke(PRO_CHANNELS.clearRun, { planId: "0123456789abcdef", reason: "other" }), /explicit yes/);
  await assert.rejects(d.invoke(PRO_CHANNELS.clearRun, { planId: "nope", reason: "other", confirm: true }), /planId/);
  await assert.rejects(d.invoke(PRO_CHANNELS.codingPlan, { feature: "drl-night-dim", value: 9 }), /not on the list/);
  await assert.rejects(d.invoke(PRO_CHANNELS.codingApply, { proposalId: "x", name: "Ayan", confirm: true }), /not a valid id/);
  await assert.rejects(d.invoke(PRO_CHANNELS.status, { x: 1 }), /no arguments/);
});

test("a real-car adapter needs a local address, and an unconnected one refuses every write with the switch-off message", async () => {
  const { d, dir } = rig();
  const r = await handleProIpc(d, PRO_CHANNELS.connect, { adapter: "enet" });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /local network address/);
  // A session built on that adapter that never connected cannot write or clear anything.
  const enet = new ProSession(dir + "-enet", { adapter: PRO_ADAPTERS.find((a) => a.id === "enet")! });
  dirs.push(dir + "-enet");
  const r1 = await enet.codingPlan("drl-night-dim", 2);
  assert.equal(r1.job.state, "aborted");
  assert.equal(r1.job.reason, STAGE_MESSAGE);
  const p = await enet.clearPlan({ kind: "module", address: 0x63 }).catch(() => undefined);
  assert.equal(p, undefined, "no module is known on a car that was never connected");
});

test("DRL dimming: read, backup, dry run, write, read back, verify, undo", async () => {
  const { call, s } = rig();
  assert.equal(await drlNow(call), "Full brightness");
  const plan = await call("pro:coding-plan", { feature: "drl-night-dim", value: 2 });
  assert.equal(plan.job.state, "done");
  assert.deepEqual(plan.job.steps.map((x: any) => x.state).filter((x: string) => x !== "ok"), []);
  const p = plan.proposal;
  assert.equal(p.from.label, "Full brightness");
  assert.equal(p.to.label, "Dimmed to 50%");
  assert.ok(p.bytes.some((b: any) => b.kind === "field") && p.bytes.some((b: any) => b.kind === "checksum"));
  assert.equal(await drlNow(call), "Full brightness", "the dry run sent nothing");
  assert.equal(s.pc.car.ecus.get(0x6b)!.writeCount, 0);

  const applied = await call("pro:coding-apply", { proposalId: p.id, name: "Ayan", confirm: true });
  assert.equal(applied.job.state, "done");
  assert.equal(applied.done.to, "Dimmed to 50%");
  assert.equal(await drlNow(call), "Dimmed to 50%");
  assert.equal(s.pc.car.ecus.get(0x6b)!.writeCount, 2, "the no-change write first, then the change");

  const undone = await call("pro:coding-undo", { backupId: p.backupId, feature: "drl-night-dim" });
  assert.equal(undone.job.state, "done", JSON.stringify(undone.job.steps.map((x: any) => [x.id, x.state, x.detail])) + undone.job.reason);
  assert.equal(undone.restored, "Full brightness");
  assert.equal(await drlNow(call), "Full brightness");
  const kinds = (await call("pro:vault")).map((m: any) => m.kind);
  assert.deepEqual(kinds, ["coding-backup", "adaptations", "coding-change", "coding-change"]);
});

test("a confirm is for one reviewed change only: it cannot be used twice", async () => {
  const { call } = rig();
  const { proposal } = await call("pro:coding-plan", { feature: "drl-night-dim", value: 1 });
  await call("pro:coding-apply", { proposalId: proposal.id, name: "Ayan", confirm: true });
  await assert.rejects(call("pro:coding-apply", { proposalId: proposal.id, name: "Ayan", confirm: true }), /review the change first/);
});

test("verify mismatch: the module stores wrong bytes, the saved copy goes back and is proven", async () => {
  const { call } = rig();
  await call("pro:sim", { fault: "corrupt-next-write" });
  const { proposal } = await call("pro:coding-plan", { feature: "drl-night-dim", value: 3 });
  const r = await call("pro:coding-apply", { proposalId: proposal.id, name: "Ayan", confirm: true });
  assert.equal(r.job.state, "rolled-back");
  assert.equal(r.done, undefined);
  assert.equal(await drlNow(call), "Full brightness");
});

test("precheck failures stop the plan before a copy is even made", async () => {
  for (const [args, re] of [[{ battery: 11.9 }, /too low/], [{ engine: true }, /Running/], [{ ignition: false }, /did not answer/]] as const) {
    const { call } = rig();
    await call("pro:sim", args);
    const r = await call("pro:coding-plan", { feature: "drl-night-dim", value: 1 });
    assert.equal(r.job.state, "aborted");
    assert.match(r.job.reason, re);
    assert.deepEqual(await call("pro:vault"), []);
  }
});

test("battery that drops after the review stops the write and changes nothing", async () => {
  const { call, s } = rig();
  const { proposal } = await call("pro:coding-plan", { feature: "drl-night-dim", value: 1 });
  await call("pro:sim", { battery: 11.5 });
  const r = await call("pro:coding-apply", { proposalId: proposal.id, name: "Ayan", confirm: true });
  assert.equal(r.job.state, "aborted");
  assert.equal(s.pc.car.ecus.get(0x6b)!.writeCount, 0);
});

test("setting the value it already has is refused plainly", async () => {
  const { call } = rig();
  const r = await call("pro:coding-plan", { feature: "drl-night-dim", value: 0 });
  assert.equal(r.job.state, "aborted");
  assert.match(r.job.reason, /already set/);
});

test("vehicle list: protected modules are flagged, silent ones are not shown as empty", async () => {
  const { call } = rig();
  const v = await call("pro:vehicle");
  assert.equal(v.modules.length, 16);
  const by = (a: number) => v.modules.find((m: any) => m.address === a);
  assert.equal(by(0x29).protected, true);
  assert.equal(by(0x01).protected, true);
  assert.equal(by(0x12).protected, false);
  assert.equal(by(0x12).permanentCount, 1);
  await call("pro:sim", { ignition: false });
  const off = await call("pro:vehicle");
  assert.ok(off.modules.every((m: any) => m.answered === false));
});

test("hard clear through the dispatcher: a plan first, then one confirmed run", async () => {
  const { call } = rig();
  const plan = await call("pro:clear-plan", { scope: "car" });
  assert.equal(plan.mode, "hard-clear");
  const run = await call("pro:clear-run", { planId: plan.id, reason: "repair done", confirm: true });
  assert.equal(run.job.state, "done");
  assert.equal(run.report.counts["came-back"], 1);
  assert.equal(run.report.counts["not-clearable"], 1);
  await assert.rejects(call("pro:clear-run", { planId: plan.id, reason: "repair done", confirm: true }), /review the plan first/);
});

test("the read-only Mac app code never loads Pro or the write engine", () => {
  const files = readdirSync(src).filter((f) => f.endsWith(".ts") || f.endsWith(".cts"));
  assert.ok(files.length >= 5);
  for (const f of files) {
    const t = readFileSync(join(src, f), "utf8");
    assert.doesNotMatch(t, /\/pro\/|lab\/src|0x2e\b/i, f);
  }
});

test("only the Pro folder reaches the write engine, and only two files do", () => {
  const importers = readdirSync(join(src, "pro")).filter((f) => /lab\/src/.test(readFileSync(join(src, "pro", f), "utf8")));
  assert.deepEqual(importers.sort(), ["coding.ts", "session.ts"]);
});
