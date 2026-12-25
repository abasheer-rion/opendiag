import { test } from "node:test";
import assert from "node:assert/strict";
import { AssistTracker, REPORT_TONE, answerAssist, buildAssistReport, runAssist } from "../src/pro/assist.ts";
import type { AssistPorts, CarHolds, CopyInfo } from "../src/pro/assist.ts";
import type { JobReport, JobState, StepRecord } from "../src/pro/jobs.ts";

const job = (state: JobState, o: Partial<JobReport> = {}): JobReport => ({ jobId: "j", title: "t", state, steps: [], ...o });
const copies: CopyInfo = { vaultId: "v1", extraCopy: "the Documents folder", fingerprint: "abc123" };
const rec = (id: string, state: StepRecord["state"]): StepRecord => ({ id, label: id, kind: "check", state, ms: 0 });

interface S {
  holds?: CarHolds[];
  unfinished?: number[];
  write?: () => Promise<{ job: JobReport }>;
  putBack?: () => Promise<{ ok: boolean; message: string }>;
  unfinishedThrows?: boolean;
}
function ports(t: AssistTracker, s: S = {}): AssistPorts & { calls: string[] } {
  const calls: string[] = [];
  const holds = [...(s.holds ?? ["intended"])];
  const unfinished = [...(s.unfinished ?? [0])];
  return {
    calls,
    identify: async () => ({ summary: "Car ending 123456.", unfinished: 0, stopped: 0 }),
    recoverUnfinished: async () => (calls.push("recover"), { ok: true, message: "Finished." }),
    review: async () => ({ job: job("done"), ok: true, from: "Full brightness", to: "Dimmed to 70%", module: "Light module" }),
    verifyCopies: async () => ({ ok: true, detail: "Saved twice.", copies }),
    write: s.write ?? (async () => {
      for (const id of ["gate", "fit", "ack", "safety", "preflight", "rehearse", "inflight", "arm"]) t.step("write", rec(id, "ok"));
      t.step("write", rec("write", "running"));
      t.engine("intent");
      t.engine("canary_ok");
      t.engine("intent");
      t.step("write", rec("write", "ok"));
      for (const id of ["postflight", "verify-value"]) t.step("write", rec(id, "ok"));
      return { job: job("done") };
    }),
    holds: async () => (calls.push("holds"), holds.length > 1 ? (holds.shift() as CarHolds) : (holds[0] as CarHolds)),
    putBack: s.putBack ?? (async () => (calls.push("putBack"), { ok: true, message: "Put back." })),
    unfinished: () => {
      if (s.unfinishedThrows) throw new Error("journal unreadable");
      return unfinished.length > 1 ? (unfinished.shift() as number) : (unfinished[0] as number);
    },
    stopRequested: () => false,
    disarm: () => void calls.push("disarm"),
    log: () => undefined,
  };
}

test("[SR-023] an open write in the journal at the end is never reported as done, left as found or canary passed", async () => {
  for (const [holds, canary] of [["intended", false], ["original", true]] as const) {
    const t = new AssistTracker();
    const p = ports(t, { holds: [holds], unfinished: [1] });
    const r = await runAssist(canary ? { ...p, mode: "canary" } : p, t);
    assert.equal(r.report.end, "needs-attention", `holds ${holds}`);
    assert.equal(r.report.verified, false);
    assert.equal(r.report.canPutBack, false);
    assert.equal(t.views()[8]!.state, "failed");
  }
  // And a rolled-back job whose read says "original" but whose journal is still open.
  const t = new AssistTracker();
  t.step("write", rec("write", "running"));
  t.engine("intent");
  const p = ports(t, { write: async () => ({ job: job("rollback-failed", { reason: "x" }) }), holds: ["original"], unfinished: [1] });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "needs-attention");
  assert.doesNotMatch(r.report.headline, /left as found/i);
});

test("a journal that cannot be counted is treated as an open write, not as none", async () => {
  const t = new AssistTracker();
  const r = await runAssist(ports(t, { unfinishedThrows: true }), t);
  assert.equal(r.report.end, "needs-attention");
});

test("a write job that throws after a frame went out is read, put back and reported from the read", async () => {
  const t = new AssistTracker();
  const p = ports(t, {
    holds: ["intended", "original"],
    write: async () => {
      t.engine("intent");
      throw new Error("The link broke inside the job.");
    },
  });
  const r = await runAssist(p, t);
  assert.ok(p.calls.includes("putBack"), "the saved copy was put back");
  assert.equal(r.report.carHolds, "original");
  assert.equal(r.report.verified, true);
  assert.equal(r.report.wroteToCar, true);
  assert.doesNotMatch(r.report.lines.join(" "), /Nothing was (sent|written)/);
});

test("a write job that throws after a frame, with the car unreadable, never claims what the module holds", async () => {
  const t = new AssistTracker();
  const p = ports(t, {
    holds: ["unreadable"],
    write: async () => {
      t.engine("intent");
      throw new Error("gone");
    },
  });
  const r = await runAssist(p, t);
  assert.equal(r.report.end, "needs-attention");
  assert.match(r.report.lines.join(" "), /could not read the module/);
  assert.doesNotMatch(r.report.lines.join(" "), /neither the saved one nor the intended/);
});

test("a write job that throws before any frame sends nothing and says it was not read again", async () => {
  const t = new AssistTracker();
  const r = await runAssist(ports(t, { write: async () => { throw new Error("lock held"); } }), t);
  assert.equal(r.report.end, "left-as-found");
  assert.equal(r.report.verified, false);
  assert.equal(r.report.wroteToCar, false);
});

test("[SR-064] a put-back the owner asked for that fails is yellow and asks again, never green", async () => {
  const t = new AssistTracker();
  const first = await runAssist(ports(t, { holds: ["intended"] }), t);
  assert.equal(first.report.end, "done");
  const back = await answerAssist(ports(t, { holds: ["intended"], putBack: async () => ({ ok: false, message: "Changed by someone else." }) }), first, "put-back");
  assert.equal(back.report.end, "needs-answer");
  assert.equal(REPORT_TONE[back.report.end], "warn");
  assert.equal(back.report.question?.putBack, "Try the put-back again");
  // It can be asked again, and a good second try ends as left as found.
  const again = await answerAssist(ports(t, { holds: ["original"] }), back, "put-back");
  assert.equal(again.report.end, "left-as-found");
});

test("[SR-063] an answer is never green while a write is still open", async () => {
  const t = new AssistTracker();
  const first = await runAssist(ports(t, { holds: ["intended"] }), t);
  const keep = await answerAssist(ports(t, { holds: ["intended"], unfinished: [1] }), first, "keep");
  assert.equal(keep.report.end, "needs-attention");
  const back = await answerAssist(ports(t, { holds: ["original"], unfinished: [1] }), first, "put-back");
  assert.equal(back.report.end, "needs-attention");
});

test("finishing an earlier job is yellow: this run did not read the car", () => {
  assert.equal(REPORT_TONE.recovered, "warn");
  const r = buildAssistReport({ module: "m", from: "a", to: "b", holds: "not-read", wroteToCar: true, stoppedByOwner: false, recovery: { ok: true, message: "Finished." } });
  assert.equal(r.verified, false);
  assert.equal(r.carHolds, "not-read");
});

test("[SR-063] a report built with no read after a write never names a value for the car", () => {
  const r = buildAssistReport({ module: "m", from: "Full", to: "Dim", holds: "not-read", wroteToCar: true, stoppedByOwner: false, write: job("aborted", { reason: "x" }), copies });
  assert.equal(r.end, "needs-attention");
  assert.equal(r.verified, false);
  assert.doesNotMatch(r.lines.join(" "), /neither/);
});
