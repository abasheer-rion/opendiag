import assert from "node:assert/strict";
import { test } from "node:test";
import { DesktopSession, createDispatcher } from "../../desktop/src/handlers.ts";
import { HsfzTransport, SimTransport, demoCar, demoVehicle, startSimHsfzServer } from "../../core/src/index.ts";
import type { OpenDiagApi } from "../src/data/bridge.ts";
import { getBridge } from "../src/data/bridge.ts";
import { DesktopSource, SCAN_CHUNK, connectDesktop, findAdapters, linkWord, listAdapters, runDoctor } from "../src/data/desktop-source.ts";
import { plainError } from "../src/data/errors.ts";
import { SimSession } from "../src/data/session.ts";
import type { ScanProgress } from "../src/data/session.ts";

/**
 * A stand-in for window.opendiag that goes through the real main-process dispatcher, including the
 * copy to plain data that the process boundary does. So these tests run the real allow-list too.
 */
function bridge(session = new DesktopSession()): { api: OpenDiagApi; calls: string[] } {
  const d = createDispatcher(session);
  const calls: string[] = [];
  const call = async (channel: string, args?: unknown): Promise<never> => {
    calls.push(channel);
    const copy = args === undefined ? undefined : JSON.parse(JSON.stringify(args));
    try {
      return JSON.parse(JSON.stringify((await d.invoke(channel, copy)) ?? null)) as never;
    } catch (e) {
      // Over the real bridge only the message arrives.
      throw new Error(e instanceof Error ? e.message : "failed");
    }
  };
  const api: OpenDiagApi = {
    listAdapters: () => call("adapters:list"),
    connect: (a) => call("session:connect", a),
    disconnect: () => call("session:disconnect"),
    scan: (a) => call("scan:run", a),
    readFaults: (a) => call("faults:read", a),
    vehicleInfo: () => call("vehicle:info"),
    vehicleOrder: (a) => call("vehicle:order", a),
    readLive: (a) => call("live:read", a),
    listSensors: () => call("live:sensors"),
    findAdapters: () => call("adapters:find"),
    runDoctor: (a) => call("doctor:run", a),
    linkStatus: () => call("link:status"),
  };
  return { api, calls };
}

const demoInner = () => new SimTransport(demoCar());

test("browser build: no bridge on the page means the simulator runs in the page", () => {
  assert.equal(getBridge({}), undefined);
  const s = new SimSession();
  assert.equal(s.kind, "browser-sim");
  assert.equal(s.sim, s, "the in-page simulator keeps its extra screens");
  assert.equal(s.caps.backups, true);
});

test("bridge present: it is the one the page gets", () => {
  const { api } = bridge();
  assert.equal(getBridge({ opendiag: api }), api);
});

test("adapter list: demo car, basic simulator and ENET come from the Mac app", async () => {
  const { api } = bridge();
  assert.deepEqual((await listAdapters(api)).map((a) => a.id), ["demo", "sim", "enet"]);
});

test("demo car through the bridge: VIN, facts, order, scan with progress and fault counts", async () => {
  const { api } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  assert.equal(s.kind, "bridge-sim");
  assert.equal(s.sim, undefined, "no in-page simulator in the Mac app");
  assert.match(await s.readVin(), /^WBA000/);

  const facts = await s.vinFacts();
  assert.equal(facts.find((f) => f.label === "Maker")?.value, "BMW AG");
  assert.ok(facts.some((f) => f.label === "Chassis candidate"), "chassis candidate comes from the order");

  const o = await s.order();
  assert.ok(o.ok);
  if (o.ok) {
    assert.ok(o.summary.chassis.length > 0);
    assert.ok(o.summary.options.some((x) => x.text !== "no description in our table"), "option text comes from our own table");
  }

  const seen: ScanProgress[] = [];
  const mods = await s.scan((p) => seen.push(p));
  assert.equal(mods.length, 15);
  const counts = Object.fromEntries(mods.filter((m) => m.faultCount).map((m) => [m.address, m.faultCount]));
  assert.deepEqual(counts, { 0x12: 3, 0x29: 1, 0x30: 1, 0x63: 1 });
  assert.ok(mods.every((m) => m.name.length > 0));
  assert.ok(mods.every((m) => !m.faultsUnreadable), "every module that answered can be asked for its faults");
  assert.deepEqual(mods.map((m) => m.address).slice(0, 3), [0x01, 0x0d, 0x10]);
  assert.equal(seen[0]?.phase, "addresses");
  assert.equal(seen.filter((p) => p.phase === "addresses").length, 1 + Math.ceil(240 / SCAN_CHUNK));
  assert.deepEqual(seen[seen.length - 1], { phase: "faults", done: 15, total: 15, found: 15 });
});

test("a second screen asking for the scan does not scan again", async () => {
  const { api, calls } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  await Promise.all([s.scan(), s.scan()]);
  await s.scan();
  assert.equal(calls.filter((c) => c === "scan:run").length, Math.ceil(240 / SCAN_CHUNK));
});

test("the bridge shows the same modules and faults as the in-page simulator", async () => {
  const { api } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  const mem = new SimSession();
  assert.deepEqual((await s.scan()).map((m) => [m.address, m.faultCount]), (await mem.scan()).map((m) => [m.address, m.faultCount]));
  const fa = (await s.faults(0x12)).map((f) => [f.code, f.kind, f.info?.meaning]);
  const fb = (await mem.faults(0x12)).map((f) => [f.code, f.kind, f.info?.meaning]);
  assert.deepEqual(fa, fb);
  assert.equal(fa.length, 3);
});

test("fault rows carry plain text from our own fault data", async () => {
  const { api } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  const rows = await s.faults(0x12);
  assert.ok(rows.some((f) => f.code === "P0301" && (f.info?.meaning.length ?? 0) > 5));
  assert.ok(rows.every((f) => f.statusLines.length > 0 && f.rawHex.length > 0));
});

test("live data comes back as plain text for the allowed gauges", async () => {
  const { api, calls } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  const rows = await s.live();
  assert.ok(rows.length >= 5);
  assert.ok(rows.every((r) => /^-?\d+(\.\d)? \S+/.test(r.value)), rows.map((r) => r.value).join(","));
  assert.ok(calls.includes("live:read"));
});

test("only the car-reading channels are ever used, whatever the screens do", async () => {
  const { api, calls } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  await s.readVin();
  await s.vinFacts();
  await s.order();
  await s.scan();
  await s.faults(0x12);
  await s.freezeFrame();
  await s.live();
  await s.disconnect();
  const allowed = new Set(["adapters:list", "session:connect", "session:disconnect", "scan:run", "faults:read", "vehicle:info", "vehicle:order", "live:read"]);
  for (const c of calls) assert.ok(allowed.has(c), c);
});

test("the source and the bridge have no way to clear or write", () => {
  const names = [...Object.getOwnPropertyNames(DesktopSource.prototype), ...Object.keys(bridge().api)];
  for (const n of names) assert.doesNotMatch(n, /clear|write|erase|reset|restore|flash|backup|save/i, n);
});

test("real car path: no order is asked for, and it says why", async () => {
  const server = await startSimHsfzServer(demoVehicle());
  try {
    const session = new DesktopSession((a) => new HsfzTransport({ host: a.host ?? "", ...(a.port === undefined ? {} : { port: a.port }) }));
    const { api, calls } = bridge(session);
    const s = await connectDesktop(api, { adapter: "enet", host: "127.0.0.1", port: server.port });
    assert.equal(s.kind, "enet");
    assert.match(s.label, /^ENET 127\.0\.0\.1:/);
    const o = await s.order();
    assert.equal(o.ok, false);
    if (!o.ok) assert.match(o.reason, /not confirmed/);
    assert.ok(!calls.includes("vehicle:order"), "nothing is sent to look for an order on a real car");
    assert.match(await s.readVin(), /^[A-Z0-9]{17}$/);
    await s.disconnect();
  } finally {
    await server.close();
  }
});

test("ENET cable flow: connect with no typed address finds the adapter and reads over HSFZ", async () => {
  const server = await startSimHsfzServer(demoVehicle());
  try {
    const session = new DesktopSession(
      (a) => new HsfzTransport({ host: a.host ?? "", port: server.port }),
      { find: async () => [{ host: "127.0.0.1", diagAddress: 0x10 }] },
    );
    const { api } = bridge(session);
    const s = await connectDesktop(api, { adapter: "enet" });
    assert.equal(s.kind, "enet");
    assert.equal(s.label, "ENET 127.0.0.1");
    assert.ok((await s.faults(0x12)).length > 0);
    assert.ok((await s.live([0x0c])).length === 1);
    await s.disconnect();
  } finally {
    await server.close();
  }
  const demo = await connectDesktop(bridge().api, { adapter: "demo" });
  assert.match(demo.label, /^SIMULATED:/);
});

test("errors on connect are plain: refused, not found, not a local address", async () => {
  const failing = (msg: string) => bridge(new DesktopSession(() => ({ name: "x", open: () => Promise.reject(new Error(msg)), close: async () => {}, request: async () => new Uint8Array() })));
  await assert.rejects(connectDesktop(failing("connect ECONNREFUSED 192.168.0.10:6801").api, { adapter: "enet", host: "192.168.0.10" }), /adapter refused the connection/i);
  await assert.rejects(connectDesktop(failing("connect to 192.168.0.10:6801 timed out").api, { adapter: "enet", host: "192.168.0.10" }), /Adapter not found/);
  await assert.rejects(connectDesktop(bridge().api, { adapter: "enet", host: "8.8.8.8" }), /local network address/);
});

test("a link that drops mid-read says so in plain words", async () => {
  let dead = false;
  const { api } = bridge(new DesktopSession(() => {
    const inner = demoInner();
    return { name: "x", open: () => inner.open(), close: () => inner.close(), request: (t, d) => (dead ? Promise.reject(new Error("ENET connection closed")) : inner.request(t, d)) };
  }));
  const s = await connectDesktop(api, { adapter: "demo" });
  await s.readVin();
  dead = true;
  await assert.rejects(s.faults(0x12), /Link lost/);
  await assert.rejects(s.live(), /Link lost/);
});

test("a scan that loses the link stops and says so, and a failed scan is not remembered", async () => {
  let n = 0;
  const { api } = bridge(new DesktopSession(() => {
    const inner = demoInner();
    return { name: "x", open: () => inner.open(), close: () => inner.close(), request: (t, d) => (++n > 40 ? Promise.reject(new Error("ENET connection closed")) : inner.request(t, d)) };
  }));
  const s = await connectDesktop(api, { adapter: "demo" });
  await assert.rejects(s.scan(), /Link lost/);
  n = -1000;
  assert.equal((await s.scan()).length, 15);
});

test("reads before connecting give a plain message", async () => {
  await assert.rejects(bridge().api.vehicleInfo().catch((e: unknown) => { throw new Error(plainError(e)); }), /Not connected/);
});

test("plainError: known failures become one plain sentence", () => {
  const cases: [string, RegExp][] = [
    ["connect ECONNREFUSED 10.0.0.2:6801", /refused the connection/],
    ["connect EHOSTUNREACH 10.0.0.2:6801", /Adapter not found/],
    ["connect to 10.0.0.2:6801 timed out", /Adapter not found/],
    ["ENET connection closed", /Link lost/],
    ["connection lost: modules that answered before are now silent; scan stopped", /Link lost/],
    ["read ECONNRESET", /Link lost/],
    ["not connected: pick an adapter first", /Not connected/],
    ["negative response to 0x22: 0x31 requestOutOfRange", /car refused that read/],
    ["write blocked: this link is read-only", /only reads/],
  ];
  for (const [raw, re] of cases) assert.match(plainError(new Error(raw)), re, raw);
  assert.match(plainError(new Error("no answer within 2000 ms"), "read"), /did not answer/);
  assert.match(plainError(new Error("timed out"), "connect"), /Adapter not found/);
  assert.equal(plainError("odd"), "odd");
  assert.equal(plainError(new Error("")), "Something went wrong.");
  for (const [raw] of cases) assert.equal(plainError(new Error(plainError(new Error(raw)))), plainError(new Error(raw)));
});

test("leaving the car mid-scan stops the scan, so it cannot keep reading on the next connection", async () => {
  const { api, calls } = bridge();
  const s = await connectDesktop(api, { adapter: "demo" });
  const scan = s.scan();
  const rejected = assert.rejects(scan, /Disconnected/);
  await s.disconnect();
  await rejected;
  const sent = calls.filter((c) => c === "scan:run").length;
  assert.ok(sent < Math.ceil(240 / SCAN_CHUNK), "the scan did not run to the end");
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(calls.filter((c) => c === "scan:run").length, sent, "nothing more is sent after leaving");
});

test("find, doctor and the header word go through the bridge", async () => {
  const { api } = bridge(new DesktopSession(undefined, {
    find: async () => [{ host: "169.254.9.9" }],
    doctor: async (o) => ({ ok: true, host: o.host ?? null, checks: [] }),
  }));
  assert.deepEqual(await findAdapters(api), [{ host: "169.254.9.9" }]);
  assert.equal((await runDoctor(api)).host, null);
  assert.equal(linkWord(await api.linkStatus()), null);
  const base = { connected: true, adapter: "enet" as const, stats: null };
  assert.deepEqual(linkWord({ ...base, state: "ready" }), { word: "Linked", tone: "ok" });
  assert.deepEqual(linkWord({ ...base, state: "degraded" }), { word: "Weak", tone: "bad" });
  assert.deepEqual(linkWord({ ...base, state: "lost" }), { word: "Lost", tone: "bad" });
  assert.equal(linkWord({ ...base, adapter: "sim", state: "ready" }), null);
});
