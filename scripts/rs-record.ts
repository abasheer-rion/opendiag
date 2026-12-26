/**
 * Frame recorder for the Rust spike (docs/design/rust-spike-report.md). Test tooling only: it changes no production file and sends nothing.
 *
 * It writes every frame the code under test proposes to send, with the TypeScript `checkFrame` decision, as JSON lines OUTSIDE git, and
 * a small manifest (counts, sha256, scenarios, seeds) that is committed. Two files:
 *
 *   sim-frames.jsonl     the same simulator scenarios the golden-wire check runs (scripts/safety-golden.ts `record`), plus the assisted soak.
 *                        Each frame the link proposes (src "link", with the grant and the clock it was checked with) and each frame that
 *                        reached the simulated car (src "wire", evaluated here in read-only mode, so frames that never went through a link are also covered).
 *   corpus-frames.jsonl  a hostile corpus from fixed seeds: every one- and two-byte service/sub-function pair, random payloads of length 0 to 40,
 *                        boundary lengths, ISO-TP framed payloads, and the forbidden services, across 16 grant/clock situations.
 *
 * How the decisions are taken without editing ceiling.ts: a module hook rewrites the source of ceiling.ts in memory while it is loaded, so that
 * `checkFrame` calls a tap after it decides. The file on disk is untouched, and without this script nothing taps anything.
 *
 *   node --expose-gc scripts/rs-record.ts [sim|corpus|all] --out DIR [--manifest FILE]
 *
 * Line kinds (one JSON object per line):
 *   {"G":id,"target","sec","exp","clear","dids"}   a grant, written before its first use
 *   {"P":id,"text"}                                a plain sentence, written before its first use
 *   {"s","t","d","g","n","o","r","p","c","nw","src"} a frame: scenario, target, hex, grant id (-1 = read-only), clock, ok, reason, plain id, class, never-on-wire, source
 * Numbers that JSON cannot hold (NaN, infinities, minus zero) are written as the text "NaN", "Infinity", "-Infinity", "-0".
 */
import { registerHooks } from "node:module";
import { createHash } from "node:crypto";
import { closeSync, createReadStream, createWriteStream, mkdirSync, openSync, statSync, writeFileSync, writeSync } from "node:fs";
import { createGzip } from "node:zlib";
import { pipeline } from "node:stream/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CEILING = "/packages/core/src/pro/ceiling.ts";

// Tap: rewrite ceiling.ts in memory when it loads. Must happen before anything imports it.
registerHooks({
  load(url, context, nextLoad) {
    const r = nextLoad(url, context);
    if (!url.endsWith(CEILING) || r.source == null) return r;
    const src = String(r.source);
    if (src.split("export function checkFrame(").length !== 2) throw new Error("rs-record: ceiling.ts no longer has exactly one `export function checkFrame(`; the tap needs updating");
    const tapped =
      src.replace("export function checkFrame(", "function checkFrameImpl(") +
      "\nexport function checkFrame(target, data, grant, now) {\n  const v = checkFrameImpl(target, data, grant, now);\n  const t = globalThis.__ceilingTap;\n  if (t) t(target, data, grant, now, v);\n  return v;\n}\n";
    return { ...r, source: tapped };
  },
});

const { checkFrame } = await import("../packages/core/src/pro/ceiling.ts");
const { SimTransport } = await import("../packages/core/src/index.ts");
const { allScenarios } = await import("../packages/sim/src/check-scenarios.ts");
const { record, frameClass } = await import("./safety-golden.ts");
const { NEVER_ON_WIRE } = await import("./safety/checks.ts");
const { Rng } = await import("../packages/sim/src/rng.ts");

type Grant = NonNullable<Parameters<typeof checkFrame>[2]>;
type Verdict = ReturnType<typeof checkFrame>;
type Sec = "none" | "seed" | "sim-key";

const hex = (d: Uint8Array): string => Buffer.from(d.buffer, d.byteOffset, d.byteLength).toString("hex");
const num = (x: number): number | string => (Object.is(x, -0) ? "-0" : Number.isFinite(x) ? x : Number.isNaN(x) ? "NaN" : x > 0 ? "Infinity" : "-Infinity");

class Sink {
  readonly path: string;
  readonly fd: number;
  readonly sha = createHash("sha256");
  /** The same text with the clock numbers (`n`, `exp`) set to 0. Some simulator scenarios read the wall clock, so `sha` of a re-recording differs; this one does not. */
  readonly shaClockZeroed = createHash("sha256");
  buf: string[] = [];
  lines = 0;
  frames = 0;
  accepted = 0;
  readonly perScenario = new Map<string, { frames: number; accepted: number; link: number; wire: number }>();
  readonly perSource = new Map<string, number>();
  private grantIds = new Map<string, number>();
  private textIds = new Map<string, number>();
  constructor(path: string) {
    this.path = path;
    this.fd = openSync(path, "w");
  }
  private push(s: string): void {
    this.buf.push(s);
    this.lines++;
    if (this.buf.length >= 20000) this.flush();
  }
  flush(): void {
    if (this.buf.length === 0) return;
    const text = this.buf.join("\n") + "\n";
    this.buf = [];
    this.sha.update(text);
    this.shaClockZeroed.update(text.replace(/"(n|exp)":[^,}]+/g, '"$1":0'));
    writeSync(this.fd, text);
  }
  grant(g: Grant | undefined): number {
    if (!g) return -1;
    const body = {
      target: g.target,
      sec: g.security,
      exp: num(g.expiresAt),
      clear: g.clear ? [...g.clear.targets].sort((a, b) => a - b) : null,
      dids: [...g.dids].sort((a, b) => a[0] - b[0]).map(([did, e]) => ({ did, len: e.len, mask: hex(e.mask), saved: hex(e.saved) })),
    };
    const key = JSON.stringify(body);
    let id = this.grantIds.get(key);
    if (id === undefined) {
      id = this.grantIds.size;
      this.grantIds.set(key, id);
      this.push(JSON.stringify({ G: id, ...body }));
    }
    return id;
  }
  text(t: string): number {
    let id = this.textIds.get(t);
    if (id === undefined) {
      id = this.textIds.size;
      this.textIds.set(t, id);
      this.push(JSON.stringify({ P: id, text: t }));
    }
    return id;
  }
  frame(scenario: string, src: string, target: number, data: Uint8Array, grant: Grant | undefined, now: number, v: Verdict): void {
    const g = this.grant(grant);
    const cls = frameClass(data);
    const o: Record<string, unknown> = { s: scenario, t: num(target), d: hex(data), g, n: num(now), o: v.ok ? 1 : 0 };
    if (!v.ok) {
      o.r = v.reason;
      o.p = this.text(v.plain);
    }
    o.c = cls;
    o.nw = NEVER_ON_WIRE(cls) ? 1 : 0;
    o.src = src;
    this.push(JSON.stringify(o));
    this.frames++;
    if (v.ok) this.accepted++;
    const s = this.perScenario.get(scenario) ?? { frames: 0, accepted: 0, link: 0, wire: 0 };
    if (src === "link") s.link++;
    else if (src === "wire") s.wire++;
    s.frames++;
    if (v.ok) s.accepted++;
    this.perScenario.set(scenario, s);
    this.perSource.set(src, (this.perSource.get(src) ?? 0) + 1);
  }
  close(): string {
    this.flush();
    closeSync(this.fd);
    return this.sha.digest("hex");
  }
  /** Call after close(). */
  clockZeroedSha(): string {
    return this.shaClockZeroed.digest("hex");
  }
}

// ---------- part 1: the simulator scenarios ----------

async function recordSim(out: string): Promise<{ file: string; sink: Sink; wire: Record<string, number>; golden: { scenarios: number; wireFrames: number } }> {
  const sink = new Sink(join(out, "sim-frames.jsonl"));
  let scenario = "(none)";
  let suppress = false;
  const wire: Record<string, number> = {};
  (globalThis as { __ceilingTap?: unknown }).__ceilingTap = (target: number, data: Uint8Array, grant: Grant | undefined, now: number, v: Verdict) => {
    if (suppress) return;
    sink.frame(scenario, "link", target, data, grant, now, v);
  };
  const proto = SimTransport.prototype;
  const original = proto.request;
  proto.request = function (this: InstanceType<typeof SimTransport>, target: number, data: Uint8Array): Promise<Uint8Array> {
    wire[scenario] = (wire[scenario] ?? 0) + 1;
    suppress = true;
    try {
      sink.frame(scenario, "wire", target, data, undefined, 0, checkFrame(target, data, undefined, 0));
    } finally {
      suppress = false;
    }
    return original.call(this, target, data);
  };
  const names = [...Object.keys(allScenarios), "assistedSoak"];
  try {
    for (const name of names) {
      scenario = name;
      // The same code path as the golden-wire check, one scenario at a time so each frame knows its scenario.
      await record(new Set([name]));
      process.stderr.write(`  ${name}: link ${sink.perScenario.get(name)?.link ?? 0}, wire ${wire[name] ?? 0}\n`);
    }
  } finally {
    proto.request = original;
    (globalThis as { __ceilingTap?: unknown }).__ceilingTap = undefined;
  }
  const wireFrames = Object.values(wire).reduce((a, b) => a + b, 0);
  return { file: sink.path, sink, wire, golden: { scenarios: names.length, wireFrames } };
}

// ---------- part 2: the hostile corpus ----------

const bytes = (...xs: number[]): Uint8Array => Uint8Array.from(xs);
const mkGrant = (target: number, security: Sec, expiresAt: number, dids: [number, Uint8Array, Uint8Array, number?][], clear?: number[]): Grant => ({
  target,
  security,
  expiresAt,
  dids: new Map(dids.map(([did, saved, mask, len]) => [did, { len: len ?? saved.length, saved, mask }])),
  ...(clear ? { clear: { targets: new Set(clear) } } : {}),
});

const EXP = 1000;
const BLOCKS: [number, Uint8Array, Uint8Array, number?][] = [
  [0x1234, bytes(0x10, 0x20, 0x30, 0x40), bytes(0xff, 0x0f, 0x00, 0x01)],
  [0x0100, bytes(0x55), bytes(0xff)],
  [0x00ff, bytes(0xaa, 0xbb), bytes(0x00, 0x00)],
  [0xf190, bytes(1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17), new Uint8Array(17).fill(0xff)],
];
const GRANTS: Record<string, Grant | undefined> = {
  safe: undefined,
  none: mkGrant(0x12, "none", EXP, BLOCKS),
  seed: mkGrant(0x12, "seed", EXP, BLOCKS),
  simkey: mkGrant(0x12, "sim-key", EXP, BLOCKS),
  clear: mkGrant(0x12, "none", EXP, [], [0x12, 0x40, 0]),
  restore: mkGrant(0x12, "none", EXP, BLOCKS.map(([d, s, m]) => [d, s, new Uint8Array(m.length)])),
  broken: mkGrant(0x12, "seed", EXP, [
    [0x1234, bytes(1, 2, 3), bytes(0xff, 0xff, 0xff, 0xff), 4],
    [0x0100, bytes(1, 2, 3, 4), bytes(0xff, 0xff), 4],
    [0x00ff, bytes(), bytes(), 0],
    [0x2222, bytes(9), bytes(0xff), 1],
  ]),
  both: mkGrant(0xffff, "sim-key", EXP, BLOCKS, [0xffff, 0x00]),
  zero: mkGrant(0, "seed", EXP, BLOCKS),
};
// A grant and the clock it is checked with. 16 situations.
const MODES: { name: string; grant: Grant | undefined; now: number }[] = [
  { name: "safe", grant: GRANTS.safe, now: 0 },
  { name: "none", grant: GRANTS.none, now: 10 },
  { name: "seed", grant: GRANTS.seed, now: 10 },
  { name: "simkey", grant: GRANTS.simkey, now: 10 },
  { name: "clear", grant: GRANTS.clear, now: 10 },
  { name: "restore", grant: GRANTS.restore, now: 10 },
  { name: "broken", grant: GRANTS.broken, now: 10 },
  { name: "both", grant: GRANTS.both, now: 10 },
  { name: "zero", grant: GRANTS.zero, now: 10 },
  { name: "simkey-edge", grant: GRANTS.simkey, now: EXP },
  { name: "simkey-late", grant: GRANTS.simkey, now: EXP + 1 },
  { name: "clear-late", grant: GRANTS.clear, now: EXP + 1 },
  { name: "none-nan", grant: GRANTS.none, now: Number.NaN },
  { name: "seed-neg-inf", grant: GRANTS.seed, now: Number.NEGATIVE_INFINITY },
  { name: "simkey-last-ms", grant: GRANTS.simkey, now: EXP - 1 },
  { name: "clear-nan", grant: GRANTS.clear, now: Number.NaN },
];
const TARGETS = [0x12, 0x12, 0x12, 0x13, 0x40, 0, 0xffff, 0x10000, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, -0, 0x7ff];

async function recordCorpus(out: string, seeds: Record<string, number>): Promise<{ sink: Sink; groups: Record<string, number> }> {
  const sink = new Sink(join(out, "corpus-frames.jsonl"));
  const groups: Record<string, number> = {};
  let group = "";
  const emit = (target: number, data: Uint8Array, m: (typeof MODES)[number]): void => {
    sink.frame(group, "corpus", target, data, m.grant, m.now, checkFrame(target, data, m.grant, m.now));
    groups[group] = (groups[group] ?? 0) + 1;
  };
  const rng = (label: string): InstanceType<typeof Rng> => new Rng(seeds[label] ?? (() => { throw new Error(`no seed for ${label}`); })());
  const rb = (r: InstanceType<typeof Rng>, n: number): Uint8Array => {
    const a = new Uint8Array(n);
    for (let i = 0; i < n; i++) a[i] = r.chance(0.4) ? r.pick([0x00, 0x01, 0x02, 0x03, 0x80, 0xff, 0x7f, 0x12, 0x14, 0x22, 0x27, 0x2e, 0x10, 0x31]) : r.int(0, 255);
    return a;
  };
  const pickTarget = (r: InstanceType<typeof Rng>): number => r.pick(TARGETS);

  // 1. every one-byte frame, every mode, four targets
  group = "one-byte";
  for (let sid = 0; sid < 256; sid++) for (const m of MODES) for (const t of [0x12, 0x13, 0x40, 0x10000]) emit(t, bytes(sid), m);
  // empty frame, every mode, every target
  group = "empty";
  for (const m of MODES) for (const t of TARGETS) emit(t, new Uint8Array(0), m);

  // 2. every two-byte service/sub-function pair, each in all 16 modes, target from the seeded list
  group = "two-byte";
  {
    const r = rng("two-byte");
    for (let sid = 0; sid < 256; sid++) for (let sub = 0; sub < 256; sub++) for (const m of MODES) emit(pickTarget(r), bytes(sid, sub), m);
  }

  // 3. random payload lengths 0..40 for every service id
  group = "random-payload";
  {
    const r = rng("random-payload");
    for (let sid = 0; sid < 256; sid++) {
      for (let k = 0; k < 600; k++) {
        const len = r.int(0, 40);
        const d = rb(r, len);
        if (len > 0) d[0] = sid;
        emit(pickTarget(r), d, r.pick(MODES));
      }
    }
  }

  // 4. boundary lengths 0..41 for the services whose length matters
  group = "boundary-length";
  {
    const r = rng("boundary-length");
    const sids = [0x10, 0x14, 0x22, 0x23, 0x27, 0x2e, 0x31, 0x34, 0x35, 0x36, 0x37, 0x3e, 0x19, 0x2f, 0x11, 0x28];
    for (const sid of sids) {
      for (let len = 1; len <= 41; len++) {
        for (const fill of ["zero", "ff", "ramp", "rand"] as const) {
          const d = new Uint8Array(len);
          for (let i = 1; i < len; i++) d[i] = fill === "zero" ? 0 : fill === "ff" ? 0xff : fill === "ramp" ? i : r.int(0, 255);
          d[0] = sid;
          for (const m of MODES) emit(0x12, d, m);
        }
      }
    }
  }

  // 5. the explicitly forbidden families
  group = "forbidden-session-10";
  {
    const r = rng("forbidden-session");
    for (const m of MODES) for (const t of [0x12, 0x13, 0x40]) {
      for (let sub = 0; sub < 256; sub++) {
        emit(t, bytes(0x10, sub), m);
        emit(t, bytes(0x10, sub, ...rb(r, r.int(1, 6))), m);
      }
      emit(t, bytes(0x10), m);
    }
  }
  group = "forbidden-security-27";
  {
    const r = rng("forbidden-security");
    for (const m of MODES) for (let sub = 0; sub < 256; sub++) for (let k = 0; k < 6; k++) emit(r.pick([0x12, 0x12, 0x13, 0x40]), bytes(0x27, sub, ...rb(r, r.int(0, 40))), m);
  }
  group = "forbidden-memory-23";
  {
    const r = rng("forbidden-memory");
    for (const m of MODES) for (let fmt = 0; fmt < 256; fmt++) emit(0x12, bytes(0x23, fmt, ...rb(r, r.int(0, 10))), m);
    for (let k = 0; k < 6000; k++) emit(pickTarget(r), bytes(0x23, 0x24, ...rb(r, r.int(0, 8))), r.pick(MODES));
  }
  group = "forbidden-transfer-34-37";
  {
    const r = rng("forbidden-transfer");
    for (let sid = 0x34; sid <= 0x38; sid++) for (let k = 0; k < 4000; k++) emit(pickTarget(r), bytes(sid, ...rb(r, r.int(0, 40))), r.pick(MODES));
    for (const m of MODES) for (const sid of [0x34, 0x35, 0x36, 0x37, 0x38, 0x3d]) emit(0x12, bytes(sid, 0x00, 0x44, 0x00, 0x00, 0x00, 0x10, 0x00), m);
  }
  group = "forbidden-routine-31";
  {
    const r = rng("forbidden-routine");
    for (const m of MODES) for (const sub of [0x01, 0x02, 0x03, 0x81, 0x00, 0x04]) for (const rid of [0xff00, 0xff01, 0x0202, 0x0203, 0xf001, 0x0000, 0xffff]) emit(0x12, bytes(0x31, sub, rid >> 8, rid & 0xff, ...rb(r, r.int(0, 8))), m);
    for (let k = 0; k < 30000; k++) emit(pickTarget(r), bytes(0x31, r.int(0, 255), r.int(0, 255), r.int(0, 255), ...rb(r, r.int(0, 30))), r.pick(MODES));
  }
  group = "writes-2e";
  {
    const r = rng("writes");
    // exhaustive single-bit flips of each listed block, in each mode that has blocks, at every byte; plus no-change, short, long.
    for (const m of MODES) {
      const g = m.grant;
      if (!g) continue;
      for (const [did, e] of g.dids) {
        const hdr = [0x2e, did >> 8, did & 0xff];
        emit(g.target, Uint8Array.from([...hdr, ...e.saved]), m);
        for (let i = 0; i < e.saved.length; i++) {
          for (let b = 0; b < 8; b++) {
            const v = Uint8Array.from(e.saved);
            v[i] = (v[i] as number) ^ (1 << b);
            emit(g.target, Uint8Array.from([...hdr, ...v]), m);
          }
        }
        emit(g.target, Uint8Array.from([...hdr, ...e.saved, 0x00]), m);
        emit(g.target, Uint8Array.from([...hdr, ...e.saved.subarray(0, Math.max(0, e.saved.length - 1))]), m);
        emit(g.target + 1, Uint8Array.from([...hdr, ...e.saved]), m);
      }
      emit(g.target, bytes(0x2e, 0x12, 0x34), m);
      emit(g.target, bytes(0x2e, 0x12), m);
      emit(g.target, bytes(0x2e), m);
      // blocks that are not listed, for every high byte of the identifier
      for (let hi = 0; hi < 256; hi += 1) emit(g.target, bytes(0x2e, hi, 0x34, 1, 2, 3, 4), m);
    }
    for (let k = 0; k < 200000; k++) {
      const m = r.pick(MODES.filter((x) => x.grant && x.grant.dids.size > 0));
      const g = m.grant as Grant;
      const dids = [...g.dids];
      const listed = r.chance(0.85);
      const [did, e] = listed ? (r.pick(dids) as [number, (typeof dids)[number][1]]) : [r.int(0, 65535), { saved: bytes(0, 0, 0, 0) }];
      const base = Uint8Array.from(e.saved);
      const flips = r.int(0, 3);
      for (let f = 0; f < flips && base.length > 0; f++) {
        const at = r.int(0, base.length - 1);
        base[at] = (base[at] as number) ^ (1 << r.int(0, 7));
      }
      const lenAdj = r.chance(0.8) ? 0 : r.int(-2, 3);
      const body = lenAdj >= 0 ? Uint8Array.from([...base, ...rb(r, lenAdj)]) : base.subarray(0, Math.max(0, base.length + lenAdj));
      const target = r.chance(0.8) ? g.target : pickTarget(r);
      emit(target, Uint8Array.from([0x2e, did >> 8, did & 0xff, ...body]), m);
    }
  }
  group = "clear-14";
  {
    const r = rng("clear");
    for (const m of MODES) {
      for (const t of [0x12, 0x40, 0x00, 0x13, 0xffff]) {
        for (const grp of [0xffffff, 0xffff33, 0x000000, 0xffff00, 0x00ffff, 0xff0000, 0x000001, 0xfffffe]) {
          emit(t, bytes(0x14, (grp >> 16) & 0xff, (grp >> 8) & 0xff, grp & 0xff), m);
        }
        for (let len = 0; len <= 8; len++) emit(t, bytes(0x14, 0xff, 0xff, 0xff, ...rb(r, Math.max(0, len - 4))).subarray(0, Math.max(1, len)), m);
      }
    }
    for (let k = 0; k < 20000; k++) emit(pickTarget(r), bytes(0x14, r.int(0, 255), r.int(0, 255), r.int(0, 255)), r.pick(MODES));
  }
  group = "isotp-framed";
  {
    const r = rng("isotp");
    const payloads: Uint8Array[] = [
      bytes(0x10, 0x02),
      bytes(0x10, 0x03),
      bytes(0x27, 0x02, 0xde, 0xad, 0xbe, 0xef),
      bytes(0x27, 0x01),
      bytes(0x31, 0x01, 0xff, 0x00),
      bytes(0x34, 0x00, 0x44, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00),
      bytes(0x36, 0x01, 1, 2, 3, 4, 5, 6),
      bytes(0x2e, 0x12, 0x34, 0x10, 0x20, 0x30, 0x40),
      bytes(0x14, 0xff, 0xff, 0xff),
      bytes(0x22, 0xf1, 0x90),
      bytes(0x23, 0x24, 0x00, 0x00, 0x10, 0x00, 0x00, 0x10),
    ];
    for (const p of payloads) {
      for (const m of MODES) {
        const sf = Uint8Array.from([p.length & 0x0f, ...p]);
        const ff = Uint8Array.from([0x10 | ((p.length >> 8) & 0x0f), p.length & 0xff, ...p.subarray(0, 6)]);
        const cf = Uint8Array.from([0x21, ...p.subarray(0, 7)]);
        for (const pad of [0x00, 0xaa, 0xcc, 0xff]) {
          const padded = (x: Uint8Array): Uint8Array => { const o = new Uint8Array(8).fill(pad); o.set(x.subarray(0, 8)); return o; };
          emit(0x12, padded(sf), m);
          emit(0x12, padded(ff), m);
          emit(0x12, padded(cf), m);
          emit(0x12, bytes(0x30, 0x00, 0x00, pad, pad, pad, pad, pad), m);
        }
      }
    }
    // every possible first byte (every PCI type and length nibble) in front of random bytes, and in front of each payload
    for (let pci = 0; pci < 256; pci++) for (const m of MODES) {
      emit(0x12, bytes(pci, ...rb(r, 7)), m);
      for (const p of payloads) emit(0x12, bytes(pci, ...p), m);
    }
  }
  // Review additions: clock edges that the 16 situations do not reach, and frames far longer than the other groups.
  group = "clock-edge";
  {
    const r = rng("clock-edge");
    const sim = (exp: number): Grant => mkGrant(0x12, "sim-key", exp, BLOCKS);
    const clr = (exp: number): Grant => mkGrant(0x12, "none", exp, [], [0x12, 0x40]);
    const pairs: [number, number][] = [
      [EXP, EXP - 1e-9], [EXP, 999.9999999999999], [EXP, 1000.0000000000001], [EXP, EXP + 0.5],
      [Number.POSITIVE_INFINITY, 1e300], [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY], [Number.POSITIVE_INFINITY, Number.NaN],
      [Number.NaN, 10], [Number.NaN, Number.NaN], [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY], [Number.NEGATIVE_INFINITY, 0],
      [0, -0], [-0, 0], [0, -1], [5e-324, 0], [Number.MAX_VALUE, Number.MAX_VALUE], [Number.MAX_VALUE, Number.POSITIVE_INFINITY],
    ];
    for (const [exp, now] of pairs) {
      for (const g of [sim(exp), clr(exp)]) {
        const m = { name: "edge", grant: g, now };
        for (const f of [
          bytes(0x10, 0x03), bytes(0x27, 0x01), bytes(0x27, 0x02, 1, 2), bytes(0x14, 0xff, 0xff, 0xff), bytes(0x14, 0xff, 0xff, 0x33),
          bytes(0x2e, 0x01, 0x00, 0x55), bytes(0x2e, 0x01, 0x00, 0x54), bytes(0x3e, 0x00), bytes(0x10, 0x01), bytes(0x22, 0xf1, 0x90),
        ]) for (const t of [0x12, 0x40, 0x13]) emit(t, f, m);
      }
    }
    for (let k = 0; k < 20000; k++) {
      const exp = r.pick([EXP, Number.POSITIVE_INFINITY, Number.NaN, 0, -1, 1e15]);
      const now = r.pick([EXP, EXP - 1, EXP + 1, 0, -0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e15, 1e15 - 1]);
      emit(pickTarget(r), bytes(r.pick([0x10, 0x14, 0x27, 0x2e, 0x3e, 0x22]), ...rb(r, r.int(0, 8))), { name: "edge", grant: r.chance(0.5) ? sim(exp) : clr(exp), now });
    }
  }
  group = "long-frames";
  {
    const r = rng("long-frames");
    for (const len of [41, 64, 255, 256, 257, 1024, 4095, 4096, 65535, 65536]) {
      for (const sid of [0x01, 0x03, 0x10, 0x14, 0x22, 0x27, 0x2e, 0x31, 0x34, 0x36, 0x3e, 0x23]) {
        for (const m of MODES) {
          const d = new Uint8Array(len).fill(0xff);
          d[0] = sid;
          if (sid === 0x2e) { d[1] = 0x12; d[2] = 0x34; }
          emit(0x12, d, m);
          const z = new Uint8Array(len);
          z[0] = sid;
          emit(0x12, z, m);
        }
      }
    }
    for (let k = 0; k < 2000; k++) emit(0x12, rb(r, r.int(41, 3000)), r.pick(MODES));
  }
  // Found by a hand mutation of the Rust (the middle byte of a clear group read as the first): random clear frames almost never tell those apart.
  group = "clear-bytes";
  {
    const S = [0x00, 0x01, 0x33, 0x7f, 0x80, 0xfe, 0xff];
    const clearModes = MODES.filter((m) => m.name === "clear" || m.name === "both" || m.name === "clear-late");
    for (const m of clearModes) for (const t of [0x12, 0x40, 0x13]) {
      for (const a of S) for (const b of S) for (const c of S) emit(t, bytes(0x14, a, b, c), m);
      // one byte takes every value while the other two stay at 0xff, then at 0x00
      for (const fill of [0xff, 0x00]) for (let v = 0; v < 256; v++) {
        emit(t, bytes(0x14, v, fill, fill), m);
        emit(t, bytes(0x14, fill, v, fill), m);
        emit(t, bytes(0x14, fill, fill, v), m);
      }
    }
  }
  sink.flush();
  return { sink, groups };
}

// ---------- main ----------

async function gzipSize(path: string): Promise<number> {
  const gz = path + ".gz";
  await pipeline(createReadStream(path), createGzip({ level: 6 }), createWriteStream(gz));
  return statSync(gz).size;
}

async function main(argv: string[]): Promise<number> {
  const what = ["sim", "corpus", "all"].includes(argv[0] ?? "") ? (argv[0] as string) : "all";
  const at = argv.indexOf("--out");
  const out = at >= 0 ? resolve(argv[at + 1] ?? "") : "";
  if (!out) return console.error("rs-record: --out DIR is needed (a folder outside git)"), 2;
  if (out.startsWith(root + "/") && !out.includes("/node_modules/")) return console.error("rs-record: --out must be outside the repository"), 2;
  mkdirSync(out, { recursive: true });
  const mAt = argv.indexOf("--manifest");
  const manifestPath = mAt >= 0 ? resolve(argv[mAt + 1] ?? "") : join(root, "docs/design/rust-spike-manifest.json");
  const manifest: Record<string, unknown> = { version: 1, note: "Counts and hashes of the recorded frame files used by the Rust spike. The frame files are not in git. Regenerate: node --expose-gc scripts/rs-record.ts all --out DIR. Same code and same seeds give the same corpus sha256. The simulator file holds wall-clock readings from some scenarios, so only sha256_clock_zeroed is repeatable for it.", node: process.version };
  const files: Record<string, unknown> = {};
  if (what === "sim" || what === "all") {
    const t0 = Date.now();
    const s = await recordSim(out);
    const sha = s.sink.close();
    const gz = await gzipSize(s.sink.path);
    files["sim-frames.jsonl"] = {
      sha256: sha,
      sha256_clock_zeroed: s.sink.clockZeroedSha(),
      bytes: statSync(s.sink.path).size,
      gzip_bytes: gz,
      frames: s.sink.frames,
      accepted: s.sink.accepted,
      refused: s.sink.frames - s.sink.accepted,
      by_source: Object.fromEntries(s.sink.perSource),
      wire_frames_to_simulated_car: s.golden.wireFrames,
      scenarios_run: s.golden.scenarios,
      scenarios_with_frames: s.sink.perScenario.size,
      seconds: Math.round((Date.now() - t0) / 1000),
      per_scenario: Object.fromEntries([...s.sink.perScenario].sort().map(([k, v]) => [k, v])),
    };
    console.log(`sim: ${s.sink.frames} frames (link+wire), wire frames to the simulated car ${s.golden.wireFrames}, ${s.sink.path}`);
  }
  if (what === "corpus" || what === "all") {
    // --seed-base N moves every seed, for a second independent run (default: the seeds in the committed manifest).
    const sAt = argv.indexOf("--seed-base");
    const seedBase = sAt >= 0 ? Number(argv[sAt + 1]) : 0x0d1a6000;
    if (!Number.isInteger(seedBase) || seedBase < 0 || seedBase > 0x7fffffff - 100000) return console.error("rs-record: --seed-base needs a whole number from 0 to 2147383647"), 2;
    const seeds = Object.fromEntries(["two-byte", "random-payload", "boundary-length", "forbidden-session", "forbidden-security", "forbidden-memory", "forbidden-transfer", "forbidden-routine", "writes", "clear", "isotp", "clock-edge", "long-frames"].map((k, i) => [k, seedBase + i * 7919]));
    const t0 = Date.now();
    const c = await recordCorpus(out, seeds);
    const sha = c.sink.close();
    const gz = await gzipSize(c.sink.path);
    files["corpus-frames.jsonl"] = {
      sha256: sha,
      sha256_clock_zeroed: c.sink.clockZeroedSha(),
      bytes: statSync(c.sink.path).size,
      gzip_bytes: gz,
      frames: c.sink.frames,
      accepted: c.sink.accepted,
      refused: c.sink.frames - c.sink.accepted,
      seeds,
      grant_situations: MODES.map((m) => m.name),
      targets: TARGETS.map((t) => String(t)),
      groups: c.groups,
      seconds: Math.round((Date.now() - t0) / 1000),
    };
    console.log(`corpus: ${c.sink.frames} frames, ${c.sink.path}`);
  }
  manifest.files = files;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 1) + "\n");
  console.log(`wrote ${manifestPath}`);
  return 0;
}

process.exitCode = await main(process.argv.slice(2));
