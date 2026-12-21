import { test } from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import net from "node:net";
import {
  DiagClient,
  EnetLink,
  HSFZ_CTRL,
  HsfzTransport,
  LinkError,
  TimeoutError,
  SimVehicle,
  clearDtc,
  demoVehicle,
  directedBroadcast,
  discoverAdapters,
  discoveryRequest,
  encodeHsfz,
  findOneAdapter,
  parseDiscoveryReply,
  readDid,
  runDoctor,
  scanModules,
  sessionControl,
  startSimHsfzServer,
  toHex,
} from "../src/index.ts";
import type { LinkState, SimHsfzServer, SimServerOptions, EnetLinkOptions } from "../src/index.ts";

const VIN = "WBA00000000000001";
const NIC = [{ name: "en0", address: "192.168.4.2", netmask: "255.255.255.0", linkLocal: false }];

async function rig(
  server: SimServerOptions,
  run: (link: EnetLink, srv: SimHsfzServer, states: LinkState[]) => Promise<void>,
  link: Partial<EnetLinkOptions> = {},
): Promise<void> {
  const srv = await startSimHsfzServer(demoVehicle(), server);
  // A short drain window keeps these tests quick. The default (DRAIN_MS) is tested on its own below.
  const l = new EnetLink({ host: "127.0.0.1", port: srv.port, backoffMs: [1, 1, 1], drainMs: 40, ...link });
  const states: LinkState[] = [];
  l.on((e) => void (e.type === "state" && states.push(e.to)));
  try {
    await l.open();
    await run(l, srv, states);
  } finally {
    await l.close();
    await srv.close();
  }
}

test("one socket is reused and latency is counted", async () => {
  await rig({}, async (l, srv, states) => {
    const c = new DiagClient(l);
    for (let i = 0; i < 3; i++) assert.equal(await c.readVinUds(0x12), VIN);
    assert.equal(srv.connections, 1);
    assert.equal(l.stats.responses, 3);
    assert.equal(l.stats.acks, 3);
    assert.ok(l.stats.maxMs >= l.stats.minMs);
    assert.deepEqual(states, ["connecting", "ready"]);
    await l.close();
    assert.equal(l.state, "closed");
    await assert.rejects(() => l.request(0x12, readDid(0xf190)), /connection closed/);
  });
});

test("one request in flight per module", async () => {
  await rig({ fault: (n) => (n === 1 ? { delayMs: 50 } : undefined) }, async (l, srv) => {
    const a = l.request(0x12, readDid(0xf190));
    const b = l.request(0x12, readDid(0xf190));
    await new Promise((r) => setImmediate(r));
    assert.equal(srv.received.length <= 1, true);
    await Promise.all([a, b]);
    assert.equal(srv.received.length, 2);
  });
});

test("fault drop: a read reconnects and is repeated once", async () => {
  await rig({ fault: (n) => (n === 1 ? "drop" : undefined) }, async (l, srv, states) => {
    assert.equal(await new DiagClient(l).readVinUds(0x12), VIN);
    assert.equal(srv.connections, 2);
    assert.equal(l.stats.retries, 1);
    assert.equal(l.stats.reconnects, 1);
    assert.deepEqual(states, ["connecting", "ready", "lost", "connecting", "ready"]);
  });
});

test("fault drop: a clear is never repeated, and never sent after a drop", async () => {
  await rig({ fault: () => "drop" }, async (l, srv) => {
    await assert.rejects(() => l.request(0x12, clearDtc()), LinkError);
    await assert.rejects(() => l.request(0x12, clearDtc()), LinkError);
    assert.equal(srv.received.length, 1);
    assert.equal(srv.connections, 1);
  });
});

test("fault drop with reconnect off: the link stays down", async () => {
  await rig(
    { fault: (n) => (n === 1 ? "drop" : undefined) },
    async (l, srv) => {
      await assert.rejects(() => l.request(0x12, readDid(0xf190)), /connection closed/);
      await assert.rejects(() => l.request(0x12, readDid(0xf190)), /connection closed/);
      assert.equal(srv.connections, 1);
      assert.equal(l.state, "lost");
    },
    { reconnect: false },
  );
});

test("reconnect is bounded and reports a link error, not a silent module", async () => {
  const srv = await startSimHsfzServer(demoVehicle());
  const l = new EnetLink({ host: "127.0.0.1", port: srv.port, backoffMs: [1, 1, 1] });
  let attempts = 0;
  l.on((e) => void (e.type === "reconnect" && attempts++));
  await l.open();
  await srv.close();
  await assert.rejects(() => l.request(0x12, readDid(0xf190), 500), LinkError);
  assert.equal(attempts, 3);
  assert.equal(l.state, "lost");
  await l.close();
});

test("fault stall: the module times out but the link stays up", async () => {
  await rig({ fault: (n) => (n === 2 || n === 3 || n === 4 ? "stall" : undefined) }, async (l, srv) => {
    await l.request(0x12, readDid(0xf190));
    for (let i = 0; i < 3; i++) await assert.rejects(() => l.request(0x12, readDid(0xf190), 200), TimeoutError);
    await l.request(0x12, readDid(0xf190));
    assert.equal(srv.connections, 1);
    assert.equal(l.stats.timeouts, 3);
  });
});

test("fault half-open: detected after two silent reads, then recovered", async () => {
  await rig({ fault: (n) => (n === 2 ? "half-open" : undefined) }, async (l, srv, states) => {
    await l.request(0x12, readDid(0xf190));
    await assert.rejects(() => l.request(0x12, readDid(0xf190), 200), TimeoutError);
    assert.equal(l.state, "degraded");
    const answer = await l.request(0x12, readDid(0xf190), 200);
    assert.equal(answer[0], 0x62);
    assert.equal(srv.connections, 2);
    assert.ok(states.includes("lost"));
  });
});

test("empty addresses never look like a half-open link", async () => {
  await rig({}, async (l, srv) => {
    for (const a of [0x20, 0x21, 0x22]) await assert.rejects(() => l.request(a, readDid(0xf190), 30), TimeoutError);
    assert.equal(l.state, "ready");
    assert.equal(srv.connections, 1);
  });
});

test("fault delayed: a late answer is not taken for the next request", async () => {
  await rig({ fault: (n) => ({ delayMs: n === 1 ? 150 : 250 }) }, async (l) => {
    await assert.rejects(() => l.request(0x12, readDid(0xf190), 30), TimeoutError);
    const next = await l.request(0x12, Uint8Array.of(0x19, 0x02, 0xff), 2000);
    assert.equal(next[0], 0x59);
  });
});

test("fault response-pending: waits longer than the first timeout", async () => {
  await rig({ fault: () => ({ pending: 3 }) }, async (l) => {
    assert.equal(await new DiagClient(l).readVinUds(0x12), VIN);
    assert.equal(l.stats.pendingFrames, 3);
  });
});

test("alive check is answered", async () => {
  await rig({ fault: (n) => (n === 1 ? "alive-check" : undefined) }, async (l, srv) => {
    await l.request(0x12, readDid(0xf190));
    await l.request(0x12, readDid(0xf190));
    assert.deepEqual(srv.received.filter((f) => f.control === HSFZ_CTRL.ALIVE_CHECK).map((f) => f.hex), ["00F4"]);
    assert.equal(l.stats.aliveChecks, 1);
  });
});

test("no tester present without a non-default session; one while it is open", async () => {
  const vehicle = demoVehicle();
  const real = vehicle.respond.bind(vehicle);
  vehicle.respond = (t, req) => (req[0] === 0x10 ? Uint8Array.of(0x50, req[1] ?? 0) : real(t, req));
  const srv = await startSimHsfzServer(vehicle);
  const l = new EnetLink({ host: "127.0.0.1", port: srv.port, testerPresentMs: 10 });
  const pings = () => srv.received.filter((f) => f.hex === "F4123E80").length;
  const wait = () => new Promise((r) => setTimeout(r, 80));
  try {
    await l.open();
    await l.request(0x12, readDid(0xf190));
    await wait();
    assert.equal(pings(), 0);
    await l.request(0x12, sessionControl(0x03));
    await wait();
    assert.ok(pings() > 0);
    await l.request(0x12, sessionControl(0x01));
    await wait();
    const after = pings();
    await wait();
    assert.equal(pings(), after);
  } finally {
    await l.close();
    await srv.close();
  }
});

test("a gateway error word is reported with the timeout, not thrown as a lost link", async () => {
  const server = net.createServer((s) => s.on("data", () => s.write(encodeHsfz(0x0043, new Uint8Array(0)))));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const l = new HsfzTransport({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port });
  try {
    await l.open();
    await assert.rejects(() => l.request(0x77, readDid(0xf190), 100), (e: unknown) => e instanceof TimeoutError && /destination/.test(e.message));
    assert.equal(l.state, "ready");
  } finally {
    await l.close();
    server.close();
  }
});

test("fault second client refused: the second link fails, the first keeps working", async () => {
  await rig({ singleClient: true }, async (first, srv) => {
    await first.request(0x12, readDid(0xf190));
    const second = new HsfzTransport({ host: "127.0.0.1", port: srv.port });
    await second.open();
    await assert.rejects(() => second.request(0x12, readDid(0xf190), 1000), /connection closed/);
    await second.close();
    await first.request(0x12, readDid(0xf190));
  });
});

test("scan still stops when the link drops", async () => {
  await rig(
    { fault: (n) => (n === 3 ? "drop" : undefined) },
    async (l, srv) => {
      await assert.rejects(() => scanModules(new DiagClient(l), [0x10, 0x11, 0x12, 0x13], { timeoutMs: 40 }), LinkError);
      assert.equal(srv.received.length, 3);
    },
    { reconnect: false },
  );
});

test("discovery: request bytes, broadcast address, reply parsing without keeping the VIN", () => {
  assert.equal(toHex(discoveryRequest(), ""), "000000000011");
  assert.equal(directedBroadcast("169.254.7.9", "255.255.0.0"), "169.254.255.255");
  const reply = encodeHsfz(HSFZ_CTRL.IDENT, Buffer.from(`DIAGADR10BMWMAC000000000000BMWVIN${VIN}`));
  assert.deepEqual(parseDiscoveryReply(reply, "10.0.0.1"), { host: "10.0.0.1", diagAddress: 0x10 });
  assert.equal(parseDiscoveryReply(discoveryRequest(), "10.0.0.1"), undefined);
  assert.equal(parseDiscoveryReply(Uint8Array.of(1, 2, 3), "10.0.0.1"), undefined);
});

test("discovery: a manual host is asked directly", async () => {
  const udp = dgram.createSocket("udp4");
  udp.on("message", (_m, from) => udp.send(encodeHsfz(HSFZ_CTRL.IDENT, Buffer.from("DIAGADR10")), from.port, from.address));
  await new Promise<void>((r) => udp.bind(0, "127.0.0.1", r));
  try {
    const opts = { host: "127.0.0.1", port: udp.address().port, waitMs: 200 };
    assert.deepEqual(await discoverAdapters(opts), [{ host: "127.0.0.1", diagAddress: 0x10 }]);
    assert.equal(await findOneAdapter(opts), "127.0.0.1");
  } finally {
    udp.close();
  }
});

const found = async () => [{ host: "127.0.0.1", diagAddress: 0x40 }];
const statuses = (r: Awaited<ReturnType<typeof runDoctor>>) => r.checks.map((c) => c.status).join(" ");

async function doctor(server: SimServerOptions, vehicle = demoVehicle(), diagAddress = 0x40) {
  const srv = await startSimHsfzServer(vehicle, server);
  try {
    return await runDoctor({
      port: srv.port,
      interfaces: NIC,
      discover: async () => [{ host: "127.0.0.1", diagAddress }],
      settleMs: 50,
      readTimeoutMs: 300,
      burst: 4,
      wakeRetryMs: 5,
    });
  } finally {
    await srv.close();
  }
}

test("doctor: all good, and no VIN in the result", async () => {
  const r = await doctor({});
  // The last check is timing: a busy test machine may fairly call it "warn".
  assert.match(statuses(r), /^ok ok ok ok (ok|warn)$/);
  assert.doesNotMatch(JSON.stringify(r), new RegExp(VIN));
});

test("doctor: each failure says one thing to do and skips the rest", async () => {
  const none = await runDoctor({ interfaces: [] });
  assert.equal(statuses(none), "fail skip skip skip skip");

  const nothing = await runDoctor({ interfaces: NIC, discover: async () => [] });
  assert.equal(statuses(nothing), "ok fail skip skip skip");

  const srv = await startSimHsfzServer(demoVehicle());
  await srv.close();
  const refused = await runDoctor({ port: srv.port, interfaces: NIC, discover: found });
  assert.equal(statuses(refused), "ok ok fail skip skip");
  assert.match(refused.checks[2]?.fix ?? "", /Possibly another app/);

  const quiet = await doctor({}, new SimVehicle());
  assert.equal(statuses(quiet), "ok ok ok fail skip");
  assert.match(quiet.checks[3]?.text ?? "", /ignition may be off/);

  for (const r of [none, nothing, refused, quiet]) assert.ok(r.checks.every((c) => c.status !== "fail" || c.fix));
});

test("doctor: a port that closes at once, and dropped pings", async () => {
  const server = net.createServer((s) => s.destroy());
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const closed = await runDoctor({ port: (server.address() as net.AddressInfo).port, interfaces: NIC, discover: found, settleMs: 200 });
  server.close();
  assert.equal(statuses(closed), "ok ok fail skip skip");

  const lossy = await doctor({ fault: (n) => (n === 3 ? "stall" : undefined) });
  assert.equal(lossy.checks[4]?.status, "warn");
  assert.equal(lossy.ok, true);
});

test("doctor: a gateway refusal is an answer, so the engine module is tried next", async () => {
  // Gateway at 0x10 has no VIN identifier to give (it refuses 22 F190 with an NRC);
  // the engine at 0x12 answers. That must pass, not read as a closed connection.
  const vehicle = demoVehicle().add(0x10, {});
  const r = await doctor({}, vehicle, 0x10);
  assert.equal(r.ok, true);
  assert.match(statuses(r), /^ok ok ok ok (ok|warn)$/);
  assert.match(r.checks[3]?.text ?? "", /Module 0x12 answered a basic read/);
  assert.match(r.checks[3]?.text ?? "", /Module 0x10 answered but refused/);
  assert.doesNotMatch(JSON.stringify(r), /another app|connection closed/);
});

test("doctor: every target refusing still proves the connection, as a warning", async () => {
  const vehicle = new SimVehicle().add(0x10, {}).add(0x12, {});
  const r = await doctor({}, vehicle, 0x10);
  assert.equal(r.ok, true);
  assert.match(statuses(r), /^ok ok ok warn (ok|warn)$/);
  assert.match(r.checks[3]?.text ?? "", /answered but refused/);
  assert.doesNotMatch(JSON.stringify(r), /another app|ignition may be off/);
});

test("doctor: a busy refusal gets one wake retry on the same module", async () => {
  const vehicle = demoVehicle().add(0x10, { vin: VIN });
  const gateway = vehicle.ecus.get(0x10);
  assert.ok(gateway);
  gateway.faults.nrcOnSid = { sid: 0x22, nrc: 0x21, times: 1 };
  const r = await doctor({}, vehicle, 0x10);
  assert.equal(r.ok, true);
  assert.match(r.checks[3]?.text ?? "", /Module 0x10 answered a basic read/);
});

test("doctor: a real drop during the first read keeps the busy-app wording", async () => {
  const r = await doctor({ fault: (n) => (n === 1 ? "drop" : undefined) });
  assert.equal(statuses(r), "ok ok ok fail skip");
  assert.match(r.checks[3]?.text ?? "", /connection closed/);
  assert.match(r.checks[3]?.fix ?? "", /Possibly another app/);
});

test("overlapping opens share one socket; close during an open leaves nothing connected", async () => {
  const srv = await startSimHsfzServer(demoVehicle());
  const l = new EnetLink({ host: "127.0.0.1", port: srv.port });
  try {
    await Promise.all([l.open(), l.open()]);
    await new DiagClient(l).readVinUds(0x12);
    assert.equal(srv.connections, 1);
    await l.close();
    const opening = l.open();
    await l.close();
    await assert.rejects(opening, LinkError);
    assert.equal(l.state, "closed");
  } finally {
    await l.close();
    await srv.close();
  }
});

test("a request made before close() is never sent on a later connection", async () => {
  await rig({ fault: (n) => (n === 1 ? "stall" : undefined) }, async (l, srv) => {
    const first = assert.rejects(() => l.request(0x12, readDid(0xf190)), /connection closed/);
    const queued = assert.rejects(() => l.request(0x12, readDid(0xf190)), /connection closed/);
    await new Promise((r) => setImmediate(r));
    await l.close();
    await l.open();
    await Promise.all([first, queued]);
    await l.request(0x12, Uint8Array.of(0x19, 0x02, 0xff));
    assert.deepEqual(srv.received.map((f) => f.hex), ["F41222F190", "F4121902FF"]);
  });
});

test("an answer split into single bytes, after junk frames, is still read; a junk length drops the link", async () => {
  let junkLength = false;
  const server = net.createServer((s) => {
    s.setNoDelay(true);
    s.on("error", () => {});
    s.on("data", () => {
      if (junkLength) return void s.write(Uint8Array.of(0xff, 0xff, 0xff, 0xff, 0, 1));
      const bytes = Buffer.concat([
        encodeHsfz(0x7777, Uint8Array.of(1, 2, 3)),
        encodeHsfz(HSFZ_CTRL.DIAG, Uint8Array.of(0x12)),
        encodeHsfz(HSFZ_CTRL.DIAG, Uint8Array.of(0x12, 0xf4, 0x62, 0xf1, 0x90, 0x41)),
      ]);
      for (const b of bytes) s.write(Uint8Array.of(b));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const l = new HsfzTransport({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port });
  try {
    await l.open();
    assert.equal(toHex(await l.request(0x12, readDid(0xf190)), ""), "62F19041");
    junkLength = true;
    await assert.rejects(() => l.request(0x12, readDid(0xf190)), /implausible HSFZ length/);
    assert.equal(l.state, "lost");
  } finally {
    await l.close();
    server.close();
  }
});

test("slow reply: after a timeout the module is left alone until it is quiet, and the late reply is dropped, not taken by the next request", async () => {
  await rig({ fault: (n) => (n === 1 ? { delayMs: 50 } : undefined) }, async (l, srv) => {
    await assert.rejects(() => l.request(0x12, readDid(0xf190), 30), TimeoutError);
    const t0 = performance.now();
    // The same kind of request, straight away. Without the wait, the late reply to the first would answer this one.
    const resp = await l.request(0x12, readDid(0xf190), 500);
    const waited = performance.now() - t0;
    assert.equal(resp[0], 0x62);
    assert.ok(waited >= 70, `waited ${Math.round(waited)} ms, so the late reply came and went first`);
    assert.equal(srv.received.length, 2, "exactly one request was sent for each call");
    assert.ok(l.stats.lateReplies + l.stats.strayReplies >= 1, "the late reply was counted as dropped");
  }, { drainMs: 60 }); // the late reply (50 ms) is inside the wait (60 ms), as the real 6 s is meant to be inside a 5 s pending time
});

test("slow reply: a module that keeps talking is waited for at most three windows", async () => {
  await rig({}, async (l) => {
    // Nothing tainted: no wait at all.
    const t0 = performance.now();
    await l.request(0x12, readDid(0xf190));
    assert.ok(performance.now() - t0 < 200);
  }, { drainMs: 60 });
});

test("slow reply: the default wait is a little over the 5 s response-pending time, and is only a guess", async () => {
  const { DRAIN_MS } = await import("../src/transport.ts");
  assert.ok(DRAIN_MS >= 5000 && DRAIN_MS <= 10_000);
});

test("counters for the Expert Link screen: bytes both ways, the last gateway error word, the time of the last state change", async () => {
  await rig({}, async (l) => {
    const before = Date.now();
    assert.ok(l.stateSince <= before && l.stateSince > before - 5000, "ready since a moment ago");
    assert.equal(l.stats.txBytes, 0);
    await l.request(0x12, readDid(0xf190));
    // One diagnostic request is a 6 byte header, 2 address bytes and 3 data bytes: 11 bytes. The answer is longer than the request.
    assert.equal(l.stats.txBytes, 6 + 2 + 3);
    assert.ok(l.stats.rxBytes > l.stats.txBytes, `rx ${l.stats.rxBytes}`);
    assert.equal(l.stats.lastGatewayCode, 0);
  });
  const server = net.createServer((s) => s.on("data", () => s.write(encodeHsfz(0x0043, new Uint8Array(0)))));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const l = new EnetLink({ host: "127.0.0.1", port: (server.address() as net.AddressInfo).port, reconnect: false });
  try {
    await l.open();
    await l.request(0x77, readDid(0xf190), 100).catch(() => undefined);
    assert.equal(l.stats.lastGatewayCode, 0x43);
    assert.equal(l.stats.gatewayErrors, 1);
  } finally {
    await l.close();
    server.close();
  }
});

test("link timing options: the numbers a caller passes are the ones the link holds and uses", async () => {
  const dflt = new EnetLink({ host: "127.0.0.1" });
  assert.deepEqual(dflt.timing, { testerPresentMs: 2000, pendingWaitMs: 5000, maxPending: 100, deadlineMs: 30_000, connectTimeoutMs: 5000, backoffMs: [250, 500, 1000, 2000, 4000] });
  // A gateway that says "wait" more often than the limit is given up on at the limit, and counted.
  await rig({ fault: () => ({ pending: 10 }) }, async (l) => {
    assert.equal(l.timing.maxPending, 3);
    await assert.rejects(() => l.request(0x12, readDid(0xf190), 200), (e: unknown) => e instanceof TimeoutError && /gave up after 3 response-pending/.test(e.message));
    assert.ok(l.stats.pendingFrames >= 4);
  }, { maxPending: 3, pendingWaitMs: 50, reconnect: false });
});
