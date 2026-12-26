/**
 * Built-in simulated recordings, so the Logging screens and the threshold tests can be tried with no car.
 *
 * Made up, from a fixed seed, in the shape of a log. They say what the numbers in a log of that kind could look like and nothing
 * about any real car. The header says `built-in-simulation`, and every screen that shows one says "Replay, not a car".
 */
import { LogWriter, MemoryLogStorage, readLog } from "./log-file.ts";
import type { LogHeader, LogRead } from "./log-file.ts";
import { BUILTIN_PROFILES } from "./log-builtin.ts";
import { LOG_BUDGET_HZ, LOG_MIN_GAP_MS } from "./log-profile.ts";
import type { Decode, LogProfile } from "./log-profile.ts";
import { planRun } from "./log-sched.ts";
import type { RunResult, SignalStat } from "./log-sched.ts";

export interface SimRecording {
  id: string;
  name: string;
  about: string;
  profile: string;
  seconds: number;
  /** What each signal does over time: a function of the second. */
  shape(sig: string, t: number, noise: () => number): number;
}

const rng = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 0x100000000 - 0.5;
};

/** Idle with a healthy battery, steady speed and small trims. */
const HEALTHY = (sig: string, t: number, n: () => number): number => {
  switch (sig) {
    case "battery": return 13.9 + n() * 0.1;
    case "rpm": return 780 + n() * 40;
    case "coolant": return 88 + n() * 0.6;
    case "oil": return 92 + n() * 0.6;
    case "trim-short": return n() * 4;
    case "trim-long": return 1.5 + n() * 0.4;
    case "lambda": return 1 + n() * 0.02;
    case "throttle": return 4 + n() * 0.5;
    case "boost": return 101 + n() * 0.6;
    case "rail": return 48 + n() * 1.2;
    default: return 0;
  }
};

/** The same idle with a battery that sags, and a long trim that sits high. */
const WEAK = (sig: string, t: number, n: () => number): number => {
  if (sig === "battery") return Math.max(11.7, 12.7 - t * 0.006) + n() * 0.1;
  if (sig === "trim-long") return 11.5 + n() * 0.5;
  if (sig === "trim-short") return 6 + n() * 4;
  return HEALTHY(sig, t, n);
};

/** A cold start: the battery dips on cranking, the engine warms up slowly. */
const COLD = (sig: string, t: number, n: () => number): number => {
  if (sig === "coolant") return Math.min(88, 12 + t * 0.09) + n() * 0.3;
  if (sig === "oil") return Math.min(92, 12 + t * 0.07) + n() * 0.3;
  if (sig === "rpm") return t < 3 ? 250 + t * 300 : t < 40 ? 1250 - (t - 3) * 12 : 800 + n() * 30;
  if (sig === "battery") return t < 2 ? 10.4 + n() * 0.2 : 13.6 + n() * 0.15;
  return HEALTHY(sig, t, n);
};

export const SIM_RECORDINGS: readonly SimRecording[] = Object.freeze([
  { id: "sim-idle-good", name: "Idle check, everything steady", about: "A made-up two minute idle with steady voltage, speed and trims. Checks should pass.", profile: "idle-check", seconds: 120, shape: HEALTHY },
  { id: "sim-idle-weak", name: "Idle check, voltage sags", about: "A made-up idle where the voltage drifts down and the long trim sits high. Some checks should fail.", profile: "idle-check", seconds: 120, shape: WEAK },
  { id: "sim-cold-start", name: "Cold start, warming up", about: "A made-up start from cold with a voltage dip and a slow warm-up. Shows a long chart.", profile: "cold-start", seconds: 900, shape: COLD },
]);

const SIM_START = "2026-01-01T09:00:00.000Z";

function encode(d: Decode, value: number): number[] {
  const size = d.type.endsWith("8") ? 1 : d.type.endsWith("16") ? 2 : 4;
  let raw = Math.round((value - d.offset) / d.scale);
  const full = 2 ** (8 * size);
  if (d.type[0] === "i") raw = Math.max(-full / 2, Math.min(full / 2 - 1, raw));
  else raw = Math.max(0, Math.min(full - 1, raw));
  if (raw < 0) raw += full;
  const bytes: number[] = [];
  for (let i = 0; i < size; i++) bytes.push(Math.floor(raw / 256 ** (d.endian === "big" ? size - 1 - i : i)) % 256);
  const out = new Array<number>(d.byte).fill(0);
  return out.concat(bytes);
}

const hex = (b: readonly number[]): string => b.map((x) => x.toString(16).toUpperCase().padStart(2, "0")).join("");

/** Builds one simulated recording and reads it back through the same reader as a real file. */
export function buildSimRecording(rec: SimRecording): LogRead {
  const profile = BUILTIN_PROFILES.find((p) => p.id === rec.profile) as LogProfile;
  const { plan } = planRun(profile, undefined);
  const header: LogHeader = {
    format: "opendiag.log/1",
    kind: "header",
    session: `builtin-${rec.id}`.padEnd(32, "0"),
    startedUtc: SIM_START,
    car: "00000000",
    source: "built-in-simulation",
    app: "built-in",
    profile: { id: profile.id, name: profile.name, version: profile.version, status: profile.status, description: profile.description, car: profile.car },
    signals: profile.signals.map((s, idx) => ({ idx, id: s.id, label: s.label, module: s.module, did: s.did, decode: s.decode, basis: s.basis })),
    plan,
    budget: { budgetHz: LOG_BUDGET_HZ, minGapMs: LOG_MIN_GAP_MS },
    checks: profile.checks,
    triggers: profile.triggers,
    durationS: rec.seconds,
  };
  const store = new MemoryLogStorage();
  const w = new LogWriter(store, header, { capBytes: 8 * 1024 * 1024 });
  const n = rng(rec.id.length * 7919 + rec.seconds);
  const events: { ms: number; sig: number }[] = [];
  profile.signals.forEach((_, i) => {
    const hz = (plan[i] as { plannedHz: number }).plannedHz;
    if (hz <= 0) return;
    for (let ms = i * 40; ms < rec.seconds * 1000; ms += 1000 / hz) events.push({ ms: Math.round(ms), sig: i });
  });
  events.sort((a, b) => a.ms - b.ms || a.sig - b.sig);
  let last = -Infinity;
  for (const e of events) {
    // Never closer than the minimum gap, like the real scheduler.
    const ms = Math.max(e.ms, last + LOG_MIN_GAP_MS);
    last = ms;
    const s = profile.signals[e.sig];
    if (!s || ms >= rec.seconds * 1000) continue;
    const v = rec.shape(s.id, ms / 1000, n);
    const bytes = encode(s.decode, v);
    w.add({ ms, sig: e.sig, q: "ok", raw: hex(bytes), v: Math.round(decodeBack(s.decode, bytes) * 1e6) / 1e6 });
  }
  const stats: SignalStat[] = profile.signals.map((s, i) => ({ ...(plan[i] as object), asked: 0, ok: 0, bad: 0, achievedHz: (plan[i] as { plannedHz: number }).plannedHz }) as SignalStat);
  const run: RunResult = { stop: "done", why: "The time you chose is up.", elapsedMs: rec.seconds * 1000, slowedBy: 1, plan, stats, requests: events.length };
  w.finish(run, new Date(Date.parse(SIM_START) + rec.seconds * 1000).toISOString());
  const r = readLog(store.read(w.name) as string);
  if (!r.ok) throw new Error(`built-in recording ${rec.id}: ${r.why}`);
  return r.log;
}

function decodeBack(d: Decode, bytes: readonly number[]): number {
  const size = d.type.endsWith("8") ? 1 : d.type.endsWith("16") ? 2 : 4;
  let u = 0;
  for (let i = 0; i < size; i++) u = u * 256 + (bytes[d.byte + (d.endian === "big" ? i : size - 1 - i)] as number);
  if (d.type[0] === "i" && u >= 2 ** (8 * size - 1)) u -= 2 ** (8 * size);
  return u * d.scale + d.offset;
}

const cache = new Map<string, LogRead>();
export function simRecording(id: string): LogRead | undefined {
  const rec = SIM_RECORDINGS.find((r) => r.id === id);
  if (!rec) return undefined;
  let r = cache.get(id);
  if (!r) {
    r = buildSimRecording(rec);
    cache.set(id, r);
  }
  return r;
}

/**
 * What the practice car answers when a built-in profile asks it. Every identifier of every built-in profile gets a steady idle
 * value with a little movement that depends on the clock, so a log of the practice car draws a living chart. Made up.
 * The answers are getters, so the value is worked out at the moment of the request.
 */
export function simLogDids(clock: () => number): Map<number, PropertyDescriptorMap> {
  const out = new Map<number, PropertyDescriptorMap>();
  for (const p of BUILTIN_PROFILES) {
    for (const s of p.signals) {
      const table = out.get(s.module) ?? {};
      if (table[s.did]) continue;
      table[s.did] = {
        enumerable: true,
        configurable: true,
        get: () => {
          const t = clock() / 1000;
          // A small steady wobble from the time, never from a random source, so a test can predict it.
          const n = () => Math.sin(t * 1.7 + s.did) * 0.5;
          return encode(s.decode, HEALTHY(s.id, t, n));
        },
      };
      out.set(s.module, table);
    }
  }
  return out;
}
