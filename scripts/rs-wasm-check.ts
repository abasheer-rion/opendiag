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
    set_clear_targets(t: Float64Array): void;
    decide(target: number, data: Uint8Array, now: number): number;
    free(): void;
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
      if (clear) w.set_clear_targets(Float64Array.from(clear));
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

// ---------- boundary: numbers the host passes in must be exact ----------
// The wasm-bindgen integer types wrap (0x10012 becomes 0x12, 258 becomes 2, 4.9 becomes 4). The TypeScript ceiling never lets such a grant
// match anything, so the wrapper must not either: it throws and builds no grant. Each case below is a grant the TypeScript refuses every frame of.
{
  const bad: [string, () => void][] = [
    ["target 0x10012", () => new wasm.ArmedGrant(0x10012, 0, 1000)],
    ["target -1", () => new wasm.ArmedGrant(-1, 0, 1000)],
    ["target 18.5", () => new wasm.ArmedGrant(18.5, 0, 1000)],
    ["target NaN", () => new wasm.ArmedGrant(Number.NaN, 0, 1000)],
    ["security 258 (would wrap to the simulator key)", () => new wasm.ArmedGrant(0x12, 258, 1000)],
    ["security 3", () => new wasm.ArmedGrant(0x12, 3, 1000)],
    ["security 1.5", () => new wasm.ArmedGrant(0x12, 1.5, 1000)],
    ["block id 0x11234", () => new wasm.ArmedGrant(0x12, 0, 1000).add_block(0x11234, 4, unhex("00000000"), unhex("01020304"))],
    ["block id -1", () => new wasm.ArmedGrant(0x12, 0, 1000).add_block(-1, 4, unhex("00000000"), unhex("01020304"))],
    ["block length 2^32+4", () => new wasm.ArmedGrant(0x12, 0, 1000).add_block(0x1234, 4294967300, unhex("00000000"), unhex("01020304"))],
    ["block length 4.9", () => new wasm.ArmedGrant(0x12, 0, 1000).add_block(0x1234, 4.9, unhex("00000000"), unhex("01020304"))],
    ["block length -4", () => new wasm.ArmedGrant(0x12, 0, 1000).add_block(0x1234, -4, unhex("00000000"), unhex("01020304"))],
    ["clear target 0x10012", () => new wasm.ArmedGrant(0x12, 0, 1000).set_clear_targets(Float64Array.of(0x10012))],
    ["clear target 18.5", () => new wasm.ArmedGrant(0x12, 0, 1000).set_clear_targets(Float64Array.of(18.5))],
  ];
  let escaped = 0;
  for (const [what, fn] of bad) {
    let threw = false;
    try {
      fn();
    } catch {
      threw = true;
    }
    if (!threw) {
      escaped++;
      console.log(`  BOUNDARY: ${what} was accepted by the wrapper`);
    }
  }
  // A later block with the same identifier replaces the earlier one, as a TypeScript Map does.
  const w2 = new wasm.ArmedGrant(0x12, 0, 1000);
  w2.add_block(0x1234, 4, unhex("ffffffff"), unhex("01020304"));
  w2.add_block(0x1234, 4, unhex("00000000"), unhex("01020304"));
  const ts2: Grant = { target: 0x12, security: "none", expiresAt: 1000, dids: new Map([[0x1234, { len: 4, mask: unhex("00000000"), saved: unhex("01020304") }]]) };
  const frame = unhex("2e123401020305");
  if (w2.decide(0x12, frame, 10) !== (checkFrame(0x12, frame, ts2, 10).ok ? 0 : REASONS.indexOf("outside-range") + 1)) {
    escaped++;
    console.log("  BOUNDARY: duplicate block identifier does not behave like a Map");
  }
  console.log(`wasm boundary: ${bad.length} hostile numbers + 1 duplicate block, ${escaped} not handled`);
  if (escaped > 0) mismatches += escaped;
}

// ---------- exhaustive clear groups: all 16,777,216, TypeScript against WASM ----------
{
  const tsGrant: Grant = { target: 0x12, security: "none", expiresAt: 1000, dids: new Map(), clear: { targets: new Set([0x12, 0x40]) } };
  const w = new wasm.ArmedGrant(0x12, 0, 1000);
  w.set_clear_targets(Float64Array.of(0x12, 0x40));
  const f = Uint8Array.of(0x14, 0, 0, 0);
  let bad = 0;
  let accepted = 0;
  for (let g = 0; g <= 0xffffff; g++) {
    f[1] = g >> 16;
    f[2] = (g >> 8) & 0xff;
    f[3] = g & 0xff;
    const v = checkFrame(0x12, f, tsGrant, 10);
    const code = w.decide(0x12, f, 10);
    if (v.ok) accepted++;
    if ((code === 0) !== v.ok || (!v.ok && REASONS[code - 1] !== v.reason)) bad++;
  }
  w.free();
  console.log(`exhaustive clear groups: 16777216 compared, ${accepted} accepted, ${bad} differences`);
  mismatches += bad + (accepted === 1 ? 0 : 1);
}

// ---------- live fuzz: random grants and frames, TypeScript against WASM, no recorded file ----------
// The recorded corpora use nine fixed grants. This builds new grants on every run (any target, any list of blocks with lengths that may disagree,
// any clock, clear lists, every security level) from a seed, so Rust accepting what TypeScript refuses has a way to show itself that the fixed grants hide.
{
  const fuzzN = Number(arg("--fuzz") ?? 0);
  const seed = Number(arg("--seed") ?? 1);
  if (fuzzN > 0) {
    let st = seed >>> 0 || 1;
    const rnd = (): number => {
      st = (st + 0x6d2b79f5) >>> 0;
      let t = st;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const int = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
    const pick = <T,>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
    const bytesOf = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => (rnd() < 0.4 ? pick([0, 1, 0x80, 0xff, 0x7f]) : int(0, 255)));
    const CLOCKS = (exp: number): number[] => [10, exp - 1, exp, exp + 1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e15, -0, 0, exp - 1e-9, exp + 1e-9];
    let bad = 0;
    let n = 0;
    let accepted = 0;
    const shown: string[] = [];
    for (let i = 0; i < fuzzN / 20; i++) {
      const target = rnd() < 0.7 ? pick([0x12, 0x13, 0x40, 0, 0xffff]) : int(0, 0xffff);
      const sec = pick(["none", "seed", "sim-key"] as const);
      const exp = pick([1000, 1000, 1000, Number.POSITIVE_INFINITY, Number.NaN, 0, -0, 1e15, rnd() * 2000]);
      const dids = new Map<number, { len: number; mask: Uint8Array; saved: Uint8Array }>();
      for (let k = int(0, 4); k > 0; k--) {
        const did = rnd() < 0.6 ? pick([0x1234, 0x0100, 0x00ff, 0xf190, 0x0000, 0xffff]) : int(0, 0xffff);
        const len = int(0, 8);
        const skew = (): number => (rnd() < 0.85 ? 0 : pick([-1, 1, 2]));
        dids.set(did, { len: Math.max(0, len + (rnd() < 0.9 ? 0 : pick([-1, 1]))), mask: bytesOf(Math.max(0, len + skew())), saved: bytesOf(Math.max(0, len + skew())) });
      }
      const clear = rnd() < 0.3 ? new Set<number>(Array.from({ length: int(0, 3) }, () => (rnd() < 0.6 ? target : pick([0x12, 0x13, 0x40, 0, 0xffff, int(0, 0xffff)])))) : undefined;
      const ts: Grant = { target, security: sec, expiresAt: exp, dids, ...(clear ? { clear: { targets: clear } } : {}) };
      const w = new wasm.ArmedGrant(target, SEC[sec], exp);
      for (const [did, e] of dids) w.add_block(did, e.len, e.mask, e.saved);
      if (clear) w.set_clear_targets(Float64Array.from(clear));
      for (let k = 0; k < 20; k++) {
        const now = pick(CLOCKS(exp));
        const t = rnd() < 0.75 ? target : pick([0x12, 0x13, 0x40, 0, 0xffff, 0x10000, -1, 1.5, Number.NaN, -0, int(0, 0xffff)]);
        const kind = int(0, 9);
        let data: Uint8Array;
        if (kind <= 3 && dids.size > 0) {
          const [did, e] = pick([...dids]) as [number, { len: number; mask: Uint8Array; saved: Uint8Array }];
          const val = Uint8Array.from(e.saved);
          for (let f = int(0, 2); f > 0 && val.length > 0; f--) { const at = int(0, val.length - 1); val[at] = (val[at] as number) ^ (1 << int(0, 7)); }
          const adj = rnd() < 0.8 ? 0 : pick([-1, 1, 2]);
          const body = adj >= 0 ? Uint8Array.from([...val, ...bytesOf(adj)]) : val.subarray(0, Math.max(0, val.length + adj));
          data = Uint8Array.from([0x2e, (rnd() < 0.9 ? did : int(0, 0xffff)) >> 8, (rnd() < 0.9 ? did : int(0, 0xffff)) & 0xff, ...body]);
          if (rnd() < 0.9) data = Uint8Array.from([0x2e, did >> 8, did & 0xff, ...body]);
        } else if (kind === 4) data = Uint8Array.from([0x14, ...(rnd() < 0.8 ? pick([[0xff, 0xff, 0xff], [0xff, 0xff, 0x33], [0, 0, 0]]) : [...bytesOf(int(0, 4))])]);
        else if (kind === 5) data = Uint8Array.from([0x27, pick([1, 2, 3, 0x81, 0]), ...bytesOf(int(0, 3))]);
        else if (kind === 6) data = Uint8Array.from([0x10, pick([1, 2, 3, 0x81, 0, 0x40]), ...(rnd() < 0.9 ? [] : [0])]);
        else data = Uint8Array.from([pick([0x3e, 0x22, 0x2e, 0x14, 0x27, 0x10, int(0, 255)]), ...bytesOf(int(0, 12))]);
        const v = checkFrame(t, data, ts, now);
        const code = w.decide(t, data, now);
        const wasmReason = code === 0 ? undefined : REASONS[code - 1];
        n++;
        if (v.ok) accepted++;
        let diff = (code === 0) !== v.ok || (!v.ok && wasmReason !== v.reason);
        if (!diff && !v.ok) diff = w.plain(t, data, now) !== v.plain;
        if (diff) {
          bad++;
          if (shown.length < 10) shown.push(`target=${String(t)} data=${Buffer.from(data).toString("hex")} now=${String(now)} grant.target=${target} sec=${sec} exp=${String(exp)} ts=${v.ok ? "ok" : v.reason} wasm=${wasmReason ?? "ok"}`);
        }
      }
      w.free();
    }
    console.log(`live fuzz (seed ${seed}): ${n} random frames on ${fuzzN / 20} random grants, ${accepted} accepted by TypeScript, ${bad} differences`);
    for (const x of shown) console.log("  DIFFERENCE " + x);
    mismatches += bad;
  }
}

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
