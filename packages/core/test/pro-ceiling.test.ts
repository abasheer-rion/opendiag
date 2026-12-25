import { test } from "node:test";
import assert from "node:assert/strict";
import { ArmedLink, Disarmed, SafeLink, arm, armRestore, changeSpec, checkFrame, CEILING_SERVICES } from "../src/pro/index.ts";
import type { Grant } from "../src/pro/index.ts";
import { WriteBlockedError } from "../src/transport.ts";
import type { DiagTransport } from "../src/transport.ts";
import { SimTransport } from "../src/sim.ts";

const T = 0x40;
const DID = 0x3000;
const saved = Uint8Array.from([0x10, 0x20, 0x30, 0x40]);
const intended = Uint8Array.from([0x10, 0x21, 0x30, 0x40]); // one bit of one byte
const spec = (security: "none" | "seed" | "sim-key" = "none") => changeSpec(T, new Map([[DID, saved]]), new Map([[DID, intended]]), security);
const grant = (security: "none" | "seed" | "sim-key" = "none", expiresAt = 1000): Grant => ({ ...spec(security), expiresAt });
const w = (v: Uint8Array, did = DID) => Uint8Array.of(0x2e, did >> 8, did & 0xff, ...v);

/** A car that says yes to everything with the right echo, and keeps a log of what reached it. */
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

test("[SR-001] the ceiling: all 256 service ids, with and without a grant, only the listed ones ever pass", () => {
  const listed = new Set(CEILING_SERVICES.keys());
  const passedNoGrant: number[] = [];
  const passedGrant: number[] = [];
  for (let sid = 0; sid < 256; sid++) {
    // Give every service the best-formed frame it could have: a sub-function that is allowed, or a legal write.
    const frames = sid === 0x2e ? [w(saved)] : [Uint8Array.of(sid, 0x01, 0x30, 0x00), Uint8Array.of(sid, 0x00), Uint8Array.of(sid, 0x01), Uint8Array.of(sid)];
    for (const f of frames) {
      if (checkFrame(T, f, undefined, 0).ok) passedNoGrant.push(sid);
      if (checkFrame(T, f, grant("sim-key"), 0).ok) passedGrant.push(sid);
    }
  }
  for (const sid of new Set([...passedNoGrant, ...passedGrant])) assert.ok(listed.has(sid), `service 0x${sid.toString(16)} passed but is not on the list`);
  // Without permission, only the services that look (and the keep-alive and default session) pass.
  const reads = new Set([0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22, 0x3e, 0x10]);
  for (const sid of passedNoGrant) assert.ok(reads.has(sid), `service 0x${sid.toString(16)} passed with no permission`);
  assert.equal(passedNoGrant.includes(0x2e), false);
  assert.equal(passedNoGrant.includes(0x27), false);
});

test("[SR-001] the ceiling: every service that changes a car is refused, with a permission or without", () => {
  for (const sid of [0x11, 0x14, 0x23, 0x28, 0x2a, 0x2f, 0x31, 0x34, 0x35, 0x36, 0x37, 0x38, 0x3d, 0x83, 0x85, 0x87]) {
    for (const g of [undefined, grant("sim-key")]) {
      const v = checkFrame(T, Uint8Array.of(sid, 0x01, 0x00, 0x00), g, 0);
      assert.equal(v.ok, false, `0x${sid.toString(16)}`);
    }
  }
});

test("[SR-003] the ceiling: sessions. Default passes, extended needs permission for that module, programming and the rest never", () => {
  assert.equal(checkFrame(T, Uint8Array.of(0x10, 0x01), undefined, 0).ok, true);
  assert.equal(checkFrame(T, Uint8Array.of(0x10, 0x03), undefined, 0).ok, false);
  assert.equal(checkFrame(T, Uint8Array.of(0x10, 0x03), grant(), 0).ok, true);
  assert.equal(checkFrame(0x41, Uint8Array.of(0x10, 0x03), grant(), 0).ok, false, "another module");
  assert.equal(checkFrame(T, Uint8Array.of(0x10, 0x03), grant(), 1000).ok, false, "after the time");
  for (let sub = 0; sub < 256; sub++) {
    if (sub === 0x01 || sub === 0x03) continue;
    for (const g of [undefined, grant("sim-key")]) assert.equal(checkFrame(T, Uint8Array.of(0x10, sub), g, 0).ok, false, `sub 0x${sub.toString(16)}`);
  }
});

test("[SR-044] the ceiling: unlock. No frame with 'none', the seed only with 'seed', the key only for the simulator", () => {
  const seed = Uint8Array.of(0x27, 0x01);
  const key = Uint8Array.of(0x27, 0x02, 1, 2, 3, 4);
  assert.equal(checkFrame(T, seed, grant("none"), 0).ok, false);
  assert.equal(checkFrame(T, seed, grant("seed"), 0).ok, true);
  assert.equal(checkFrame(T, key, grant("seed"), 0).ok, false);
  assert.equal(checkFrame(T, key, grant("none"), 0).ok, false);
  assert.equal(checkFrame(T, key, grant("sim-key"), 0).ok, true);
  assert.equal(checkFrame(T, seed, undefined, 0).ok, false);
  for (let sub = 0; sub < 256; sub++) if (sub !== 1 && sub !== 2) assert.equal(checkFrame(T, Uint8Array.of(0x27, sub), grant("sim-key"), 0).ok, false, `27 ${sub}`);
});

test("[SR-002][SR-006] the ceiling: a write needs the right module, a listed block, the exact length and only the bits that were granted", () => {
  assert.equal(checkFrame(T, w(intended), grant(), 0).ok, true);
  assert.equal(checkFrame(T, w(saved), grant(), 0).ok, true, "the saved copy itself always passes");
  assert.equal(checkFrame(0x41, w(intended), grant(), 0).ok, false, "wrong module");
  assert.equal(checkFrame(T, w(intended, 0x3001), grant(), 0).ok, false, "unlisted block");
  assert.equal(checkFrame(T, w(Uint8Array.of(0x10, 0x21, 0x30)), grant(), 0).ok, false, "short");
  assert.equal(checkFrame(T, w(Uint8Array.of(0x10, 0x21, 0x30, 0x40, 0x00)), grant(), 0).ok, false, "long");
  assert.equal(checkFrame(T, w(Uint8Array.of(0x11, 0x21, 0x30, 0x40)), grant(), 0).ok, false, "another byte");
  assert.equal(checkFrame(T, w(Uint8Array.of(0x10, 0x23, 0x30, 0x40)), grant(), 0).ok, false, "another bit of the same byte");
  assert.equal(checkFrame(T, w(intended), grant(), 1000).ok, false, "after the time");
  assert.equal(checkFrame(T, w(intended), undefined, 0).ok, false, "no permission");
  assert.equal(checkFrame(T, Uint8Array.of(0x2e, 0x30), grant(), 0).ok, false, "malformed");
  assert.equal(checkFrame(70000, w(intended), grant(), 0).ok, false, "address out of range");
  assert.equal(checkFrame(T, new Uint8Array(0), grant(), 0).ok, false, "empty");
  assert.equal(checkFrame(T, Uint8Array.of(0x3e, 0x01), undefined, 0).ok, false, "keep-alive with a reply wanted but a bad sub");
  assert.equal(checkFrame(T, Uint8Array.of(0x3e, 0x80), undefined, 0).ok, true);
});

test("[SR-009] safe mode: a read-only link sends reads and refuses everything else before it reaches the car", async () => {
  const c = car();
  const s = new SafeLink(c);
  await s.request(T, Uint8Array.of(0x22, 0xf1, 0x90));
  await s.request(T, Uint8Array.of(0x19, 0x02, 0xff));
  const before = c.sent.length;
  for (let sid = 0; sid < 256; sid++) {
    const f = sid === 0x2e ? w(intended) : Uint8Array.of(sid, 0x03, 0x00, 0x00);
    const reads = [0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22, 0x3e, 0x10];
    if (reads.includes(sid)) continue;
    await assert.rejects(s.request(T, f), WriteBlockedError, `0x${sid.toString(16)}`);
  }
  await assert.rejects(s.request(T, Uint8Array.of(0x10, 0x03)), WriteBlockedError, "no extended session without permission");
  await assert.rejects(s.request(T, Uint8Array.of(0x10, 0x02)), WriteBlockedError);
  assert.equal(c.sent.length, before, "nothing refused reached the car");
  assert.ok(s.refused > 200);
});

test("[SR-009][SR-044] armed: only arm() builds one, and it will not send unlock keys over a real adapter", () => {
  assert.throws(() => new (ArmedLink as unknown as new (...a: unknown[]) => ArmedLink)(Symbol("x"), car(), spec(), "change", {}), TypeError);
  assert.throws(() => arm(car("ENET adapter"), spec("sim-key")), /simulator/);
  assert.doesNotThrow(() => arm(car("simulator"), spec("sim-key"), { keepAliveMs: false }).end());
  assert.throws(() => arm(car(), { target: T, dids: new Map(), security: "none" }), /Nothing to write/);
});

const clock = () => {
  const c = { t: 0, now: () => c.t };
  return c;
};
const opts = (c: ReturnType<typeof clock>, extra: object = {}) => ({ now: c.now, sleep: async (ms: number) => void (c.t += ms), keepAliveMs: false as const, ttlMs: 1000, ...extra });

test("[SR-008] armed: a write goes through, then a second write is refused until the block is read back", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), opts(c));
  await a.request(T, w(saved)); // the no-change write
  await assert.rejects(a.request(T, w(intended)), Disarmed, "no read-back yet");
  assert.equal(a.status().state, "disarmed");
  assert.equal(raw.sent.filter((d) => d[0] === 0x2e).length, 1);
});

test("[SR-007] armed: read back between writes works, and a gap is kept after each write", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), opts(c, { gapMs: 300 }));
  await a.request(T, w(saved));
  const t0 = c.t;
  await a.request(T, Uint8Array.of(0x22, DID >> 8, DID & 0xff));
  await a.request(T, w(intended));
  assert.ok(c.t - t0 >= 300 - 1, "waited out the gap");
  assert.equal(a.status().writes, 2);
});

test("[SR-017] armed: the time runs out, then writes are refused, and the saved copy can still go back", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), opts(c, { gapMs: 0 }));
  await a.request(T, w(intended));
  await a.request(T, Uint8Array.of(0x22, DID >> 8, DID & 0xff));
  c.t = 5000;
  await assert.rejects(a.request(T, w(intended)), Disarmed);
  assert.equal(a.status().cause, "expired");
  assert.equal(a.armed, false);
  // Put-back is still allowed: the saved bytes, exactly.
  await a.request(T, w(saved));
  await a.request(T, Uint8Array.of(0x22, DID >> 8, DID & 0xff));
  await assert.rejects(a.request(T, w(intended)), Disarmed, "the change stays refused");
  a.end();
  await assert.rejects(a.request(T, Uint8Array.of(0x22, 0xf1, 0x90)), Disarmed, "nothing at all after the end");
});

test("armed: a frame that is never allowed switches writing off at once", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), opts(c));
  await assert.rejects(a.request(T, Uint8Array.of(0x31, 0x01, 0xff, 0x00)), Disarmed);
  assert.equal(a.status().cause, "refused");
  assert.equal(raw.sent.length, 0);
  await assert.rejects(a.request(T, w(intended)), Disarmed);
});

test("[SR-092] armed: the owner's Stop switches it off, is safe to press twice, and a restore-only link cannot change anything", async () => {
  const c = clock();
  const raw = car();
  const a = arm(raw, spec(), opts(c));
  a.disarm("owner");
  a.disarm("owner");
  assert.equal(a.status().cause, "owner");
  await assert.rejects(a.request(T, w(intended)), Disarmed);
  const r = armRestore(raw, spec(), opts(c));
  await assert.rejects(r.request(T, w(intended)), Disarmed, "a restore-only link refuses a change");
  const r2 = armRestore(raw, spec(), opts(c));
  await r2.request(T, w(saved));
  assert.equal(r2.status().scope, "restore");
});

test("[SR-016] armed: something drifting, or the adapter answering out of step, switches writing off", async () => {
  const c = clock();
  let why: string | undefined;
  const a = arm(car(), spec(), opts(c, { drift: () => why }));
  await a.request(T, Uint8Array.of(0x22, 0xf1, 0x90));
  why = "The cable came out.";
  await assert.rejects(a.request(T, w(intended)), Disarmed);
  assert.equal(a.status().cause, "drift");
  let strays = 0;
  const b = arm(car(), spec(), opts(c, { health: () => strays }));
  strays = 2;
  await assert.rejects(b.request(T, w(intended)), Disarmed);
  assert.equal(b.status().cause, "health");
});

test("[SR-016][SR-055] armed: a reply that does not match the request is not trusted", async () => {
  const c = clock();
  const raw = car();
  raw.request = async () => Uint8Array.of(0x62, 0xf1, 0x91, 0); // answers another identifier
  const a = arm(raw, spec(), opts(c));
  await assert.rejects(a.request(T, Uint8Array.of(0x22, 0xf1, 0x90)), /did not match/);
});

test("[SR-088] keep-alive: sent while the module is in the extended session, and a miss switches writing off", async () => {
  const c = clock();
  const raw = car();
  let tick: (() => void) | undefined;
  const a = arm(raw, spec(), { ...opts(c), keepAliveMs: 2000, schedule: (fn) => ((tick = fn), () => undefined) });
  tick!();
  await new Promise((r) => setImmediate(r));
  assert.equal(raw.sent.filter((d) => d[0] === 0x3e).length, 0, "nothing to keep alive in the default session");
  await a.request(T, Uint8Array.of(0x10, 0x03));
  tick!();
  await new Promise((r) => setImmediate(r));
  assert.equal(raw.sent.filter((d) => d[0] === 0x3e).length, 1);
  assert.equal(a.armed, true);
  const real = raw.request;
  raw.request = async (t, d, ms) => (d[0] === 0x3e ? Promise.reject(new Error("timeout")) : real(t, d, ms));
  tick!();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(a.status().cause, "keepalive");
  assert.equal(a.status().keepAliveMisses, 1);
  a.end();
});
