import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { SimTransport } from "../src/sim.ts";
import { WRAPS, WriteBlockedError } from "../src/transport.ts";
import {
  BackupMirror, Disarmed, GuardedLink, GuardedReadLink, MemoryStorage, MirrorError, SafeLink, arm, armRestore, changeSpec, isSimulatorLink,
} from "../src/pro/index.ts";
import type { JobEnv } from "../src/pro/index.ts";
import type { DiagTransport } from "../src/transport.ts";

const T = 0x40;
const DID = 0x3000;
const saved = Uint8Array.from([0x10, 0x20, 0x30, 0x40]);
const intended = Uint8Array.from([0x10, 0x21, 0x30, 0x40]);
const spec = (security: "none" | "seed" | "sim-key" = "none") => changeSpec(T, new Map([[DID, saved]]), new Map([[DID, intended]]), security);
const w = (v: Uint8Array) => Uint8Array.of(0x2e, DID >> 8, DID & 0xff, ...v);
const rd = Uint8Array.of(0x22, DID >> 8, DID & 0xff);

/** A real-looking adapter that is called "simulator" on purpose. It is not a made-up car. */
function lookalike(name = "simulator"): DiagTransport {
  return { name, open: async () => {}, close: async () => {}, request: async (_t, d) => Uint8Array.of(d[0]! + 0x40, d[1] ?? 0) };
}
const wrapper = (inner: DiagTransport): DiagTransport & { readonly [WRAPS]: DiagTransport } => ({ name: inner.name, open: () => inner.open(), close: () => inner.close(), request: (t, d, ms) => inner.request(t, d, ms), [WRAPS]: inner });

/* ------------------------------------------------------------------ (c) link type, not link name */

test("[SR-011] link type: a made-up car is one by what it is, an adapter called 'simulator' is not", () => {
  const sim = new SimTransport();
  assert.equal(isSimulatorLink(sim), true);
  assert.equal(isSimulatorLink(new GuardedLink(sim)), true, "through the guarded link");
  assert.equal(isSimulatorLink(wrapper(sim)), true, "through a wrapper that says what it forwards to");
  assert.equal(isSimulatorLink(wrapper(wrapper(new GuardedLink(sim)))), true);
  assert.equal(isSimulatorLink(lookalike("simulator")), false, "a name proves nothing");
  assert.equal(isSimulatorLink(lookalike("simulator (read-only)")), false);
  assert.equal(isSimulatorLink(new GuardedLink(lookalike("simulator"))), false);
  assert.equal(isSimulatorLink(wrapper(lookalike("simulator"))), false);
  // A wrapper that claims to wrap itself, round and round, ends.
  const loop: DiagTransport & { [WRAPS]?: DiagTransport } = lookalike("enet");
  loop[WRAPS] = loop;
  assert.equal(isSimulatorLink(loop), false);
  // And a made-up car is still one when something calls it a real adapter's name.
  assert.equal(isSimulatorLink(new SimTransport()), true);
});

test("[SR-045] link type: an unlock key can be armed only on a made-up car, never on an adapter with the same name", () => {
  assert.throws(() => arm(lookalike("simulator"), spec("sim-key"), { keepAliveMs: false }), /simulator/);
  assert.throws(() => arm(lookalike("simulator-1"), spec("sim-key"), { keepAliveMs: false }), /simulator/);
  assert.throws(() => arm(new GuardedLink(lookalike("simulator")), spec("sim-key"), { keepAliveMs: false }), /simulator/);
  assert.throws(() => armRestore(lookalike("simulator"), spec("sim-key"), { keepAliveMs: false }), /simulator/);
  arm(new SimTransport(), spec("sim-key"), { keepAliveMs: false }).end();
  arm(new GuardedLink(new SimTransport()), spec("sim-key"), { keepAliveMs: false }).end();
  // The other securities never needed a made-up car.
  for (const s of ["none", "seed"] as const) arm(lookalike("enet"), spec(s), { keepAliveMs: false }).end();
});

test("[SR-085] link type: a permission can say which kind of link it is for, and a mismatch refuses to arm", () => {
  assert.throws(() => arm(lookalike("simulator"), spec(), { keepAliveMs: false, kind: "simulator" }), /not one/);
  assert.throws(() => arm(new SimTransport(), spec(), { keepAliveMs: false, kind: "adapter" }), /real adapter/);
  arm(new SimTransport(), spec(), { keepAliveMs: false, kind: "simulator" }).end();
  arm(lookalike("enet"), spec(), { keepAliveMs: false, kind: "adapter" }).end();
});

test("link type: every link built over a link knows whether it is a made-up car, and only by type", () => {
  const sim = new SimTransport();
  assert.equal(new SafeLink(sim).simulated, true);
  assert.equal(new SafeLink(lookalike("simulator")).simulated, false);
  const a = arm(new GuardedLink(sim), spec("sim-key"), { keepAliveMs: false });
  assert.equal(a.simulated, true);
  a.end();
  const b = arm(lookalike("simulator"), spec(), { keepAliveMs: false });
  assert.equal(b.simulated, false);
  b.end();
});

test("[SR-011] link type: nobody builds a made-up car outside the places that are allowed to", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const allowed = new Set([
    "app/src/data/session.ts", "cli/src/main.ts", "desktop/src/handlers.ts", "lab/src/twin.ts", "lab/src/cli.ts", "sim/src/check-scenarios.ts", "sim/src/car-faults.ts", "sim/src/assist-soak.ts", "desktop/src/pro/session.ts",
  ]);
  const hits: string[] = [];
  const walk = (d: string): void => {
    for (const n of readdirSync(d)) {
      const f = join(d, n);
      if (n === "node_modules" || n === "dist-pro" || n === "test") continue;
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(ts|tsx|cts)$/.test(n) && /(new SimTransport\(|extends SimTransport)/.test(readFileSync(f, "utf8"))) hits.push(relative(root, f));
    }
  };
  for (const p of readdirSync(root)) {
    try {
      walk(join(root, p, "src"));
    } catch {
      /* a package with no src folder */
    }
  }
  const stray = hits.filter((h) => !allowed.has(h));
  assert.deepEqual(stray, [], "a made-up car built somewhere new: check it can never be handed to an adapter session");
  // The real adapters never build one: no file that opens an adapter also builds a made-up car outside the session's own choice.
  for (const a of ["core/src/link.ts", "core/src/elm327.ts", "core/src/ble.ts"]) assert.equal(hits.includes(a), false, a);
});

/* ------------------------------------------------------------------ (b) checklists hold a read-only link */

test("checklists: the link they hold reads and counts, and cannot write, change a session or clear", async () => {
  const g = new GuardedLink(new SimTransport());
  const r = new GuardedReadLink(g);
  assert.ok(r instanceof SafeLink);
  await r.request(0x12, Uint8Array.of(0x22, 0xf1, 0x90));
  assert.equal(r.snapshot().sent, 1);
  assert.ok(r.lastSeen.has(0x12));
  assert.equal(typeof r.clock(), "number");
  for (const f of [Uint8Array.of(0x2e, 0x30, 0x00, 1, 2), Uint8Array.of(0x14, 0xff, 0xff, 0xff), Uint8Array.of(0x10, 0x03), Uint8Array.of(0x27, 0x01), Uint8Array.of(0x31, 1, 2, 3), Uint8Array.of(0x11, 0x01)]) {
    await assert.rejects(r.request(0x6b, f), WriteBlockedError, `0x${f[0]!.toString(16)}`);
  }
  assert.equal(g.snapshot().sent, 1, "nothing refused reached the guarded link");
  assert.equal(r.refused, 6);
});

test("checklists: a plain guarded link is not accepted where the job environment asks for the read-only one (checked by the compiler)", () => {
  const g = new GuardedLink(new SimTransport());
  const ok: JobEnv = { link: new GuardedReadLink(g) };
  const bad: JobEnv = {
    // @ts-expect-error a link that could write is not a read-only link
    link: g,
  };
  assert.ok(ok.link && bad);
});

test("[SR-067] checklists: no check, list or job code calls request on a link of its own", () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "src", "pro");
  for (const f of ["checks-lib.ts", "checklist.ts", "lists.ts"]) assert.doesNotMatch(readFileSync(join(root, f), "utf8"), /\.link\??\.request\(/, f);
});

/* ------------------------------------------------------------------ (d) the battery, watched while armed */

function volts() {
  const car = {
    v: 12.8,
    reading: true,
    sent: [] as number[][],
    t: {
      name: "enet adapter",
      open: async () => {},
      close: async () => {},
      request: async (_t: number, d: Uint8Array): Promise<Uint8Array> => {
        car.sent.push([...d]);
        if (d[0] === 0x01 && d[1] === 0x42) {
          if (!car.reading) throw new Error("no answer");
          const mv = Math.round(car.v * 1000);
          return Uint8Array.of(0x41, 0x42, mv >> 8, mv & 0xff);
        }
        if (d[0] === 0x22) return Uint8Array.of(0x62, d[1]!, d[2]!, ...saved);
        if (d[0] === 0x2e) return Uint8Array.of(0x6e, d[1]!, d[2]!);
        return Uint8Array.of(d[0]! + 0x40, d[1] ?? 0);
      },
    } as DiagTransport,
  };
  return car;
}
const opts = (c: { t: number }, extra: object = {}) => ({ now: () => c.t, sleep: async (ms: number) => void (c.t += ms), keepAliveMs: false as const, gapMs: 0, volts: { target: 0x12, minVolts: 12, sagVolts: 0.5 }, ...extra });
const writes = (car: ReturnType<typeof volts>) => car.sent.filter((d) => d[0] === 0x2e).length;

test("[SR-030] battery: read before every write, in the link's own queue, and a steady battery changes nothing", async () => {
  const car = volts();
  const a = arm(car.t, spec(), opts({ t: 0 }));
  await a.request(T, w(saved));
  await a.request(T, rd);
  await a.request(T, w(intended));
  assert.equal(writes(car), 2);
  assert.equal(car.sent.filter((d) => d[0] === 0x01).length, 2, "one battery read before each write");
  assert.equal(car.sent.findIndex((d) => d[0] === 0x01) < car.sent.findIndex((d) => d[0] === 0x2e), true);
  assert.equal(a.armed, true);
  a.end();
});

test("[SR-030] battery: a battery under the floor, or sagging, switches writing off before the next write, and the saved copy can still go back", async () => {
  for (const [v, word] of [[11.5, /battery fell to 11\.5 V/], [12.2, /dropped from 12\.8 V to 12\.2 V/]] as const) {
    const car = volts();
    const a = arm(car.t, spec(), opts({ t: 0 }));
    await a.request(T, w(saved)); // 12.8 V: fine, and it is the baseline
    await a.request(T, rd);
    car.v = v;
    await assert.rejects(a.request(T, w(intended)), (e: unknown) => e instanceof Disarmed && word.test(e.plain));
    assert.equal(writes(car), 1, "the real change was never sent");
    assert.equal(a.status().cause, "battery");
    // The way back is not held up by a low battery.
    await a.request(T, w(saved));
    assert.equal(writes(car), 2);
    a.end();
  }
});

test("[SR-030] battery: a battery that cannot be read before a write stops the write, and a restore link is not held back", async () => {
  const car = volts();
  car.reading = false;
  const a = arm(car.t, spec(), opts({ t: 0 }));
  await assert.rejects(a.request(T, w(intended)), (e: unknown) => e instanceof Disarmed && /could not be read/.test(e.plain));
  assert.equal(writes(car), 0);
  a.end();
  const r = armRestore(car.t, spec(), opts({ t: 0 }));
  await r.request(T, w(saved));
  assert.equal(writes(car), 1, "putting the saved copy back does not wait on the battery");
  r.end();
});

test("[SR-031] battery: between writes it is read on every tick, two misses in a row stop writing, one does not", async () => {
  const car = volts();
  let tick: (() => void) | undefined;
  const c = { t: 0 };
  const a = arm(car.t, spec(), { ...opts(c), keepAliveMs: 2000, schedule: (fn: () => void) => ((tick = fn), () => undefined) });
  const fire = async () => {
    tick?.();
    await a.request(T, rd).catch(() => undefined); // queued behind the tick's own read
  };
  car.reading = false;
  await fire();
  assert.equal(a.armed, true, "one miss is a warning");
  car.reading = true;
  await fire();
  car.reading = false;
  await fire();
  assert.equal(a.armed, true, "a good reading in between starts the count again");
  await fire();
  assert.equal(a.armed, false);
  assert.equal(a.status().cause, "battery");
  a.end();
});

/* ------------------------------------------------------------------ (d) a copy outside the vault */

test("[SR-020] copy outside the vault: written whole, read back, never overwritten, and a bad write is a plain refusal", async () => {
  const store = new MemoryStorage();
  const m = new BackupMirror(store, () => new Date("2026-12-18T10:00:00Z"));
  const n1 = await m.save("coding-backup", "Daytime lights, before", "WBA00000000000001", { a: 1 });
  const n2 = await m.save("coding-backup", "Daytime lights, before", "WBA00000000000001", { a: 1 });
  assert.notEqual(n1, n2, "the same copy twice is two files, never an overwrite");
  assert.match(n1, /^20261218T100000Z-coding-backup-[0-9a-f]{12}\.json$/);
  assert.deepEqual((await m.list()).map((x) => x.ok), [true, true]);
  // Damage one in place: the list says so.
  const text = store.read(n1)!;
  store.write(n1, text.replace('"a": 1', '"a": 2'));
  const after = new Map((await m.list()).map((x) => [x.name, x.ok]));
  assert.deepEqual([after.get(n1), after.get(n2)], [false, true]);
  const full = new MemoryStorage();
  full.write = () => {
    throw new Error("disk full");
  };
  await assert.rejects(new BackupMirror(full).save("x", "y", null, 1), (e: unknown) => e instanceof MirrorError && /Nothing was changed on the car/.test(e.message));
  const liar = new MemoryStorage();
  const w0 = liar.write.bind(liar);
  liar.write = (n, t) => w0(n, t.slice(0, -2));
  await assert.rejects(new BackupMirror(liar).save("x", "y", null, 1), /did not read back/);
});
