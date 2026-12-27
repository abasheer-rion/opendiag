/**
 * Scenario recorder for the Rust link gating and lease lock (packages/core-rs/link). Test tooling only: it changes no production file,
 * sends nothing and writes nothing but its output. It drives the TypeScript `SafeLink`, `ArmedLink`, `CarLock` and the link-trust rules
 * with seeded random sequences and writes what they did, one scenario per line. The Rust test `link/tests/differential.rs` replays the
 * same sequences and must give the same answers, byte for byte.
 *
 *   node packages/core/test/rs-link-record.ts [--seed N] [--link N] [--lock N] [--safe N] [--trust N] [--js N] [--out FILE]
 */
import { writeFileSync } from "node:fs";
import { SimTransport } from "../src/sim.ts";
import { SafeLink, arm, armClear, armRestore } from "../src/pro/safe-link.ts";
import type { ArmOptions, ArmedLink, DisarmCause } from "../src/pro/safe-link.ts";
import type { GrantSpec } from "../src/pro/ceiling.ts";
import { CarLock, MemoryLeaseStorage } from "../src/pro/lock.ts";
import { addressRefusal, classifyAddress, identityMismatch, impossibleReply, pickInterface, ADAPTER_PORTS } from "../src/link-trust.ts";

// The lock's messages carry a local clock time. Pinned to UTC here, in this test process only, so the recording is the same everywhere.
Date.prototype.toTimeString = function (this: Date): string {
  const two = (n: number): string => String(n).padStart(2, "0");
  return Number.isNaN(this.getTime()) ? "Invalid Date" : `${two(this.getUTCHours())}:${two(this.getUTCMinutes())}:${two(this.getUTCSeconds())}`;
};

/** Sizes of the committed corpus (link/testdata/scenarios.jsonl). The TypeScript test regenerates it with these. */
export const COMMITTED = { seed: 1, link: 260, lock: 200, safe: 12, trust: 80, js: 40 };

type Rng = { (): number; int(n: number): number; pick<T>(a: readonly T[]): T; chance(p: number): boolean };
function rng(seed: number): Rng {
  let s = seed >>> 0;
  const f = (() => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  f.int = (n) => Math.floor(f() * n);
  f.pick = (a) => a[f.int(a.length)] as never;
  f.chance = (p) => f() < p;
  return f;
}

/** JSON cannot hold NaN, the infinities or minus zero: they travel as text. */
const num = (x: number): number | string => (Number.isNaN(x) ? "NaN" : x === Infinity ? "Infinity" : x === -Infinity ? "-Infinity" : Object.is(x, -0) ? "-0" : x);
const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
const WEIRD = [NaN, Infinity, -Infinity, -0, 0, -1, 1, 2 ** 31, 2 ** 32, 2 ** 53, 1e21, 1e300, -1e300, 0.1, 119_999.99999999999];
const settle = async (): Promise<void> => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};

/* ------------------------------------------------------------------ the armed link */

const TARGETS = [0x40, 0x12, 0x72, 0x29, 0x7df, 0xffff, 0];
const DIDS = [0x3000, 0x3001, 0xf190, 0xffff, 0x0001];
const CAUSES: DisarmCause[] = ["expired", "refused", "owner", "cancelled", "drift", "keepalive", "health", "battery", "ended"];
const bytes = (r: Rng, n: number): Uint8Array => Uint8Array.from({ length: n }, () => (r.chance(0.5) ? r.pick([0, 1, 0x80, 0xff]) : r.int(256)));

function makeSpec(r: Rng, mode: string): GrantSpec {
  const dids = new Map<number, { len: number; mask: Uint8Array; saved: Uint8Array }>();
  const nd = mode === "clear" ? (r.chance(0.93) ? 0 : 1) : r.chance(0.93) ? 1 + r.int(2) : 0;
  while (dids.size < nd) {
    const len = r.chance(0.9) ? 1 + r.int(3) : r.pick([0, 5]);
    const mask = bytes(r, r.chance(0.96) ? len : len + 1);
    const saved = bytes(r, r.chance(0.96) ? len : Math.max(0, len - 1));
    dids.set(r.pick(DIDS), { len, mask, saved });
  }
  const wantClear = mode === "clear" ? r.chance(0.94) : r.chance(0.04);
  const clear = wantClear ? { targets: new Set(Array.from({ length: r.chance(0.93) ? 1 + r.int(3) : 0 }, () => r.pick(TARGETS))) } : undefined;
  return { target: r.pick(TARGETS), dids, security: r.pick(["none", "seed", "seed", "sim-key"] as const), ...(clear ? { clear } : {}) };
}

function makeFrame(r: Rng, spec: GrantSpec): [number, Uint8Array] {
  const target = r.chance(0.8) ? spec.target : r.chance(0.9) ? r.pick(TARGETS) : r.pick([...WEIRD, 0x10000, 64.5]);
  const did = spec.dids.size && r.chance(0.9) ? r.pick([...spec.dids.keys()]) : r.pick(DIDS);
  const e = spec.dids.get(did);
  const hi = did >> 8;
  const lo = did & 0xff;
  const k = r.int(20);
  if (k < 6) {
    // A write: the saved copy, an allowed change, or something a little wrong.
    const v = e ? Uint8Array.from(e.saved) : bytes(r, 2);
    if (e && r.chance(0.55)) for (let i = 0; i < v.length; i++) v[i] = (v[i] as number) ^ ((e.mask[i] ?? 0) & r.int(256));
    if (r.chance(0.1) && v.length) v[r.int(v.length)] = r.int(256);
    const data = [0x2e, hi, lo, ...v];
    if (r.chance(0.05)) data.pop();
    if (r.chance(0.05)) data.push(0);
    return [target, Uint8Array.from(data)];
  }
  if (k < 9) return [target, Uint8Array.of(0x22, hi, lo)];
  if (k < 11) return [target, Uint8Array.of(0x10, r.pick([0x03, 0x03, 0x01, 0x02, 0x83]))];
  if (k < 13) {
    const t = spec.clear && spec.clear.targets.size && r.chance(0.85) ? r.pick([...spec.clear.targets]) : target;
    return [t, Uint8Array.of(0x14, 0xff, 0xff, r.chance(0.9) ? 0xff : 0x33)];
  }
  if (k < 15) return [target, r.chance(0.5) ? Uint8Array.of(0x27, 0x01) : Uint8Array.of(0x27, r.pick([2, 3]), 1, 2)];
  if (k < 16) return [target, Uint8Array.of(0x3e, r.pick([0, 0x80, 1]))];
  if (k < 18) return [target, Uint8Array.of(r.pick([0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19]), r.int(256))];
  if (k < 19) return [target, Uint8Array.of(r.pick([0x11, 0x23, 0x28, 0x2a, 0x2f, 0x31, 0x34, 0x35, 0x36, 0x37, 0x38, 0x3d, 0x83, 0x85, 0x87]), r.int(256))];
  return [target, bytes(r, r.int(5))];
}

/** A frame the grant allows, so that half the scenarios get far: sessions, keep-alives, writes, read-backs, clears, second tries. */
function makeGoodFrame(r: Rng, spec: GrantSpec): [number, Uint8Array] {
  if (spec.clear) return [r.pick([...spec.clear.targets]), Uint8Array.of(0x14, 0xff, 0xff, 0xff)];
  const did = r.pick([...spec.dids.keys()]);
  const e = spec.dids.get(did)!;
  const k = r.int(10);
  if (k < 4) {
    const v = Uint8Array.from(e.saved);
    if (r.chance(0.7)) for (let i = 0; i < v.length; i++) v[i] = (v[i] as number) ^ ((e.mask[i] as number) & r.int(256));
    return [spec.target, Uint8Array.of(0x2e, did >> 8, did & 0xff, ...v)];
  }
  if (k < 7) return [spec.target, Uint8Array.of(0x22, did >> 8, did & 0xff)];
  if (k < 8) return [spec.target, Uint8Array.of(0x10, r.pick([0x03, 0x03, 0x03, 0x01]))];
  return [spec.target, spec.security === "none" || k < 9 ? Uint8Array.of(0x22, 0xf1, 0x90) : Uint8Array.of(0x27, 0x01)];
}

function goodReply(data: Uint8Array): number[] {
  const sid = data[0] ?? 0;
  return [(sid + 0x40) & 0xff, ...data.subarray(1, 4).map((b, i) => (i === 0 && sid !== 0x22 && sid !== 0x2e ? b & 0x7f : b))];
}

function makeReply(r: Rng, data: Uint8Array): number[] | null {
  if (data[0] === 0x01 && data[1] === 0x42 && r.chance(0.85)) {
    const mv = r.chance(0.7) ? r.pick([12_600, 12_600, 12_550, 12_050, 11_950, 11_450, 13_250, 12_250, 11_500, 12_000]) : r.int(65536);
    return r.chance(0.93) ? [0x41, 0x42, mv >> 8, mv & 0xff] : r.pick([[0x41, 0x42, 1], [0x41, 0x43, 1, 1], [0x7f, 0x01, 0x22]]);
  }
  if (r.chance(0.05)) return null;
  if (r.chance(0.08)) return [0x7f, data[0] ?? 0, r.pick([0x22, 0x31, 0x78])];
  const good = goodReply(data);
  if (r.chance(0.1)) {
    if (good.length && r.chance(0.6)) good[r.int(good.length)] = r.int(256);
    else good.length = r.int(good.length + 1);
  }
  return good;
}

type Pending = { kind: "sleep"; ms: number; resolve: () => void } | { kind: "raw"; target: number; data: Uint8Array; resolve: (b: Uint8Array) => void; reject: (e: Error) => void };

export async function linkScenario(seed: number): Promise<unknown> {
  const r = rng(seed);
  const mode = r.pick(["change", "change", "change", "restore", "clear"]);
  const sim = r.chance(0.6);
  const calm = r.chance(0.5);
  let spec = makeSpec(r, mode);
  if (calm) {
    const good = (s: GrantSpec): boolean => (mode === "clear" ? !!s.clear && s.clear.targets.size > 0 && s.dids.size === 0 : !s.clear && s.dids.size > 0 && [...s.dids.values()].every((g) => g.len > 0 && g.mask.length === g.len && g.saved.length === g.len));
    while (!good(spec) || (!sim && spec.security === "sim-key")) spec = makeSpec(r, mode);
  }
  const env = { now: r.chance(0.97) ? r.pick([0, 1000, 5000.5, 1.7e12]) : r.pick(WEIRD), drift: null as string | null | false, health: r.int(3) };
  let pending: Pending | undefined;
  let finished: string | undefined;
  let timer: (() => void) | undefined;
  const events: string[] = [];
  const request = (target: number, data: Uint8Array): Promise<Uint8Array> => new Promise((resolve, reject) => (pending = { kind: "raw", target, data: Uint8Array.from(data), resolve, reject }));
  class FakeSim extends SimTransport {
    override request(target: number, data: Uint8Array): Promise<Uint8Array> {
      return request(target, data);
    }
  }
  const raw = sim ? new FakeSim() : { name: "adapter", open: async () => {}, close: async () => {}, request };
  const limit = (dflt: number): number | undefined => (r.chance(0.55) ? undefined : r.chance(0.8) ? r.pick([1, 10, 500, 2000, dflt]) : r.pick([...WEIRD, dflt + 1, dflt - 1]));
  const ttlMs = calm && r.chance(0.8) ? undefined : limit(120_000);
  const restoreTtlMs = calm && r.chance(0.8) ? undefined : limit(600_000);
  const gapMs = r.chance(0.6) ? undefined : r.pick([0, 1, 300, 50, -5, NaN]);
  const volts = r.chance(0.35) ? { target: 0x12, minVolts: r.pick([11.5, 12, NaN]), sagVolts: r.pick([0.6, 0.5, 100]) } : undefined;
  const kind = calm || r.chance(0.7) ? undefined : r.pick(["simulator", "adapter"] as const);
  const useHealth = r.chance(0.4);
  const useDrift = r.chance(0.5);
  const opts: ArmOptions = {
    now: () => env.now,
    sleep: (ms) => new Promise((resolve) => (pending = { kind: "sleep", ms, resolve })),
    schedule: (fn) => {
      timer = fn;
      return () => {};
    },
    ...(ttlMs === undefined ? {} : { ttlMs }),
    ...(restoreTtlMs === undefined ? {} : { restoreTtlMs }),
    ...(gapMs === undefined ? {} : { gapMs }),
    ...(volts ? { volts } : {}),
    ...(kind ? { kind } : {}),
    ...(useHealth ? { health: () => env.health } : {}),
    ...(useDrift
      ? {
          drift: () => {
            if (env.drift === false) throw new Error("boom");
            return env.drift ?? undefined;
          },
        }
      : {}),
    onChange: (s) => events.push(`C ${JSON.stringify(s)}`),
    log: (e, d) => events.push(`L ${e} ${JSON.stringify(d)}`),
  };
  const init = {
    mode,
    sim,
    spec: { target: spec.target, security: spec.security, dids: [...spec.dids].map(([did, g]) => ({ did, len: g.len, mask: hex(g.mask), saved: hex(g.saved) })), clear: spec.clear ? [...spec.clear.targets] : null },
    opts: { ttl: ttlMs === undefined ? null : num(ttlMs), restore: restoreTtlMs === undefined ? null : num(restoreTtlMs), gap: gapMs === undefined ? null : num(gapMs), volts: volts ? { target: volts.target, min: num(volts.minVolts), sag: num(volts.sagVolts) } : null, kind: kind ?? null, health: useHealth, drift: useDrift },
    env: { now: num(env.now), drift: env.drift, health: env.health },
  };
  let link: ArmedLink;
  try {
    link = (mode === "change" ? arm : mode === "clear" ? armClear : armRestore)(raw, spec, opts);
  } catch (e) {
    return { t: "link", seed, init, error: [(e as Error).constructor.name, (e as Error).message] };
  }
  const ops: unknown[] = [];
  const first = { events: events.splice(0), status: JSON.stringify(link.status()), sim: link.simulated };
  let busy: "request" | "tick" | undefined;
  let lastStatus = first.status;
  const steps = 4 + r.int(40);
  function changed(status: string): { status?: string } {
    if (status === lastStatus) return {};
    lastStatus = status;
    return { status };
  }
  for (let n = 0; n < steps; n++) {
    // Time and the world move between operations.
    if (r.chance(0.6)) env.now += r.pick([0, 0, 1, 50, 299, 300, 301, 2000]);
    if (r.chance(0.02)) env.now += r.pick([119_000, 120_000, 600_000, 720_000]);
    if (r.chance(calm ? 0.004 : 0.015)) {
      const exp = (ttlMs ?? 120_000) + (init.env.now as number);
      env.now = r.chance(0.6) ? r.pick([exp - 1, exp, exp + 1, exp + (restoreTtlMs ?? 600_000) - 1, exp + (restoreTtlMs ?? 600_000)]) : r.pick(WEIRD);
    }
    if (useDrift && r.chance(0.02)) env.drift = r.pick([null, "", "The car number changed.", false]);
    if (useHealth && r.chance(0.05)) env.health += r.pick([1, 1, 2]);

    let op: Record<string, unknown>;
    finished = undefined;
    const roll = r();
    if (roll < (calm ? 0.01 : 0.03)) {
      const cause = r.pick(CAUSES);
      const plain = r.chance(0.3) ? r.pick(["Because.", ""]) : undefined;
      op = { op: "disarm", cause, plain: plain ?? null };
      link.disarm(cause, plain);
    } else if (roll < (calm ? 0.016 : 0.045)) {
      op = { op: "end" };
      link.end();
    } else if (pending && roll < 0.95) {
      const p: Pending = pending;
      // A tick may land while a frame is on the wire (never during the settle wait: the TypeScript would queue work behind it).
      if (p.kind === "raw" && busy === "request" && timer && r.chance(0.08)) {
        op = { op: "tick" };
        timer();
      } else if (p.kind === "sleep") {
        op = { op: "slept" };
        pending = undefined;
        env.now += r.chance(0.8) && Number.isFinite(p.ms) ? p.ms : 0;
        p.resolve();
      } else {
        const reply = calm && p.data[0] !== 0x01 && r.chance(0.93) ? goodReply(p.data) : makeReply(r, p.data);
        op = { op: "reply", reply: reply === null ? null : hex(Uint8Array.from(reply)) };
        pending = undefined;
        if (reply === null) p.reject(new Error("RAW"));
        else p.resolve(Uint8Array.from(reply));
      }
    } else if (!pending && timer && roll < 0.2) {
      op = { op: "tick" };
      busy = "tick";
      timer();
    } else if (!pending) {
      const [target, data] = calm && r.chance(0.9) ? makeGoodFrame(r, spec) : makeFrame(r, spec);
      op = { op: "submit", target: num(target), data: hex(data) };
      busy = "request";
      link.request(target, data).then(
        (resp) => (finished = `ok ${hex(resp)}`),
        (e: Error & { why?: string }) => (finished = e.message === "RAW" ? "raw-failed" : `${e.name} ${e.why ?? ""} ${e.message}`),
      );
    } else {
      continue;
    }
    await settle();
    // What the host is now asked to do, or how the request ended.
    const p = pending as Pending | undefined;
    const step = finished !== undefined ? { done: finished } : p ? (p.kind === "sleep" ? { sleep: num(p.ms) } : { raw: [num(p.target), hex(p.data)] }) : { idle: true };
    if (!p) busy = undefined;
    ops.push({ ...op, env: { now: num(env.now), drift: env.drift, health: env.health }, step, events: events.splice(0), ...changed(JSON.stringify(link.status())) });
  }
  return { t: "link", seed, init, first, ops };
}

/* ------------------------------------------------------------------ the read-only link */

export async function safeScenario(seed: number): Promise<unknown> {
  const r = rng(seed);
  let sent: string | undefined;
  const raw = {
    name: "adapter",
    open: async () => {},
    close: async () => {},
    request: async (t: number, d: Uint8Array) => {
      sent = `${t} ${hex(d)}`;
      return Uint8Array.of(0);
    },
  };
  const link = new SafeLink(raw);
  const spec = makeSpec(r, "change");
  const ops: unknown[] = [];
  for (let i = 0; i < 40; i++) {
    const [target, data] = makeFrame(r, spec);
    sent = undefined;
    let error: string | null = null;
    await link.request(target, data).catch((e: Error) => (error = e.message));
    ops.push({ target: num(target), data: hex(data), sent: sent ?? null, error, refused: link.refused });
  }
  return { t: "safe", seed, ops };
}

/* ------------------------------------------------------------------ the lease lock */

export function lockScenario(seed: number): unknown {
  const r = rng(seed);
  let now = r.chance(0.96) ? 1.7e12 + r.int(1000) : r.pick(WEIRD);
  const startNow = num(now);
  const car = r.pick(["WBA3A5C50DF000001", "WBA 3/5", "a-b_c", "voiture é\u{1F697}", ""]);
  const file = `lock-${car.replace(/[^\w-]/g, "_")}.lease`;
  const mem = new MemoryLeaseStorage(() => now);
  const hooks: { create?: [string, string] } = {};
  const storage = {
    create: (n: string, t: string): boolean => {
      // Another window gets there between the look and the create, or changes the lease as the guard is taken.
      const h = hooks.create;
      if (h) {
        delete hooks.create;
        mem.replace(h[0], h[1]);
      }
      return mem.create(n, t);
    },
    read: (n: string) => mem.read(n),
    replace: (n: string, t: string) => mem.replace(n, t),
    remove: (n: string) => mem.remove(n),
    ageMs: (n: string) => mem.ageMs(n),
  };
  const alive = new Set<number>([11, 12, 13]);
  const logs: string[] = [];
  const ttlMs = r.chance(0.7) ? undefined : r.pick([1000, 30_000, 0, NaN, Infinity]);
  const skewMs = r.chance(0.8) ? undefined : r.pick([0, 5000, NaN]);
  const windows = Array.from({ length: 2 + r.int(2) }, (_, i) => {
    const o = { pid: 11 + i, adapter: r.pick(["ENET cable", "other adapter"]), boot: r.chance(0.3) ? undefined : r.pick([1.69e12, 1.69e12 + 600_000, 1.69e12 + 600_001, 1.6e12, NaN]), session: `session-${i}-${r.int(9)}` };
    const lock = new CarLock({ storage, car, adapter: o.adapter, pid: o.pid, pidAlive: (p) => alive.has(p), now: () => now, session: o.session, ...(o.boot === undefined ? {} : { boot: o.boot }), ...(ttlMs === undefined ? {} : { ttlMs }), ...(skewMs === undefined ? {} : { skewMs }), log: (e, d) => logs.push(`${i} ${e} ${JSON.stringify(d)}`) });
    return { o, lock };
  });
  const foreign = (): string => {
    const t = Number.isFinite(now) ? now : 1.7e12;
    const lease: Record<string, unknown> = {
      schema: r.chance(0.9) ? 1 : r.pick([2, "1"]),
      car,
      session: r.chance(0.9) ? r.pick(["foreign-session", windows[0]!.o.session]) : r.pick(["short", "\u{1F697}\u{1F697}\u{1F697}\u{1F697}", 12345678]),
      pid: r.chance(0.9) ? r.pick([99, 11, 12, 500]) : r.pick([1.5, "11", null]),
      started: t - r.int(100_000),
      adapter: r.pick(["ENET cable", "a \"quoted\"\\ one\n\u0001é"]),
      beat: r.pick([t, t - 40_000, t + 5000, t + 5001, t + 1e6]),
      expires: r.pick([t - 30_000, t - 1, t, t + 1, t + 29_999, t + 35_000, t + 35_001, t + 90_000, t + 89_999, t + 3_600_000]),
      n: 0,
    };
    if (r.chance(0.5)) lease.boot = r.pick<unknown>([1.69e12, 1.6e12, null, "1690000000000", " 0x10 ", "", "soon", true, [], [1.69e12], [1, 2], {}, { valueOf: 1 }, { toString: 1 }, [{ toString: 1 }]]);
    if (r.chance(0.08)) delete lease[r.pick(Object.keys(lease))];
    let text = JSON.stringify(lease);
    if (r.chance(0.04)) text = text.replace('"beat":', '"beat":1e999,"was":');
    if (r.chance(0.12)) text = r.pick(["", "{", "null", "[1]", "7", '"x"', "{}", text.slice(0, r.int(text.length)), `${text} x`, ` ${text}\n`, text.replace("foreign", "for\\u0065ign"), '{"schema":01}', '{"a":"\\x"}', '{"a":"\t"}']);
    return Buffer.from(text, "utf8").toString("utf8"); // a file holds UTF-8, so half a character cannot be in one
  };
  const guardText = (): string => r.pick([JSON.stringify({ at: now }), JSON.stringify({ at: now - 10_000 }), JSON.stringify({ at: now - 10_001 }), '{"at":"5"}', "{}", "nonsense", "7", "null", "[]"]);
  const ops: unknown[] = [];
  const steps = 5 + r.int(40);
  let lastFiles = "[]";
  for (let n = 0; n < steps; n++) {
    const i = r.int(windows.length);
    const w = windows[i]!;
    const roll = r.int(20);
    let op: Record<string, unknown>;
    let call: (() => unknown) | undefined;
    if (roll < 5) [op, call] = [{ op: "acquire", i }, () => w.lock.acquire()];
    else if (roll < 7) [op, call] = [{ op: "release", i }, () => w.lock.release()];
    else if (roll === 7) [op, call] = [{ op: "releaseAll", i }, () => w.lock.releaseAll()];
    else if (roll === 8) [op, call] = [{ op: "beat", i }, () => w.lock.beat()];
    else if (roll === 9) [op, call] = [{ op: "assertHeld", i }, () => w.lock.assertHeld()];
    else if (roll === 10) [op, call] = [{ op: "view", i }, () => w.lock.view()];
    else if (roll < 13) {
      now += r.pick([0, 1, 999, 9999, 10_001, 29_999, 30_000, 30_001, 31_000, 90_000, -60_000]);
      if (r.chance(0.02)) now = r.pick(WEIRD);
      op = { op: "time", now: num(now) };
    } else if (roll === 13) {
      const pid = r.pick([11, 12, 13, 99]);
      if (!alive.delete(pid)) alive.add(pid);
      op = { op: "alive", pid, on: alive.has(pid) };
    } else if (roll < 16) {
      const name = r.chance(0.75) ? file : `${file}.takeover`;
      const text = name === file ? foreign() : guardText();
      mem.replace(name, text);
      op = { op: "put", name, text };
    } else if (roll === 16) {
      mem.remove(file);
      op = { op: "rm", name: file };
    } else if (roll === 17) {
      const name = file;
      const text = foreign();
      hooks.create = [name, text];
      op = { op: "race", name, text };
    } else [op, call] = [{ op: "acquire", i }, () => w.lock.acquire()];
    let result: unknown = null;
    if (call) {
      try {
        const v = call();
        result = { ok: v === undefined ? null : JSON.stringify(v) };
      } catch (e) {
        const err = e as Error & { view?: unknown };
        result = { err: [err.constructor.name, err.constructor.name === "TypeError" ? "" : err.message, err.view ? JSON.stringify(err.view) : null] };
      }
    }
    const files = JSON.stringify([...mem.files].map(([k, f]) => [k, f.text, num(f.at)]));
    ops.push({ ...op, result, ...(files === lastFiles ? {} : { files: JSON.parse(files) as unknown }), logs: logs.splice(0), held: windows.map((x) => x.lock.held) });
    lastFiles = files;
  }
  return { t: "lock", seed, car, now: startNow, file, ttl: ttlMs === undefined ? null : num(ttlMs), skew: skewMs === undefined ? null : num(skewMs), windows: windows.map((w) => ({ ...w.o, boot: w.o.boot === undefined ? null : num(w.o.boot) })), ops };
}

/* ------------------------------------------------------------------ the link-security rules */

export function trustScenario(seed: number): unknown {
  const r = rng(seed);
  const octet = (): string => r.pick(["0", "1", "10", "127", "169", "254", "172", "15", "16", "31", "32", "192", "168", "255", "256", "01", "999", "1000", "", "a", String(r.int(256))]);
  const v4 = (): string => (r.chance(0.6) ? r.pick([`169.254.${r.int(3)}.${r.int(4)}`, `192.168.1.${r.int(4)}`, `10.0.0.${r.int(4)}`, `172.${15 + r.int(18)}.0.1`, "127.0.0.1", "8.8.8.8"]) : Array.from({ length: r.pick([3, 4, 4, 4, 5]) }, octet).join("."));
  const g = (): string => r.pick(["0", "1", "fe80", "FEBF", "fec0", "fd00", "ffff", "abcd", "0000", "00000", "g", ""]);
  const v6 = (): string => {
    const parts = Array.from({ length: r.pick([1, 2, 3, 7, 8, 8, 9]) }, g);
    let s = parts.join(":");
    if (r.chance(0.5)) s = `${parts.slice(0, r.int(parts.length)).join(":")}::${parts.slice(r.int(parts.length)).join(":")}`;
    if (r.chance(0.1)) s = r.pick(["::", "::1", ":::1", "1::2::3", "::ffff:192.168.0.1"]);
    if (r.chance(0.2)) s += r.pick(["%en0", "%", "%a b", "%x%y", "%.~_-"]);
    return s;
  };
  const host = (): string => r.pick([v4, v4, v6, () => r.pick(["", "adapter.local", "localhost", " 10.0.0.1", "10.0.0.1 ", "１０.0.0.1", "fe80::é"])])();
  const ops: unknown[] = [];
  for (let n = 0; n < 12; n++) {
    const h = host();
    const port = r.chance(0.8) ? r.pick([6801, 13400, 80, 1, 65535]) : r.pick([...WEIRD, 65536, 6801.5]);
    const policy = { allowLoopback: r.chance(0.5), ports: r.pick([ADAPTER_PORTS, "any" as const, [1]]) };
    const ifaces = Array.from({ length: r.int(4) }, (_, i) => ({ name: `en${i}`, address: r.chance(0.8) ? v4() : v6(), netmask: r.pick(["255.255.0.0", "255.255.255.0", "255.0.0.0", "0.0.0.0", "255.255.255.255", "", "x.y", "999999999999"]) }));
    const selected = r.chance(0.7) ? undefined : (ifaces[0]?.address ?? "10.0.0.9");
    const req = r.chance(0.5) ? Uint8Array.of(0x22, 0xf1, 0x90) : bytes(r, r.int(5));
    let resp = r.chance(0.5) ? Uint8Array.of(0x62, 0xf1, 0x90, ...Array.from({ length: 17 }, () => r.pick([0x41, 0x41, 0x20, 0x7e, 0x1f, 0x7f, 0, 0xff]))) : bytes(r, r.int(5));
    if (r.chance(0.1)) resp = r.pick([new Uint8Array(20).fill(0xff).fill(0x62, 0, 3), new Uint8Array(20), new Uint8Array(4100), new Uint8Array(4101), Uint8Array.of(0x7f, 0x22, 0), Uint8Array.of(0x7f, 0x22, 0x31)]);
    const announced = r.chance(0.2) ? undefined : r.pick(["WBA1", "wba1", "WBA2", ""]);
    ops.push({
      host: h,
      port: num(port),
      policy: { loopback: policy.allowLoopback, ports: policy.ports === "any" ? null : [...policy.ports] },
      class: classifyAddress(h),
      refusal: addressRefusal(h, port, { ...policy, bindInterface: false }) ?? null,
      ifaces,
      selected: selected ?? null,
      pick: JSON.stringify(pickInterface(h, ifaces, selected)),
      req: hex(req),
      resp: resp.length > 100 ? `zeros:${resp.length}` : hex(resp),
      impossible: impossibleReply(req, resp) ?? null,
      announced: announced ?? null,
      mismatch: identityMismatch(announced === undefined ? {} : { vin: announced }, "WBA1") ?? null,
    });
  }
  return { t: "trust", seed, ops };
}

/* ------------------------------------------------------------------ JavaScript behaviour the Rust copies */

export function jsScenario(seed: number): unknown {
  const r = rng(seed);
  const fixed = [...WEIRD, 1e-7, 1e-6, 0.000001234, -1e-7, 100, 1e20, 123e19, 1.5e21, 5e-324, 1.7976931348623157e308, 12.25, 12.35, 0.05, 0.95, 9.95, -0.04, -12.25, 99.96, 1e21 - 65536, 255.5, 1234.5678];
  // A power of ten is read from text, which every Node on every machine rounds the same. `10 ** n` differs in the last digit between them.
  const numbers = Array.from({ length: 40 }, () => (r.chance(0.5) ? r.pick(fixed) : r.chance(0.5) ? r.int(70_000) / r.pick([1, 10, 100, 1000]) : (r() - 0.5) * Number(`1e${r.int(50) - 25}`)));
  const bits = ["", " ", "\t", "\u00a0", "\ufeff", "\u2003", "0x", "0X1f", "0o17", "0b101", "0xg", "Infinity", "+Infinity", "-Infinity", "inf", "nan", "+", "-", ".", "5.", ".5", "1e", "1e+", "1e-3", "1E2", "e3", "12", "-7.25", "+3", "1_0", "1,2", "1.2.3", "0012", "--1", "5x", "１"];
  const texts = Array.from({ length: 40 }, () => Array.from({ length: 1 + r.int(3) }, () => r.pick(bits)).join(""));
  const atoms = ["null", "true", "false", "0", "-0", "1.5", "-2e3", "1e400", "01", "1.", ".1", "1e", "-", '""', '"a b"', '"\\""', '"\\\\"', '"\\/"', '"\\b\\f\\n\\r\\t"', '"\\u0041\\u00e9"', '"\\ud83d\\ude97"', '"\\u12"', '"\\q"', '"\u0001"', '"é🚗"', '"\\u001f\\u007f"', '"open', "tru", "{}", "[]"];
  const doc = (depth: number): string => {
    const k = depth > 3 ? 0 : r.int(4);
    const sp = (): string => r.pick(["", "", " ", "\n", "\t", "\r", "\u00a0"]);
    if (k === 1) return `[${sp()}${Array.from({ length: r.int(3) }, () => doc(depth + 1)).join(r.pick([",", ",", ", ", ";"]))}${sp()}${r.pick(["]", "]", "]", ""])}`;
    if (k === 2) return `{${sp()}${Array.from({ length: r.int(3) }, (_, i) => `${r.pick([`"k${i}"`, `"k${i}"`, `"k${i}"`, `k${i}`])}${sp()}${r.pick([":", ":", ":", "="])}${doc(depth + 1)}`).join(r.pick([",", ",", " , ", ""]))}${sp()}${r.pick(["}", "}", "}", ",}"])}`;
    return `${sp()}${r.pick(atoms)}${sp()}`;
  };
  const docs = Array.from({ length: 30 }, () => doc(0));
  const back = (t: string): string | null => {
    try {
      return JSON.stringify(JSON.parse(t));
    } catch {
      return null;
    }
  };
  const times = Array.from({ length: 10 }, () => r.pick([...WEIRD, 8.64e15, 8.64e15 + 1, -8.64e15, -8.64e15 - 2, -1, -60_000, 86_399_999, 86_400_000, 1.7e12 + r.int(1e9), -1.7e12 - r.int(1e9)]));
  return {
    t: "js",
    seed,
    numbers: numbers.map((x) => [num(x), String(x), x.toFixed(1)]),
    texts: texts.map((s) => [s, num(Number(s))]),
    docs: docs.map((d) => [d, back(d)]),
    times: times.map((ms) => [num(ms), new Date(ms).toTimeString().slice(0, 5)]),
  };
}

export async function record(n: { seed: number; link: number; lock: number; safe: number; trust: number; js: number }): Promise<string> {
  const out: string[] = [];
  const base = n.seed * 1_000_000;
  for (let i = 0; i < n.link; i++) out.push(JSON.stringify(await linkScenario(base + i)));
  for (let i = 0; i < n.lock; i++) out.push(JSON.stringify(lockScenario(base + i)));
  for (let i = 0; i < n.safe; i++) out.push(JSON.stringify(await safeScenario(base + i)));
  for (let i = 0; i < n.trust; i++) out.push(JSON.stringify(trustScenario(base + i)));
  for (let i = 0; i < n.js; i++) out.push(JSON.stringify(jsScenario(base + i)));
  return out.join("\n") + "\n";
}

if (import.meta.main) {
  const arg = (name: string, dflt: number): number => {
    const i = process.argv.indexOf(`--${name}`);
    return i < 0 ? dflt : Number(process.argv[i + 1]);
  };
  const out = process.argv.indexOf("--out");
  const text = await record({ seed: arg("seed", COMMITTED.seed), link: arg("link", COMMITTED.link), lock: arg("lock", COMMITTED.lock), safe: arg("safe", COMMITTED.safe), trust: arg("trust", COMMITTED.trust), js: arg("js", COMMITTED.js) });
  if (out < 0) process.stdout.write(text);
  else writeFileSync(process.argv[out + 1] as string, text);
}
