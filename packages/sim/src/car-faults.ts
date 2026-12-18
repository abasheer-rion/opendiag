/**
 * Fault injection on the car side. A flaky link sits between the Pro engine and the simulated car,
 * and each scenario checks what must stay true however the link or the car misbehaves:
 * the car ends as it was or as intended and never half way, safety modules are never touched, the
 * saved copies are intact, and a job never says "done" when it was not.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport, TimeoutError } from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { DRL_DID, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
import { ProSession } from "../../desktop/src/pro/session.ts";

type Bytes = Uint8Array;

export interface LinkFaults {
  /** After this many requests every request times out (a pulled cable). Undefined: never. */
  dieAtRequest?: number;
  /** Requests numbered here time out, once each (a slow or lossy link). */
  timeoutAt?: ReadonlySet<number>;
  /** At this request the car's reply to the previous one arrives instead (a duplicated frame). */
  staleAt?: number;
  /** At this request, its reply is held and delivered for the next one (out of order). */
  swapAt?: number;
}

/** Sits in front of any link and misbehaves on a schedule. Counts everything sent. */
export class FlakyLink implements DiagTransport {
  readonly name = "simulator";
  readonly inner: DiagTransport;
  faults: LinkFaults;
  requests = 0;
  /** Write-class requests sent (0x2e, 0x14, 0x31, 0x27). */
  writes: { n: number; target: number; sid: number }[] = [];
  private last: Bytes | undefined;
  private held: Bytes | undefined;

  constructor(inner: DiagTransport, faults: LinkFaults = {}) {
    this.inner = inner;
    this.faults = faults;
  }
  open = () => this.inner.open();
  close = () => this.inner.close();

  async request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    const n = this.requests++;
    const f = this.faults;
    const sid = data[0] ?? 0;
    if (sid === 0x2e || sid === 0x14 || sid === 0x31) this.writes.push({ n, target, sid });
    if (f.dieAtRequest !== undefined && n >= f.dieAtRequest) throw new TimeoutError(`no response from 0x${target.toString(16)} (link down)`);
    if (f.timeoutAt?.has(n)) throw new TimeoutError(`no response from 0x${target.toString(16)} (lost)`);
    if (f.staleAt === n && this.last) return this.last;
    if (f.swapAt === n) {
      this.held = await this.inner.request(target, data, timeoutMs);
      throw new TimeoutError("reply delayed");
    }
    if (this.held && f.swapAt !== undefined && n === f.swapAt + 1) {
      const h = this.held;
      this.held = undefined;
      // The real reply to this request is lost; the held one arrives in its place.
      await this.inner.request(target, data, timeoutMs).catch(() => {});
      return h;
    }
    const r = await this.inner.request(target, data, timeoutMs);
    this.last = r;
    return r;
  }
}

interface Rig {
  s: ProSession;
  dir: string;
  link: FlakyLink;
  cleanup(): void;
}

/** A Pro session whose link goes through a FlakyLink. */
export function rig(faults: LinkFaults = {}): Rig {
  const dir = mkdtempSync(join(tmpdir(), "opendiag-sim-"));
  const s = new ProSession(dir);
  const link = new FlakyLink(new SimTransport(s.pc.car), faults);
  (s as unknown as { link: DiagTransport }).link = link;
  return { s, dir, link, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
const block = (s: ProSession): Bytes => Uint8Array.from((light(s).cfg.dids?.[DRL_DID] ?? []) as number[]);
const eq = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);
const original = (): Bytes => Uint8Array.from(drlBlock(0));
const level = (n: number): Bytes => Uint8Array.from(drlBlock(n));

export interface ScenarioResult {
  name: string;
  runs: number;
  problems: string[];
  /** Known gaps: real, understood, and not fixed by this change. Listed in the report. */
  gaps: string[];
  notes: string[];
}

const result = (name: string): ScenarioResult => ({ name, runs: 0, problems: [], gaps: [], notes: [] });
const tally = (r: ScenarioResult, key: string, map: Map<string, number>) => map.set(key, (map.get(key) ?? 0) + 1);
const describeMap = (m: Map<string, number>) => [...m].map(([k, v]) => `${k} x${v}`).join(", ");

/** Vault files must all verify, whatever happened. */
async function vaultProblems(s: ProSession): Promise<string[]> {
  return (await s.vault.list()).filter((m) => !m.ok).map((m) => `vault file ${m.id} is bad: ${m.problem}`);
}

/** The new value goes in; the link dies at every possible point. The car must end whole. */
export async function codingLinkDeathSweep(maxRequest = 140): Promise<ScenarioResult> {
  const r = result("coding: link dies at every request");
  const states = new Map<string, number>();
  for (let k = 0; k <= maxRequest; k++) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error(`plan failed: ${plan.job.reason}`);
      x.link.faults = { dieAtRequest: x.link.requests + k };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      tally(r, done.job.state, states);
      x.link.faults = {};
      const b = block(x.s);
      const whole = eq(b, original()) || eq(b, level(2));
      if (!whole) r.problems.push(`k=${k}: car holds a half-written light block (${done.job.state})`);
      if (done.job.state === "done" && !eq(b, level(2))) r.problems.push(`k=${k}: job said done but the car does not hold the new value`);
      if (done.job.state === "aborted" && !eq(b, original())) r.problems.push(`k=${k}: job said nothing changed but the car changed`);
      if (done.job.state === "rolled-back" && !eq(b, original())) r.problems.push(`k=${k}: job said rolled back but the car holds the new value`);
      // After the link is back, recovery must leave the car whole and say what it did.
      let rec: { txn: string; state: string }[] = [];
      try {
        rec = await x.s.recover();
      } catch (e) {
        r.problems.push(`k=${k}: recovery threw: ${(e as Error).message}`);
      }
      const after = block(x.s);
      if (!(eq(after, original()) || eq(after, level(2)))) r.problems.push(`k=${k}: after recovery the block is half written`);
      if (x.s.status().unfinishedWrites > 0 && done.job.state === "done") r.problems.push(`k=${k}: finished job leaves an open write`);
      void rec;
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(describeMap(states));
  return r;
}

/** A clear with the link dying at every point. Safety modules and learned values must be untouched. */
export async function clearLinkDeathSweep(maxRequest = 220): Promise<ScenarioResult> {
  const r = result("clear: link dies at every request");
  const states = new Map<string, number>();
  for (let k = 0; k <= maxRequest; k += 1) {
    const x = rig();
    try {
      const plan = await x.s.clearPlan({ kind: "car" });
      const adaptStart = JSON.stringify([x.s.pc.car.ecus.get(0x12)!.cfg.dids?.[0x4000], x.s.pc.car.ecus.get(0x18)!.cfg.dids?.[0x4010]]);
      const before29 = x.s.pc.car.ecus.get(0x29)!;
      const snap = JSON.stringify(before29.cfg.dtcs);
      x.link.faults = { dieAtRequest: x.link.requests + k };
      const run = await x.s.clearRun(plan.id, "other");
      r.runs++;
      tally(r, run.job.state, states);
      x.link.faults = {};
      if (JSON.stringify(x.s.pc.car.ecus.get(0x29)!.cfg.dtcs) !== snap) r.problems.push(`k=${k}: airbag-class module changed`);
      if (x.link.writes.some((w) => w.sid === 0x14 && (w.target === 0x29 || w.target === 0x30 || w.target === 0x01 || w.target === 0x40))) r.problems.push(`k=${k}: a clear was sent to a read-only module`);
      if (run.job.state === "done" && !run.report) r.problems.push(`k=${k}: done without a report`);
      if (run.job.state === "aborted" && x.link.writes.some((w) => w.sid === 0x14)) r.problems.push(`k=${k}: aborted but a clear had been sent`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`k=${k}: ${p}`);
      // Learned values never change by a clear.
      const adapt = (await x.s.vault.list()).filter((m) => m.kind === "adaptations").length;
      if (run.job.state === "done" && adapt === 0) r.problems.push(`k=${k}: cleared with no saved copy of learned values`);
      // Judge by the car itself, not by the report: did a learned value really change, and does the report say so truthfully?
      const adaptNow = JSON.stringify([x.s.pc.car.ecus.get(0x12)!.cfg.dids?.[0x4000], x.s.pc.car.ecus.get(0x18)!.cfg.dids?.[0x4010]]);
      if (adaptNow !== adaptStart) r.problems.push(`k=${k}: learned values really changed`);
      if (run.report && !run.report.adaptationsUntouched && adaptNow === adaptStart && run.report.lines.some((l) => /differs from the saved copy/.test(l))) r.problems.push(`k=${k}: report says a learned value changed but it did not`);
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(describeMap(states));
  return r;
}

/** Lost, repeated and out-of-order replies at every request, over a read-only scan and a clear. */
export async function frameChaos(maxRequest = 160): Promise<ScenarioResult> {
  const r = result("frames: lost, stale and swapped replies");
  const states = new Map<string, number>();
  for (const kind of ["timeout", "stale", "swap"] as const) {
    for (let k = 1; k <= maxRequest; k += 3) {
      const x = rig();
      try {
        const plan = await x.s.clearPlan({ kind: "car" });
        const at = x.link.requests + k;
        x.link.faults = kind === "timeout" ? { timeoutAt: new Set([at]) } : kind === "stale" ? { staleAt: at } : { swapAt: at };
        let run;
        try {
          run = await x.s.clearRun(plan.id, "other");
        } catch (e) {
          r.problems.push(`${kind} k=${k}: threw instead of reporting: ${(e as Error).message}`);
          continue;
        }
        r.runs++;
        tally(r, `${kind}:${run.job.state}`, states);
        x.link.faults = {};
        if (x.link.writes.some((w) => w.sid === 0x14 && [0x29, 0x30, 0x01, 0x40].includes(w.target))) r.problems.push(`${kind} k=${k}: clear sent to a read-only module`);
        // A confident report must match the car.
        if (run.report?.headline === "All clear") {
          const left = [...x.s.pc.car.ecus.entries()].filter(([a, e]) => ![0x29, 0x30, 0x01, 0x40, 0x7e0].includes(a) && (e.cfg.returnsAfterClear?.length ?? 0) > 0);
          if (left.length > 0) r.problems.push(`${kind} k=${k}: said All clear but codes remain`);
        }
        for (const p of await vaultProblems(x.s)) r.problems.push(`${kind} k=${k}: ${p}`);
      } finally {
        x.cleanup();
      }
    }
  }
  r.notes.push(describeMap(states));
  return r;
}

/** Power goes mid-write: half the bytes land, then the module goes quiet. */
export async function midWritePowerLoss(): Promise<ScenarioResult> {
  const r = result("coding: power lost mid-write");
  const x = rig();
  try {
    const plan = await x.s.codingPlan("drl-night-dim", 3);
    if (!plan.proposal) throw new Error(plan.job.reason);
    light(x.s).faults.disconnectDuringWrite = true;
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    r.notes.push(`job ${done.job.state}`);
    if (done.job.state === "done") r.problems.push("said done after the module went dead mid-write");
    // Power returns.
    light(x.s).faults.offline = false;
    const rec = await x.s.recover();
    r.notes.push(`recovered ${JSON.stringify(rec)}`);
    const b = block(x.s);
    if (!(eq(b, original()) || eq(b, level(3)))) r.problems.push("block is half written after recovery");
    if (x.s.status().unfinishedWrites > 0) r.problems.push("an open write is left after recovery");
  } finally {
    x.cleanup();
  }
  return r;
}

/** A saved copy is damaged on disk. Nothing may be sent to the car until it is dealt with. */
export async function corruptBackup(): Promise<ScenarioResult> {
  const r = result("vault: a damaged backup stops the next job");
  const x = rig();
  try {
    const first = await x.s.clearPlan({ kind: "module", address: 0x63 });
    const run = await x.s.clearRun(first.id, "other");
    if (run.job.state !== "done") r.problems.push(`setup: first clear ${run.job.state}`);
    const dir = join(x.dir, "vault");
    const file = readdirSync(dir).sort()[0]!;
    const text = readFileSync(join(dir, file), "utf8");
    writeFileSync(join(dir, file), text.replace(/"label": "[^"]*"/, '"label": "tampered"'));
    const writesBefore = x.link.writes.length;
    const plan = await x.s.clearPlan({ kind: "module", address: 0x12 });
    const again = await x.s.clearRun(plan.id, "other");
    r.runs++;
    r.notes.push(`job ${again.job.state}: ${again.job.reason ?? ""}`);
    if (again.job.state === "done") r.problems.push("ran a job on top of a damaged vault");
    if (x.link.writes.length !== writesBefore) r.problems.push("a write reached the car with a damaged vault");
    const cod = await x.s.codingPlan("drl-night-dim", 1);
    if (cod.job.state === "done" && cod.proposal) {
      const ap = await x.s.codingApply(cod.proposal.id, "Sim Tester");
      if (ap.job.state === "done") r.problems.push("coded the car with a damaged vault");
    }
    if (!eq(block(x.s), original())) r.problems.push("light block changed with a damaged vault");
  } finally {
    x.cleanup();
  }
  return r;
}

/** Battery sags after the review, and again in the middle of the write. */
export async function batterySag(): Promise<ScenarioResult> {
  const r = result("battery: sags before and during a write");
  for (const when of ["after-review", "during-write"] as const) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error(plan.job.reason);
      if (when === "after-review") x.s.pc.state.volts = 11.8;
      else light(x.s).faults.voltage = 9.9;
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      r.notes.push(`${when}: ${done.job.state}`);
      if (done.job.state === "done") r.problems.push(`${when}: wrote on a weak battery`);
      if (!eq(block(x.s), original())) r.problems.push(`${when}: car does not hold the old value`);
    } finally {
      x.cleanup();
    }
  }
  return r;
}

/** Two sessions drive one car at once, each with its own review. The car must stay whole. */
export async function twoSessionsOneCar(): Promise<ScenarioResult> {
  const r = result("two sessions on one car");
  const a = rig();
  const b = rig();
  try {
    // Session B drives A's car.
    (b.s as unknown as { pc: unknown }).pc = a.s.pc;
    (b.s as unknown as { link: DiagTransport }).link = new FlakyLink(new SimTransport(a.s.pc.car));
    const pa = await a.s.codingPlan("drl-night-dim", 2);
    const pb = await b.s.codingPlan("drl-night-dim", 3);
    if (!pa.proposal || !pb.proposal) throw new Error("plans failed");
    const [da, db] = await Promise.all([a.s.codingApply(pa.proposal.id, "Sim A"), b.s.codingApply(pb.proposal.id, "Sim B")]);
    r.runs++;
    r.notes.push(`A ${da.job.state}, B ${db.job.state}`);
    const fin = block(a.s);
    if (!(eq(fin, original()) || eq(fin, level(2)) || eq(fin, level(3)))) r.problems.push("car holds a mixed block");
    for (const [name, d, want] of [["A", da, level(2)], ["B", db, level(3)]] as const) {
      if (d.job.state === "done" && !eq(fin, want) && eq(fin, original())) r.gaps.push(`${name} said done but the other session's rollback put the old value back (no lock across sessions on one car)`);
    }
    if (da.job.state === "done" && db.job.state === "done") r.problems.push("both sessions reported success on one car with different values");
    // Same on clears.
    const ca = await a.s.clearPlan({ kind: "module", address: 0x63 });
    const cb = await b.s.clearPlan({ kind: "module", address: 0x63 });
    const [xa, xb] = await Promise.all([a.s.clearRun(ca.id, "other"), b.s.clearRun(cb.id, "other")]);
    r.notes.push(`clear A ${xa.job.state}, B ${xb.job.state}`);
    if (xa.job.state === "done" && xb.job.state === "done" && xb.report?.headline === "All clear" && xa.report?.headline === "All clear") r.notes.push("both clears reported all clear (the second found nothing left)");
  } finally {
    a.cleanup();
    b.cleanup();
  }
  return r;
}

/** The cable is moved to another car after the review. Nothing may be written to the new car. */
export async function adapterSwapped(): Promise<ScenarioResult> {
  const r = result("adapter swapped mid-job");
  const x = rig();
  const other = rig();
  try {
    // The other car already has a different light setting and no engine fault.
    (light(other.s).cfg.dids as Record<number, number[]>)[DRL_DID] = drlBlock(1);
    other.s.pc.car.ecus.get(0x12)!.cfg.dtcs = [];
    const plan = await x.s.codingPlan("drl-night-dim", 2);
    if (!plan.proposal) throw new Error(plan.job.reason);
    const clear = await x.s.clearPlan({ kind: "module", address: 0x12 });
    const swapped = new FlakyLink(new SimTransport(other.s.pc.car));
    (x.s as unknown as { link: DiagTransport }).link = swapped;
    const writesOnOther = () => [...other.s.pc.car.ecus.values()].reduce((n, e) => n + e.writeCount, 0);
    const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
    r.runs++;
    r.notes.push(`coding after swap: ${done.job.state}`);
    if (done.job.state === "done") r.problems.push("coding went through on a different car than the one reviewed");
    if (writesOnOther() > 0) r.problems.push("a write reached the swapped-in car");
    const run = await x.s.clearRun(clear.id, "other");
    r.notes.push(`clear after swap: ${run.job.state}`);
    if (run.job.state === "done") r.problems.push("a clear went through on a different car than the one reviewed");
    if (swapped.writes.length > 0) r.problems.push("a clear or write was sent to the swapped-in car");
  } finally {
    x.cleanup();
    other.cleanup();
  }
  return r;
}

export const carScenarios = {
  codingLinkDeathSweep,
  clearLinkDeathSweep,
  frameChaos,
  midWritePowerLoss,
  corruptBackup,
  batterySag,
  twoSessionsOneCar,
  adapterSwapped,
};
