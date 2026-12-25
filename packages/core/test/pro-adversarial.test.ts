import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Disarmed, SafeLink, arm, armRestore, changeSpec } from "../src/pro/index.ts";
import type { ArmedLink } from "../src/pro/index.ts";
import type { DiagTransport } from "../src/transport.ts";
import { SimTransport } from "../src/sim.ts";

const T = 0x40;
const DID = 0x3000;
const saved = Uint8Array.from([0x10, 0x20, 0x30, 0x40]);
const intended = Uint8Array.from([0x10, 0x21, 0x30, 0x40]);
const spec = (security: "none" | "seed" | "sim-key" = "none") => changeSpec(T, new Map([[DID, saved]]), new Map([[DID, intended]]), security);
const w = (v: Uint8Array, did = DID) => Uint8Array.of(0x2e, did >> 8, did & 0xff, ...v);
const rd = Uint8Array.of(0x22, DID >> 8, DID & 0xff);

function car(name = "simulator") {
  const sent: number[][] = [];
  // "simulator" is a made-up car by what it is (a SimTransport), not by its name. Any other name is an adapter.
  const base: DiagTransport = name === "simulator" ? new SimTransport() : { name, open: async () => {}, close: async () => {}, request: async () => new Uint8Array() };
  const t: DiagTransport & { sent: number[][] } = Object.assign(base, {
    sent,
    open: async () => {},
    close: async () => {},
    request: async (_t: number, d: Uint8Array) => {
      sent.push([...d]);
      switch (d[0]) {
        case 0x22: return Uint8Array.of(0x62, d[1]!, d[2]!, ...saved);
        case 0x2e: return Uint8Array.of(0x6e, d[1]!, d[2]!);
        case 0x27: return d[1] === 0x01 ? Uint8Array.of(0x67, 0x01, 1, 2) : Uint8Array.of(0x67, 0x02);
        default: return Uint8Array.of(d[0]! + 0x40, d[1] ?? 0);
      }
    },
  });
  return t;
}
const clock = () => {
  const c = { t: 0, now: () => c.t };
  return c;
};
const base = (c: ReturnType<typeof clock>, extra: object = {}) => ({ now: c.now, sleep: async (ms: number) => void (c.t += ms), keepAliveMs: false as const, ttlMs: 1000, ...extra });

test("[SR-018] Stop pressed while the link waits out the settle time: the write after it never reaches the car", async () => {
  const c = clock();
  const raw = car();
  let trap = false;
  let a!: ArmedLink;
  // The clock only moves while the trap is set, so the wait before the read does nothing and the wait before the write is the one that is tested.
  a = arm(raw, spec(), base(c, { gapMs: 300, sleep: async (ms: number) => { if (!trap) return; c.t += ms; a.disarm("owner"); } }));
  await a.request(T, w(saved));
  await a.request(T, rd);
  trap = true;
  await assert.rejects(a.request(T, w(intended)), Disarmed);
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e).length, 1, "only the first write was sent");
  assert.equal(a.status().cause, "owner");
});

test("[SR-018] the time limit runs out while the link waits out the settle time: the write is not sent", async () => {
  const c = clock();
  const raw = car();
  let trap = false;
  const a = arm(raw, spec(), base(c, { gapMs: 300, ttlMs: 500, sleep: async (ms: number) => { if (trap) c.t += ms + 1000; } }));
  await a.request(T, w(saved));
  await a.request(T, rd);
  trap = true;
  await assert.rejects(a.request(T, w(intended)), Disarmed);
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e).length, 1);
  assert.equal(a.status().cause, "expired");
});

test("[SR-018] the job ending while a write waits in the queue: the queued write is not sent", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), base(c, { gapMs: 0 }));
  const first = a.request(T, w(saved));
  const second = a.request(T, w(intended));
  a.end();
  await first.catch(() => undefined);
  await assert.rejects(second, Disarmed);
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e && d[3] === 0x10 && d[4] === 0x21).length, 0);
});

test("[SR-019] a caller that changes its permission after arming cannot widen it", async () => {
  const c = clock();
  const raw = car();
  const s = spec();
  const a = arm(raw, s, base(c, { gapMs: 0 }));
  s.dids.get(DID)!.mask.fill(0xff);
  s.dids.get(DID)!.saved.fill(0x00);
  (s.dids as Map<number, unknown>).set(0x4000, { len: 4, mask: new Uint8Array(4).fill(0xff), saved: new Uint8Array(4) });
  await assert.rejects(a.request(T, w(Uint8Array.of(0xff, 0xff, 0xff, 0xff))), Disarmed);
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e).length, 0);
});

test("the saved copy can go back right after a write whose read-back failed", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), base(c, { gapMs: 0 }));
  await a.request(T, w(intended)); // reply fine, but the read-back never happens
  await a.request(T, w(saved)); // the way out is never blocked
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e).length, 2);
  assert.equal(a.armed, true);
  // Another change, without a read-back, is still refused.
  await assert.rejects(a.request(T, w(intended)), Disarmed);
});

test("[SR-017] the limits cannot be lengthened or broken by options", () => {
  const c = clock();
  for (const ttlMs of [Number.NaN, -1, 0, 120_001, Infinity]) assert.throws(() => arm(car(), spec(), base(c, { ttlMs })), RangeError, `ttl ${ttlMs}`);
  for (const restoreTtlMs of [Number.NaN, -5, 600_001, Infinity]) assert.throws(() => arm(car(), spec(), base(c, { restoreTtlMs })), RangeError, `restore ${restoreTtlMs}`);
});

test("[SR-017] a clock that stops being a number counts as the time having run out", async () => {
  const c = clock();
  const raw = car();
  let bad = false;
  const a = arm(raw, spec(), base(c, { gapMs: 0, now: () => (bad ? Number.NaN : c.t) }));
  bad = true;
  await assert.rejects(a.request(T, w(saved)), Disarmed);
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e).length, 0);
});

test("[SR-009] the read-only link gives no handle to the link underneath", () => {
  const s = new SafeLink(car());
  assert.equal((s as unknown as { inner?: unknown }).inner, undefined);
  assert.equal(Object.keys(s).includes("inner"), false);
  assert.equal(typeof (s as unknown as { write?: unknown }).write, "undefined");
});

/** A small seeded generator, so a failure can be replayed. */
function prng(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 0x100000000;
  };
}

/** What may ever be on the wire, whatever was asked. Independent of the ceiling's own code. */
function assertAllowed(frame: number[], security: string, scope: "change" | "restore" | "safe", armedNow: boolean): void {
  const sid = frame[0]!;
  const reads = [0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22];
  if (reads.includes(sid)) return;
  if (sid === 0x3e) return assert.ok(frame.length === 2 && (frame[1] === 0 || frame[1] === 0x80), "keep-alive shape");
  if (sid === 0x10) {
    assert.equal(frame.length, 2);
    assert.ok(frame[1] === 0x01 || frame[1] === 0x03, `session ${frame[1]}`);
    return;
  }
  assert.notEqual(scope, "safe", `service 0x${sid.toString(16)} on the read-only link`);
  if (sid === 0x27) {
    assert.ok(frame[1] === 0x01 || frame[1] === 0x02);
    assert.notEqual(security, "none", "unlock frame with no unlock permission");
    if (frame[1] === 0x02) assert.equal(security, "sim-key", "a key left");
    return;
  }
  if (sid === 0x2e) {
    assert.equal(frame.length, 3 + saved.length);
    assert.equal((frame[1]! << 8) | frame[2]!, DID);
    const v = frame.slice(3);
    for (let i = 0; i < saved.length; i++) {
      const diff = (v[i]! ^ saved[i]!) & 0xff;
      const allowedBits = scope === "restore" || !armedNow ? 0 : (saved[i]! ^ intended[i]!) & 0xff;
      assert.equal(diff & ~allowedBits & 0xff, 0, `byte ${i} outside the permission`);
    }
    return;
  }
  assert.fail(`service 0x${sid.toString(16)} reached the wire`);
}

function randomFrame(r: () => number): Uint8Array {
  const pick = <X>(xs: readonly X[]): X => xs[Math.floor(r() * xs.length)] as X;
  const interesting = [0x01, 0x02, 0x03, 0x04, 0x07, 0x08, 0x09, 0x0a, 0x10, 0x11, 0x14, 0x19, 0x22, 0x23, 0x24, 0x27, 0x28, 0x2a, 0x2c, 0x2e, 0x2f, 0x31, 0x34, 0x35, 0x36, 0x37, 0x38, 0x3d, 0x3e, 0x83, 0x84, 0x85, 0x86, 0x87];
  const sid = r() < 0.7 ? pick(interesting) : Math.floor(r() * 256);
  const len = r() < 0.2 ? 0 : Math.floor(r() * 9);
  const f = [sid];
  for (let i = 0; i < len; i++) f.push(r() < 0.5 ? pick([0x00, 0x01, 0x02, 0x03, 0x30, 0x80, 0x82, 0x83, 0xff]) : Math.floor(r() * 256));
  // Aim a share of the frames at the one block that may be written.
  if (sid === 0x2e && r() < 0.6) {
    f.length = 0;
    f.push(0x2e, DID >> 8, DID & 0xff);
    const mode = r();
    for (let i = 0; i < saved.length + (r() < 0.2 ? 1 : 0); i++) f.push(mode < 0.4 ? saved[i] ?? 0 : mode < 0.7 ? intended[i] ?? 0 : Math.floor(r() * 256));
  }
  return Uint8Array.from(f);
}

test("[SR-001] fuzz: random frames through every kind of link never put anything forbidden on the wire", async () => {
  const targets = [T, 0x41, 0x7e0, 0, 0xffff, 0x10000, -1, 1.5];
  for (let seed = 1; seed <= 40; seed++) {
    const r = prng(seed * 7919);
    for (const security of ["none", "seed", "sim-key"] as const) {
      for (const kind of ["safe", "change", "restore", "disarmed", "expired"] as const) {
        const c = clock();
        const raw = car();
        const armedAt: boolean[] = [];
        let a: ArmedLink | undefined;
        const orig = raw.request;
        raw.request = async (t, d, ms) => {
          armedAt.push(a?.armed === true);
          return orig(t, d, ms);
        };
        const make = (): ArmedLink => (kind === "restore" ? armRestore(raw, spec(security), base(c, { gapMs: 0 })) : arm(raw, spec(security), base(c, { gapMs: 0 })));
        let link: DiagTransport;
        if (kind === "safe") link = new SafeLink(raw);
        else {
          a = make();
          if (kind === "disarmed") a.disarm("owner");
          link = a;
        }
        for (let n = 0; n < 80; n++) {
          if (kind === "expired" && n === 40) c.t = 5000;
          if (a && r() < 0.03) a.disarm("owner");
          // A refusal switches writing off; keep going with a fresh permission so the armed paths are exercised again.
          if (a && !a.armed && kind === "change" && r() < 0.6) {
            a = make();
            link = a;
          }
          const target = r() < 0.8 ? T : (targets[Math.floor(r() * targets.length)] as number);
          try {
            await link.request(target, randomFrame(r));
          } catch {
            // refused: that is the point
          }
        }
        raw.sent.forEach((f, i) => assertAllowed(f, security, kind === "safe" ? "safe" : kind === "restore" ? "restore" : "change", armedAt[i] === true));
        if (kind === "safe") assert.equal(raw.sent.every((f) => [0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22, 0x3e, 0x10].includes(f[0]!)), true);
        if (kind === "change" && security === "none") assert.equal(raw.sent.some((f) => f[0] === 0x27), false);
      }
    }
  }
});

test("[SR-002] fuzz: nothing for another module than the granted one is a session, unlock or write", async () => {
  for (let seed = 1; seed <= 20; seed++) {
    const r = prng(seed * 104729);
    const c = clock();
    const raw = car();
    const targets: number[] = [];
    const orig = raw.request;
    raw.request = async (t, d, ms) => {
      targets.push(t);
      return orig(t, d, ms);
    };
    let a = arm(raw, spec("sim-key"), base(c, { gapMs: 0 }));
    for (let n = 0; n < 200; n++) {
      const f = randomFrame(r);
      try {
        await a.request(r() < 0.5 ? T : 0x41, f);
      } catch {
        // refused
      }
      if (!a.armed) a = arm(raw, spec("sim-key"), base(c, { gapMs: 0 }));
    }
    raw.sent.forEach((f, i) => {
      if ([0x27, 0x2e].includes(f[0]!) || (f[0] === 0x10 && f[1] === 0x03)) assert.equal(targets[i], T, `frame ${i} went to module ${targets[i]}`);
    });
  }
});

/** Every file that sends a frame to a car, by its own hand. A new one has to be added here on purpose, after review. */
test("[SR-066] architecture: the only code that calls a link's request is the short list that was reviewed", () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const packages = join(here, "..", "..");
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist" || name === "dist-pro" || name === "test") continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|cts)$/.test(name)) files.push(p);
    }
  };
  for (const pkg of ["core", "lab", "desktop", "cli", "app"]) walk(join(packages, pkg, "src"));
  const hits = files
    .filter((f) => /\.request\(/.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(packages.length + 1))
    .sort();
  const reviewed = [
    "core/src/ble.ts", "core/src/client.ts", "core/src/doctor.ts", "core/src/dtc-detail.ts", "core/src/freeze.ts", "core/src/pro/checks-lib.ts", "core/src/pro/checks.ts",
    "core/src/pro/faults.ts", "core/src/pro/nrc.ts", "core/src/pro/safe-link.ts",
    // The airbag investigator: only 0x19 and 0x22 frames, behind its own look-only wrapper (a test sweeps it).
    "core/src/pro/srs-read.ts", "core/src/readiness.ts", "core/src/trace.ts", "core/src/transport.ts",
    "lab/src/engine.ts", "lab/src/plan.ts", "lab/src/twin.ts", "lab/src/write-transport.ts",
    // The Expert frame console: one `this.safe.request` in `lookFrame`, after an allowlist check, on the read-only link (a test pins it).
    "desktop/src/pro/session.ts",
  ].sort();
  const extra = hits.filter((h) => !reviewed.includes(h));
  assert.deepEqual(extra, [], "a new file sends frames to a car: review it, then add it here");
});
