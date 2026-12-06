import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DiagClient,
  ENET_EXCLUDED,
  HsfzTransport,
  LinkLostError,
  SimTransport,
  SimVehicle,
  TimeoutError,
  readOnly,
  scanModules,
  scanPlan,
  startSimHsfzServer,
  testerPresent,
  worstCaseScanMs,
} from "../src/index.ts";
import type { Bytes, DiagTransport } from "../src/index.ts";

const car = (...addresses: number[]): SimVehicle => addresses.reduce((v, a) => v.add(a, {}), new SimVehicle());

/** Records every request; after `dieAfter` requests every answer is a timeout (a silently dead link). */
function wire(inner: DiagTransport, dieAfter = Infinity) {
  const sent: { target: number; data: Bytes }[] = [];
  const t: DiagTransport = {
    name: inner.name,
    open: () => inner.open(),
    close: () => inner.close(),
    async request(target, data, timeoutMs) {
      sent.push({ target, data });
      if (sent.length > dieAfter) throw new TimeoutError("silent");
      return inner.request(target, data, timeoutMs);
    },
  };
  return { t, sent, client: new DiagClient(readOnly(t)) };
}

test("scan plan: enet covers 0x00-0xEF without the broadcast and tester addresses", () => {
  const p = scanPlan("enet");
  assert.deepEqual(p.range, [0x00, 0xef]);
  assert.equal(p.addresses.length, 239);
  assert.deepEqual(p.skipped, [0xdf]);
  assert.ok(p.addresses.includes(0x00) && p.addresses.includes(0x01) && p.addresses.includes(0xef));
  const wide = scanPlan("enet", { range: [0x00, 0xff] });
  assert.equal(wide.addresses.length, 239);
  assert.deepEqual(wide.skipped, [...ENET_EXCLUDED].sort((a, b) => a - b));
  assert.ok([0xdf, 0xf1, 0xf4].every((a) => !wide.addresses.includes(a)));
  assert.equal(scanPlan("enet", { quick: true }).addresses.length, 112);
  assert.ok(worstCaseScanMs(p.addresses.length) < 110_000);
});

test("scan plan: other adapters keep their old default and get no one-byte rules", () => {
  assert.deepEqual(scanPlan("other").range, [0x10, 0x7f]);
  assert.equal(scanPlan("other", { range: [0x7e0, 0x7e7] }).addresses.length, 8);
  assert.deepEqual(scanPlan("other", { range: [0xde, 0xf5] }).skipped, []);
  assert.deepEqual(scanPlan("other", { range: [0x10f0, 0x10f4] }).addresses, [0x10f0, 0x10f1, 0x10f2, 0x10f3, 0x10f4]);
});

test("scan plan: bad ranges are refused", () => {
  for (const range of [[5, 4], [-1, 3], [0, 0x100], [NaN, 4], [0xf0, 0xff], [0xdf, 0xdf]] as [number, number][]) {
    assert.throws(() => scanPlan("enet", { range }), RangeError, String(range));
  }
  assert.throws(() => scanPlan("enet", { range: [1, 2], quick: true }), /not both/);
});

test("HSFZ gateway: modules at 0x01 and 0xA0 are found, only 0x3E is sent, excluded addresses never", async () => {
  // modules sit on excluded addresses too: they must never be asked
  const vehicle = car(0x01, 0x12, 0xa0, 0xdf, 0xf1, 0xf4);
  const seen: { target: number; hex: string }[] = [];
  const real = vehicle.respond.bind(vehicle);
  vehicle.respond = (target, req) => {
    seen.push({ target, hex: Buffer.from(req).toString("hex") });
    return real(target, req);
  };
  const srv = await startSimHsfzServer(vehicle);
  const t = new HsfzTransport({ host: "127.0.0.1", port: srv.port });
  await t.open();
  try {
    const p = scanPlan("enet", { range: [0x00, 0xff] });
    let progress = 0;
    const r = await scanModules(new DiagClient(readOnly(t)), p.addresses, { timeoutMs: 15, checkEvery: 64, onPing: (_a, _m, _g, done) => (progress = done) });
    assert.deepEqual(r.alive, [0x01, 0x12, 0xa0]);
    assert.equal(r.complete, true);
    assert.equal(progress, 239);
    assert.ok(seen.every((x) => x.hex === "3e00" && !ENET_EXCLUDED.has(x.target)));
    assert.equal(new Set(seen.map((x) => x.target)).size, 239);
  } finally {
    await t.close();
    await srv.close();
  }
});

test("a silently dead link stops the scan early and timeouts never become modules", async () => {
  const w = wire(new SimTransport(car(0x01, 0x12, 0xa0)), 40);
  const found: number[] = [];
  await assert.rejects(
    () => scanModules(w.client, scanPlan("enet").addresses, { onPing: (a, _m, got) => void (got && found.push(a)) }),
    LinkLostError,
  );
  assert.deepEqual(found, [0x01, 0x12]);
  assert.ok(w.sent.length < 60, `sent ${w.sent.length}`);
  assert.ok(w.sent.every((x) => Buffer.from(x.data).equals(Buffer.from(testerPresent()))));
});

test("link check uses a known module when nothing in this pass has answered", async () => {
  const w = wire(new SimTransport(car(0x12)), 0);
  await assert.rejects(() => scanModules(w.client, [0x12], { knownAlive: [0x12] }), LinkLostError);
  const empty = await scanModules(wire(new SimTransport(new SimVehicle())).client, scanPlan("enet").addresses);
  assert.deepEqual(empty, { alive: [], complete: true });
});

test("shouldStop ends the scan and says it is incomplete", async () => {
  const w = wire(new SimTransport(car(0x01)));
  const r = await scanModules(w.client, scanPlan("enet").addresses, { shouldStop: () => w.sent.length >= 5 });
  assert.deepEqual(r, { alive: [0x01], complete: false });
  assert.equal(w.sent.length, 5);
});

test("a closed ENET connection is an error, not a row of silent addresses", async () => {
  const vehicle = car(0x01);
  const srv = await startSimHsfzServer(vehicle);
  const t = new HsfzTransport({ host: "127.0.0.1", port: srv.port });
  await t.open();
  const client = new DiagClient(readOnly(t));
  let pings = 0;
  try {
    await assert.rejects(
      () =>
        scanModules(client, scanPlan("enet").addresses, {
          timeoutMs: 100,
          onPing: () => {
            if (++pings === 5) void srv.close();
          },
        }),
      /ENET connection closed/,
    );
    assert.ok(pings < 20, `pings ${pings}`);
    // dropped between requests: still an error, never a timeout
    await assert.rejects(() => client.scanUds([0x01]), /ENET connection closed/);
  } finally {
    await t.close();
    await srv.close();
  }
});

test("the quoted worst case also covers the link checks", async () => {
  assert.equal(worstCaseScanMs(239), 239 * 300 + 8 * 4 * 1000);
  assert.equal(worstCaseScanMs(0), 0);
  // slowest scan that still finishes: silent everywhere, and the known module only answers the 4th ask
  let spent = 0;
  let asks = 0;
  const slow: DiagTransport = {
    name: "slow",
    open: async () => {},
    close: async () => {},
    async request(target, _data, timeoutMs = 0) {
      const checking = target !== 0x01;
      if (checking && ++asks % 4 === 0) {
        spent += timeoutMs;
        return Uint8Array.of(0x7e, 0x00);
      }
      spent += timeoutMs;
      throw new TimeoutError("silent");
    },
  };
  const addresses = Array.from({ length: 64 }, () => 0x01);
  await scanModules(new DiagClient(readOnly(slow)), addresses, { knownAlive: [0x12, 0x13] });
  assert.ok(spent <= worstCaseScanMs(addresses.length), `${spent} > ${worstCaseScanMs(addresses.length)}`);
  assert.ok(spent > addresses.length * 300);
});
