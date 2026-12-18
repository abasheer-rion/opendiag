/**
 * Load and soak runner. Many made-up people do realistic things against the fake backend, on
 * virtual time, one event at a time in time order, so a run is repeatable from its seed. It records
 * how long each action took (p50, p95, p99), how many ended in a visible failure, whether the
 * database rules and the site's own rules held, and how memory moved. Budgets turn numbers into pass or fail.
 */
import { makeDoc, readDoc, refuse } from "../../site/src/coder/records/vault.ts";
import { insert } from "../../site/src/coder/records/records.ts";
import { memoryDb } from "../../site/src/coder/records/db.ts";
import { FakeBackend, calm, type FaultPlan } from "./backend.ts";
import { Clock } from "./clock.ts";
import { CODES, generatePopulation, type Population, type SynCar, type SynUser } from "./population.ts";
import { Rng } from "./rng.ts";
import { SiteClient, emailProblem, passwordProblem } from "./site-layer.ts";
import type { Vehicle } from "../../site/src/coder/garage/garage.ts";

export const PASSWORD = "sim-Password-1234";

export interface Budgets {
  /** Milliseconds, per user-visible action, over all actions. */
  p95Ms: number;
  p99Ms: number;
  /** Share of actions that ended in a failure the person would see, after their own retry. */
  errorRate: number;
  /** Rule violations: always zero unless a profile says otherwise. */
  violations: number;
  /** Heap growth between the end of the second round and the end of the run, in MB. */
  heapGrowthMb: number;
}

export interface Profile {
  name: string;
  users: number;
  rounds: number;
  seed: number;
  faults: () => FaultPlan;
  /** Extra moments: expire every session at once, flip an outage on and off. */
  events: boolean;
  budgets: Budgets;
}

const mild = (): FaultPlan => ({ ...calm(), error5xx: 0.02, timeout: 0.005, rateLimitPerSec: 8, sessionTtlSec: 900, latencyMs: [30, 400] });
const rough = (): FaultPlan => ({ ...calm(), error5xx: 0.08, timeout: 0.02, rateLimitPerSec: 4, sessionTtlSec: 300, latencyMs: [50, 900], serverDriftMs: 90_000 });

export const PROFILES: Record<string, Profile> = {
  smoke: { name: "smoke", users: 150, rounds: 2, seed: 11, faults: mild, events: true, budgets: { p95Ms: 3_000, p99Ms: 12_000, errorRate: 0.05, violations: 0, heapGrowthMb: 60 } },
  standard: { name: "standard", users: 2000, rounds: 3, seed: 21, faults: mild, events: true, budgets: { p95Ms: 3_000, p99Ms: 12_000, errorRate: 0.05, violations: 0, heapGrowthMb: 120 } },
  rough: { name: "rough", users: 1500, rounds: 3, seed: 31, faults: rough, events: true, budgets: { p95Ms: 8_000, p99Ms: 25_000, errorRate: 0.25, violations: 0, heapGrowthMb: 120 } },
  soak: { name: "soak", users: 4000, rounds: 12, seed: 41, faults: mild, events: true, budgets: { p95Ms: 3_000, p99Ms: 12_000, errorRate: 0.05, violations: 0, heapGrowthMb: 80 } },
};

export interface OpStats {
  name: string;
  n: number;
  failed: number;
  p50: number;
  p95: number;
  p99: number;
}

export interface BudgetLine {
  name: string;
  limit: number;
  actual: number;
  pass: boolean;
}

export interface LoadResult {
  profile: string;
  seed: number;
  users: number;
  rounds: number;
  actions: number;
  virtualHours: number;
  ops: OpStats[];
  overall: { p50: number; p95: number; p99: number; errorRate: number };
  violations: string[];
  backend: Record<string, number>;
  heap: { startMb: number; afterWarmupMb: number; endMb: number; growthMb: number };
  budgets: BudgetLine[];
  pass: boolean;
}

export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[i] as number;
}

/** Actions that never leave the browser: counted, but not in the network latency numbers. */
const LOCAL = new Set(["add service entry", "add document", "form check", "add car (two tabs)"]);

class Metrics {
  readonly byOp = new Map<string, { ms: number[]; failed: number }>();
  readonly all: number[] = [];
  failedTotal = 0;
  total = 0;
  record(op: string, ms: number, ok: boolean): void {
    const e = this.byOp.get(op) ?? { ms: [], failed: 0 };
    e.ms.push(ms);
    if (!ok) {
      e.failed++;
      this.failedTotal++;
    }
    this.byOp.set(op, e);
    if (!LOCAL.has(op)) this.all.push(ms);
    this.total++;
  }
}

const mb = () => process.memoryUsage().heapUsed / 1048576;
const settle = () => (globalThis as { gc?: () => void }).gc?.();

const toVehicle = (c: SynCar): Vehicle => ({ id: c.id, code: c.code, model: c.model, year: c.year, fuel: c.fuel, tune: c.tune, ...(c.vin ? { vin: c.vin } : {}) });

/** One person's actions as a list of steps. Each returns how long they think before the next one. */
interface Person {
  user: SynUser;
  cars: SynCar[];
  client: SiteClient;
  clock: Clock;
  rng: Rng;
  steps: (() => Promise<number>)[];
  at: number;
}

export async function runLoad(profile: Profile, pop?: Population): Promise<LoadResult> {
  const population = pop ?? generatePopulation({ seed: profile.seed, users: profile.users });
  const backend = new FakeBackend(profile.seed, profile.faults());
  const metrics = new Metrics();
  const violations: string[] = [];
  const base = Date.parse("2026-12-18T12:00:00Z");
  const carsOf = new Map<string, SynCar[]>();
  for (const c of population.cars) (carsOf.get(c.ownerId) ?? carsOf.set(c.ownerId, []).get(c.ownerId)!).push(c);
  const vaults = new Map<string, ReturnType<typeof memoryDb>>();
  const bad = (m: string) => violations.length < 50 && violations.push(m);

  for (const u of population.users) backend.seedAccount(u.id, u.email, PASSWORD, u.createdAt);

  /** Times an action in virtual time and counts a visible failure. */
  const timed = async (p: Person, op: string, f: () => Promise<boolean>): Promise<boolean> => {
    const t0 = p.clock.now();
    let ok = false;
    try {
      ok = await f();
    } catch (e) {
      bad(`${p.user.email}: ${op} threw ${(e as Error).message}`);
    }
    metrics.record(op, p.clock.now() - t0, ok);
    return ok;
  };

  /** A person presses the button again once or twice after a failure, after a pause. */
  const withRetry = async (p: Person, op: string, f: () => Promise<boolean>): Promise<boolean> => {
    for (let i = 0; i < 3; i++) {
      if (await timed(p, i === 0 ? op : `${op} (retry)`, f)) return true;
      p.clock.advance(1500 * 2 ** i);
    }
    return false;
  };

  const signIn = (p: Person) => withRetry(p, "sign in", async () => (await p.client.signIn(p.user.email, PASSWORD)) === null);

  const build = (user: SynUser, round: number): Person => {
    const clock = new Clock(base + new Rng(`${profile.seed}:${user.id}:${round}`).int(0, 3_600_000) + round * 86_400_000);
    const client = new SiteClient(backend, clock, user.clockSkewMs);
    const rng = new Rng(`${profile.seed}:${user.id}:p${round}`);
    const p: Person = { user, cars: carsOf.get(user.id) ?? [], client, clock, rng, steps: [], at: clock.now() };
    const think = () => rng.int(300, 6000);
    const db = vaults.get(user.id) ?? vaults.set(user.id, memoryDb()).get(user.id)!;

    // The garage this person left last time sits in their browser: carry it across rounds.
    const keep = garages.get(user.id);
    if (keep) {
      client.garage = keep.garage;
      client.accountIds = keep.ids;
    }
    const save = () => garages.set(user.id, { garage: client.garage, ids: client.accountIds });

    if (user.onboarding === "abandoned-at-password") {
      p.steps.push(async () => {
        for (const bad of ["short", "alllettersnonumber", "1234567890"]) if (passwordProblem(bad) === null) violations.push(`weak password accepted: ${bad}`);
        if (emailProblem(user.email) !== null) violations.push(`fake email refused: ${user.email}`);
        metrics.record("form check", 1, true);
        return think();
      });
      return p;
    }

    p.steps.push(async () => ((await signIn(p)) ? think() : -1));
    p.steps.push(async () => {
      await withRetry(p, "load garage", () => p.client.load());
      return think();
    });

    if (round === 0) {
      // Offline people do all of it later in one burst, with no pauses.
      if (user.offlineHabit) p.steps.push(async () => (p.clock.advance(rng.int(3_600_000, 86_400_000)), 0));
      for (const c of p.cars) {
        p.steps.push(async () => {
          const v = toVehicle(c);
          await withRetry(p, "add car", async () => {
            const r = await p.client.register(v);
            // The cap is the right answer for a person at 20 cars, not a failure.
            return !("error" in r) || r.error.startsWith("An account holds 20 cars");
          });
          return user.offlineHabit ? 0 : think();
        });
      }
      // Two tabs adding the same car at once.
      if (p.cars[0]?.vin && rng.chance(0.05)) {
        p.steps.push(async () => {
          const v = { ...toVehicle(p.cars[0] as SynCar), id: rng.uuid() };
          const [a, b] = await Promise.all([p.client.register(v), p.client.register({ ...v, id: rng.uuid() })]);
          metrics.record("add car (two tabs)", 1, !("error" in a && "error" in b));
          return think();
        });
      }
    }

    // A page reloaded again and again: the burst that meets the rate limit.
    if (rng.chance(0.06)) {
      p.steps.push(async () => {
        for (let i = 0; i < 12; i++) await timed(p, "reload burst", () => p.client.load());
        p.clock.advance(5000);
        return think();
      });
    }

    // Local records: service log entries and a document, all in this browser.
    const logs = population.serviceLogs.filter((l) => l.ownerId === user.id).slice(0, round === 0 ? 12 : 2);
    p.steps.push(async () => {
      for (const l of logs) {
        const r = await insert(db, "log", { id: `${l.id}-${round}` }, (x) => x as { id: string });
        metrics.record("add service entry", 1, r === "added" || r === "exists");
      }
      if (rng.chance(0.2)) {
        const size = rng.pick([0, 1500, 40_000, 11 * 1024 * 1024]);
        const doc = makeDoc(rng.pick(["scan.txt", "../../etc/passwd", "a\u202Etxt.exe", "photo.jpg", "x".repeat(300) + ".log"]), new Blob([new Uint8Array(Math.min(size, 11 * 1024 * 1024))]), new Date(clock.now()));
        const refused = refuse({ name: doc.name, size: size }, []);
        if (!refused) {
          const r = await insert(db, "docs", doc, readDoc);
          metrics.record("add document", 1, r === "added");
        } else metrics.record("add document", 1, size === 0 || size > 10 * 1024 * 1024);
      }
      return think();
    });

    // Sometimes remove a car, sometimes try to reach someone else's, sometimes export.
    if (round > 0 && p.cars.length > 1 && rng.chance(0.15)) {
      p.steps.push(async () => {
        const id = p.client.accountIds[0];
        if (id) await withRetry(p, "remove car", () => p.client.unregister(id));
        return think();
      });
    }
    if (rng.chance(0.1)) {
      p.steps.push(async () => {
        const victim = population.cars[rng.int(0, population.cars.length - 1)];
        if (victim && victim.ownerId !== user.id) {
          const r = await backend.selectVehicles(clock, p.client.session?.access_token, { id: victim.id });
          clock.advance(backend.lastLatencyMs);
          if (r.data && r.data.length > 0) bad(`${user.email} could read another account's car ${victim.id}`);
          metrics.record("neighbour probe", backend.lastLatencyMs, true);
        }
        return think();
      });
    }
    p.steps.push(async () => {
      // The garage the page shows must be the account's cars plus anything only this browser held.
      const had = p.client.garage.cars.length;
      const ok = await p.client.load();
      if (ok === false && p.client.garage.cars.length < had) bad(`${user.email}: garage shrank after a failed read`);
      if (ok) {
        const mine = backend.vehicles.filter((v) => v.user_id === user.id).length;
        const shown = p.client.garage.cars.filter((c) => p.client.accountIds.includes(c.id)).length;
        if (shown !== mine) bad(`${user.email}: garage shows ${shown} account cars, account has ${mine}`);
      }
      save();
      return think();
    });
    if (rng.chance(0.5)) p.steps.push(async () => (p.client.signOut(), save(), 0));
    return p;
  };
  const garages = new Map<string, { garage: SiteClient["garage"]; ids: string[] }>();

  settle();
  const heapStart = mb();
  let heapWarm = heapStart;
  let virtualEnd = base;

  for (let round = 0; round < profile.rounds; round++) {
    const people = population.users.map((u) => build(u, round));
    // Time-ordered: always run whoever is earliest.
    const queue = people.filter((p) => p.steps.length > 0).map((p) => ({ p, i: 0 }));
    const heap = queue.sort((a, b) => a.p.at - b.p.at);
    // A cheap priority structure: bucket by second so selection stays fast at thousands of people.
    const buckets = new Map<number, typeof heap>();
    const put = (e: (typeof heap)[0]) => {
      const k = Math.floor(e.p.at / 1000);
      (buckets.get(k) ?? buckets.set(k, []).get(k)!).push(e);
    };
    for (const e of heap) put(e);
    let eventsDone = 0;
    const total = heap.length;
    const roundStart = metrics.total;
    const keys = () => [...buckets.keys()].sort((a, b) => a - b);
    let order = keys();
    while (buckets.size > 0) {
      if (order.length === 0 || !buckets.has(order[0] as number)) order = keys();
      const k = order[0] as number;
      const bucket = buckets.get(k) as typeof heap;
      bucket.sort((a, b) => a.p.at - b.p.at);
      const e = bucket.shift() as (typeof heap)[0];
      if (bucket.length === 0) {
        buckets.delete(k);
        order.shift();
      }
      if (profile.events && eventsDone === 0 && round > 0 && metrics.total - roundStart > total * 1.5) {
        // Every session ends at once (a key rotation), then part of the service goes down for a while.
        backend.expireAllSessions();
        eventsDone = 1;
      }
      if (profile.events && eventsDone === 1 && metrics.total - roundStart > total * 3) {
        backend.plan.outageTables.add("vehicles");
        eventsDone = 2;
      }
      if (profile.events && eventsDone === 2 && metrics.total - roundStart > total * 3.4) {
        backend.plan.outageTables.delete("vehicles");
        eventsDone = 3;
      }
      const step = e.p.steps[e.i] as () => Promise<number>;
      const wait = await step();
      e.i++;
      if (wait < 0 || e.i >= e.p.steps.length) {
        virtualEnd = Math.max(virtualEnd, e.p.clock.now());
        continue;
      }
      e.p.clock.advance(wait);
      e.p.at = e.p.clock.now();
      put(e);
      const nk = Math.floor(e.p.at / 1000);
      if (!order.includes(nk) && order.length > 0 && nk < (order[0] as number)) order.unshift(nk);
      else if (!order.includes(nk)) order = keys();
    }
    backend.plan.outageTables.clear();
    if (round === 1 || (profile.rounds === 1 && round === 0)) {
      settle();
      heapWarm = mb();
    }
  }
  for (const m of backend.invariants()) bad(`database: ${m}`);
  settle();
  const heapEnd = mb();
  if (profile.rounds < 2) heapWarm = heapStart;

  const ops: OpStats[] = [...metrics.byOp.entries()].map(([name, e]) => {
    const s = [...e.ms].sort((a, b) => a - b);
    return { name, n: s.length, failed: e.failed, p50: percentile(s, 50), p95: percentile(s, 95), p99: percentile(s, 99) };
  }).sort((a, b) => b.n - a.n);
  const all = [...metrics.all].sort((a, b) => a - b);
  // Actions that failed once and worked on retry are counted as the retry, not as a visible failure.
  const first = ops.filter((o) => !o.name.endsWith("(retry)"));
  const firstN = first.reduce((n, o) => n + o.n, 0);
  // A visible failure is an action that never worked, even after the person's own retries.
  const retryOk = [...metrics.byOp.entries()].filter(([k]) => k.endsWith("(retry)")).reduce((n, [, v]) => n + (v.ms.length - v.failed), 0);
  const firstFailed = first.reduce((n, o) => n + o.failed, 0);
  const visibleFailures = Math.max(0, firstFailed - retryOk);
  const overall = { p50: percentile(all, 50), p95: percentile(all, 95), p99: percentile(all, 99), errorRate: firstN ? visibleFailures / firstN : 0 };
  const growth = heapEnd - heapWarm;
  const b = profile.budgets;
  const budgets: BudgetLine[] = [
    { name: "p95 latency (ms)", limit: b.p95Ms, actual: overall.p95, pass: overall.p95 <= b.p95Ms },
    { name: "p99 latency (ms)", limit: b.p99Ms, actual: overall.p99, pass: overall.p99 <= b.p99Ms },
    { name: "visible error rate", limit: b.errorRate, actual: Number(overall.errorRate.toFixed(4)), pass: overall.errorRate <= b.errorRate },
    { name: "rule violations", limit: b.violations, actual: violations.length, pass: violations.length <= b.violations },
    { name: "heap growth after warm-up (MB)", limit: b.heapGrowthMb, actual: Number(growth.toFixed(1)), pass: growth <= b.heapGrowthMb },
  ];
  return {
    profile: profile.name, seed: profile.seed, users: population.users.length, rounds: profile.rounds,
    actions: metrics.total, virtualHours: Number(((virtualEnd - base) / 3_600_000).toFixed(1)),
    ops, overall, violations, backend: { ...backend.stats },
    heap: { startMb: Number(heapStart.toFixed(1)), afterWarmupMb: Number(heapWarm.toFixed(1)), endMb: Number(heapEnd.toFixed(1)), growthMb: Number(growth.toFixed(1)) },
    budgets, pass: budgets.every((x) => x.pass),
  };
}
