/**
 * Fault injection on the car side. A flaky link sits between the Pro engine and the simulated car,
 * and each scenario checks what must stay true however the link or the car misbehaves:
 * the car ends as it was or as intended and never half way, safety modules are never touched, the
 * saved copies are intact, and a job never says "done" when it was not.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport, TimeoutError, WRAPS } from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { DRL_DID, PRO_CAR_VIN, SIM_LIGHT_MODULE, drlBlock } from "../../core/src/pro/index.ts";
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
  /** Called before each request is sent, with its number. A scenario uses it to change the car or the clock at an exact point. */
  hook?: (n: number, target: number, data: Bytes) => void;
}

/** Sits in front of any link and misbehaves on a schedule. Counts everything sent. */
export class FlakyLink implements DiagTransport {
  readonly name = "simulator";
  readonly inner: DiagTransport;
  faults: LinkFaults;
  requests = 0;
  /** Write-class requests sent (0x2e, 0x14, 0x31, 0x27). */
  writes: { n: number; target: number; sid: number; hex: string }[] = [];
  private last: Bytes | undefined;
  private held: Bytes | undefined;

  constructor(inner: DiagTransport, faults: LinkFaults = {}) {
    this.inner = inner;
    this.faults = faults;
  }
  open = () => this.inner.open();
  close = () => this.inner.close();
  /** Says what this link forwards to, so "is it a made-up car" is answered by looking down the chain, not at the name. */
  get [WRAPS](): DiagTransport {
    return this.inner;
  }

  async request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    const n = this.requests++;
    const f = this.faults;
    const sid = data[0] ?? 0;
    if (sid === 0x2e || sid === 0x14 || sid === 0x31) this.writes.push({ n, target, sid, hex: Buffer.from(data).toString("hex") });
    f.hook?.(n, target, data);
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

export interface Rig {
  s: ProSession;
  dir: string;
  link: FlakyLink;
  cleanup(): void;
}

/** A Pro session whose link goes through a FlakyLink. Give `dir` to put a second window on the same folder. */
export function rig(faults: LinkFaults = {}, o: { dir?: string; session?: ConstructorParameters<typeof ProSession>[1] } = {}): Rig {
  const dir = o.dir ?? mkdtempSync(join(tmpdir(), "opendiag-sim-"));
  const s = new ProSession(dir, o.session ?? {});
  const link = new FlakyLink(new SimTransport(s.pc.car), faults);
  (s as unknown as { link: DiagTransport }).link = link;
  return { s, dir, link, cleanup: () => (o.dir ? s.close() : rmSync(dir, { recursive: true, force: true })) };
}

export const leaseFile = (dir: string) => join(dir, "vault", `lock-${PRO_CAR_VIN}.lease`);

export const light = (s: ProSession) => s.pc.car.ecus.get(SIM_LIGHT_MODULE)!;
export const block = (s: ProSession): Bytes => Uint8Array.from((light(s).cfg.dids?.[DRL_DID] ?? []) as number[]);
export const eq = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length && Array.from(a).every((x, i) => x === b[i]);
export const original = (): Bytes => Uint8Array.from(drlBlock(0));
export const level = (n: number): Bytes => Uint8Array.from(drlBlock(n));

export interface ScenarioResult {
  name: string;
  runs: number;
  problems: string[];
  /** Known gaps: real, understood, and not fixed by this change. Listed in the report. */
  gaps: string[];
  notes: string[];
}

export const result = (name: string): ScenarioResult => ({ name, runs: 0, problems: [], gaps: [], notes: [] });
export const tally = (r: ScenarioResult, key: string, map: Map<string, number>) => map.set(key, (map.get(key) ?? 0) + 1);
export const describeMap = (m: Map<string, number>) => [...m].map(([k, v]) => `${k} x${v}`).join(", ");

let clearLeadCache: number | undefined;
/**
 * Requests the car history makes before a clear starts (the look at every module that is filed first). A sweep that counts requests from the
 * start of `clearRun` would otherwise spend its whole window on that look and never reach the clear's own frames.
 */
export async function clearLead(): Promise<number> {
  if (clearLeadCache === undefined) {
    const x = rig();
    try {
      await x.s.clearPlan({ kind: "car" });
      const n = x.link.requests;
      await x.s.hist.snapshotBefore("before-clear");
      clearLeadCache = x.link.requests - n;
    } finally {
      x.cleanup();
    }
  }
  return clearLeadCache;
}
/** Where to put a fault in a clear: a few inside the history look first, then every point of the clear's own requests, counted from its first request. */
export const clearPoints = (lead: number, from: number, to: number, step: number): number[] => {
  const out: number[] = [];
  for (let k = -lead + 1; k < 0; k += 6) out.push(k);
  for (let k = from; k <= to; k += step) out.push(k);
  return out;
};

/** Vault files must all verify, whatever happened. */
export async function vaultProblems(s: ProSession): Promise<string[]> {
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
  const lead = await clearLead();
  for (const k of clearPoints(lead, 0, maxRequest, 1)) {
    const x = rig();
    try {
      const plan = await x.s.clearPlan({ kind: "car" });
      const adaptStart = JSON.stringify([x.s.pc.car.ecus.get(0x12)!.cfg.dids?.[0x4000], x.s.pc.car.ecus.get(0x18)!.cfg.dids?.[0x4010]]);
      const before29 = x.s.pc.car.ecus.get(0x29)!;
      const snap = JSON.stringify(before29.cfg.dtcs);
      x.link.faults = { dieAtRequest: x.link.requests + lead + k };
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
  const lead = await clearLead();
  for (const kind of ["timeout", "stale", "swap"] as const) {
    for (const k of clearPoints(lead, 1, maxRequest, 3)) {
      const x = rig();
      try {
        const plan = await x.s.clearPlan({ kind: "car" });
        const at = x.link.requests + lead + k;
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

/** Two windows drive one car at once from one folder. The lock lets one in and turns the other away. */
export async function twoSessionsOneCar(): Promise<ScenarioResult> {
  const r = result("two sessions on one car");
  const a = rig();
  const b = rig({}, { dir: a.dir });
  try {
    // Window B drives A's car.
    (b.s as unknown as { pc: unknown }).pc = a.s.pc;
    (b.s as unknown as { link: DiagTransport }).link = new FlakyLink(new SimTransport(a.s.pc.car));
    const pa = await a.s.codingPlan("drl-night-dim", 2);
    const pb = await b.s.codingPlan("drl-night-dim", 3);
    if (!pa.proposal || !pb.proposal) throw new Error("plans failed");
    const [da, db] = await Promise.allSettled([a.s.codingApply(pa.proposal.id, "Sim A"), b.s.codingApply(pb.proposal.id, "Sim B")]);
    r.runs++;
    const refused = [da, db].filter((x) => x.status === "rejected");
    const ran = [da, db].filter((x) => x.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof a.s.codingApply>>>[];
    r.notes.push(`${ran.length} ran, ${refused.length} turned away`);
    if (refused.length !== 1 || ran.length !== 1) r.problems.push("exactly one window should have been let in");
    for (const x of refused) if (!/Another Pro window is changing this car/.test(String((x as PromiseRejectedResult).reason?.message))) r.problems.push("the turned-away window did not get the plain message");
    const winner = da.status === "fulfilled" ? level(2) : level(3);
    if (ran[0]?.value.job.state !== "done") r.problems.push(`the window that ran ended ${ran[0]?.value.job.state}`);
    if (!eq(block(a.s), winner)) r.problems.push("the car does not hold the value the finished window wrote");
    // Clears too.
    const ca = await a.s.clearPlan({ kind: "module", address: 0x63 });
    const cb = await b.s.clearPlan({ kind: "module", address: 0x63 });
    const [xa, xb] = await Promise.allSettled([a.s.clearRun(ca.id, "other"), b.s.clearRun(cb.id, "other")]);
    const turned = [xa, xb].filter((x) => x.status === "rejected").length;
    r.notes.push(`clears: ${turned} turned away`);
    if (turned !== 1) r.problems.push("exactly one clear should have been let in");
    if (existsSync(leaseFile(a.dir))) r.problems.push("the lock was left behind");
    problemsFrom(r, await vaultProblems(a.s));
  } finally {
    b.cleanup();
    a.cleanup();
    rmSync(a.dir, { recursive: true, force: true });
  }
  return r;
}

export const problemsFrom = (r: ScenarioResult, p: string[]) => void r.problems.push(...p);

/** Lock edge cases between windows: crash and takeover, a live holder on an old lease, odd clocks, damaged files. */
export async function sessionLock(): Promise<ScenarioResult> {
  const r = result("session lock");
  const clock = { ms: Date.now() };
  const alive = new Set<number>([1001, 1002]);
  const opts = (pid: number) => ({ session: { pid, pidAlive: (p: number) => alive.has(p), lockNow: () => clock.ms, lockTtlMs: 30_000 } });
  const grab = (s: ProSession) => (s as unknown as { carLock(): { acquire(): void } }).carLock().acquire();
  const first = rig({}, opts(1001));
  const second = rig({}, { ...opts(1002), dir: first.dir });
  const apply = async (x: Rig, v: number) => {
    const p = await x.s.codingPlan("drl-night-dim", v);
    if (!p.proposal) throw new Error(`plan failed: ${p.job.reason}`);
    return () => x.s.codingApply(p.proposal!.id, "Sim");
  };
  try {
    // Window two drives window one's car.
    (second.s as unknown as { pc: unknown }).pc = first.s.pc;
    (second.s as unknown as { link: DiagTransport }).link = new FlakyLink(new SimTransport(first.s.pc.car));
    const check = (name: string, ok: boolean) => {
      r.runs++;
      if (!ok) r.problems.push(name);
    };

    // 1. Holder crashes (no release). Second is turned away until the lease runs out, then takes over.
    grab(first.s);
    alive.delete(1001);
    const go = await apply(second, 3);
    const early = await go().then(() => "ran", (e: Error) => e.message);
    check("a lease that has not run out was taken over", /stopped suddenly/.test(early) && eq(block(first.s), original()));
    clock.ms += 31_000;
    check("could not take over a crashed holder's expired lease", (await go()).job.state === "done" && eq(block(first.s), level(3)));
    check("lock left behind after takeover", !existsSync(leaseFile(first.dir)));
    first.s.close(); // the crashed window's process is gone for good

    // 2. Expired lease, live process: never taken.
    alive.add(1001);
    grab(first.s);
    clock.ms += 3_600_000;
    const go2 = await apply(second, 2);
    check("an expired lease with a live holder was taken", (await go2().then(() => "ran", (e: Error) => e.message)) !== "ran" && eq(block(first.s), level(3)));
    first.s.close();

    // 3. Clock skew: lease from the future, holder gone. Not believed, not taken.
    grab(first.s);
    alive.delete(1001);
    clock.ms -= 5 * 3_600_000;
    const go3 = await apply(second, 2);
    const skew = await go3().then(() => "ran", (e: Error) => e.message);
    check("a lease from the future was taken", /clock/.test(skew) && eq(block(first.s), level(3)));
    clock.ms += 5 * 3_600_000;
    clock.ms += 31_000;
    check("could not take over once the lease really expired", (await go3()).job.state === "done");
    first.s.close(); // gone for good

    const pick = (...not: number[]) => [1, 2, 3].find((n) => !not.includes(n) && !eq(block(first.s), level(n))) as number;
    // 4. Damaged lease files: fresh ones are waited out, old ones are moved aside.
    for (const text of ['{"schema":1,"car":"WBA00', "", "garbage"]) {
      writeFileSync(leaseFile(first.dir), text);
      // File times come from the real disk, so set them against the pretend clock.
      (await import("node:fs")).utimesSync(leaseFile(first.dir), new Date(clock.ms), new Date(clock.ms));
      const go4 = await apply(second, pick());
      const msg4 = await go4().then(() => "ran", (e: Error) => e.message);
      check(`a damaged lease (${JSON.stringify(text.slice(0, 8))}) was read as free`, /cannot be read/.test(msg4));
      clock.ms += 31_000;
      const done4 = await go4();
      check("could not move a damaged old lease aside", done4.job.state === "done");
      check("a damaged lease was thrown away instead of kept", readdirSync(join(first.dir, "vault")).some((n) => n.includes(".damaged-")));
      for (const n of readdirSync(join(first.dir, "vault"))) if (n.includes(".damaged-")) rmSync(join(first.dir, "vault", n));
    }

    // 5. A window that loses the lock mid-job writes nothing more and puts nothing back.
    const go5 = await apply(first, pick());
    (first.s as unknown as { jobLog: unknown }).jobLog = {
      append(_j: string, ev: string, d?: Record<string, unknown>) {
        if (ev === "step_start" && d?.step === "verify-value") rmSync(leaseFile(first.dir), { force: true });
      },
    };
    const before = first.link.writes.length;
    const j5 = await go5();
    check("a window that lost the lock said done", j5.job.state !== "done");
    // Two writes went in before the lock was lost: the no-change write, then the change. A put-back would be a third.
    check("a window that lost the lock sent a put-back", first.link.writes.length === before + 2);

    // 6. Another tool changes the module before a rollback. The rollback stops and leaves their value.
    (first.s as unknown as { jobLog: unknown }).jobLog = {
      append(_j: string, ev: string, d?: Record<string, unknown>) {
        if (ev === "step_start" && d?.step === "verify-value") light(first.s).cfg.dids![DRL_DID] = drlBlock(theirs);
      },
    };
    const target6 = pick();
    const theirs = pick(target6);
    const go6 = await apply(first, target6);
    const j6 = await go6();
    check("rollback overwrote another tool's value", eq(block(first.s), level(theirs)));
    check("rollback after another change did not say so", j6.job.state === "rollback-failed" && j6.job.steps.some((s) => /something else changed it/.test(s.detail ?? "")));

    // 7. However it ended, the lock is gone and the vault is whole.
    check("the lock was left behind", !existsSync(leaseFile(first.dir)));
    problemsFrom(r, await vaultProblems(first.s));
  } finally {
    second.cleanup();
    first.cleanup();
    rmSync(first.dir, { recursive: true, force: true });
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

/**
 * Stop is pressed at every possible point of a write. Writing goes off at once, and the car must end
 * whole: never half written, never "done" when it was stopped, and nothing that is not a write to the
 * light module's block ever reaches it.
 */
export async function stopSweep(maxRequest = 140): Promise<ScenarioResult> {
  const r = result("safe mode: Stop pressed at every request");
  const states = new Map<string, number>();
  for (let k = 0; k <= maxRequest; k++) {
    const x = rig();
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error(`plan failed: ${plan.job.reason}`);
      const at = x.link.requests + k;
      let pressed = false;
      x.link.faults = { hook: (n) => { if (n === at && !pressed) { pressed = true; x.s.disarm(); } } };
      const before = x.link.writes.length;
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      tally(r, `${pressed ? "stopped" : "late"}:${done.job.state}`, states);
      x.link.faults = {};
      const b = block(x.s);
      if (!(eq(b, original()) || eq(b, level(2)))) r.problems.push(`k=${k}: car holds a half-written light block (${done.job.state})`);
      if (pressed && x.s.status().safeMode.state === "armed") r.problems.push(`k=${k}: still armed after Stop`);
      if (done.job.state === "done" && !eq(b, level(2))) r.problems.push(`k=${k}: job said done but the car does not hold the new value`);
      if (done.job.state === "aborted" && !eq(b, original())) r.problems.push(`k=${k}: job said nothing changed but the car changed`);
      if (done.job.state === "rolled-back" && !eq(b, original())) r.problems.push(`k=${k}: job said rolled back but the car holds the new value`);
      for (const w of x.link.writes.slice(before)) if (w.sid !== 0x2e || w.target !== SIM_LIGHT_MODULE) r.problems.push(`k=${k}: something other than a light block write reached the car (service 0x${w.sid.toString(16)})`);
      if (x.s.status().unfinishedWrites > 0) {
        try {
          await x.s.recover();
        } catch (e) {
          r.problems.push(`k=${k}: recovery threw: ${(e as Error).message}`);
        }
        const a = block(x.s);
        if (!(eq(a, original()) || eq(a, level(2)))) r.problems.push(`k=${k}: after recovery the block is half written`);
      }
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(describeMap(states));
  return r;
}

/** The permission runs out at each write of a job: the car ends whole, and the job never says done unless the value is in. */
export async function permissionExpiry(): Promise<ScenarioResult> {
  const r = result("safe mode: the permission runs out");
  const states = new Map<string, number>();
  for (let nth = 1; nth <= 4; nth++) {
    const clock = { t: 0 };
    const x = rig({}, { session: { arm: { now: () => clock.t, ttlMs: 1000 } } });
    try {
      const plan = await x.s.codingPlan("drl-night-dim", 2);
      if (!plan.proposal) throw new Error(`plan failed: ${plan.job.reason}`);
      let seen = 0;
      x.link.faults = { hook: (_n, _t, d) => { if (d[0] === 0x2e && ++seen === nth) clock.t += 5000; } };
      const done = await x.s.codingApply(plan.proposal.id, "Sim Tester");
      r.runs++;
      tally(r, `after write ${nth}:${done.job.state}`, states);
      x.link.faults = {};
      const b = block(x.s);
      if (!(eq(b, original()) || eq(b, level(2)))) r.problems.push(`nth=${nth}: car holds a half-written light block`);
      if (done.job.state === "done" && !eq(b, level(2))) r.problems.push(`nth=${nth}: said done but the value is not in`);
      if (done.job.state !== "done" && !eq(b, original())) r.problems.push(`nth=${nth}: ${done.job.state} but the car does not hold the saved copy`);
      if (x.s.status().unfinishedWrites > 0) r.problems.push(`nth=${nth}: an unfinished write was left behind`);
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(describeMap(states));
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
  sessionLock,
  adapterSwapped,
  stopSweep,
  permissionExpiry,
};
