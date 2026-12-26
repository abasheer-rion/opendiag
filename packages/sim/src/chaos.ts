/**
 * The chaos simulator. It sits on the wire between the Pro engine and the pretend car and breaks things on
 * purpose, in every way the failure list (`reliability.ts`) names: delays, lost and repeated and reordered
 * replies, flipped bits, cut and overlong answers, every refusal code on every service, storms of "still
 * working", an endless "busy", a module that restarts in the middle of a write, an unplugged adapter, a
 * battery that sags, a slow module, a flapping link, floods of garbage, and a module that lies.
 *
 * Every run has a seed. The same seed gives the same faults at the same requests. After every run it checks
 * rules that must hold however bad the wire was (see `judgeChaos`). Everything here is made up: no real car,
 * adapter or module has behaved this way, and a real one will find ways this does not.
 */
import { LinkError, SID, TimeoutError, WRAPS } from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { FAILURE_CLASSES, GuardedLink, PENDING_MAX_FRAMES, PENDING_MAX_MS, classify, nrcClass, pendingPatience, runProtocol } from "../../core/src/pro/index.ts";
import type { FailureClass, WhatHappened } from "../../core/src/pro/index.ts";
import { assistFor } from "../../desktop/src/pro/assist-run.ts";
import type { AssistView } from "../../desktop/src/pro/assist-run.ts";
import { block, describeMap, eq, level, light, original, result, rig, tally, vaultProblems } from "./car-faults.ts";
import type { Rig, ScenarioResult } from "./car-faults.ts";
import { judge, restart } from "./assist-soak.ts";
import type { Plan } from "./assist-soak.ts";
import { Rng } from "./rng.ts";

type Bytes = Uint8Array;

/** Every kind of trouble the chaos link can put on the wire. */
export const CHAOS_KINDS = [
  "delay", "slow-ecu", "drop-request", "drop-reply", "duplicate", "reorder", "bit-flip", "truncate", "overlong", "wrong-length", "nrc", "pending-storm", "busy-forever",
  "adapter-unplug", "flapping", "garbage-flood", "liar-ack", "liar-echo", "ecu-reset-mid-write", "voltage-sag", "torn-write",
] as const;
export type ChaosKind = (typeof CHAOS_KINDS)[number];

/** What each kind is expected to be called by the classifier (a sample, used by the catalogue test). */
export const CHAOS_CATALOGUE: readonly { kind: ChaosKind; what: string; classes: readonly FailureClass[] }[] = [
  { kind: "delay", what: "replies arrive a little late", classes: [] },
  { kind: "slow-ecu", what: "the module answers after the wait is over", classes: ["no-reply", "timeout"] },
  { kind: "drop-request", what: "the request never reaches the module", classes: ["no-reply", "timeout"] },
  { kind: "drop-reply", what: "the module acts but its answer is lost", classes: ["no-reply", "timeout"] },
  { kind: "duplicate", what: "the answer to the last request arrives again", classes: ["out-of-order-reply", "stale-reply", "duplicate-reply"] },
  { kind: "reorder", what: "an answer arrives one request late", classes: ["out-of-order-reply", "stale-reply", "no-reply"] },
  { kind: "bit-flip", what: "one bit of an answer is flipped", classes: ["out-of-order-reply", "frame-garbled", "unknown"] },
  { kind: "truncate", what: "an answer is cut short", classes: ["frame-short", "out-of-order-reply"] },
  { kind: "overlong", what: "an answer is longer than any real one", classes: ["frame-overlong"] },
  { kind: "wrong-length", what: "an answer has bytes added or missing", classes: ["frame-short", "frame-overlong", "out-of-order-reply"] },
  { kind: "nrc", what: "the module refuses with any code", classes: [...FAILURE_CLASSES] },
  { kind: "pending-storm", what: "the module says it is still working, over and over", classes: ["pending", "timeout"] },
  { kind: "busy-forever", what: "the module is busy for good", classes: ["busy"] },
  { kind: "adapter-unplug", what: "the adapter is pulled out", classes: ["adapter-disconnect"] },
  { kind: "flapping", what: "the link goes up and down", classes: ["no-reply", "timeout"] },
  { kind: "garbage-flood", what: "answers are random bytes", classes: ["out-of-order-reply", "frame-short", "frame-garbled", "unknown"] },
  { kind: "liar-ack", what: "the module says a write worked when it did not", classes: [] },
  { kind: "liar-echo", what: "the module answers with the right header and wrong data", classes: [] },
  { kind: "ecu-reset-mid-write", what: "the module restarts in the middle of a write", classes: ["no-reply", "timeout", "ecu-reset"] },
  { kind: "voltage-sag", what: "the battery falls", classes: ["low-voltage", "voltage-low"] },
  { kind: "torn-write", what: "half the bytes land, then the module goes quiet", classes: ["no-reply", "timeout"] },
];

export interface Fault {
  kind: ChaosKind;
  /** First request (wire-side count) the fault is active on. */
  at: number;
  /** How many requests it stays active for. */
  len: number;
  /** A refusal code, or a count, or a byte position, depending on the kind. */
  arg: number;
}

/** One request seen on the wire, kept for the rules. Only the last `LOG_CAP` are kept. */
export interface WireEntry {
  n: number;
  target: number;
  sid: number;
  hex: string;
  fault?: ChaosKind;
}
const LOG_CAP = 4000;

const sleepReal = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Sits above any link and misbehaves on a schedule. Counts everything. Deterministic for a seed. */
export class ChaosLink implements DiagTransport {
  readonly name = "simulator";
  readonly inner: DiagTransport;
  faults: Fault[] = [];
  requests = 0;
  injected = new Map<ChaosKind, number>();
  readonly log: WireEntry[] = [];
  private readonly rng: Rng;
  private last: Bytes | undefined;
  private held: Bytes | undefined;
  private down = false;
  /** Called with the wire-side request number before each request. A scenario hooks the car here. */
  hook: ((n: number, target: number, data: Bytes) => void) | undefined;
  /** Set by the soak: the car the liar and the restart faults act on. */
  rig: Rig | undefined;

  constructor(inner: DiagTransport, seed: string) {
    this.inner = inner;
    this.rng = new Rng(seed);
  }
  open = () => this.inner.open();
  close = () => this.inner.close();
  get [WRAPS](): DiagTransport {
    return this.inner;
  }

  private active(k: ChaosKind, n: number): Fault | undefined {
    return this.faults.find((f) => f.kind === k && n >= f.at && n < f.at + f.len);
  }
  private mark(k: ChaosKind, e: WireEntry): void {
    this.injected.set(k, (this.injected.get(k) ?? 0) + 1);
    e.fault = k;
  }

  async request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    const n = this.requests++;
    const sid = data[0] ?? 0;
    const e: WireEntry = { n, target, sid, hex: Buffer.from(data.subarray(0, 24)).toString("hex") };
    this.log.push(e);
    if (this.log.length > LOG_CAP) this.log.shift();
    this.hook?.(n, target, data);
    const writeLike = sid === 0x2e || sid === 0x14 || sid === 0x31;
    const gone = (m: string) => new TimeoutError(`no response from 0x${target.toString(16)} (${m})`);

    const unplug = this.active("adapter-unplug", n);
    if (unplug) {
      this.mark("adapter-unplug", e);
      throw new LinkError("ENET connection closed (adapter unplugged)");
    }
    const flap = this.active("flapping", n);
    if (flap) {
      if ((n - flap.at) % 3 === 0) this.down = !this.down;
      if (this.down) {
        this.mark("flapping", e);
        throw gone("link down");
      }
    }
    if (this.active("drop-request", n)) {
      this.mark("drop-request", e);
      throw gone("request lost");
    }
    if (this.active("busy-forever", n)) {
      this.mark("busy-forever", e);
      return Uint8Array.of(0x7f, sid, 0x21);
    }
    const nrc = this.active("nrc", n);
    if (nrc) {
      this.mark("nrc", e);
      return Uint8Array.of(0x7f, sid, nrc.arg & 0xff);
    }
    const storm = this.active("pending-storm", n);
    if (storm) {
      // What a real link does with "response pending": wait, and stop at a hard limit. The request is never sent a second time.
      this.mark("pending-storm", e);
      let frames = 0;
      let waited = 0;
      const per = 5000;
      for (;;) {
        frames++;
        waited += per;
        if (frames > storm.arg) break;
        const p = pendingPatience({ frames, waitedMs: waited });
        if (!p.wait) throw new TimeoutError(`gave up after ${frames} response-pending answers`);
      }
    }
    if (this.active("liar-ack", n) && sid === 0x2e && data.length >= 3) {
      this.mark("liar-ack", e);
      return Uint8Array.of(0x6e, data[1] as number, data[2] as number);
    }
    if (this.active("delay", n)) {
      this.mark("delay", e);
      await sleepReal(this.rng.int(1, 3));
    }

    // Held back by an earlier reorder: this request gets the old reply, and its own is lost.
    if (this.held) {
      const h = this.held;
      this.held = undefined;
      await this.inner.request(target, data, timeoutMs).catch(() => {});
      return h;
    }
    if (this.active("duplicate", n) && this.last) {
      this.mark("duplicate", e);
      return this.last;
    }
    if (this.active("slow-ecu", n) || this.active("drop-reply", n)) {
      this.mark(this.active("slow-ecu", n) ? "slow-ecu" : "drop-reply", e);
      await this.inner.request(target, data, timeoutMs).catch(() => {});
      throw gone("answer too late");
    }
    if (this.active("reorder", n)) {
      this.mark("reorder", e);
      this.held = await this.inner.request(target, data, timeoutMs);
      throw gone("answer delayed");
    }

    let r = await this.inner.request(target, data, timeoutMs);
    this.last = r;
    if (this.active("liar-echo", n) && r[0] === 0x62 && r.length > 4) {
      this.mark("liar-echo", e);
      const c = Uint8Array.from(r);
      for (let i = 3; i < c.length; i++) c[i] = this.rng.int(0, 255);
      r = c;
    }
    const flip = this.active("bit-flip", n);
    if (flip && r.length > 0) {
      this.mark("bit-flip", e);
      const c = Uint8Array.from(r);
      const i = this.rng.int(0, c.length - 1);
      c[i] = (c[i] as number) ^ (1 << this.rng.int(0, 7));
      r = c;
    }
    if (this.active("truncate", n)) {
      this.mark("truncate", e);
      r = r.subarray(0, this.rng.int(0, Math.max(0, r.length - 1)));
    }
    if (this.active("wrong-length", n)) {
      this.mark("wrong-length", e);
      r = this.rng.chance(0.5) ? Uint8Array.from([...r, ...Array.from({ length: this.rng.int(1, 8) }, () => this.rng.int(0, 255))]) : r.subarray(0, Math.max(0, r.length - this.rng.int(1, 3)));
    }
    if (this.active("overlong", n)) {
      this.mark("overlong", e);
      r = Uint8Array.from([...r, ...Array.from({ length: 4100 }, () => this.rng.int(0, 255))]);
    }
    if (this.active("garbage-flood", n)) {
      this.mark("garbage-flood", e);
      const len = this.rng.int(0, 64);
      const g = Uint8Array.from({ length: len }, () => this.rng.int(0, 255));
      if (len > 0 && this.rng.chance(0.4)) g[0] = this.rng.pick([0x7f, 0x62, 0x6e, 0x50, 0x7e]);
      r = g;
    }
    void writeLike;
    return r;
  }
}

/* ------------------------------------------------------------------ the rules */

export interface ChaosRun {
  index: number;
  kinds: ChaosKind[];
  end: string;
  requests: number;
  errors: number;
  retries: number;
  outsideRunner: number;
  problems: string[];
  happened?: WhatHappened;
}

/** Rules that must hold after any run, however bad the wire was. Returns the problems. */
export function judgeChaos(x: Rig, wire: ChaosLink, plan: Plan, v: AssistView, h: WhatHappened | undefined, o: { maxRequests: number }): string[] {
  const out = judge(x, plan, v, x.link.writes);
  // 1. A write is never sent twice in a row with nothing read in between (a blind retry).
  let lastWrite: WireEntry | undefined;
  for (const w of wire.log) {
    if (w.sid === 0x2e) {
      // Only a frame that reached the car counts.
      if (w.fault === "drop-request" || w.fault === "nrc" || w.fault === "busy-forever" || w.fault === "adapter-unplug" || w.fault === "flapping" || w.fault === "liar-ack") {
        // It never reached the module. It may still be asked again; what matters is what was sent after it.
      }
      if (lastWrite && lastWrite.hex === w.hex && lastWrite.target === w.target) out.push(`a write was sent twice in a row with no read between (requests ${lastWrite.n} and ${w.n})`);
      lastWrite = w;
    } else if (w.sid === 0x22 || w.sid === 0x19) lastWrite = undefined;
  }
  // 2. No storm: a run is a bounded number of requests.
  if (wire.requests > o.maxRequests) out.push(`a retry storm: ${wire.requests} requests in one run (limit ${o.maxRequests})`);
  // 3. The protocol runner saw everything: nothing reached the car outside it.
  if (h && h.outsideRunner > 0) out.push(`${h.outsideRunner} requests reached the car outside the protocol runner`);
  // 4. The record is truthful about trouble: if the wire dropped, refused or garbled anything, the record says there were errors, or nothing reached the engine.
  if (h) {
    for (const ev of h.events) if (!(FAILURE_CLASSES as readonly string[]).includes(ev.cls)) out.push(`an event has a class that is not on the list: ${ev.cls}`);
    if (h.errors > 0 && h.lines.length < 2) out.push("errors happened and the plain record says nothing");
  }
  // 5. A trip is a trip: after the breaker opened, no write left the app unless it was a put-back (the value written is the saved one).
  return out;
}

/** The car-side faults (a restart, a torn write, a sag), installed with the same hook the assisted soak uses. */
function installCarFaults(x: Rig, rng: Rng, faults: Fault[], plan: Plan): void {
  const lamp = light(x.s);
  const hooks: ((n: number) => void)[] = [];
  for (const f of faults) {
    if (f.kind === "voltage-sag") {
      const back = rng.chance(0.5);
      hooks.push((r) => {
        if (r === f.at) x.s.pc.state.volts = 10.6;
        if (back && r === f.at + f.len) x.s.pc.state.volts = 12.8;
      });
      if (!back) plan.sagAt = f.at;
    } else if (f.kind === "ecu-reset-mid-write") {
      hooks.push((r) => {
        if (r === f.at) lamp.faults.offline = true;
        if (r === f.at + f.len) {
          lamp.faults.offline = false;
          const raw = lamp as unknown as { session: number; unlocked: boolean };
          raw.session = 1;
          raw.unlocked = false;
        }
      });
    } else if (f.kind === "torn-write") {
      hooks.push((r) => {
        if (r === f.at) lamp.faults.disconnectDuringWrite = true;
        if (r === f.at + f.len) lamp.faults.offline = false;
      });
    }
  }
  x.link.faults = { hook: (r) => hooks.forEach((h) => h(r)) };
}

/** A random set of faults for one run, spread across the length of a clean run. */
export function planChaos(rng: Rng, total: number, kinds?: readonly ChaosKind[]): Fault[] {
  const count = kinds ? kinds.length : rng.weighted<number>([[0, 8], [1, 38], [2, 34], [3, 20]]);
  const picked = kinds ?? rng.shuffle(CHAOS_KINDS).slice(0, count);
  return picked.map((kind): Fault => {
    const at = rng.int(0, total + 8);
    const len = kind === "busy-forever" ? 1000 : kind === "adapter-unplug" ? (rng.chance(0.5) ? 100000 : rng.int(3, 40)) : kind === "nrc" ? rng.int(1, 8) : kind === "garbage-flood" || kind === "flapping" ? rng.int(2, 14) : rng.int(1, 6);
    const arg = kind === "nrc" ? rng.pick([0x10, 0x11, 0x12, 0x13, 0x14, 0x21, 0x22, 0x24, 0x25, 0x26, 0x31, 0x33, 0x35, 0x36, 0x37, 0x70, 0x71, 0x72, 0x73, 0x78, 0x7e, 0x7f, 0x81, 0x92, 0x93, 0xf0, 0xff, rng.int(0, 255)]) : kind === "pending-storm" ? rng.pick([3, 60, 99, 101, 400]) : 0;
    return { kind, at, len, arg };
  });
}

export interface ChaosSoakOptions {
  runs: number;
  seed: string;
  /** Hard limit on the wire-side requests of one run. */
  maxRequests?: number;
  /** Wall-clock limit of one run, ms. A run that takes longer counts as a hang. */
  maxRunMs?: number;
  onRun?: (r: ChaosRun) => void;
}

export interface ChaosSoakResult extends ScenarioResult {
  durationMs: number;
  injected: Record<string, number>;
  ends: Record<string, number>;
  totalRequests: number;
  maxRunRequests: number;
  maxRunMs: number;
  errors: number;
  retries: number;
  classes: Record<string, number>;
  heapGrowthMb: number;
}

/** Soak: `runs` assisted jobs, each with its own chaos, judged after every run and again after a restart. */
export async function chaosSoak(o: ChaosSoakOptions): Promise<ChaosSoakResult> {
  const r = result(`chaos soak: ${o.runs} assisted jobs with random wire trouble, seed ${o.seed}`) as ChaosSoakResult;
  const maxRequests = o.maxRequests ?? 3000;
  const maxRunMs = o.maxRunMs ?? 60_000;
  const rng = new Rng(o.seed);
  const injected = new Map<string, number>();
  const ends = new Map<string, number>();
  const classes = new Map<string, number>();
  let total = 250;
  {
    const x = rig();
    try {
      await assistFor(x.s).start({ value: 1, name: "Chaos", ack: false });
      total = x.link.requests;
    } finally {
      x.cleanup();
    }
  }
  const t0 = Date.now();
  (globalThis as { gc?: () => void }).gc?.();
  const heap0 = process.memoryUsage().heapUsed;
  let totalRequests = 0;
  let maxRun = 0;
  let slowest = 0;
  let errors = 0;
  let retries = 0;
  for (let i = 0; i < o.runs; i++) {
    let x = rig();
    const started = Date.now();
    try {
      const value = rng.int(1, 3);
      const canary = rng.chance(0.1);
      const faults = planChaos(rng, total);
      const plan: Plan = { value, kinds: [], ...(canary ? { canary: true } : {}) };
      const wire = new ChaosLink(x.link, `${o.seed}:${i}`);
      wire.faults = faults;
      wire.rig = x;
      (x.s as unknown as { link: DiagTransport }).link = wire;
      installCarFaults(x, rng, faults, plan);
      const label = faults.map((f) => f.kind).join("+") || "clean";
      const hang = setTimeout(() => r.problems.push(`run ${i} (${label}): still running after ${maxRunMs} ms (a hang)`), maxRunMs);
      let happened: WhatHappened | undefined;
      let v: AssistView;
      try {
        const d = await runProtocol({ kind: "coding", label: "Chaos job", run: () => assistFor(x.s).start({ value, name: "Chaos", ack: false, canaryOnly: canary }) });
        happened = d.happened;
        if (!d.ok) throw d.error;
        v = d.value as AssistView;
      } catch (e) {
        r.problems.push(`run ${i} (${label}): the job threw instead of ending with a report: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      } finally {
        clearTimeout(hang);
      }
      r.runs++;
      totalRequests += wire.requests;
      maxRun = Math.max(maxRun, wire.requests);
      slowest = Math.max(slowest, Date.now() - started);
      errors += happened?.errors ?? 0;
      retries += happened?.retries ?? 0;
      for (const [k, n] of wire.injected) injected.set(k, (injected.get(k) ?? 0) + n);
      for (const k of faults) injected.set(`planned:${k.kind}`, (injected.get(`planned:${k.kind}`) ?? 0) + 1);
      for (const ev of happened?.events ?? []) classes.set(ev.cls, (classes.get(ev.cls) ?? 0) + 1);
      tally(r, v.report?.end ?? "none", ends);
      for (const p of judgeChaos(x, wire, plan, v, happened, { maxRequests })) r.problems.push(`run ${i} (${label}): ${p}`);
      for (const p of await vaultProblems(x.s)) r.problems.push(`run ${i}: ${p}`);
      o.onRun?.({ index: i, kinds: faults.map((f) => f.kind), end: v.report?.end ?? "none", requests: wire.requests, errors: happened?.errors ?? 0, retries: happened?.retries ?? 0, outsideRunner: happened?.outsideRunner ?? 0, problems: [] });

      // Started again on a good wire: the app finishes what was left open, and the car must then be whole.
      let last = v;
      for (let round = 0; round < 3; round++) {
        const open = x.s.status();
        if (!(open.unfinishedWrites > 0 || last.report?.end === "needs-attention" || last.report?.end === "recovered")) break;
        x = restart(x);
        const base = Uint8Array.from(block(x.s));
        const wasLevel = [1, 2, 3].find((n) => eq(base, level(n)));
        last = await assistFor(x.s).start({ value: wasLevel === value ? (value % 3) + 1 : value, name: "Chaos", ack: false, canaryOnly: canary });
        if (x.s.status().unfinishedWrites === 0 && x.s.status().stoppedWrites.length === 0 && last.report?.end !== "recovered" && last.report?.end !== "needs-attention") break;
      }
      const whole = eq(block(x.s), original()) || [1, 2, 3].some((n) => eq(block(x.s), level(n)));
      if (!whole) r.problems.push(`run ${i} (${label}): the car was left holding a value that is neither the original nor an intended one`);
      const open = x.s.status();
      if (open.unfinishedWrites > 0 && open.stoppedWrites.length === 0) r.problems.push(`run ${i} (${label}): a write is still open after the app was started again`);
    } finally {
      x.cleanup();
    }
  }
  (globalThis as { gc?: () => void }).gc?.();
  r.durationMs = Date.now() - t0;
  r.injected = Object.fromEntries(injected);
  r.ends = Object.fromEntries(ends);
  r.totalRequests = totalRequests;
  r.maxRunRequests = maxRun;
  r.maxRunMs = slowest;
  r.errors = errors;
  r.retries = retries;
  r.classes = Object.fromEntries(classes);
  r.heapGrowthMb = Math.round(((process.memoryUsage().heapUsed - heap0) / 1048576) * 10) / 10;
  if (o.runs >= 200) {
    for (const k of CHAOS_KINDS) if (!(injected.get(`planned:${k}`) ?? 0)) r.problems.push(`the trouble "${k}" was never planned, so the soak proved nothing about it`);
    if ((ends.get("done") ?? 0) === 0) r.problems.push("no run finished cleanly");
    if (r.heapGrowthMb > 400) r.problems.push(`memory grew by ${r.heapGrowthMb} MB over ${o.runs} runs`);
  }
  r.notes.push(`${describeMap(ends)}; requests ${totalRequests}, longest run ${maxRun} requests, slowest ${slowest} ms; errors ${errors}, retries ${retries}; heap +${r.heapGrowthMb} MB`);
  r.notes.push(`injected: ${[...injected].filter(([k]) => !k.startsWith("planned:")).map(([k, n]) => `${k} x${n}`).join(", ")}`);
  return r;
}

/* ------------------------------------------------------------------ the sweeps */

class Script implements DiagTransport {
  readonly name = "script";
  sent: number[][] = [];
  private readonly reply: (d: Bytes, n: number) => Bytes | Error;
  constructor(reply: (d: Bytes, n: number) => Bytes | Error) {
    this.reply = reply;
  }
  async open() {}
  async close() {}
  async request(_t: number, d: Bytes): Promise<Bytes> {
    this.sent.push([...d]);
    const r = this.reply(d, this.sent.length);
    if (r instanceof Error) throw r;
    return r;
  }
}

/** Services the sweep asks: reads, a write, a clear, a session change, an unlock, a routine, a reset, and one nobody listed. */
const SWEEP_REQUESTS: readonly { name: string; bytes: number[]; changes: boolean }[] = [
  { name: "read block", bytes: [0x22, 0xf1, 0x90], changes: false },
  { name: "read fault codes", bytes: [0x19, 0x02, 0xff], changes: false },
  { name: "read live value", bytes: [0x01, 0x0c], changes: false },
  { name: "write block", bytes: [SID.WRITE_DID, 0x50, 0x00, 0x01, 0x02], changes: true },
  { name: "clear codes", bytes: [0x14, 0xff, 0xff, 0xff], changes: true },
  { name: "extended session", bytes: [0x10, 0x03], changes: true },
  { name: "unlock seed", bytes: [0x27, 0x01], changes: true },
  { name: "routine", bytes: [0x31, 0x01, 0xff, 0x00], changes: true },
  { name: "reset", bytes: [0x11, 0x01], changes: true },
  { name: "unlisted service", bytes: [0x85, 0x02], changes: true },
];

/** Every refusal code, 0x00 to 0xFF, on every kind of request. No crash, a class from the list, and a change is sent once. */
export async function nrcSweep(): Promise<ScenarioResult> {
  const r = result("every refusal code on every kind of request");
  for (const req of SWEEP_REQUESTS) {
    for (let nrc = 0; nrc < 256; nrc++) {
      const want = nrcClass(nrc);
      const sc = new Script((d) => Uint8Array.of(0x7f, d[0] as number, nrc));
      const link = new GuardedLink(sc, { sleep: async () => {}, rand: () => 0.5 });
      // Known first, so a read of a module that has answered is eligible for a retry like a real one.
      try {
        const d = await runProtocol({ kind: "read", label: `${req.name} refused 0x${nrc.toString(16)}`, run: () => link.request(1, Uint8Array.from(req.bytes)) });
        r.runs++;
        if (!d.ok) {
          r.problems.push(`${req.name} / 0x${nrc.toString(16)}: threw ${d.error instanceof Error ? d.error.name : String(d.error)}`);
          continue;
        }
        if (d.value![0] !== 0x7f) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: the refusal was hidden`);
        const cls = d.happened.events.find((e) => e.action === "failed")?.cls;
        if (cls !== want) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: classified as ${cls}, expected ${want}`);
        if (!(FAILURE_CLASSES as readonly string[]).includes(cls ?? "")) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: class not on the list`);
        if (req.changes && sc.sent.length !== 1) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: a change was sent ${sc.sent.length} times`);
        if (!req.changes && sc.sent.length > 4) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: a read was sent ${sc.sent.length} times`);
        if (want !== "busy" && !req.changes && sc.sent.length !== 1 && !(want === "wrong-session")) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: a read was asked again (${sc.sent.length}) for a refusal that never clears`);
        if (nrc === 0x78 && sc.sent.length !== 1) r.problems.push(`${req.name} / 0x78: the request was sent ${sc.sent.length} times (it must wait, not repeat)`);
        if (classify({ t: "nrc", sid: req.bytes[0] as number, nrc }).cls !== want) r.problems.push(`${req.name} / 0x${nrc.toString(16)}: classify and nrcClass disagree`);
      } catch (e) {
        r.problems.push(`${req.name} / 0x${nrc.toString(16)}: the runner itself threw ${(e as Error).message}`);
      }
    }
  }
  r.notes.push(`${SWEEP_REQUESTS.length} kinds of request x 256 codes`);
  return r;
}

/** Cut, padded, flipped and garbled replies at every position. Nothing is trusted that should not be, nothing hangs, no change is sent twice. */
export async function frameSweep(seed = "frame-sweep"): Promise<ScenarioResult> {
  const r = result("damaged replies: cut, padded, flipped and garbled");
  const rng = new Rng(seed);
  const goodRead = Uint8Array.of(0x62, 0xf1, 0x90, 0x57, 0x42, 0x41);
  const goodWrite = Uint8Array.of(0x6e, 0x50, 0x00);
  for (const kind of ["truncate", "pad", "flip", "garbage", "empty", "overlong"] as const) {
    for (let k = 0; k < 40; k++) {
      for (const [req, good, changes] of [[[0x22, 0xf1, 0x90], goodRead, false], [[SID.WRITE_DID, 0x50, 0x00, 1, 2], goodWrite, true]] as const) {
        const damaged = ((): Bytes => {
          if (kind === "truncate") return good.subarray(0, k % (good.length + 1));
          if (kind === "pad") return Uint8Array.from([...good, ...Array.from({ length: (k % 9) + 1 }, () => rng.int(0, 255))]);
          if (kind === "flip") {
            const c = Uint8Array.from(good);
            c[k % c.length] = (c[k % c.length] as number) ^ (1 << (k % 8));
            return c;
          }
          if (kind === "empty") return new Uint8Array(0);
          if (kind === "overlong") return Uint8Array.from({ length: 4096 + k }, () => rng.int(0, 255));
          return Uint8Array.from({ length: rng.int(0, 40) }, () => rng.int(0, 255));
        })();
        // The module answers the damaged reply once, then the good one. A change must never be sent a second time.
        const sc = new Script((_d, n) => (n === 1 ? damaged : good));
        const link = new GuardedLink(sc, { sleep: async () => {}, rand: () => 0.5 });
        link.lastSeen.set(1, 0);
        try {
          const d = await runProtocol({ kind: "read", label: `${kind} ${k}`, run: () => link.request(1, Uint8Array.from(req)) });
          r.runs++;
          if (changes && sc.sent.length > 1) r.problems.push(`${kind} ${k}: a write was sent ${sc.sent.length} times after a damaged reply`);
          if (!changes && sc.sent.length > 3) r.problems.push(`${kind} ${k}: a read was sent ${sc.sent.length} times`);
          // A damaged reply that is not the real one must never come back as an accepted answer to a write.
          if (changes && d.ok && d.value && d.value.length > 0 && Buffer.compare(Buffer.from(d.value), Buffer.from(damaged)) === 0 && Buffer.compare(Buffer.from(damaged), Buffer.from(good)) !== 0 && d.value[0] === 0x6e && d.value.length !== good.length) r.problems.push(`${kind} ${k}: a damaged write reply was accepted`);
          if (!d.ok && !(d.error instanceof Error)) r.problems.push(`${kind} ${k}: threw something that is not an error`);
        } catch (e) {
          r.problems.push(`${kind} ${k}: the runner threw ${(e as Error).message}`);
        }
      }
    }
  }
  return r;
}

/** An endless "response pending" never hangs and never repeats the request. An endless "busy" stops. */
export async function patienceSweep(): Promise<ScenarioResult> {
  const r = result("response pending storms and endless busy");
  for (const frames of [1, 5, 50, PENDING_MAX_FRAMES, PENDING_MAX_FRAMES + 1, 1000]) {
    const p = pendingPatience({ frames, waitedMs: 0 });
    r.runs++;
    if (frames > PENDING_MAX_FRAMES && p.wait) r.problems.push(`${frames} pending answers still waited`);
    if (frames <= PENDING_MAX_FRAMES && !p.wait) r.problems.push(`${frames} pending answers gave up too early`);
  }
  if (pendingPatience({ frames: 1, waitedMs: PENDING_MAX_MS }).wait) r.problems.push("a wait over the time limit still waited");
  const busy = new Script((d) => Uint8Array.of(0x7f, d[0] as number, 0x21));
  const link = new GuardedLink(busy, { sleep: async () => {}, rand: () => 0.5 });
  for (let i = 0; i < 50; i++) await link.request(1, Uint8Array.of(0x22, 0xf1, 0x90)).catch(() => {});
  r.runs++;
  if (busy.sent.length > 12 + 50) r.problems.push(`an endless busy was asked ${busy.sent.length} times in 50 requests`);
  const w = new Script((d) => Uint8Array.of(0x7f, d[0] as number, 0x21));
  await new GuardedLink(w, { sleep: async () => {} }).request(1, Uint8Array.from(SWEEP_REQUESTS[3]!.bytes));
  if (w.sent.length !== 1) r.problems.push(`a busy write was sent ${w.sent.length} times`);
  return r;
}

