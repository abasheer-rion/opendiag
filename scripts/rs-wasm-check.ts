/**
 * Rust spike, step 5: run the recorded frames through the WASM build of the Rust ceiling in Node, compare every decision, reason and sentence
 * with what the TypeScript said, and time the WASM against the TypeScript `checkFrame`. Test tooling only. Nothing is sent anywhere.
 *
 *   node scripts/rs-wasm-check.ts --wasm DIR --frames FILE [FILE ...] [--bench N] [--json OUT]
 *
 * DIR is the output of `wasm-bindgen --target nodejs` (it holds opendiag_ceiling_wasm.js). FILE is a recorded frame file (scripts/rs-record.ts).
 */
import { createRequire } from "node:module";
import { createReadStream, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { checkFrame } from "../packages/core/src/pro/ceiling.ts";
import type { Grant } from "../packages/core/src/pro/ceiling.ts";

/** Reason names in code order: the same numbering as the Rust `Reason` (1 = empty). Code 0 is accepted. */
const REASONS = ["empty", "bad-target", "service-not-listed", "flash", "routine", "reset", "comms-control", "memory", "io-control", "clear", "clear-group", "emissions-hidden", "clear-twice", "session-type", "programming-session", "security-key", "security-sub", "security-not-granted", "no-grant", "wrong-module", "expired", "identifier-not-listed", "length", "outside-range", "malformed"];

interface Wasm {
  decide_safe(target: number, data: Uint8Array): number;
  plain_safe(target: number, data: Uint8Array): string;
  ArmedGrant: new (target: number, security: number, expiresAt: number) => {
    add_block(did: number, len: number, mask: Uint8Array, saved: Uint8Array): void;
    set_clear_targets(t: Uint16Array): void;
    decide(target: number, data: Uint8Array, now: number): number;
    plain(target: number, data: Uint8Array, now: number): string;
  };
}

const arg = (name: string): string | undefined => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const wasmDir = resolve(arg("--wasm") ?? "");
const wasm = createRequire(import.meta.url)(resolve(wasmDir, "opendiag_ceiling_wasm.js")) as Wasm;
const files: string[] = [];
{
  const i = process.argv.indexOf("--frames");
  if (i < 0) throw new Error("--frames FILE is needed");
  for (let j = i + 1; j < process.argv.length && !process.argv[j]!.startsWith("--"); j++) files.push(resolve(process.argv[j]!));
}
const benchN = Number(arg("--bench") ?? 1_000_000);

const num = (x: unknown): number => (typeof x === "number" ? x : x === "NaN" ? Number.NaN : x === "Infinity" ? Infinity : x === "-Infinity" ? -Infinity : x === "-0" ? -0 : Number.NaN);
const unhex = (h: string): Uint8Array => Uint8Array.from(Buffer.from(h, "hex"));
const SEC = { none: 0, seed: 1, "sim-key": 2 } as const;

interface Frame { target: number; data: Uint8Array; ts: Grant | undefined; w: InstanceType<Wasm["ArmedGrant"]> | undefined; now: number; ok: boolean; reason?: string; plain?: string }

let mismatches = 0;
let compared = 0;
const first: string[] = [];
const sample: Frame[] = [];
let seen = 0;

for (const file of files) {
  const grants = new Map<number, { ts: Grant; w: InstanceType<Wasm["ArmedGrant"]> }>();
  const texts = new Map<number, string>();
  const rl = createInterface({ input: createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    const l = JSON.parse(line) as Record<string, unknown>;
    if (typeof l.G === "number") {
      const dids = (l.dids as { did: number; len: number; mask: string; saved: string }[]) ?? [];
      const clear = l.clear as number[] | null;
      const ts: Grant = { target: l.target as number, security: l.sec as Grant["security"], expiresAt: num(l.exp), dids: new Map(dids.map((d) => [d.did, { len: d.len, mask: unhex(d.mask), saved: unhex(d.saved) }])), ...(clear ? { clear: { targets: new Set(clear) } } : {}) };
      const w = new wasm.ArmedGrant(ts.target, SEC[ts.security], ts.expiresAt);
      for (const d of dids) w.add_block(d.did, d.len, unhex(d.mask), unhex(d.saved));
      if (clear) w.set_clear_targets(Uint16Array.from(clear));
      grants.set(l.G, { ts, w });
      continue;
    }
    if (typeof l.P === "number") {
      texts.set(l.P, l.text as string);
      continue;
    }
    const target = num(l.t);
    const data = unhex(l.d as string);
    const gid = l.g as number;
    const g = gid >= 0 ? grants.get(gid) : undefined;
    const now = l.n === undefined ? 0 : num(l.n);
    const ok = l.o === 1;
    const reason = l.r as string | undefined;
    const plain = typeof l.p === "number" ? texts.get(l.p) : undefined;
    const code = g ? g.w.decide(target, data, now) : wasm.decide_safe(target, data);
    const got = code === 0 ? undefined : REASONS[code - 1];
    let bad = (code === 0) !== ok || got !== reason;
    if (!bad && !ok) {
      const p = g ? g.w.plain(target, data, now) : wasm.plain_safe(target, data);
      bad = p !== plain;
    }
    compared++;
    if (bad) {
      mismatches++;
      if (first.length < 10) first.push(`${file}: ${l.s} target=${String(l.t)} data=${l.d} grant=${gid} wasm=${got ?? "ok"} ts=${ok ? "ok" : reason}`);
    }
    if (seen++ % 8 === 0) sample.push({ target, data, ts: g?.ts, w: g?.w, now, ok, reason, plain });
  }
}
console.log(`wasm in Node: ${compared} frames compared, ${mismatches} mismatches`);
for (const f of first) console.log("  MISMATCH " + f);

// ---------- timing ----------
const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] as number;
function time(label: string, fn: () => number): { label: string; ms: number; ns_per_call: number; sink: number } {
  const runs: number[] = [];
  let sink = 0;
  for (let r = 0; r < 5; r++) {
    const t0 = process.hrtime.bigint();
    sink += fn();
    runs.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  const ms = median(runs);
  return { label, ms: Math.round(ms), ns_per_call: Math.round((ms * 1e6) / benchN), sink };
}
const n = sample.length;
const results = [
  time("TypeScript checkFrame", () => {
    let a = 0;
    for (let i = 0; i < benchN; i++) {
      const f = sample[i % n] as Frame;
      if (checkFrame(f.target, f.data, f.ts, f.now).ok) a++;
    }
    return a;
  }),
  time("WASM decide (reason code only)", () => {
    let a = 0;
    for (let i = 0; i < benchN; i++) {
      const f = sample[i % n] as Frame;
      if ((f.w ? f.w.decide(f.target, f.data, f.now) : wasm.decide_safe(f.target, f.data)) === 0) a++;
    }
    return a;
  }),
  time("WASM decide + plain sentence on refusal", () => {
    let a = 0;
    for (let i = 0; i < benchN; i++) {
      const f = sample[i % n] as Frame;
      const c = f.w ? f.w.decide(f.target, f.data, f.now) : wasm.decide_safe(f.target, f.data);
      if (c === 0) a++;
      else if ((f.w ? f.w.plain(f.target, f.data, f.now) : wasm.plain_safe(f.target, f.data)).length === 0) a--;
    }
    return a;
  }),
];
console.log(`timing: ${benchN} calls per run, median of 5 runs, over ${n} sampled frames (every 8th of the recorded set)`);
for (const r of results) console.log(`  ${r.label}: ${r.ms} ms total, ${r.ns_per_call} ns per call`);
const outPath = arg("--json");
if (outPath) writeFileSync(outPath, JSON.stringify({ compared, mismatches, first, bench_calls: benchN, sample_frames: n, results }, null, 1) + "\n");
process.exitCode = mismatches === 0 && compared > 0 ? 0 : 1;
