/**
 * Scenarios for the checklists. Each check has a case that breaks exactly what it protects and
 * proves the job stops before anything changes. Every negative-response class has a case that shows
 * the rule: a read may be asked again a few times, a write is never sent twice by a retry rule.
 * Everything runs on the simulated car. Nothing here has touched a real one.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DiagClient, SimTransport, TimeoutError, readOnly } from "../../core/src/index.ts";
import type { DiagTransport, SimDtc } from "../../core/src/index.ts";
import { encodeDtc } from "../../core/src/demo-car.ts";
import { DRL_DID, FEATURES, sessionMargin, GuardedLink, GuardedReadLink, SIM_LIGHT_MODULE, jobChecks, preList, proCar, runChecks } from "../../core/src/pro/index.ts";
import type { CarCtx, ChecklistReport, CheckResult, ListBase, Risk } from "../../core/src/pro/index.ts";
import { carScenarios, FlakyLink, block, clearLead, clearPoints, describeMap, eq, leaseFile, level, light, original, problemsFrom, result, rig, tally, vaultProblems } from "./car-faults.ts";
import type { Rig, ScenarioResult } from "./car-faults.ts";
import { expertScenarios } from "./expert-scenarios.ts";
import { mvpScenarios } from "./mvp-scenarios.ts";
import { srsScenarios } from "./srs-scenarios.ts";
import { historyScenarios } from "./history-scenarios.ts";
import type { ProSession } from "../../desktop/src/pro/session.ts";

type Job = Awaited<ReturnType<ProSession["codingApply"]>>["job"];

const u16 = (n: number): number[] => [Math.round(n * 1000) >> 8, Math.round(n * 1000) & 0xff];
const engineOf = (s: ProSession) => s.pc.car.ecus.get(0x12)!;
const found = (job: Job, id: string): CheckResult | undefined => job.checklist?.flatMap((l) => l.results).find((r) => r.id === id);
const stopper = (job: Job): CheckResult | undefined => job.checklist?.flatMap((l) => l.results).find((r) => r.blocks);
const sentToCar = (x: Rig) => x.link.writes.filter((w) => w.sid === 0x2e || w.sid === 0x14).length;

/** Runs `fn` once, right after the pre-flight results are saved: the moment the in-flight list is about to start. */
function afterPreflight(s: ProSession, fn: () => void): void {
  const v = s.checklists as unknown as { save: (...a: unknown[]) => Promise<unknown> };
  const orig = v.save.bind(s.checklists);
  let n = 0;
  v.save = async (...a: unknown[]) => {
    const r = await orig(...a);
    if (++n === 1) fn();
    return r;
  };
}

/* ------------------------------------------------------------------ one case per check */

interface Case {
  /** What breaks. Receives the rig and the fake wall clock. */
  name: string;
  breakIt(x: Rig, clock: { ms: number }): void;
  /** Check id that must stop the job in the pre-flight list. Missing: not applicable there. */
  pre?: string;
  /** Check id that must stop it in the in-flight list. Missing: not applicable there. */
  inflight?: string;
  /** Needed true verdict. Default: fail or unknown. */
  verdict?: "fail" | "unknown";
}

const store = (v: unknown) => (v as { store: { probe?: () => { writable: boolean; freeBytes?: number }; write: (n: string, t: string) => void } }).store;

const CASES: Case[] = [
  { name: "ignition off", breakIt: (x) => x.s.pc.setIgnition(false), pre: "ignition", inflight: "ignition-in" },
  { name: "engine running", breakIt: (x) => void (x.s.pc.state.rpm = 780), pre: "engine", inflight: "engine-in" },
  { name: "car moving", breakIt: (x) => void (x.s.pc.state.speed = 30), pre: "parked", inflight: "parked-in" },
  { name: "battery low", breakIt: (x) => void (x.s.pc.state.volts = 11.8), pre: "battery", inflight: "battery-in" },
  {
    name: "battery sags under load",
    breakIt: (x) => {
      let n = 0;
      engineOf(x.s).cfg.livePids = { ...engineOf(x.s).cfg.livePids, 0x42: () => u16(n++ < 2 ? 13.4 : 12.8) };
    },
    pre: "battery-steady",
    inflight: "battery-steady-in",
  },
  {
    name: "link loses frames",
    breakIt: (x) => {
      let volts = 0;
      x.link.faults = {
        hook: (_n, _t, d) => {
          if (d[0] === 0x01 && d[1] === 0x42 && ++volts >= 8 && volts % 2 === 1) throw new TimeoutError("lost");
        },
      };
    },
    pre: "link",
    inflight: "link-in",
  },
  { name: "module will not answer still-here", breakIt: (x) => void (light(x.s).faults.nrcOnSid = { sid: 0x3e, nrc: 0x22, times: 99 }), pre: "keepalive", inflight: "keepalive-in" },
  { name: "another module has a different car number", breakIt: (x) => void (light(x.s).cfg.vin = "WBA00000000000099"), pre: "vin", inflight: "vin-in" },
  {
    name: "adapter swapped",
    breakIt: (x) => void ((x.s as unknown as { link: DiagTransport }).link = new FlakyLink(new SimTransport(x.s.pc.car))),
    inflight: "adapter-in",
  },
  {
    name: "software version not on the tested list",
    breakIt: (x) => void ((light(x.s).cfg.dids as Record<number, number[]>)[0xf195] = [...new TextEncoder().encode("SW-LIGHT-9.9")]),
    pre: "version",
  },
  {
    name: "coding block checksum is wrong",
    breakIt: (x) => void ((light(x.s).cfg.dids as Record<number, number[]>)[DRL_DID]![12] = ((light(x.s).cfg.dids as Record<number, number[]>)[DRL_DID]![12]! ^ 0x55) & 0xff),
    pre: "block",
  },
  {
    name: "coding block is the wrong length",
    breakIt: (x) => void ((light(x.s).cfg.dids as Record<number, number[]>)[DRL_DID] = (light(x.s).cfg.dids as Record<number, number[]>)[DRL_DID]!.slice(0, 31)),
    pre: "block",
  },
  { name: "module cannot give its fault codes", breakIt: (x) => void (light(x.s).faults.nrcOnSid = { sid: 0x19, nrc: 0x22, times: 99 }), pre: "dtc-before" },
  { name: "backup disk nearly full", breakIt: (x) => void (store(x.s.vault).probe = () => ({ writable: true, freeBytes: 1_000_000 })), pre: "vault", inflight: "vault-in" },
  { name: "backup disk read-only", breakIt: (x) => void (store(x.s.vault).probe = () => ({ writable: false })), pre: "vault", inflight: "vault-in" },
  {
    name: "computer clock jumps",
    breakIt: (x, c) => void (c.ms += 3_600_000),
    inflight: "clock-in",
  },
  {
    name: "computer clock behind the newest saved copy",
    breakIt: (x, c) => void (c.ms -= 3_600_000),
    pre: "clock",
  },
  { name: "car goes silent", breakIt: (x) => void (x.link.faults = { dieAtRequest: x.link.requests }), pre: "ignition", inflight: "ignition-in"},
];

/** Every check stops the write when what it protects is broken, in the pre-flight list and again just before the write. */
export async function everyCheckStops(): Promise<ScenarioResult> {
  const r = result("checklist: each check stops the job before the first write");
  const states = new Map<string, number>();
  for (const c of CASES) {
    for (const when of ["pre", "inflight"] as const) {
      const expect = when === "pre" ? c.pre : c.inflight;
      if (!expect) continue;
      const clock = { ms: Date.now() };
      const x = rig({}, { session: { now: () => new Date(clock.ms) } });
      try {
        const plan = await x.s.codingPlan("drl-night-dim", 2);
        if (!plan.proposal) throw new Error(`setup: plan failed: ${plan.job.reason}`);
        const writes0 = sentToCar(x);
        if (when === "pre") c.breakIt(x, clock);
        else afterPreflight(x.s, () => c.breakIt(x, clock));
        // Some breaks damage the block themselves. The job must leave it exactly as it found it.
        const found0 = block(x.s);
        const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
        r.runs++;
        tally(r, `${c.name} [${when}]: ${done.job.state}`, states);
        x.link.faults = {};
        const stop = stopper(done.job);
        if (done.job.state === "done") r.problems.push(`${c.name} [${when}]: wrote anyway`);
        if (!stop) r.problems.push(`${c.name} [${when}]: no check took the blame (${done.job.reason})`);
        else {
          if (stop.id !== expect) r.problems.push(`${c.name} [${when}]: stopped by "${stop.id}", expected "${expect}"`);
          const want = c.verdict;
          if (want ? stop.verdict !== want : stop.verdict !== "fail" && stop.verdict !== "unknown") r.problems.push(`${c.name} [${when}]: verdict ${stop.verdict}`);
          if (!stop.reason || !stop.protects) r.problems.push(`${c.name} [${when}]: no plain reason`);
        }
        if (done.job.state !== "aborted") r.problems.push(`${c.name} [${when}]: ended ${done.job.state}, wanted aborted (nothing sent)`);
        if (sentToCar(x) !== writes0) r.problems.push(`${c.name} [${when}]: something that changes the car was sent`);
        if (!eq(block(x.s), found0)) r.problems.push(`${c.name} [${when}]: the car's block changed`);
        // The results are saved: the stop is on record.
        const saved = (await x.s.checklistList()).filter((m) => m.ok);
        if (saved.length === 0) r.problems.push(`${c.name} [${when}]: no check results were saved`);
        for (const p of await vaultProblems(x.s)) r.problems.push(`${c.name} [${when}]: ${p}`);
      } finally {
        x.cleanup();
      }
    }
  }
  r.notes.push(describeMap(states));
  return r;
}

/** A value the layout does not offer. */
export async function valueNotOffered(): Promise<ScenarioResult> {
  const r = result("checklist: a value the layout does not offer");
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 7);
    r.runs++;
    if (plan.job.state === "done") r.problems.push("a value nobody defined was accepted");
    if (stopper(plan.job)?.id !== "offered") r.problems.push(`stopped by ${stopper(plan.job)?.id}`);
    if (sentToCar(x) !== 0) r.problems.push("something was sent");
  } finally {
    x.cleanup();
  }
  return r;
}

/** The checklist cannot be saved: the job stops before the first write. */
export async function checklistNotSaved(): Promise<ScenarioResult> {
  const r = result("checklist: results that cannot be saved stop the job");
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error("setup");
    store(x.s.checklists).write = () => {
      throw new Error("No space left on device");
    };
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    r.notes.push(`${done.job.state}: ${done.job.reason}`);
    if (done.job.state === "done") r.problems.push("wrote with nowhere to record the checks");
    if (sentToCar(x) !== 0) r.problems.push("something was sent");
    if (!/could not be saved/.test(done.job.reason ?? "")) r.problems.push("the reason does not say the results could not be saved");
  } finally {
    x.cleanup();
  }
  return r;
}

/** The same pre-flight guards a clear, so a clear never starts on a car that is not ready. */
export async function clearIsGuarded(): Promise<ScenarioResult> {
  const r = result("checklist: a clear is guarded too");
  const breaks: [string, (x: Rig) => void, string][] = [
    ["ignition off", (x) => x.s.pc.setIgnition(false), "ignition"],
    ["battery low", (x) => void (x.s.pc.state.volts = 11.8), "battery"],
    ["wrong car number", (x) => void (x.s.pc.car.ecus.get(0x18)!.cfg.vin = "WBA00000000000099"), "vin"],
    ["backup disk nearly full", (x) => void (store(x.s.vault).probe = () => ({ writable: true, freeBytes: 10 })), "vault"],
  ];
  for (const [name, brk, id] of breaks) {
    const x = rig();
    try {
      const plan = await x.s.clearPlan({ kind: "car" });
      brk(x);
      const run = await x.s.clearRun(plan.id, "other");
      r.runs++;
      r.notes.push(`${name}: ${run.job.state}`);
      if (run.job.state !== "aborted") r.problems.push(`${name}: ${run.job.state}`);
      if (stopper(run.job)?.id !== id) r.problems.push(`${name}: stopped by ${stopper(run.job)?.id}, expected ${id}`);
      if (x.link.writes.some((w) => w.sid === 0x14)) r.problems.push(`${name}: a clear was sent`);
    } finally {
      x.cleanup();
    }
  }
  // A good run keeps the three lists and saves them.
  const x = rig();
  try {
    const plan = await x.s.clearPlan({ kind: "module", address: 0x63 });
    const run = await x.s.clearRun(plan.id, "other");
    r.runs++;
    const phases = run.job.checklist?.map((l) => l.phase).join(",");
    if (phases !== "pre,in,post") r.problems.push(`lists run: ${phases}`);
    if ((await x.s.checklistList()).length !== 3) r.problems.push("three results should have been saved");
  } finally {
    x.cleanup();
  }
  return r;
}

/* ------------------------------------------------------------------ after the write */

interface After {
  name: string;
  /** Runs right after the nth write the module accepts (default 1). The first write of a job is the test write of the bytes the module already holds, the second is the real change. */
  after(x: Rig): void;
  nth?: number;
  state: "done" | "rolled-back" | "rollback-failed";
  /** Check that must show it. */
  id: string;
  verdict: "pass" | "warn" | "fail" | "unknown";
  offer?: boolean;
  /** The car must hold this at the end, or `any` when the module is dead. */
  holds: "new" | "old" | "any";
}

const NEW_CODE: SimDtc = { bytes: [...encodeDtc("U0100"), 0x00], status: 0x09 };

const AFTER: After[] = [
  { name: "a new fault code in the changed module", after: (x) => void (light(x.s).cfg.dtcs = [NEW_CODE]), state: "rolled-back", id: "dtc-after", verdict: "fail", offer: true, holds: "old" },
  { name: "a new fault code in another module", after: (x) => void (engineOf(x.s).cfg.dtcs = [...(engineOf(x.s).cfg.dtcs ?? []), NEW_CODE]), state: "done", id: "dtc-after", verdict: "warn", offer: true, holds: "new" },
  {
    name: "the module resets and is quiet for a moment",
    // Quiet only for the post-flight look: the third "still here" to the light module (pre, in, post).
    after: (x) => {
      let n = 0;
      x.link.faults = { hook: (_i, t, d) => void (t === SIM_LIGHT_MODULE && d[0] === 0x3e && ++n === 1 && (light(x.s).faults.silentRequests = 2)) };
    },
    state: "done", id: "answering", verdict: "pass", holds: "new" },
  { name: "the module dies after the write", after: (x) => void (light(x.s).faults.offline = true), state: "rollback-failed", id: "-", verdict: "fail", holds: "any" },
  { name: "the module's software version changes", after: (x) => void ((light(x.s).cfg.dids as Record<number, number[]>)[0xf195] = [...new TextEncoder().encode("SW-LIGHT-0.2.0")]), state: "rollback-failed", id: "version-post", verdict: "fail", holds: "any" },
  { name: "the car's number changes", after: (x) => void (engineOf(x.s).cfg.vin = "WBA00000000000099"), state: "rolled-back", id: "vin-after", verdict: "fail", holds: "old" },
  // The battery falls after the real change has landed: nothing more is written, the checks run and warn.
  { name: "the battery is low afterwards", nth: 2, after: (x) => void (x.s.pc.state.volts = 11.0), state: "done", id: "battery-after", verdict: "warn", holds: "new" },
  // The battery falls after the test write and before the real change: the live battery watch refuses the real change, the car is put back.
  { name: "the battery falls before the real change goes out", after: (x) => void (x.s.pc.state.volts = 11.0), state: "rolled-back", id: "-", verdict: "fail", holds: "old" },
];

/** What happens when the car misbehaves after the write: roll back when the change is suspect, warn when it may be unrelated, never say done falsely. */
export async function afterTheWrite(): Promise<ScenarioResult> {
  const r = result("checklist: post-flight after a write");
  for (const c of AFTER) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      let fired = false;
      let writes = 0;
      light(x.s).onWrite = () => {
        if (fired || ++writes < (c.nth ?? 1)) return;
        fired = true;
        c.after(x);
      };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      r.notes.push(`${c.name}: ${done.job.state}`);
      if (!fired) r.problems.push(`${c.name}: the fault never fired, so nothing was proven`);
      if (done.job.state !== c.state) r.problems.push(`${c.name}: ended ${done.job.state}, wanted ${c.state}`);
      const got = c.id === "-" ? undefined : found(done.job, c.id);
      if (c.id !== "-" && !got) r.problems.push(`${c.name}: no "${c.id}" result`);
      else if (got) {
        if (got.verdict !== c.verdict) r.problems.push(`${c.name}: "${c.id}" was ${got.verdict}, wanted ${c.verdict}`);
        if (c.offer && !got.offerRollback) r.problems.push(`${c.name}: no rollback offer`);
      }
      if (done.job.state === "done" && !done.done) r.problems.push(`${c.name}: done without a record`);
      if (c.holds === "old" && !eq(block(x.s), original())) r.problems.push(`${c.name}: car does not hold the old value`);
      if (c.holds === "new" && !eq(block(x.s), level(2))) r.problems.push(`${c.name}: car does not hold the new value`);
      if (c.id === "-" && done.job.state === "done") r.problems.push(`${c.name}: said done about a dead module`);
      if (c.state === "done" && x.s.status().unfinishedWrites > 0) r.problems.push(`${c.name}: an open write is left`);
      // The after-list is saved, so the owner can see why.
      const kinds = (await x.s.checklistList()).length;
      if (kinds < 3) r.problems.push(`${c.name}: only ${kinds} lists saved`);
    } finally {
      x.cleanup();
    }
  }
  return r;
}

/* ------------------------------------------------------------------ negative responses */

const WRITE_NRCS: [number, string][] = [
  [0x21, "busy"], [0x22, "conditions not correct"], [0x31, "request out of range"], [0x33, "security access denied"], [0x35, "invalid key"],
  [0x36, "too many attempts"], [0x37, "time delay not expired"], [0x7e, "wrong session (sub-function)"], [0x7f, "wrong session (service)"],
  [0x93, "voltage too low"], [0x92, "voltage too high"], [0x13, "wrong length"], [0x24, "wrong sequence"], [0x10, "general reject"], [0x11, "service not supported"], [0x77, "unknown code"],
];

/**
 * A refused write is never sent again blindly, whatever the code. Only a busy module (0x21) may be asked once more, and only after a read of the
 * block, with the car's own checks passing (the guarded retry, `docs/design/pro-reliability.md`). Every other code is sent once. The car ends
 * whole and the reason is in plain words.
 */
export async function writeRefusals(): Promise<ScenarioResult> {
  const r = result("negative responses: a refused write is never blindly retried");
  for (const [nrc, word] of WRITE_NRCS) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      // Only the first write is refused. A blind retry would then succeed, and the job would say done.
      light(x.s).faults.nrcOnWrite = nrc;
      light(x.s).faults.nrcOnWriteTimes = 1;
      // Everything sent to the light module from here, in order: a write is "w:<bytes>", a read of a block is "r".
      const seq: string[] = [];
      x.link.faults = { hook: (_n, _t, d) => void (d[0] === 0x2e ? seq.push(`w:${Buffer.from(d).toString("hex")}`) : d[0] === 0x22 && seq.push("r")) };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      r.notes.push(`0x${nrc.toString(16)} ${word}: ${done.job.state}`);
      const sent = x.link.writes.filter((w) => w.sid === 0x2e);
      const first = sent[0]?.hex;
      // Whatever the code, a write is never sent twice in a row with no read between.
      for (let i = 1; i < seq.length; i++) if (seq[i]!.startsWith("w:") && seq[i - 1]!.startsWith("w:") && seq[i] === seq[i - 1]) r.problems.push(`0x${nrc.toString(16)} ${word}: a write was repeated with no read between`);
      if (nrc === 0x21) {
        // Busy: one more try after a read is allowed. Then the job may say done, but only if the car holds the new value.
        if (done.job.state === "done" && !eq(block(x.s), level(2))) r.problems.push(`0x${nrc.toString(16)} ${word}: said done but the car does not hold the new value`);
        if (done.job.state !== "done" && !eq(block(x.s), original())) r.problems.push(`0x${nrc.toString(16)} ${word}: not done, and the car does not hold the old value`);
        if (first && sent.filter((w) => w.hex === first).length > 2) r.problems.push(`0x${nrc.toString(16)} ${word}: the same write was sent more than twice`);
      } else {
        if (done.job.state === "done") r.problems.push(`0x${nrc.toString(16)} ${word}: said done after a refusal (blind retry?)`);
        if (first && sent.filter((w) => w.hex === first).length > 1) r.problems.push(`0x${nrc.toString(16)} ${word}: the same write was sent twice`);
        if (!eq(block(x.s), original())) r.problems.push(`0x${nrc.toString(16)} ${word}: the car does not hold the old value`);
      }
      if (done.job.state !== "done" && (!done.job.reason || /undefined|\[object/.test(done.job.reason))) r.problems.push(`0x${nrc.toString(16)} ${word}: no plain reason`);
    } finally {
      x.cleanup();
    }
  }
  return r;
}

/** Read refusals: busy is asked again within a limit, everything else stops the job before a write. */
export async function readRefusals(): Promise<ScenarioResult> {
  const r = result("negative responses: reads are asked again only when busy, and only a few times");
  const cases: { nrc: number; times: number; done: boolean }[] = [
    { nrc: 0x21, times: 2, done: true },
    { nrc: 0x21, times: 99, done: false },
    ...[0x22, 0x31, 0x33, 0x7f, 0x13, 0x10, 0x77].map((nrc) => ({ nrc, times: 99, done: false })),
  ];
  for (const c of cases) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      light(x.s).faults.nrcOnSid = { sid: 0x22, nrc: c.nrc, times: c.times };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      r.notes.push(`0x${c.nrc.toString(16)} x${c.times}: ${done.job.state}`);
      if ((done.job.state === "done") !== c.done) r.problems.push(`0x${c.nrc.toString(16)} x${c.times}: ended ${done.job.state}, wanted ${c.done ? "done" : "stopped"}`);
      if (!c.done && sentToCar(x) > 0 && done.job.state === "aborted") r.problems.push(`0x${c.nrc.toString(16)}: aborted but something was sent`);
      const left = light(x.s).faults.nrcOnSid?.times ?? 0;
      // Busy x99: how many times did we ask? A limit means plenty left over.
      if (c.nrc === 0x21 && c.times === 99 && (left <= 0 || 99 - left > 30)) r.problems.push(`busy was asked again ${99 - left} times, no limit`);
      if (!(eq(block(x.s), original()) || eq(block(x.s), level(2)))) r.problems.push(`0x${c.nrc.toString(16)}: half written block`);
    } finally {
      x.cleanup();
    }
  }
  return r;
}

/** Pending and silence: a module that is still working is waited for within a limit, and one that never answers ends the job. */
export async function pendingAndSilence(): Promise<ScenarioResult> {
  const r = result("negative responses: pending, then stop");
  // Pending for ever times out. The write may or may not have landed: only the read-back decides, so either end is fine if it tells the truth.
  for (const [name, pending, wantDone] of [["pending 3 times then answers", 3, true], ["pending for ever", Infinity, undefined]] as const) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      light(x.s).faults.pendingReplies = pending;
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      r.notes.push(`${name}: ${done.job.state}`);
      if (wantDone !== undefined && (done.job.state === "done") !== wantDone) r.problems.push(`${name}: ended ${done.job.state}`);
      if (!(eq(block(x.s), original()) || eq(block(x.s), level(2)))) r.problems.push(`${name}: half written block`);
      if (done.job.state === "done" && !eq(block(x.s), level(2))) r.problems.push(`${name}: said done but the car does not hold it`);
      const sent = x.link.writes.filter((w) => w.sid === 0x2e && w.hex === x.link.writes[0]?.hex);
      if (sent.length > 1) r.problems.push(`${name}: the same write was sent ${sent.length} times`);
    } finally {
      x.cleanup();
    }
  }
  return r;
}

/** The module forgets its session between the unlock and the write. The write is refused, not retried, and the car stays whole. */
export async function sessionTimeout(): Promise<ScenarioResult> {
  const r = result("session: the module times out before the write");
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error("setup");
    const clock = { ms: 1_000_000 };
    const m = light(x.s);
    (m.cfg as { s3Ms?: number; clock?: () => number }).s3Ms = 5000;
    (m.cfg as { clock?: () => number }).clock = () => clock.ms;
    let jumped = false;
    x.link.faults = {
      hook: (_n, target, d) => {
        // Ten quiet seconds right before the first write lands.
        if (d[0] === 0x2e && target === SIM_LIGHT_MODULE && !jumped) {
          jumped = true;
          clock.ms += 10_000;
        }
      },
    };
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    r.notes.push(`${done.job.state}: ${done.job.reason}`);
    if (!jumped) r.problems.push("setup: the clock never jumped");
    if (m.fellBack === 0) r.problems.push("setup: the module never fell back");
    if (done.job.state === "done" && !eq(block(x.s), level(2))) r.problems.push("said done but the car does not hold it");
    if (!(eq(block(x.s), original()) || eq(block(x.s), level(2)))) r.problems.push("half written block");
  } finally {
    x.cleanup();
  }
  return r;
}

/* ------------------------------------------------------------------ library-level */

function libraryCtx(over: { volts?: number; link?: GuardedLink; risk?: Risk; s3Ms?: number; clock?: { wall: number; mono: number }; vault?: CarCtx["vault"] } = {}) {
  const pc = proCar();
  if (over.volts !== undefined) pc.state.volts = over.volts;
  const t = new SimTransport(pc.car);
  const link = over.link ?? new GuardedLink(t, { sleep: async () => {} });
  const base: ListBase = {
    reader: new DiagClient(readOnly(link)),
    engine: 0x12,
    vin: "WBA00000000000001",
    addresses: [0x12, SIM_LIGHT_MODULE],
    target: SIM_LIGHT_MODULE,
    risk: over.risk ?? "low",
    realCar: true,
    vault: over.vault ?? (undefined as never),
    env: { link: new GuardedReadLink(link), sleep: async () => {}, ...(over.s3Ms ? { s3Ms: over.s3Ms } : {}) },
    name: () => "module",
  };
  return { pc, base, link };
}

/** Rules that no feature exercises yet: charger for high-risk jobs, session margin, option dependencies. */
export async function libraryRules(): Promise<ScenarioResult> {
  const r = result("checklist: rules of the library");
  const { MemoryStorage, Vault } = await import("../../core/src/pro/index.ts");
  const vault = new Vault(new MemoryStorage());
  const run = async (b: ListBase, phase: "pre", extra: Parameters<typeof preList>[1], only: string): Promise<CheckResult | undefined> => {
    const jc = jobChecks({ ...b, vault }, "lib", "lib");
    const rep: ChecklistReport = await runChecks(phase, preList({ ...b, vault }, extra), jc.ctx());
    return rep.results.find((x) => x.id === only);
  };
  const feature = FEATURES[0]!;
  const info = { snapshot: [0x12] };
  // Charger: high-risk job on a plain battery stops, with a charger it passes, a medium job only warns.
  {
    const a = libraryCtx({ volts: 12.8, risk: "high" });
    const c1 = await run(a.base, "pre", info, "charger");
    r.runs++;
    if (!c1?.blocks || c1.verdict !== "fail") r.problems.push("a high-risk job went ahead without a charger");
    const b = libraryCtx({ volts: 13.8, risk: "high" });
    const c2 = await run(b.base, "pre", info, "charger");
    if (c2?.verdict !== "pass") r.problems.push(`charger at 13.8 V: ${c2?.verdict}`);
    const m = libraryCtx({ volts: 12.8, risk: "medium" });
    const c3 = await run(m.base, "pre", info, "charger");
    if (c3?.verdict !== "warn" || c3.blocks) r.problems.push(`medium job without a charger: ${c3?.verdict}`);
  }
  // Session margin: asking every 2 s against 3 s of patience is too tight. A module last heard long ago is flagged.
  {
    const a = libraryCtx({ s3Ms: 3000 });
    const c = await run(a.base, "pre", info, "session");
    r.runs++;
    if (c?.verdict !== "fail") r.problems.push(`session margin with 3 s patience: ${c?.verdict}`);
    let now = 0;
    const link = new GuardedLink(new SimTransport(proCar().car), { now: () => now, sleep: async () => {} });
    await link.request(SIM_LIGHT_MODULE, Uint8Array.of(0x3e, 0x00));
    now = 9000;
    const b = libraryCtx({ link });
    const c2 = (await runChecks("pre", [sessionMargin("pre")], jobChecks({ ...b.base, vault }, "lib", "lib").ctx())).results[0];
    if (c2?.verdict !== "warn") r.problems.push(`a module last heard 9 s ago: ${c2?.verdict}`);
  }
  // Dependencies: a requirement that is not met and a conflict that is present both stop.
  {
    const { optionDependencies, blockValid } = await import("../../core/src/pro/index.ts");
    const a = libraryCtx();
    const jc = jobChecks({ ...a.base, vault }, "lib", "lib");
    const option = { id: "x", label: "x", block: { did: DRL_DID, length: 32 }, field: { byte_offset: 6, bit_offset: 0, bit_length: 2 }, values: [{ raw: 0, label: "a" }, { raw: 2, label: "b" }] };
    const field = { byte_offset: 6, bit_offset: 0, bit_length: 2 };
    for (const [name, dep, want] of [
      ["requires unmet", { kind: "requires" as const, did: DRL_DID, field, raw: 3, why: "needs full" }, "fail"],
      ["requires met", { kind: "requires" as const, did: DRL_DID, field, raw: 0, why: "ok" }, "pass"],
      ["conflict present", { kind: "conflicts" as const, did: DRL_DID, field, raw: 0, why: "clash" }, "fail"],
      ["conflict absent", { kind: "conflicts" as const, did: DRL_DID, field, raw: 3, why: "clash" }, "pass"],
      ["rule for another value", { kind: "conflicts" as const, when: 3, did: DRL_DID, field, raw: 0, why: "clash" }, "pass"],
    ] as const) {
      const k = { option, address: SIM_LIGHT_MODULE, raw: 2, dependencies: [dep] };
      const rep = await runChecks("pre", [blockValid("pre", k), optionDependencies("pre", k)], jc.ctx());
      r.runs++;
      const got = rep.results.find((x) => x.id === "dependencies")?.verdict;
      if (got !== want) r.problems.push(`dependency ${name}: ${got}`);
    }
  }
  return r;
}

/* ------------------------------------------------------------------ sweeps */

/** The owner presses Cancel at every point of a coding job. The car ends whole and the state tells the truth. */
export async function codingCancelSweep(maxRequest = 140): Promise<ScenarioResult> {
  const r = result("cancel: pressed at every request of a coding job");
  const states = new Map<string, number>();
  for (let k = 0; k <= maxRequest; k++) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      const at = x.link.requests + k;
      x.link.faults = { hook: (n) => void (n === at && x.s.cancel()) };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      tally(r, done.job.state, states);
      const b = block(x.s);
      if (!(eq(b, original()) || eq(b, level(2)))) r.problems.push(`k=${k}: half written block (${done.job.state})`);
      if (done.job.state === "done" && !eq(b, level(2))) r.problems.push(`k=${k}: done but the car does not hold it`);
      if (done.job.state === "aborted" && !eq(b, original())) r.problems.push(`k=${k}: aborted but the car changed`);
      if (done.job.state === "rolled-back" && !eq(b, original())) r.problems.push(`k=${k}: rolled back but the car holds the new value`);
      if (done.job.state === "rollback-failed") r.problems.push(`k=${k}: a cancel left the car needing attention`);
      if (done.job.state === "aborted" && sentToCar(x) > 0) r.problems.push(`k=${k}: aborted after something was sent`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
    } finally {
      x.cleanup();
    }
  }
  // A sweep where Cancel never did anything would pass every check above. It must have stopped jobs before and after the write.
  // The write comes late in the job, so the put-back case only shows once the sweep reaches that far.
  for (const want of maxRequest >= 140 ? ["aborted", "rolled-back"] : ["aborted"]) if (!states.has(want)) r.problems.push(`Cancel never produced "${want}", so the sweep proved nothing about it`);
  r.notes.push(describeMap(states));
  return r;
}

/** Lost, repeated and out-of-order replies at every request of a coding job. A stray reply is never taken for the real one. */
export async function codingFrameSweep(maxRequest = 140): Promise<ScenarioResult> {
  const r = result("frames: lost, stale and swapped replies during coding");
  const states = new Map<string, number>();
  for (const kind of ["timeout", "stale", "swap"] as const) {
    for (let k = 1; k <= maxRequest; k += 2) {
      const x = rig();
      try {
        const plan = await x.s.codingPlan("drl-night-dim", 2);
        if (!plan.proposal) throw new Error("setup");
        const at = x.link.requests + k;
        x.link.faults = kind === "timeout" ? { timeoutAt: new Set([at]) } : kind === "stale" ? { staleAt: at } : { swapAt: at };
        const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
        r.runs++;
        tally(r, `${kind}:${done.job.state}`, states);
        x.link.faults = {};
        const b = block(x.s);
        if (!(eq(b, original()) || eq(b, level(2)))) r.problems.push(`${kind} k=${k}: half written block (${done.job.state})`);
        if (done.job.state === "done" && !eq(b, level(2))) r.problems.push(`${kind} k=${k}: done but the car does not hold it`);
        if (done.job.state === "rolled-back" && !eq(b, original())) r.problems.push(`${kind} k=${k}: rolled back but the car holds the new value`);
        // A write is sent once. Reads may be asked again, writes may not.
        const w = x.link.writes.filter((q) => q.sid === 0x2e);
        const first = w[0]?.hex;
        if (first && w.filter((q) => q.hex === first).length > 1) r.problems.push(`${kind} k=${k}: the same write was sent twice`);
        for (const p of await vaultProblems(x.s)) r.problems.push(`${kind} k=${k}: ${p}`);
      } finally {
        x.cleanup();
      }
    }
  }
  r.notes.push(describeMap(states));
  return r;
}


/* ------------------------------------------------------------------ cancel, stopped put-backs, undo */

/** Plain-words rule: what the result of a stopped job may claim, given how it ended and what the car holds. */
function stoppedTruth(job: Job, wrote: number): string | undefined {
  if (job.state === "done") return job.cancelled ? "said done and stopped by Cancel" : undefined;
  if (!job.cancelled) return undefined;
  const reason = job.reason ?? "";
  if (!reason.startsWith("Stopped by you")) return `stopped job does not say so: "${reason}"`;
  if (job.state === "aborted" && (wrote > 0 || !/Nothing was written/.test(reason))) return `aborted but wrote ${wrote}, said "${reason}"`;
  if (job.state === "rolled-back" && !/put back and checked/.test(reason)) return `rolled back but says "${reason}"`;
  if (job.state !== "aborted" && /Nothing was written/.test(reason)) return `claims nothing was written after ${job.state}`;
  return undefined;
}

/** Cancel at every request of a coding job. What the result says must match what the car holds and what was sent. */
export async function cancelTruthSweep(maxRequest = 140): Promise<ScenarioResult> {
  const r = result("cancel: the result tells the truth wherever it is pressed");
  const states = new Map<string, number>();
  for (let k = 0; k <= maxRequest; k++) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      const at = x.link.requests + k;
      let reply: ReturnType<ProSession["cancel"]> | undefined;
      x.link.faults = { hook: (n) => void (n === at && (reply = x.s.cancel())) };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      tally(r, `${done.job.state}${done.job.cancelled ? "+stopped" : ""}${done.job.cancelIgnored ? "+too late" : ""}`, states);
      const bad = stoppedTruth(done.job, sentToCar(x));
      if (bad) r.problems.push(`k=${k}: ${bad}`);
      if (done.job.cancelIgnored && !(done.job.state === "done")) r.problems.push(`k=${k}: Cancel too late but the job did not finish`);
      if (reply && !reply.stopping && x.s.status().job === null && done.job.cancelled) r.problems.push(`k=${k}: Cancel said it could not stop, but the job was stopped`);
      if (reply && reply.stopping && done.job.state === "done" && !done.job.cancelIgnored) r.problems.push(`k=${k}: Cancel said it would stop, the job finished, and the result does not say Cancel was too late`);
      const b = block(x.s);
      if (!(eq(b, original()) || eq(b, level(2)))) r.problems.push(`k=${k}: half written block`);
      if (done.job.cancelled && !eq(b, original())) r.problems.push(`k=${k}: stopped by Cancel but the car holds the new value (${done.job.state})`);
      if (x.s.status().stoppedWrites.length > 0 || x.s.status().unfinishedWrites > 0) r.problems.push(`k=${k}: Cancel left an open write`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
    } finally {
      x.cleanup();
    }
  }
  for (const want of maxRequest >= 140 ? ["aborted+stopped", "rolled-back+stopped"] : ["aborted+stopped"]) if (!states.has(want)) r.problems.push(`Cancel never produced "${want}"`);
  r.notes.push(describeMap(states));
  return r;
}

/** Cancel at every request of a hard clear. A clear cannot be put back: the result must name what was sent. */
export async function clearCancelSweep(maxRequest = 220): Promise<ScenarioResult> {
  const r = result("cancel: pressed at every request of a clear");
  const states = new Map<string, number>();
  const lead = await clearLead();
  for (const k of clearPoints(lead, 0, maxRequest, 2)) {
    const x = rig();
    try {
      const plan = await x.s.clearPlan({ kind: "car" });
      const at = x.link.requests + lead + k;
      x.link.faults = { hook: (n) => void (n === at && x.s.cancel()) };
      const run = await x.s.clearRun(plan.id, "testing");
      r.runs++;
      const clears = x.link.writes.filter((w) => w.sid === 0x14).length;
      tally(r, `${run.job.state}${run.job.cancelled ? "+stopped" : ""}`, states);
      const bad = stoppedTruth(run.job, clears);
      if (bad) r.problems.push(`k=${k}: ${bad}`);
      if (run.job.cancelled && run.job.state === "changed" && clears === 0) r.problems.push(`k=${k}: says changed but no clear was sent`);
      if (run.job.cancelled && run.job.state === "aborted" && clears > 0) r.problems.push(`k=${k}: says nothing changed but ${clears} clears were sent`);
      if (x.link.writes.some((w) => w.target === 0x29 || w.target === 0x30)) r.problems.push(`k=${k}: a safety module was sent something`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(describeMap(states));
  return r;
}

/** Cancel while the saved copy is going back: refused with a reason, the put-back finishes and the car is whole. */
export async function cancelDuringPutBack(): Promise<ScenarioResult> {
  const r = result("cancel: while the saved copy is going back");
  // 1. A write the module stores wrongly, so the put-back runs by itself. Cancel at every request after the first write.
  const refusals = new Map<string, number>();
  for (let k = 0; k <= 10; k++) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      x.s.sim({ fault: "corrupt-next-write" });
      let firstWrite = -1;
      const replies: ReturnType<ProSession["cancel"]>[] = [];
      x.link.faults = {
        hook: (n, _t, d) => {
          if (firstWrite < 0 && d[0] === 0x2e) firstWrite = n;
          if (firstWrite >= 0 && n === firstWrite + 1 + k) replies.push(x.s.cancel());
        },
      };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      if (done.job.state !== "rolled-back") r.problems.push(`k=${k}: wrong value stored, expected rolled-back, got ${done.job.state}`);
      if (!eq(block(x.s), original())) r.problems.push(`k=${k}: the car does not hold the saved copy after the put-back`);
      for (const q of replies) tally(r, q.stopping ? "cancel taken" : /cannot be stopped half way/.test(q.message) ? "cancel refused during put-back" : `cancel other: ${q.message}`, refusals);
      if (x.s.status().unfinishedWrites > 0) r.problems.push(`k=${k}: an open write is left`);
    } finally {
      x.cleanup();
    }
  }
  if (!refusals.has("cancel refused during put-back")) r.problems.push("Cancel was never pressed while a put-back was going, so the sweep proved nothing");
  r.notes.push(describeMap(refusals));
  // 2. Undo: Cancel at every request. Before its write it stops with nothing sent. After, it finishes and is checked.
  const states = new Map<string, number>();
  for (let k = 0; k <= 120; k += 3) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      const w = await x.s.codingApply(plan.proposal!.id, "Sim Tester");
      if (w.job.state !== "done") throw new Error("setup");
      const sent = sentToCar(x);
      const at = x.link.requests + k;
      x.link.faults = { hook: (n) => void (n === at && x.s.cancel()) };
      const u = await x.s.codingUndo(plan.proposal!.backupId, "drl-night-dim");
      r.runs++;
      tally(r, `${u.job.state}${u.job.cancelled ? "+stopped" : ""}${u.job.cancelIgnored ? "+too late" : ""}`, states);
      const b = block(x.s);
      if (u.job.state === "done" && !eq(b, original())) r.problems.push(`undo k=${k}: done but the car does not hold the saved copy`);
      if (u.job.state === "aborted" && (!eq(b, level(2)) || sentToCar(x) !== sent)) r.problems.push(`undo k=${k}: stopped but the car changed`);
      if (!(u.job.state === "done" || u.job.state === "aborted")) r.problems.push(`undo k=${k}: ended ${u.job.state}`);
      if (x.s.status().unfinishedWrites > 0) r.problems.push(`undo k=${k}: an open write is left`);
    } finally {
      x.cleanup();
    }
  }
  for (const want of ["done", "aborted+stopped"]) if (!states.has(want) && ![...states.keys()].some((k) => k.startsWith(want))) r.problems.push(`undo: never produced "${want}"`);
  r.notes.push(describeMap(states));
  return r;
}

/** A put-back that stopped on purpose: it shows, it blocks writing, closing it needs both answers and sends nothing. */
export async function closeStoppedPutBack(): Promise<ScenarioResult> {
  const r = result("stopped put-back: closing it by hand");
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error("setup");
    x.s.sim({ fault: "corrupt-next-write" });
    let wrote = false;
    x.link.faults = {
      hook: (_n, _t, d) => {
        // The lock goes at the moment the put-back would start.
        if (wrote) rmSync(leaseFile(x.dir), { force: true });
        if (d[0] === 0x2e) wrote = true;
      },
    };
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    x.link.faults = {};
    r.runs++;
    if (done.job.state !== "rollback-failed") r.problems.push(`setup: expected a stopped put-back, got ${done.job.state}`);
    const st = x.s.status();
    if (st.stoppedWrites.length !== 1) r.problems.push(`the stopped put-back is not shown (${st.stoppedWrites.length})`);
    const again = await x.s.codingPlan("drl-night-dim", 3);
    if (again.job.state === "done") r.problems.push("writing was allowed while a stopped put-back was open");

    const sentBefore = x.link.writes.length;
    for (const bad of [{ confirm: true, understood: false }, { confirm: false, understood: true }] as unknown as { confirm: true; understood: true }[]) {
      try {
        await x.s.leaveStopped(bad);
        r.problems.push(`closed without both answers: ${JSON.stringify(bad)}`);
      } catch {
        // refused, as it must be
      }
    }
    if (x.s.status().stoppedWrites.length !== 1) r.problems.push("a refused close still closed it");
    const out = await x.s.leaveStopped({ confirm: true, understood: true });
    if (out.left !== 1) r.problems.push(`closed ${out.left}, expected 1`);
    if (x.link.writes.length !== sentBefore) r.problems.push("closing a stopped put-back sent something to the car");
    if (x.s.status().unfinishedWrites !== 0) r.problems.push("an open write is left after closing");
    const text = readFileSyncSafe(x.dir);
    if (!/closed_by_owner/.test(text.jobs)) r.problems.push("no line in the job journal");
    if (!/left as found by the owner/.test(text.writes)) r.problems.push("no line in the write journal");
    for (const p of await vaultProblems(x.s)) r.problems.push(p);
  } finally {
    x.cleanup();
  }
  return r;
}

function readFileSyncSafe(dir: string): { jobs: string; writes: string } {
  const rd = (n: string) => {
    try {
      return readFileSync(join(dir, n), "utf8");
    } catch {
      return "";
    }
  };
  return { jobs: rd("jobs.ndjson"), writes: rd("write-journal.ndjson") };
}

/** Undo of an old saved copy only goes ahead while the module holds what that copy's change wrote. */
export async function undoMismatch(): Promise<ScenarioResult> {
  const r = result("undo: an old saved copy is compared first");
  const x = rig();
  try {
    const p1 = (await x.s.codingPlan("drl-night-dim", 2)).proposal;
    const w1 = p1 && (await x.s.codingApply(p1.id, "Sim Tester"));
    const p2 = (await x.s.codingPlan("drl-night-dim", 3)).proposal;
    const w2 = p2 && (await x.s.codingApply(p2.id, "Sim Tester"));
    if (!p1 || !p2 || w1?.job.state !== "done" || w2?.job.state !== "done") throw new Error("setup");
    r.runs++;
    // 1. The first copy is old. The module holds the second change. Refused, nothing sent.
    const sent = x.link.writes.length;
    const old = await x.s.codingUndo(p1.backupId, "drl-night-dim");
    if (old.job.state !== "aborted" || !/cannot be put back now/.test(old.job.reason ?? "")) r.problems.push(`old copy was not refused plainly: ${old.job.state} ${old.job.reason}`);
    if (x.link.writes.length !== sent) r.problems.push("a refused undo still sent something");
    if (!eq(block(x.s), level(3))) r.problems.push("a refused undo changed the car");
    // 2. Another tool changes the module after our newest write. Refused too.
    (light(x.s).cfg.dids as Record<number, number[]>)[DRL_DID] = Array.from(level(1));
    const foreign = await x.s.codingUndo(p2.backupId, "drl-night-dim");
    if (foreign.job.state !== "aborted" || x.link.writes.length !== sent) r.problems.push(`a value we did not write was not refused: ${foreign.job.state}`);
    if (!eq(block(x.s), level(1))) r.problems.push("the other tool's value was overwritten");
    // 3. Put it as our newest write left it. Now the newest copy goes back.
    (light(x.s).cfg.dids as Record<number, number[]>)[DRL_DID] = Array.from(level(3));
    const ok = await x.s.codingUndo(p2.backupId, "drl-night-dim");
    if (ok.job.state !== "done" || !eq(block(x.s), level(2))) r.problems.push(`the matching copy was not put back: ${ok.job.state}`);
    // 4. And the same copy twice is refused.
    const twice = await x.s.codingUndo(p2.backupId, "drl-night-dim");
    if (twice.job.state !== "aborted") r.problems.push("the same copy went back twice");
    for (const p of await vaultProblems(x.s)) r.problems.push(p);
  } finally {
    x.cleanup();
  }
  return r;
}

export const checkScenarios = {
  everyCheckStops,
  valueNotOffered,
  checklistNotSaved,
  clearIsGuarded,
  afterTheWrite,
  writeRefusals,
  readRefusals,
  pendingAndSilence,
  sessionTimeout,
  libraryRules,
  codingCancelSweep,
  codingFrameSweep,
  cancelTruthSweep,
  clearCancelSweep,
  cancelDuringPutBack,
  closeStoppedPutBack,
  undoMismatch,
};

void problemsFrom;

/** Every car scenario: the fault sweeps and the checklist scenarios. */
export const allScenarios = { ...carScenarios, ...checkScenarios, ...expertScenarios, ...mvpScenarios, ...srsScenarios, ...historyScenarios };
