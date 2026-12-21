import { test } from "node:test";
import assert from "node:assert/strict";
import { AssistRefusal, AssistTracker, STAGES, answerAssist, buildAssistReport, runAssist, stageOfStep } from "../src/pro/assist.ts";
import type { AssistPorts, CarHolds, CopyInfo, ReviewResult } from "../src/pro/assist.ts";
import type { ChecklistReport } from "../src/pro/checklist.ts";
import type { JobReport, JobState, StepRecord } from "../src/pro/jobs.ts";

const job = (state: JobState, o: Partial<JobReport> = {}): JobReport => ({ jobId: "j", title: "t", state, steps: [], ...o });
const copies: CopyInfo = { vaultId: "v1", extraCopy: "the Documents folder", fingerprint: "abc123" };
const postWithAsk = (): ChecklistReport => ({ phase: "post", blocked: false, offerRollback: true, headline: "", startedAt: "", results: [{ id: "dtc-after", phase: "post", title: "Fault codes", protects: "", blocking: false, verdict: "warn", reason: "A new fault code appeared in the engine computer.", blocks: false, offerRollback: true, ms: 0 }] });

interface Script {
  ident?: () => ReturnType<AssistPorts["identify"]>;
  review?: () => Promise<ReviewResult>;
  verify?: () => ReturnType<AssistPorts["verifyCopies"]>;
  write?: () => Promise<{ job: JobReport }>;
  holds?: CarHolds[];
  unfinished?: number[];
  recover?: () => Promise<{ ok: boolean; message: string }>;
  putBack?: () => Promise<{ ok: boolean; message: string }>;
  stopAfter?: number;
  /** What the pretend job tells the tracker, in order, before it returns. */
  feed?: (t: AssistTracker) => void;
}

function ports(t: AssistTracker, s: Script = {}): AssistPorts & { calls: string[] } {
  const calls: string[] = [];
  const holds = [...(s.holds ?? ["intended"])];
  const unfinished = [...(s.unfinished ?? [0])];
  let asked = 0;
  return {
    calls,
    identify: s.ident ?? (async () => (calls.push("identify"), { summary: "Car ending 123456.", unfinished: 0, stopped: 0 })),
    recoverUnfinished: s.recover ?? (async () => (calls.push("recover"), { ok: true, message: "Finished one earlier write." })),
    review: s.review ?? (async () => (calls.push("review"), { job: job("done"), ok: true, from: "Full brightness", to: "Dimmed to 70%", module: "Light module" })),
    verifyCopies: s.verify ?? (async () => (calls.push("verify"), { ok: true, detail: "Saved twice.", copies })),
    write: s.write ?? (async () => (calls.push("write"), feedWrite(t), { job: job("done") })),
    holds: async () => (calls.push("holds"), holds.length > 1 ? (holds.shift() as CarHolds) : (holds[0] as CarHolds)),
    putBack: s.putBack ?? (async () => (calls.push("putBack"), { ok: true, message: "Put back." })),
    unfinished: () => (unfinished.length > 1 ? (unfinished.shift() as number) : (unfinished[0] as number)),
    stopRequested: () => s.stopAfter !== undefined && ++asked > s.stopAfter,
    disarm: () => void calls.push("disarm"),
    log: () => undefined,
  };
}

const rec = (id: string, state: StepRecord["state"], detail?: string): StepRecord => ({ id, label: id, kind: "check", state, ms: 0, ...(detail ? { detail } : {}) });
/** What a clean write job tells the stepper, step by step, including the engine's canary line. */
function feedWrite(t: AssistTracker): void {
  for (const id of ["gate", "fit", "ack", "safety", "preflight", "rehearse", "inflight", "arm"]) t.step("write", rec(id, "ok"));
  t.step("write", rec("write", "running"));
  t.engine("intent");
  t.engine("canary_ok");
  t.engine("intent");
  t.step("write", rec("write", "ok"));
  for (const id of ["postflight", "verify-value"]) t.step("write", rec(id, "ok"));
}

test("there are nine stages, in the order the owner asked for, and each step maps to exactly one", () => {
  assert.deepEqual(STAGES.map((s) => s.title), ["Connect and identify", "Pre-flight checks", "Save and double-check the backup", "Dry run on a copy", "Arm writing, for this job only", "Canary write", "Real write", "Post-flight checks", "Switch writing off and report"]);
  assert.deepEqual(STAGES.map((s) => s.n), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.equal(stageOfStep("review", "preflight"), "preflight");
  assert.equal(stageOfStep("review", "dry-run"), "dryrun");
  assert.equal(stageOfStep("write", "rehearse"), "dryrun");
  assert.equal(stageOfStep("write", "arm"), "arm");
  assert.equal(stageOfStep("write", "postflight"), "postflight");
  assert.equal(stageOfStep("write", "nope"), undefined);
});

test("the stepper: a stage turns green only when every part of it finished, never earlier", () => {
  const t = new AssistTracker();
  t.step("review", rec("gate", "running"));
  assert.equal(t.views()[0]!.state, "running");
  t.step("review", rec("gate", "ok"));
  t.step("review", rec("fit", "ok"));
  t.step("review", rec("ack", "ok"));
  t.step("review", rec("safety", "ok"));
  assert.equal(t.views()[0]!.state, "running", "the car has not been identified yet");
  t.part("identify", "identify", "Car ending 123456.");
  assert.equal(t.views()[0]!.state, "ok");
  assert.equal(t.views()[0]!.detail, "Car ending 123456.");
  assert.equal(t.views()[1]!.state, "waiting");
});

test("the canary and the real write are two stages, told apart by the engine's own line", () => {
  const t = new AssistTracker();
  t.step("write", rec("write", "running"));
  assert.equal(t.current, "canary");
  assert.equal(t.views()[5]!.state, "running");
  t.engine("canary_ok");
  assert.equal(t.views()[5]!.state, "ok");
  assert.equal(t.current, "write");
  t.step("write", rec("write", "ok", "Written"));
  assert.equal(t.views()[6]!.state, "ok");
  assert.equal(t.writeStarted, true);
});

test("a write that fails before the canary line fails the canary and skips the real write; after it, the real write fails", () => {
  const a = new AssistTracker();
  a.step("write", rec("write", "running"));
  a.step("write", rec("write", "failed", "NRC"));
  assert.equal(a.views()[5]!.state, "failed");
  assert.equal(a.views()[6]!.state, "skipped");
  const b = new AssistTracker();
  b.step("write", rec("write", "running"));
  b.engine("canary_ok");
  b.step("write", rec("write", "failed", "NRC"));
  assert.equal(b.views()[5]!.state, "ok");
  assert.equal(b.views()[6]!.state, "failed");
  assert.equal(b.views()[7]!.state, "skipped");
});

test("Stop shows in yellow on the stage in progress and the later ones as not run", () => {
  const t = new AssistTracker();
  t.part("identify", "identify");
  for (const id of ["gate", "fit", "ack", "safety"]) t.step("review", rec(id, "ok"));
  t.step("review", rec("preflight", "running"));
  t.stopped("Stopped by you.");
  t.close();
  assert.equal(t.views()[1]!.state, "warn");
  assert.equal(t.views()[2]!.state, "skipped");
});

test("every stage has its own failure branch: the run ends there, later stages are not run, and the report says nothing was sent before the write", async () => {
  const cases: [string, Script, string][] = [
    ["identify", { ident: async () => { throw new AssistRefusal("Real car mode is off."); } }, "refused"],
    ["review", { review: async () => ({ job: job("aborted", { reason: "11.2 V is too low." }), ok: false, from: "Full brightness", to: "Dimmed to 70%", module: "Light module" }) }, "left-as-found"],
    ["copies", { verify: async () => ({ ok: false, detail: "The second copy is missing." }) }, "left-as-found"],
  ];
  for (const [name, s, end] of cases) {
    const t = new AssistTracker();
    const p = ports(t, s);
    const r = await runAssist(p, t);
    assert.equal(r.report.end, end, name);
    assert.equal(r.report.wroteToCar, false, name);
    assert.equal(p.calls.includes("write"), false, `${name}: the write job was never started`);
    assert.equal(r.report.verified, false, `${name}: nothing was read after, so nothing is claimed`);
    assert.match(r.report.headline, /Nothing was sent|Did not start/, name);
  }
});

test("a write job that cannot even start ends as nothing sent", async () => {
  const t = new AssistTracker();
  const r = await runAssist(ports(t, { write: async () => { throw new Error("Another window holds the car."); } }), t);
  assert.equal(r.report.end, "left-as-found");
  assert.equal(r.report.wroteToCar, false);
  assert.match(r.report.lines.join(" "), /Another window holds the car/);
});

test("an earlier write that did not finish is finished first, and nothing else is done in that run", async () => {
  const t = new AssistTracker();
  const p = ports(t, { ident: async () => ({ summary: "x", unfinished: 1, stopped: 0 }) });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "recovered");
  assert.deepEqual(p.calls.filter((c) => c !== "disarm"), ["recover"]);
});

test("a recovery that fails is not reported as recovered", async () => {
  const t = new AssistTracker();
  const r = await runAssist(ports(t, { ident: async () => ({ summary: "x", unfinished: 1, stopped: 0 }), recover: async () => ({ ok: false, message: "The module would not answer." }) }), t);
  assert.equal(r.report.end, "needs-attention");
  assert.equal(r.report.verified, false);
});

test("a stopped put-back that is still open refuses the run before anything else", async () => {
  const t = new AssistTracker();
  const p = ports(t, { ident: async () => ({ summary: "x", unfinished: 0, stopped: 1 }) });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "refused");
  assert.equal(p.calls.includes("review"), false);
});

test("stop pressed between stages ends the run there, and no later job is started", async () => {
  for (const after of [0, 1, 2]) {
    const t = new AssistTracker();
    const p = ports(t, { stopAfter: after, holds: ["original"] });
    const r = await runAssist(p, t);
    assert.equal(p.calls.includes("write"), false, `after ${after}`);
    assert.equal(r.report.stoppedByOwner, true);
    assert.equal(r.report.changed, false);
  }
});

test("a good job reads the module again and only then says Done", async () => {
  const t = new AssistTracker();
  const p = ports(t, { holds: ["intended"] });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "done");
  assert.equal(r.report.verified, true);
  assert.deepEqual(r.report.canPutBack, true);
  assert.ok(p.calls.indexOf("holds") > p.calls.indexOf("write"));
  assert.deepEqual(t.views().map((v) => v.state).slice(8), ["ok"]);
});

test("a job that says done but a read shows the original is never reported as done", async () => {
  const t = new AssistTracker();
  const r = await runAssist(ports(t, { holds: ["original"] }), t);
  assert.equal(r.report.end, "needs-attention");
  assert.equal(r.report.changed, false);
  assert.match(r.report.lines[0]!, /do not agree/);
  assert.equal(t.views()[7]!.state, "failed");
});

test("a job that says done but the module cannot be read is not reported as done", async () => {
  const t = new AssistTracker();
  const r = await runAssist(ports(t, { holds: ["unreadable"] }), t);
  assert.equal(r.report.wroteToCar, true);
  assert.equal(r.report.end, "needs-attention");
  assert.equal(r.report.verified, false);
  assert.equal(r.report.carHolds, "unreadable");
});

test("a job that stopped and left the module on the intended value is put back by the app itself, then read again", async () => {
  const t = new AssistTracker();
  t.step("write", rec("write", "running"));
  t.engine("intent");
  const p = ports(t, { write: async () => ({ job: job("rollback-failed", { reason: "The link dropped." }) }), holds: ["intended", "original"], unfinished: [0] });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "left-as-found");
  assert.equal(r.report.carHolds, "original");
  assert.ok(p.calls.includes("putBack"));
  assert.ok(p.calls.lastIndexOf("holds") > p.calls.indexOf("putBack"), "read again after the put-back");
});

test("an open write after a failed job is recovered first, then the module is read again", async () => {
  const t = new AssistTracker();
  t.step("write", rec("write", "running"));
  t.engine("intent");
  const p = ports(t, { write: async () => ({ job: job("rollback-failed", { reason: "The link dropped." }) }), holds: ["other", "original"], unfinished: [1, 0] });
  const r = await runAssist(p, t);
  assert.ok(p.calls.includes("recover"));
  assert.equal(r.report.end, "left-as-found");
});

test("when nothing brings the module back to the original, the report says so and claims nothing", async () => {
  const t = new AssistTracker();
  t.step("write", rec("write", "running"));
  t.engine("intent");
  const p = ports(t, { write: async () => ({ job: job("rollback-failed", { reason: "The link dropped." }) }), holds: ["intended"], putBack: async () => ({ ok: false, message: "The module would not take it." }), unfinished: [0] });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "needs-attention");
  assert.equal(r.report.verified, false);
  assert.match(r.report.lines.join(" "), /put-back did not work/);
  assert.equal(r.report.canPutBack, false);
});

test("the one yellow that asks: a new fault code elsewhere leaves the change on and asks, and the answer is carried out", async () => {
  const t = new AssistTracker();
  const p = ports(t, { write: async () => (feedWrite(t), { job: job("done", { checklist: [postWithAsk()] }) }), holds: ["intended"] });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "needs-answer");
  assert.equal(r.report.changed, true);
  assert.equal(p.calls.includes("putBack"), false, "nothing is undone without the owner's answer");
  assert.equal(t.views()[7]!.state, "warn");
  assert.equal(t.views()[8]!.state, "warn");

  const keep = await answerAssist(p, r, "keep");
  assert.equal(keep.report.end, "done");
  const q = ports(t, { holds: ["original"] });
  const back = await answerAssist(q, r, "put-back");
  assert.equal(back.report.end, "left-as-found");
  assert.equal(back.report.carHolds, "original");
});

test("a put-back that did not work says the car still holds the change", async () => {
  const t = new AssistTracker();
  const first = await runAssist(ports(t, { holds: ["intended"] }), t);
  const back = await answerAssist(ports(t, { holds: ["intended"], putBack: async () => ({ ok: false, message: "Changed by someone else." }) }), first, "put-back");
  assert.equal(back.report.carHolds, "intended");
  assert.equal(back.report.changed, true);
  assert.match(back.report.headline, /did not work/);
});

test("there is nothing to answer after a stopped job", async () => {
  const t = new AssistTracker();
  const first = await runAssist(ports(t, { review: async () => ({ job: job("aborted", { reason: "x" }), ok: false, from: "a", to: "b", module: "m" }) }), t);
  await assert.rejects(answerAssist(ports(t), first, "keep"), /nothing to answer/);
});

test("the report never says 'nothing was written' when a write frame was sent", () => {
  const r = buildAssistReport({ module: "m", from: "a", to: "b", holds: "original", wroteToCar: true, stoppedByOwner: false, write: job("rolled-back", { reason: "NRC" }), copies });
  assert.equal(r.wroteToCar, true);
  assert.doesNotMatch(r.headline + r.lines.join(" "), /Nothing was (written|sent)/i);
  assert.equal(r.verified, true);
});

test("a report built without a read after the job never says verified", () => {
  for (const holds of ["not-read", "unreadable"] as const) {
    const r = buildAssistReport({ module: "m", from: "a", to: "b", holds, wroteToCar: true, stoppedByOwner: false, write: job("rollback-failed", { reason: "x" }) });
    assert.equal(r.verified, false);
    assert.equal(r.end, "needs-attention");
  }
});
