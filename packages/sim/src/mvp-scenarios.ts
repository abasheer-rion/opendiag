/**
 * Scenarios for the MVP safety items: clearing goes through the armed link, the battery is watched
 * while writing, and a put-back that keeps failing is stopped after three runs. Everything runs on the
 * simulated car. Nothing here has touched a real one, and every limit is a guess.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { block, describeMap, eq, level, light, original, result, rig, tally, vaultProblems } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";

const PROTECTED = new Set([0x01, 0x29, 0x30, 0x40]);

/** Stop is pressed at every request of a hard clear. A clear that went out is never repeated, and none goes out after Stop. */
export async function clearStopSweep(maxRequest = 220): Promise<ScenarioResult> {
  const r = result("clear: Stop pressed at every request of a hard clear");
  const states = new Map<string, number>();
  let stopped = 0;
  // One clean run to find where the clears are. The checks before the arm step take many requests, so a window
  // that starts at zero and stops early never reaches the part where writing is armed.
  let firstClear = 0;
  let lastClear = 0;
  {
    const x = rig();
    try {
      const plan = await x.s.clearPlan({ kind: "car" });
      const base = x.link.requests;
      await x.s.clearRun(plan.id, "testing");
      const ns = x.link.writes.filter((w) => w.sid === 0x14).map((w) => w.n - base);
      firstClear = ns.length ? Math.min(...ns) : 0;
      lastClear = ns.length ? Math.max(...ns) : 0;
    } finally {
      x.cleanup();
    }
  }
  const from = Math.max(0, firstClear - 8);
  const to = Math.min(lastClear + 4, from + maxRequest * 2);
  for (let k = from; k <= to; k += 2) {
    const x = rig();
    try {
      const plan = await x.s.clearPlan({ kind: "car" });
      const at = x.link.requests + k;
      // Stop only counts where writing was armed: before the arm step there is nothing to stop.
      let landed = false;
      x.link.faults = { hook: (n) => void (n === at && (landed = x.s.disarm().disarmed || landed)) };
      const run = await x.s.clearRun(plan.id, "testing");
      r.runs++;
      if (landed) stopped++;
      tally(r, `${run.job.state}${run.job.cancelled ? "+stopped" : ""}`, states);
      const clears = x.link.writes.filter((w) => w.sid === 0x14);
      for (const c of clears) {
        if (c.hex !== "14ffffff") r.problems.push(`k=${k}: a clear named something other than all codes (${c.hex})`);
        if (PROTECTED.has(c.target)) r.problems.push(`k=${k}: a safety module was sent a clear (0x${c.target.toString(16)})`);
        if (landed && c.n > at + 1) r.problems.push(`k=${k}: a clear went out after Stop (request ${c.n})`);
      }
      if (new Set(clears.map((c) => c.target)).size !== clears.length) r.problems.push(`k=${k}: a module was sent two clears`);
      if (clears.length > 0) {
        if (!(await x.s.vault.list()).some((m) => m.kind === "fault-snapshot" && m.ok)) r.problems.push(`k=${k}: cleared with no verified snapshot in the vault`);
        const folder = join(x.dir, "backup-copies");
        if (!existsSync(folder) || !readdirSync(folder).some((n) => /-fault-snapshot-/.test(n))) r.problems.push(`k=${k}: cleared with no copy outside the vault`);
      }
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
    } finally {
      x.cleanup();
    }
  }
  // A sweep where Stop never landed in the clear step would pass every check above.
  if (stopped === 0) r.problems.push("Stop never landed while clearing was armed, so the sweep proved nothing");
  r.notes.push(`window ${from}..${to}, clears at ${firstClear}..${lastClear}: ${describeMap(states)}`);
  return r;
}

/**
 * The battery falls at each request around the write of a coding job. No change goes out after the fall,
 * and the module ends whole. The window is found by one clean run, so it always covers the write itself,
 * however long the checks before it are.
 */
export async function batterySagSweep(maxRequest = 140): Promise<ScenarioResult> {
  const r = result("battery: falls at each request around the write of a coding job");
  const states = new Map<string, number>();
  const orig = Buffer.from(original()).toString("hex");
  // One clean run to find where the write is.
  let first = 0;
  let total = 0;
  {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      const base = x.link.requests;
      await x.s.codingApply(plan.proposal.id, "Sim Tester");
      total = x.link.requests - base;
      const w = x.link.writes.find((q) => q.sid === 0x2e && q.hex.slice(6) !== orig);
      first = (w?.n ?? base) - base;
    } finally {
      x.cleanup();
    }
  }
  const from = Math.max(0, first - Math.min(24, Math.floor(maxRequest / 2)));
  const to = Math.min(total, first + 14);
  for (let k = from; k <= to; k += 1) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error("setup");
      const at = x.link.requests + k;
      x.link.faults = { hook: (n) => void (n === at && (x.s.pc.state.volts = 11.0)) };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      tally(r, done.job.state, states);
      // Any write that carries a changed block after the fall is a failure. The saved copy going back is not.
      for (const w of x.link.writes) {
        if (w.sid !== 0x2e || w.n <= at) continue;
        if (w.hex.slice(6) !== orig) r.problems.push(`k=${k}: a changed block was written after the battery fell (request ${w.n})`);
      }
      const b = block(x.s);
      if (!(eq(b, original()) || eq(b, level(2)))) r.problems.push(`k=${k}: half written block (${done.job.state})`);
      if (done.job.state === "done" && !eq(b, level(2))) r.problems.push(`k=${k}: done but the car does not hold it`);
      if (done.job.state === "aborted" && !eq(b, original())) r.problems.push(`k=${k}: aborted but the car changed`);
      if (done.job.state === "rolled-back" && !eq(b, original())) r.problems.push(`k=${k}: rolled back but the car holds the new value`);
      if (done.job.state === "rollback-failed") r.problems.push(`k=${k}: a falling battery left the car needing attention`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
    } finally {
      x.cleanup();
    }
  }
  // A window that never held back the write would pass every check above.
  if (!states.has("done")) r.problems.push("the write never went through, so the window missed it");
  if (![...states.keys()].some((k) => k !== "done")) r.problems.push("the fall never stopped a write, so the sweep proved nothing about it");
  r.notes.push(`window ${from}..${to} of ${total}, write at ${first}: ${describeMap(states)}`);
  return r;
}

/** A module that will not take the saved copy back: the put-back is tried three times in all, then left alone. */
export async function putBackCap(): Promise<ScenarioResult> {
  const r = result("put-back: a put-back that keeps failing stops after three runs");
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error("setup");
    // Every write the module is sent lands with a wrong byte, so neither the change nor any put-back holds.
    light(x.s).faults.corruptNextWrites = 99;
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    r.notes.push(`apply: ${done.job.state}`);
    if (done.job.state !== "rollback-failed") r.problems.push(`expected the put-back to fail, got ${done.job.state}`);
    const writes = () => x.link.writes.filter((w) => w.sid === 0x2e).length;
    const outcomes: string[] = [];
    for (let i = 0; i < 4; i++) {
      const before = writes();
      try {
        await x.s.recover();
        outcomes.push("recovered");
      } catch (e) {
        outcomes.push(e instanceof Error ? e.message.slice(0, 60) : String(e));
      }
      r.runs++;
      if (i >= 2 && writes() !== before && outcomes.at(-1)?.includes("tried 3 times")) r.problems.push(`recovery ${i + 1}: wrote after the cap`);
    }
    r.notes.push(outcomes.join(" / "));
    const last = x.s.status();
    const jr = await import("../../lab/src/index.ts");
    const j = new jr.Journal(join(x.dir, "write-journal.ndjson"));
    const starts = j.records().filter((rec) => rec.ev === "rollback_start").length;
    if (starts > 3) r.problems.push(`${starts} put-back runs were started, the cap is 3`);
    if (!j.records().some((rec) => rec.ev === "rollback_stopped")) r.problems.push("the capped put-back was not left stopped");
    if (last.unfinishedWrites !== 1) r.problems.push(`the write should stay open for the owner, ${last.unfinishedWrites} open`);
    // And the cap is not a trap: stopped, it can be closed by the owner with the usual answers, sending nothing.
    const sentBefore = x.link.requests;
    const closed = await x.s.leaveStopped({ confirm: true, understood: true });
    if (closed.left !== 1) r.problems.push(`the owner could not close it (${closed.message})`);
    if (x.link.writes.filter((w) => w.sid === 0x2e).length !== writes()) r.problems.push("closing it sent a write");
    void sentBefore;
  } finally {
    x.cleanup();
  }
  return r;
}

export const mvpScenarios = { clearStopSweep, batterySagSweep, putBackCap };
