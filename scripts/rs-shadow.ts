/**
 * Rust rewrite, phase 1: the shadow check. TypeScript decides every frame; the WASM build of the Rust ceiling is asked the same question and
 * every difference fails the run. Test tooling only: nothing is sent to anything but the simulated car.
 *
 *   node --expose-gc scripts/rs-shadow.ts --wasm DIR [--frames FILE ...] [--specs N] [--sim] [--soak CLEAN TROUBLE] [--seed N]
 *
 * DIR is the output of `wasm-bindgen --target nodejs`. FILE is a recorded frame file (scripts/rs-record.ts). --specs compares N random
 * changeSpec, restoreSpec and clearSpec calls and frame classes. --sim runs every simulator scenario the golden-wire check runs. --soak runs
 * the assisted job CLEAN times without and TROUBLE times with injected trouble. A part that compared nothing fails.
 */
import { createRequire } from "node:module";
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { changeSpec, checkFrame, clearSpec, restoreSpec } from "../packages/core/src/pro/ceiling.ts";
import type { CeilingReason, Grant, GrantSpec, Security } from "../packages/core/src/pro/ceiling.ts";
import { startCeilingShadow, type ShadowCheck } from "../packages/core/src/pro/ceiling-shadow.ts";
import { frameClass, record } from "./safety-golden.ts";

/** Reason names in code order: the same numbering as the Rust `Reason` (1 = empty). Code 0 is accepted. */
const REASONS: CeilingReason[] = ["empty", "bad-target", "service-not-listed", "flash", "routine", "reset", "comms-control", "memory", "io-control", "clear", "clear-group", "emissions-hidden", "clear-twice", "session-type", "programming-session", "security-key", "security-sub", "security-not-granted", "no-grant", "wrong-module", "expired", "identifier-not-listed", "length", "outside-range", "malformed"];
const SEC: Record<Security, number> = { none: 0, seed: 1, "sim-key": 2 };

interface Armed {
  add_block(did: number, len: number, mask: Uint8Array, saved: Uint8Array): void;
  set_clear_targets(t: Float64Array): void;
  decide(target: number, data: Uint8Array, now: number): number;
  plain(target: number, data: Uint8Array, now: number): string;
  restored(expiresAt: number): Armed;
  describe(): string;
  free(): void;
}
interface Wasm {
  decide_safe(target: number, data: Uint8Array): number;
  plain_safe(target: number, data: Uint8Array): string;
  frame_class_name(data: Uint8Array): string;
  ArmedGrant: {
    new (target: number, security: number, expiresAt: number): Armed;
    from_change(target: number, security: number, expiresAt: number, layout: Float64Array, saved: Uint8Array, intended: Uint8Array): Armed;
    from_clear(targets: Float64Array, blocked: Float64Array, expiresAt: number): Armed;
  };
}

const values = (name: string): string[] => {
  const at = process.argv.indexOf(name);
  const out: string[] = [];
  if (at >= 0) for (let i = at + 1; i < process.argv.length && !process.argv[i]!.startsWith("--"); i++) out.push(process.argv[i]!);
  return out;
};
const wasmDir = values("--wasm")[0];
if (!wasmDir) throw new Error("rs-shadow: --wasm DIR is needed");
const wasm = createRequire(import.meta.url)(resolve(wasmDir, "opendiag_ceiling_wasm.js")) as Wasm;

function armed(grant: Grant): Armed {
  const w = new wasm.ArmedGrant(grant.target, SEC[grant.security], grant.expiresAt);
  for (const [did, e] of grant.dids) w.add_block(did, e.len, e.mask, e.saved);
  if (grant.clear) w.set_clear_targets(Float64Array.from(grant.clear.targets));
  return w;
}

/** The Rust ceiling in the shape the shadow switch wants. The grant is built afresh for every frame, so a changed grant is never stale. */
const rust: ShadowCheck = (target, data, grant, now) => {
  const w = grant ? armed(grant) : undefined;
  try {
    const code = w ? w.decide(target, data, now) : wasm.decide_safe(target, data);
    if (code === 0) return { ok: true };
    return { ok: false, reason: REASONS[code - 1] as CeilingReason, plain: w ? w.plain(target, data, now) : wasm.plain_safe(target, data) };
  } finally {
    w?.free();
  }
};

let failures = 0;
let parts = 0;
const fail = (line: string): void => {
  if (++failures <= 10) console.log("  DIFFERENCE " + line);
};

async function shadowed(label: string, run: () => Promise<void> | void): Promise<void> {
  parts++;
  let shown = 0;
  const stop = startCeilingShadow(rust, (l) => void (shown++ < 10 && console.log("  " + l)));
  let report;
  try {
    await run();
  } finally {
    report = stop();
  }
  console.log(`${label}: ${report.compared} frames compared, ${report.different} differences`);
  failures += report.different + (report.compared === 0 ? 1 : 0);
}

// ---------- recorded frames, through the production checkFrame with the shadow on ----------

const num = (x: unknown): number => (typeof x === "number" ? x : x === "Infinity" ? Infinity : x === "-Infinity" ? -Infinity : x === "-0" ? -0 : Number.NaN);
const unhex = (h: string): Uint8Array => Uint8Array.from(Buffer.from(h, "hex"));

for (const file of values("--frames")) {
  await shadowed(`recorded frames ${file}`, async () => {
    const grants = new Map<number, Grant>();
    for await (const line of createInterface({ input: createReadStream(resolve(file)), crlfDelay: Infinity })) {
      if (!line) continue;
      const l = JSON.parse(line) as Record<string, unknown>;
      if (typeof l.G === "number") {
        const dids = l.dids as { did: number; len: number; mask: string; saved: string }[];
        const clear = l.clear as number[] | null;
        grants.set(l.G, { target: l.target as number, security: l.sec as Security, expiresAt: num(l.exp), dids: new Map(dids.map((d) => [d.did, { len: d.len, mask: unhex(d.mask), saved: unhex(d.saved) }])), ...(clear ? { clear: { targets: new Set(clear) } } : {}) });
        continue;
      }
      if (typeof l.P === "number") continue;
      const data = unhex(l.d as string);
      const v = checkFrame(num(l.t), data, grants.get(l.g as number), l.n === undefined ? 0 : num(l.n));
      // The file holds what the TypeScript said when it was recorded: a different answer now means the file is stale.
      if (v.ok !== (l.o === 1) || (!v.ok && v.reason !== l.r)) fail(`stale recording: ${line}`);
      if (wasm.frame_class_name(data) !== frameClass(data)) fail(`frame class of ${String(l.d)}: rust ${wasm.frame_class_name(data)}, typescript ${frameClass(data)}`);
    }
  });
}

// ---------- the grant builders and frame classes, random inputs ----------

const specCount = Number(values("--specs")[0] ?? 0);
if (specCount > 0) {
  parts++;
  let state = (Number(values("--seed")[0] ?? 1) >>> 0) || 1;
  const rnd = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (a: number, b: number): number => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T;
  const bytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => (rnd() < 0.4 ? pick([0, 1, 0x80, 0xff]) : int(0, 255)));
  const hex = (b: Uint8Array): string => Buffer.from(b).toString("hex");
  const bits = (x: number): string => {
    const b = Buffer.alloc(8);
    b.writeDoubleBE(x);
    // Every not-a-number is the same one to both sides.
    return Number.isNaN(x) ? "nan" : b.toString("hex");
  };
  const text = (s: GrantSpec, expiresAt: number): string =>
    JSON.stringify({ target: s.target, security: SEC[s.security], expires: bits(expiresAt), clear: s.clear ? [...s.clear.targets] : null, dids: [...s.dids].map(([d, e]) => [d, e.len, hex(e.mask), hex(e.saved)]) });
  const described = (w: Armed): string => {
    const o = JSON.parse(w.describe()) as { expires: string };
    o.expires = bits(Buffer.from(o.expires, "hex").readDoubleBE());
    return JSON.stringify(o);
  };
  const attempt = <T>(f: () => T): T | undefined => {
    try {
      return f();
    } catch {
      return undefined;
    }
  };
  const same = (what: string, ts: GrantSpec | undefined, w: Armed | undefined, exp: number): void => {
    if (!ts !== !w) return fail(`${what}: typescript ${ts ? "built it" : "refused"}, rust ${w ? "built it" : "refused"}`);
    if (ts && w && text(ts, exp) !== described(w)) fail(`${what}: typescript ${text(ts, exp)} rust ${described(w)}`);
  };
  let built = 0;
  let refused = 0;
  let classes = 0;
  for (let i = 0; i < specCount; i++) {
    const target = int(0, 0xffff);
    const sec = pick(["none", "seed", "sim-key"] as const);
    const exp = pick([1000, 0, -0, Number.NaN, Number.POSITIVE_INFINITY, rnd() * 5000]);
    const saved = new Map<number, Uint8Array>();
    const intended = new Map<number, Uint8Array>();
    for (let k = int(0, 4); k > 0; k--) {
      const did = rnd() < 0.5 ? pick([0x1234, 0xf190, 0, 0xffff]) : int(0, 0xffff);
      const s = bytes(int(0, 8));
      saved.set(did, s);
      if (rnd() < 0.7) intended.set(did, bytes(Math.max(0, s.length + (rnd() < 0.9 ? 0 : pick([-1, 1])))));
    }
    if (rnd() < 0.2) intended.set(int(0, 0xffff), bytes(2));
    const layout = Float64Array.from([...saved].flatMap(([d, s]) => [d, s.length, intended.get(d)?.length ?? -1]));
    const join = (xs: (Uint8Array | undefined)[]): Uint8Array => Uint8Array.from(xs.flatMap((x) => (x ? [...x] : [])));
    const ts = attempt(() => changeSpec(target, saved, intended, sec));
    const w = attempt(() => wasm.ArmedGrant.from_change(target, SEC[sec], exp, layout, join([...saved.values()]), join([...saved.keys()].map((d) => intended.get(d)))));
    same("changeSpec", ts, w, exp);
    if (ts && w) {
      built++;
      const later = w.restored(exp);
      same("restoreSpec", restoreSpec(ts), later, exp);
      later.free();
    } else refused++;
    w?.free();

    const targets = Array.from({ length: int(0, 5) }, () => (rnd() < 0.8 ? pick([0x12, 0x40, 0, -0, 0xffff, int(0, 0xffff)]) : pick([-1, 1.5, 0x10000, Number.NaN, Number.POSITIVE_INFINITY])));
    const blocked = rnd() < 0.3 ? [pick([0x12, 0x40, 0, 0xffff])] : [];
    const cts = attempt(() => clearSpec(targets, (a) => (blocked.includes(a) ? "protected" : undefined)));
    const cw = attempt(() => wasm.ArmedGrant.from_clear(Float64Array.from(targets), Float64Array.from(blocked), exp));
    same(`clearSpec ${JSON.stringify(targets)}`, cts, cw, exp);
    if (cts && cw) {
      built++;
      const later = cw.restored(exp);
      same("restoreSpec of a clear", restoreSpec(cts), later, exp);
      later.free();
    } else refused++;
    cw?.free();

    const frame = bytes(int(0, 4));
    if (frame.length > 0 && rnd() < 0.6) frame[0] = pick([0x10, 0x11, 0x19, 0x27, 0x28, 0x31, 0x3e, 0x83, 0x85, 0x87, 0x22, 0x2e]);
    classes++;
    if (wasm.frame_class_name(frame) !== frameClass(frame)) fail(`frame class of ${hex(frame)}: rust ${wasm.frame_class_name(frame)}, typescript ${frameClass(frame)}`);
  }
  console.log(`grant builders: ${built} built and ${refused} refused by both, ${classes} frame classes, ${failures} differences so far`);
  if (built === 0 || refused === 0) failures++;
}

// ---------- the simulator ----------

if (process.argv.includes("--sim")) await shadowed("simulator scenarios", async () => void (await record()));

const soak = values("--soak").map(Number);
if (soak.length === 2) {
  const { assistedClean, assistedSoak } = await import("../packages/sim/src/assist-soak.ts");
  for (const [label, run] of [[`assisted job, ${soak[0]} clean runs`, () => assistedClean(soak[0])], [`assisted job, ${soak[1]} runs with trouble`, () => assistedSoak(soak[1])]] as const) {
    await shadowed(label, async () => {
      const r = await run();
      for (const p of r.problems.slice(0, 5)) fail(`soak problem: ${p}`);
    });
  }
}

// A run that was asked for nothing (a mistyped option) compared nothing: it fails.
if (parts === 0) fail("no part ran: give --frames, --specs, --sim or --soak");
console.log(failures === 0 ? "shadow check: PASS" : `shadow check: FAIL, ${failures} problem(s)`);
process.exitCode = failures === 0 ? 0 : 1;
