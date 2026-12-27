/**
 * Case recorder for the Rust framing port (docs/design/rust-core.md section 7 step 4). Test tooling only: it changes no production file and sends nothing.
 *
 * It runs the TypeScript ISO-TP, UDS, HSFZ and DoIP code over a fixed set of inputs and writes input and output as JSON lines. The Rust side
 * (packages/core-rs/framing-diff) replays every line and compares the result, error class and error message included. Zero differences is the pass rule.
 *
 *   node scripts/rs-record-framing.ts --out FILE [--profile seed|full] [--frames FILE ...] [--manifest FILE]
 *
 * Inputs: every payload length from 0 up (the boundaries 7/8, 4095/4096, sequence number wrap at 16 frames), the UDS payloads found in the recorded ceiling frames
 * (`d` in the frames files, default the two committed seed files), malformed, truncated and oversized input, random frames and random byte streams (fixed seeds).
 * `seed` is the small committed file; `full` is every length and the exhaustive header sweeps (about 20 MB, kept outside git).
 *
 * One JSON object per line: {"op":..., input fields..., "o": result}. A result is {"ok": value} or {"err": "Class: message"}.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Reassembler, decodeStMin, flowControl, nextSendStep, parseFlowControl, segment } from "../packages/core/src/isotp.ts";
import type { FlowControlFrame } from "../packages/core/src/isotp.ts";
import { DoipDecoder, diagMessage, encodeDoip, parseDiagMessage, routingActivationRequest } from "../packages/core/src/doip.ts";
import { HsfzDecoder, diagFrame, encodeHsfz, parseDiagPayload } from "../packages/core/src/hsfz.ts";
import { answers, clearDtc, expectPositive, isResponsePending, readDid, readDtcByStatusMask, sessionControl, testerPresent } from "../packages/core/src/uds.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const outFile = opt("--out");
if (!outFile) throw new Error("usage: rs-record-framing.ts --out FILE [--profile seed|full] [--frames FILE ...] [--manifest FILE]");
const profile = opt("--profile") ?? "seed";
if (profile !== "seed" && profile !== "full") throw new Error("--profile is seed or full");
const full = profile === "full";
const frameFiles: string[] = [];
args.forEach((a, i) => {
  if (a === "--frames" && args[i + 1]) frameFiles.push(args[i + 1] as string);
});
if (frameFiles.length === 0) frameFiles.push(join(root, "packages/core-rs/harness/testdata/seed-frames.jsonl"), join(root, "packages/core-rs/harness/testdata/seed-frames-sim.jsonl"));

// Fixed-seed generator (mulberry32). The same seed gives the same file on every machine.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(0x0d1a6f01);
const ri = (n: number): number => Math.floor(rand() * n);
const rbytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, () => ri(256));
const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s: string): Uint8Array => Uint8Array.from(s.match(/../g) ?? [], (h) => parseInt(h, 16));
const cat = (...p: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let o = 0;
  for (const x of p) {
    out.set(x, o);
    o += x.length;
  }
  return out;
};

const lines: string[] = [];
const counts: Record<string, number> = {};
function ok(v: unknown): { ok: unknown } {
  return { ok: v };
}
function run(op: string, input: Record<string, unknown>, f: () => unknown): void {
  let o: unknown;
  try {
    o = ok(f());
  } catch (e) {
    const err = e as Error;
    o = { err: `${err.name}: ${err.message}` };
  }
  lines.push(JSON.stringify({ op, ...input, o }));
  counts[op] = (counts[op] ?? 0) + 1;
}

// ---- recorded payloads: the UDS bytes of the recorded ceiling frames
const recorded = new Set<string>();
for (const f of frameFiles) {
  for (const line of readFileSync(f, "utf8").split("\n")) {
    if (!line.startsWith("{")) continue;
    const j = JSON.parse(line) as { d?: string };
    if (typeof j.d === "string" && /^([0-9a-f]{2})*$/.test(j.d)) recorded.add(j.d);
  }
}
// The seed keeps every 4th distinct payload (the file is committed); the full profile keeps all.
const recordedList = [...recorded].sort().filter((_, i) => full || i % 4 === 0);

// ---- ISO-TP segmentation
const lenMax = full ? 4200 : 40;
const lens = new Set<number>();
for (let n = 0; n <= lenMax; n++) lens.add(n);
for (const n of full ? [4093, 4094, 4095, 4096, 4097, 5000, 65535, 70000] : [4094, 4095, 4096]) lens.add(n);
if (!full) for (let n = 8 + 7 * 14; n <= 8 + 7 * 18; n++) lens.add(n); // around 16 frames: the sequence number wraps
const segOut = (b: Uint8Array): string[] => segment(b).map(hex);
for (const n of lens) {
  const b = rbytes(n);
  run("segment", { p: hex(b) }, () => segOut(b));
}
for (const p of recordedList) run("segment", { p }, () => segOut(unhex(p)));

// ---- flow control: every separation byte, every status nibble, every block size
for (let st = 0; st < 256; st++) run("flowControl", { st }, () => hex(flowControl(st)));
for (let raw = 0; raw < 256; raw++) run("stmin", { raw }, () => decodeStMin(raw));
const fcFrames: Uint8Array[] = [];
for (let nib = 0; nib < 256; nib += full ? 1 : 3) fcFrames.push(Uint8Array.of(nib, 4, 0xf3), Uint8Array.of(nib));
fcFrames.push(new Uint8Array(0), Uint8Array.of(0x30), Uint8Array.of(0x30, 8), Uint8Array.of(0x30, 8, 0x7f, 0xaa, 0xbb), Uint8Array.of(0x30, 0, 0xf9));
for (const f of fcFrames) run("parseFc", { f: hex(f) }, () => {
  const r = parseFlowControl(f);
  return { status: r.status, bs: r.blockSize, st: r.stMinMs };
});
for (let st = 0; st < 256; st += full ? 1 : 3) for (const fs of [0, 1, 2]) {
  run("parseFc", { f: hex(Uint8Array.of(0x30 | fs, 7, st)) }, () => {
    const r = parseFlowControl(Uint8Array.of(0x30 | fs, 7, st));
    return { status: r.status, bs: r.blockSize, st: r.stMinMs };
  });
}
const statuses = ["continue", "wait", "overflow"] as const;
const remainings = [0, 1, 2, 7, 8, 255, 256, 585, 4095];
const waits = [0, 1, 8, 9, 10, 11];
const maxes = [0, 1, 10, 11];
for (const status of statuses) for (const bs of full ? Array.from({ length: 256 }, (_, i) => i) : [0, 1, 8, 255]) for (const st of full ? [0, 5, 127, 128, 0xf1, 0xf9, 0xfa, 0xff] : [0, 0xf3, 0xff]) {
  for (const remaining of full ? remainings : [0, 7, 585]) for (const w of full ? waits : [0, 9, 10]) {
    const mx = maxes[(remaining + w + bs) % maxes.length] as number;
    const fc: FlowControlFrame = { status, blockSize: bs, stMinMs: decodeStMin(st) };
    run("nextStep", { status, bs, st, remaining, waits: w, max: mx }, () => {
      const r = nextSendStep(fc, remaining, w, mx);
      return r.action === "send" ? { action: "send", count: r.count, gapMs: r.gapMs } : { action: "wait" };
    });
  }
}

// ---- reassembly: sequences of frames, some valid, many damaged
type Step = { k: "feed"; f: string; now: number } | { k: "stalled"; now: number; limit: number } | { k: "abort" };
function reasm(steps: Step[]): void {
  run("reasm", { steps }, () => {
    const r = new Reassembler();
    return steps.map((s) => {
      let res: unknown;
      try {
        if (s.k === "feed") {
          const x = r.feed(unhex(s.f), s.now);
          res = x.payload ? { p: hex(x.payload) } : x.sendFlowControl ? { fc: true } : { none: true };
        } else if (s.k === "stalled") res = { stalled: r.stalled(s.now, s.limit) };
        else {
          r.abort();
          res = { aborted: true };
        }
      } catch (e) {
        res = { err: `${(e as Error).name}: ${(e as Error).message}` };
      }
      return { res, rx: r.receiving };
    });
  });
}
const feeds = (frames: Uint8Array[], t0 = 0, dt = 10): Step[] => frames.map((f, i) => ({ k: "feed", f: hex(f), now: t0 + i * dt }));
const reasmLens = new Set<number>(full ? [1, 2, 6, 7, 8, 9, 13, 14, 15, 20, 21, 100, 4094, 4095] : [1, 7, 8, 9, 14, 15, 20, 21, 100, 4095]);
for (let n = 1; n <= (full ? 300 : 40); n++) reasmLens.add(n);
for (const n of reasmLens) {
  const p = rbytes(n);
  const fr = segment(p);
  reasm(feeds(fr));
  if (fr.length > 2 && (full || n <= 100)) {
    const drop = ri(fr.length - 1) + 1;
    reasm(feeds(fr.filter((_, i) => i !== drop)));
    reasm(feeds([...fr.slice(0, drop + 1), fr[drop] as Uint8Array, ...fr.slice(drop + 1)]));
    reasm(feeds([...fr, ...fr]));
    reasm([...feeds(fr.slice(0, 2)), { k: "stalled", now: 5000, limit: 1000 }, { k: "abort" }, { k: "stalled", now: 9000, limit: 1000 }, ...feeds(fr.slice(2), 9100)]);
    reasm(feeds(fr.map((f, i) => (i === fr.length - 1 ? f.subarray(0, Math.max(1, f.length - 1 - ri(f.length))) : f))));
    reasm(feeds(fr.map((f, i) => (i > 0 && ri(3) === 0 ? f.subarray(0, 1 + ri(f.length)) : f))));
  }
}
// the sequence number wraps: 16, 17, 33 and 36 wraps
for (const n of full ? [6 + 7 * 15, 6 + 7 * 16, 6 + 7 * 17, 6 + 7 * 32, 6 + 7 * 33, 4095] : [6 + 7 * 15, 6 + 7 * 16, 6 + 7 * 33]) reasm(feeds(segment(rbytes(n))));
for (const p of recordedList) if (p.length) reasm(feeds(segment(unhex(p))));
// every first byte, with every second byte of a few, and bad lengths
for (let b0 = 0; b0 < 256; b0++) for (const len of [0, 1, 2, 3, 7, 8, 9]) reasm(feeds([len === 0 ? new Uint8Array(0) : cat(Uint8Array.of(b0), rbytes(len - 1))]));
for (let hi = 0; hi < 16; hi++) for (const lo of full ? [0, 1, 7, 8, 9, 0xff] : [0, 8, 0xff]) for (const flen of [2, 8, 9]) reasm(feeds([cat(Uint8Array.of(0x10 | hi, lo), rbytes(flen - 2))], 0));
for (let hi = 0; hi < 16; hi++) reasm(feeds([Uint8Array.of(0x10 | hi), Uint8Array.of(0x10 | hi, 0xff, 1, 2, 3, 4, 5, 6)]));
// random walks of random frames
const walks = full ? 20000 : 200;
for (let w = 0; w < walks; w++) {
  const steps: Step[] = [];
  let t = 0;
  let sn = 1;
  const count = 1 + ri(14);
  for (let i = 0; i < count; i++) {
    t += ri(1500);
    const r = ri(12);
    if (r === 0) steps.push({ k: "stalled", now: t, limit: [0, 1, 999, 1000, 1001][ri(5)] as number });
    else if (r === 1) steps.push({ k: "abort" });
    else if (r <= 3) {
      const n = 8 + ri(40);
      steps.push({ k: "feed", f: hex(cat(Uint8Array.of(0x10 | (n >> 8), n & 0xff), rbytes(ri(8)))), now: t });
      sn = 1;
    } else if (r <= 8) {
      steps.push({ k: "feed", f: hex(cat(Uint8Array.of(0x20 | (ri(5) === 0 ? ri(16) : sn & 0xf)), rbytes(ri(9)))), now: t });
      sn++;
    } else if (r === 9) steps.push({ k: "feed", f: hex(cat(Uint8Array.of(ri(8)), rbytes(ri(9)))), now: t });
    else steps.push({ k: "feed", f: hex(rbytes(ri(10))), now: t });
  }
  reasm(steps);
}

// ---- HSFZ and DoIP: builders
const controls = [0, 1, 2, 0x11, 0x12, 0x1234, 0xffff];
for (const c of controls) for (const n of [0, 1, 2, 7, 8, 255, 256, 4095]) {
  const p = rbytes(n);
  run("hsfzEnc", { c, p: hex(p) }, () => hex(encodeHsfz(c, p)));
  run("doipEnc", { t: c, p: hex(p) }, () => hex(encodeDoip(c, p)));
}
for (const p of recordedList) {
  const u = unhex(p);
  for (const [s, t] of [[0xf4, 0x12], [0x00, 0xff], [0xff, 0x00]] as const) run("hsfzDiag", { s, t, u: p }, () => hex(diagFrame(s, t, u)));
  for (const [s, t] of [[0x0e80, 0x1234], [0, 0xffff], [0xffff, 0]] as const) run("doipDiag", { s, t, u: p }, () => hex(diagMessage(s, t, u)));
}
for (const s of [0, 1, 0x0e80, 0xffff]) for (const a of [0, 1, 0xe0, 0xff]) run("doipRa", { s, a }, () => hex(routingActivationRequest(s, a)));
for (const t of [0, 1, 0x7f, 0xff, 0x100, 0xffff]) run("doipRa", { s: t, a: 0 }, () => hex(routingActivationRequest(t)));
for (let n = 0; n <= 12; n++) {
  const p = rbytes(n);
  run("hsfzParse", { p: hex(p) }, () => {
    const r = parseDiagPayload(p);
    return { s: r.source, t: r.target, u: hex(r.uds) };
  });
  run("doipParse", { p: hex(p) }, () => {
    const r = parseDiagMessage(p);
    return { s: r.source, t: r.target, u: hex(r.uds) };
  });
}

// ---- HSFZ and DoIP: stream decoders
type Dec = { push(c: Uint8Array): { [k: string]: unknown }[] };
function stream(op: "hsfzDec" | "doipDec", chunks: Uint8Array[]): void {
  run(op, { chunks: chunks.map(hex) }, () => {
    const d: Dec = op === "hsfzDec" ? new HsfzDecoder() : new DoipDecoder();
    return chunks.map((c) => {
      try {
        const fr = d.push(c);
        return { frames: fr.map((x) => ({ c: (x.control ?? x.type) as number, p: hex(x.payload as Uint8Array) })) };
      } catch (e) {
        return { err: `${(e as Error).name}: ${(e as Error).message}` };
      }
    });
  });
}
function splits(b: Uint8Array, n: number): Uint8Array[] {
  const cuts = new Set<number>();
  for (let i = 0; i < n; i++) cuts.add(ri(b.length + 1));
  const sorted = [...cuts].sort((a, c) => a - c);
  const out: Uint8Array[] = [];
  let prev = 0;
  for (const c of sorted) {
    out.push(b.subarray(prev, c));
    prev = c;
  }
  out.push(b.subarray(prev));
  return out;
}
const hsfzFrames = (k: number): Uint8Array[] => Array.from({ length: k }, () => (ri(2) ? diagFrame(ri(256), ri(256), rbytes(1 + ri(60))) : encodeHsfz(ri(65536), rbytes(ri(30)))));
const doipFrames = (k: number): Uint8Array[] => Array.from({ length: k }, () => (ri(2) ? diagMessage(ri(65536), ri(65536), rbytes(1 + ri(60))) : encodeDoip(ri(65536), rbytes(ri(30)))));
const streamCases = full ? 3000 : 40;
for (let i = 0; i < streamCases; i++) {
  const h = cat(...hsfzFrames(1 + ri(5)));
  stream("hsfzDec", [h]);
  stream("hsfzDec", splits(h, 1 + ri(8)));
  stream("hsfzDec", Array.from(h, (x) => Uint8Array.of(x)).slice(0, full ? 400 : 60)); // one byte at a time
  const d = cat(...doipFrames(1 + ri(5)));
  stream("doipDec", [d]);
  stream("doipDec", splits(d, 1 + ri(8)));
  stream("doipDec", Array.from(d, (x) => Uint8Array.of(x)).slice(0, full ? 400 : 60));
}
for (const p of recordedList) {
  const h = diagFrame(0xf4, 0x12, unhex(p));
  stream("hsfzDec", [h, h]);
  stream("hsfzDec", splits(cat(h, h), 3));
  const d = diagMessage(0x0e80, 0x1234, unhex(p));
  stream("doipDec", [d, d]);
  stream("doipDec", splits(cat(d, d), 3));
}
// lengths: the limit, one under, one over, the 32-bit extremes, with and without the bytes behind them
const header6 = (len: number, c = 1): Uint8Array => cat(Uint8Array.of((len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff), Uint8Array.of(c >> 8, c & 0xff));
const header8 = (len: number, t = 0x8001, v = 2, inv = v ^ 0xff): Uint8Array =>
  cat(Uint8Array.of(v, inv, t >> 8, t & 0xff), Uint8Array.of((len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff));
for (const len of [0, 1, 0xffff, 0x10000, 0x10001, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff]) {
  stream("hsfzDec", [header6(len)]);
  if (len <= 0x10001 && (full || len <= 1 || len === 0x10000)) stream("hsfzDec", [cat(header6(len), rbytes(len))]);
  stream("hsfzDec", [cat(encodeHsfz(1, rbytes(3)), header6(len)), rbytes(4)]);
}
for (const len of [0, 1, 0xfffff, 0x100000, 0x100001, 0x7fffffff, 0x80000000, 0xffffffff]) {
  stream("doipDec", [header8(len)]);
  if (len <= (full ? 0x100000 : 0xff)) stream("doipDec", [cat(header8(len), rbytes(len))]);
  stream("doipDec", [cat(encodeDoip(0x8001, rbytes(3)), header8(len)), rbytes(4)]);
}
// DoIP header: the version and its inverse, every pair in full; a few in the seed
for (let v = 0; v < 256; v += full ? 1 : 5) for (const inv of full ? Array.from({ length: 256 }, (_, i) => i) : [v ^ 0xff, v, (v ^ 0xff) ^ 1, 0]) stream("doipDec", [header8(0, 0x8001, v, inv)]);
// a bad frame after good ones in one chunk, a bad frame split across chunks, and a decoder asked again after it failed
stream("hsfzDec", [cat(encodeHsfz(1, rbytes(4)), encodeHsfz(2, rbytes(5)), header6(0x20000)), Uint8Array.of(1, 2, 3)]);
stream("doipDec", [cat(encodeDoip(0x8001, rbytes(4)), encodeDoip(0x8002, rbytes(5)), header8(0x200000)), Uint8Array.of(1, 2, 3)]);
stream("doipDec", [cat(encodeDoip(0x8001, rbytes(4)), Uint8Array.of(9, 9, 9, 9, 9, 9, 9, 9, 9)), new Uint8Array(0)]);
// random bytes: never a crash, same answer
const noise = full ? 20000 : 150;
for (let i = 0; i < noise; i++) {
  const b = rbytes(ri(64));
  stream("hsfzDec", splits(b, 1 + ri(4)));
  stream("doipDec", splits(b, 1 + ri(4)));
  if (ri(2)) {
    b[0] = 2;
    b[1] = 0xfd;
    stream("doipDec", splits(b, 1 + ri(4)));
  }
  if (ri(2)) {
    b[0] = 0;
    b[1] = 0;
    stream("hsfzDec", splits(b, 1 + ri(4)));
  }
}

// ---- UDS
for (let did = 0; did < 65536; did += full ? 1 : 257) run("readDid", { did }, () => hex(readDid(did)));
for (const did of [0, 1, 0xf190, 0xffff]) run("readDid", { did }, () => hex(readDid(did)));
for (let t = 0; t < 256; t++) {
  run("sessionControl", { t }, () => hex(sessionControl(t)));
  run("readDtc", { mask: t }, () => hex(readDtcByStatusMask(t)));
}
for (const b of [false, true]) run("testerPresent", { b }, () => hex(testerPresent(b)));
for (const g of [0, 1, 0xff, 0x100, 0xffff, 0x10000, 0xffffff, 0xffff33, 0x123456, 0x7fffffff, 0xffffffff]) run("clearDtc", { g }, () => hex(clearDtc(g)));
const respSets: Uint8Array[] = [new Uint8Array(0)];
for (const p of recordedList) {
  const u = unhex(p);
  respSets.push(u);
}
for (const p of recordedList) {
  const req = unhex(p);
  const sid = req[0];
  const cands: Uint8Array[] = [new Uint8Array(0), Uint8Array.of(0x7f), Uint8Array.of(0x7f, sid ?? 0), Uint8Array.of(0x7f, sid ?? 0, 0x78), Uint8Array.of(0x7f, (sid ?? 0) ^ 1, 0x78)];
  if (sid !== undefined) {
    const pos = cat(Uint8Array.of((sid + 0x40) & 0xff), req.subarray(1));
    cands.push(pos, pos.subarray(0, Math.max(0, pos.length - 1)), pos.subarray(0, 1), cat(Uint8Array.of((sid + 0x41) & 0xff), req.subarray(1)));
    if (pos.length > 1) {
      const m = pos.slice();
      m[1] = (m[1] as number) ^ 0x80;
      cands.push(m);
      const m2 = pos.slice();
      m2[1] = (m2[1] as number) ^ 0x01;
      cands.push(m2);
    }
    if (pos.length > 3) {
      const m = pos.slice();
      m[3] = (m[3] as number) ^ 1;
      cands.push(m);
    }
  }
  for (const r of cands) {
    run("answers", { req: p, resp: hex(r) }, () => answers(req, r));
    if (sid !== undefined) run("expectPositive", { sid, resp: hex(r) }, () => hex(expectPositive(sid, r)));
    run("pending", { resp: hex(r) }, () => isResponsePending(r));
  }
}
const sidList = full ? Array.from({ length: 256 }, (_, i) => i) : [0x00, 0x01, 0x02, 0x09, 0x10, 0x11, 0x14, 0x19, 0x22, 0x27, 0x2e, 0x31, 0x3e, 0x3f, 0x40, 0x7e, 0x7f, 0x80, 0xbf, 0xc0, 0xc1, 0xfe, 0xff];
for (const sid of sidList) {
  for (const reqTail of full ? [[], [0x01], [0x01, 0x02], [0x81, 0x02, 0x03], [0xf1, 0x90, 0x03, 0x04]] : [[], [0x01], [0x81, 0x02, 0x03], [0xf1, 0x90, 0x03, 0x04]]) {
    const req = Uint8Array.of(sid, ...reqTail);
    for (const respTail of full ? [[], [0x01], [0x01, 0x02], [0x01, 0x02, 0x03], [0x81, 0x02, 0x03], [0xf1, 0x90, 0x03, 0x04]] : [[], [0x01], [0x81, 0x02, 0x03], [0xf1, 0x90, 0x03, 0x04]]) {
      for (const r0 of [(sid + 0x40) & 0xff, 0x7f, (sid + 0x41) & 0xff]) {
        const r = Uint8Array.of(r0, ...respTail);
        run("answers", { req: hex(req), resp: hex(r) }, () => answers(req, r));
      }
    }
  }
  for (const resp of [[], [0x7f], [0x7f, sid], [0x7f, sid, 0x33], [0x7f, sid, 0x78], [0x7f, sid ^ 1, 0x33], [(sid + 0x40) & 0xff], [(sid + 0x40) & 0xff, 1, 2], [0x7f, sid, 0x00], [0x7f, sid, 0xff], [0x7f, sid, 0x10, 0x00]]) {
    const r = Uint8Array.from(resp);
    run("expectPositive", { sid, resp: hex(r) }, () => hex(expectPositive(sid, r)));
  }
}
for (const nrc of Array.from({ length: 256 }, (_, i) => i)) {
  const r = Uint8Array.of(0x7f, 0x22, nrc);
  run("expectPositive", { sid: 0x22, resp: hex(r) }, () => hex(expectPositive(0x22, r)));
  run("pending", { resp: hex(r) }, () => isResponsePending(r));
}
run("answers", { req: "", resp: "00" }, () => answers(new Uint8Array(0), Uint8Array.of(0)));

const text = lines.join("\n") + "\n";
writeFileSync(outFile, text);
const manifestFile = opt("--manifest");
if (manifestFile) {
  const manifest = { profile, lines: lines.length, bytes: Buffer.byteLength(text), sha256: createHash("sha256").update(text).digest("hex"), counts, recordedPayloads: recordedList.length, frameFiles: frameFiles.map((f) => f.replace(root + "/", "")) };
  writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
}
console.log(`rs-record-framing: ${lines.length} cases (${profile}), ${Buffer.byteLength(text)} bytes`);
