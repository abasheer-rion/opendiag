import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { EnetLink, HsfzTransport, SIM_ORDER_DID, demoVehicle, startSimHsfzServer } from "../../core/src/index.ts";
import type { DiagTransport, DoctorOptions, DoctorResult } from "../../core/src/index.ts";
import { ALLOWED_CHANNELS, CHANNELS, FORBIDDEN_CHANNEL_WORDS, IpcRejected, isLocalIpv4 } from "../src/contract.ts";
import { DesktopSession, createDispatcher, handleIpc, openTransport } from "../src/handlers.ts";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const read = (f: string) => readFileSync(join(src, f), "utf8");

const sim = () => createDispatcher();
const rejects = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, (e) => e instanceof IpcRejected && re.test(e.message));

test("allow-list is exactly the eleven read-only calls", () => {
  assert.deepEqual([...ALLOWED_CHANNELS].sort(), ["adapters:find", "adapters:list", "doctor:run", "faults:read", "link:status", "live:read", "live:sensors", "scan:run", "session:connect", "session:disconnect", "vehicle:info", "vehicle:order"]);
  assert.ok(Object.isFrozen(ALLOWED_CHANNELS));
});

test("no channel name mentions clear, write or any other changing action", () => {
  for (const c of ALLOWED_CHANNELS) assert.doesNotMatch(c, FORBIDDEN_CHANNEL_WORDS, c);
});

test("unknown channels are rejected, including clear and write names and prototype tricks", async () => {
  const d = sim();
  const names = [
    "faults:clear", "clear", "dtc:clear", "session:write", "write", "coding:write", "backup:restore", "ecu:reset", "uds:raw",
    "", " faults:read", "FAULTS:READ", "faults:read ", "faults:read\n", "__proto__", "constructor", "toString", "hasOwnProperty",
  ];
  for (const n of names) await rejects(d.invoke(n, {}), /unknown channel/);
  for (const n of [undefined, null, 1, {}, [], ["faults:read"], { toString: () => "faults:read" }, Symbol.iterator]) {
    await rejects(d.invoke(n, undefined), /unknown channel/);
  }
});

test("a rejected call never reaches an adapter", async () => {
  let made = 0;
  const d = createDispatcher(new DesktopSession(() => { made++; throw new Error("must not be called"); }));
  await rejects(d.invoke("faults:clear", {}), /unknown channel/);
  await rejects(d.invoke("session:connect", { adapter: "serial" }), /unknown adapter/);
  assert.equal(made, 0);
});

test("handleIpc returns a short message, never a stack", async () => {
  const r = await handleIpc(sim(), "faults:clear", {});
  assert.deepEqual(r, { ok: false, error: "unknown channel" });
});

test("arguments: extra or unexpected fields are refused, so a stray clear flag cannot ride along", async () => {
  const d = sim();
  await rejects(d.invoke("session:connect", { adapter: "sim", clear: true }), /unknown field "clear"/);
  await d.invoke("session:connect", { adapter: "sim" });
  await rejects(d.invoke("faults:read", { target: 0x12, clear: true }), /unknown field/);
  await rejects(d.invoke("faults:read", { write: [1] }), /unknown field/);
  await rejects(d.invoke("scan:run", { quick: true, from: 0 }), /unknown field/);
  await rejects(d.invoke("vehicle:order", { target: 0x40, did: 1, service: 0x2e }), /unknown field/);
  await rejects(d.invoke("vehicle:info", { x: 1 }), /no arguments/);
  await rejects(d.invoke("adapters:list", { x: 1 }), /no arguments/);
  await rejects(d.invoke("session:disconnect", 1), /no arguments/);
});

test("arguments: wrong types and out-of-range values are refused", async () => {
  const d = sim();
  await d.invoke("session:connect", { adapter: "sim" });
  for (const bad of ["12", 0.5, -1, 0x0f, 0x80, 0xdf, 0xf4, NaN, Infinity, null, [], {}, true]) {
    await rejects(d.invoke("vehicle:order", { target: bad, did: 1 }), /target must be/);
  }
  // Faults can be read from any module the full scan finds (0x00 to 0xEF), never the broadcast or tester addresses.
  for (const bad of ["12", 0.5, -1, 0xdf, 0xf0, 0xf4, 0x100, NaN, Infinity, null, [], {}, true]) {
    await rejects(d.invoke("faults:read", { target: bad }), /target must be/);
  }
  // In range: gets past the checks (the basic simulator just has no module there, so it times out).
  for (const ok of [0x00, 0x01, 0x80, 0xef]) await assert.rejects(d.invoke("faults:read", { target: ok }), (e) => !(e instanceof IpcRejected));
  for (const bad of [-1, 0x10000, 1.5, "1", NaN, undefined]) await rejects(d.invoke("vehicle:order", { target: 0x40, did: bad }), /did must be/);
  await rejects(d.invoke("scan:run", { quick: "yes" }), /quick must be/);
  for (const bad of ["x", [], 5, Object.create({ adapter: "sim" }), new Map()]) await rejects(d.invoke("session:connect", bad), /must be an? (plain )?object/);
});

test("connect: ENET only to a local network address", async () => {
  for (const h of ["8.8.8.8", "example.com", "169.254.1.1.5", "192.168.0.256", "010.0.0.1", "192.169.0.1", "172.32.0.1", "0.0.0.0", "::1", "", "192.168.0.10:6801", "192.168.0.10 ", "localhost"]) {
    assert.equal(isLocalIpv4(h), false, h);
    await rejects(sim().invoke("session:connect", { adapter: "enet", host: h }), /local network address/);
  }
  for (const h of ["169.254.1.1", "192.168.0.10", "10.1.2.3", "172.16.0.1", "172.31.255.255", "127.0.0.1"]) assert.equal(isLocalIpv4(h), true, h);
  // No host is the auto-discovery cable flow, covered below; a typed host must be local.
  await rejects(sim().invoke("session:connect", { adapter: "sim", host: "10.0.0.1" }), /no host/);
});

test("reads need a connection first", async () => {
  const d = sim();
  for (const c of ["faults:read", "scan:run", "vehicle:info"]) await rejects(d.invoke(c, undefined), /not connected/);
  await rejects(d.invoke("vehicle:order", { target: 0x40, did: 1 }), /not connected/);
  await rejects(d.invoke("live:read", { pids: [0x0c] }), /not connected/);
});

test("simulator: list, connect, vehicle info, faults, scan, order, disconnect", async () => {
  const d = sim();
  const list = (await d.invoke("adapters:list", undefined)) as { id: string }[];
  assert.deepEqual(list.map((a) => a.id), ["demo", "sim", "enet"]);

  const c = (await d.invoke("session:connect", { adapter: "sim" })) as { connected: boolean; readOnly: boolean; name: string };
  assert.equal(c.connected, true);
  assert.equal(c.readOnly, true);
  assert.match(c.name, /read-only/);

  const v = (await d.invoke("vehicle:info", undefined)) as { vin: string; online: boolean };
  assert.match(v.vin, /^[A-Z0-9]{17}$/);
  assert.equal(v.online, false);

  const f = (await d.invoke("faults:read", undefined)) as { faults: { detail: { code: string } }[] };
  assert.ok(f.faults.some((x) => x.detail.code === "P0301"));
  await d.invoke("faults:read", { target: 0x12 });

  const s = (await d.invoke("scan:run", { quick: true })) as { range: number[]; modules: { address: string }[]; complete: boolean };
  assert.deepEqual(s.range, [0x10, 0x7f]);
  assert.equal(s.complete, true);
  assert.ok(s.modules.length > 0);

  const o = (await d.invoke("vehicle:order", { target: 0x40, did: SIM_ORDER_DID })) as { ok: boolean };
  assert.equal(o.ok, true);

  assert.deepEqual(await d.invoke("session:disconnect", undefined), { connected: false });
  await rejects(d.invoke("faults:read", undefined), /not connected/);
});

test("full scan stays inside the allowed ENET range and never sends to excluded addresses", async () => {
  const seen: number[] = [];
  const base = new DesktopSession((): DiagTransport => {
    const inner = openTransport({ adapter: "sim" });
    return { name: inner.name, open: () => inner.open(), close: () => inner.close(), request: (t, d, ms) => (seen.push(t), inner.request(t, d, ms)) };
  });
  const d = createDispatcher(base);
  await d.invoke("session:connect", { adapter: "sim" });
  const s = (await d.invoke("scan:run", {})) as { range: number[] };
  assert.deepEqual(s.range, [0x00, 0xef]);
  assert.ok(seen.length > 0);
  for (const a of seen) assert.ok(a <= 0xef && a !== 0xdf, `sent to 0x${a.toString(16)}`);
});

test("even if called directly, the session's transport refuses writes and clears", async () => {
  const sent: number[][] = [];
  const spy: DiagTransport = { name: "spy", open: async () => {}, close: async () => {}, request: async (_t, data) => (sent.push([...data]), Uint8Array.of(0x7e, 0x00)) };
  let seen: DiagTransport | undefined;
  const s = new DesktopSession(() => spy);
  await s.connect({ adapter: "sim" });
  // Reach the guarded transport the session holds, the way a future bug might.
  seen = (s as unknown as { transport: DiagTransport }).transport;
  for (const req of [[0x14, 0xff, 0xff, 0xff], [0x2e, 0xf1, 0x90, 1], [0x31, 1, 0xff, 0], [0x11, 1], [0x27, 1], [0x10, 0x03], [0x04], [0x2f, 1, 2, 3], [0x34, 0]]) {
    assert.throws(() => seen?.request(0x12, Uint8Array.from(req)), /read-only/, `0x${req[0]?.toString(16)}`);
  }
  assert.deepEqual(sent, []);
});

test("ENET against the built-in fake gateway: connect and read faults over a real socket", async () => {
  const server = await startSimHsfzServer(demoVehicle());
  try {
    const d = createDispatcher(new DesktopSession((a) => new HsfzTransport({ host: a.host ?? "", port: server.port })));
    const c = (await d.invoke("session:connect", { adapter: "enet", host: "127.0.0.1" })) as { connected: boolean };
    assert.equal(c.connected, true);
    const f = (await d.invoke("faults:read", { target: 0x12 })) as { faults: unknown[] };
    assert.ok(f.faults.length > 0);
    await d.invoke("session:disconnect", undefined);
  } finally {
    await server.close();
  }
});

test("ENET auto-connect: discovery finds the adapter, then faults, live and scan run over HSFZ", async () => {
  const server = await startSimHsfzServer(demoVehicle());
  try {
    const seen: (string | undefined)[] = [];
    const session = new DesktopSession(
      (a) => (seen.push(a.host), new HsfzTransport({ host: a.host ?? "", port: server.port })),
      { find: async () => [{ host: "127.0.0.1", diagAddress: 0x10 }] },
    );
    const d = createDispatcher(session);
    const c = (await d.invoke("session:connect", { adapter: "enet" })) as { connected: boolean; host?: string };
    assert.equal(c.connected, true);
    assert.equal(c.host, "127.0.0.1");
    assert.deepEqual(seen, ["127.0.0.1"]);
    const f = (await d.invoke("faults:read", { target: 0x12 })) as { faults: unknown[] };
    assert.ok(f.faults.length > 0);
    const live = (await d.invoke("live:read", { pids: [0x0c] })) as { pid: number; value: number }[];
    assert.equal(live[0]?.pid, 0x0c);
    const scan = (await d.invoke("scan:run", { range: [0x10, 0x13] })) as { modules: { address: string }[] };
    assert.ok(scan.modules.some((m) => m.address === "0x12"));
    await d.invoke("session:disconnect", undefined);
  } finally {
    await server.close();
  }
});

test("ENET auto-connect: none, several, or only non-local answers are plain errors and connect to nothing", async () => {
  for (const [found, re] of [
    [[], /No ENET adapter answered/],
    [[{ host: "8.8.8.8" }], /No ENET adapter answered/],
    [[{ host: "169.254.1.1" }, { host: "192.168.0.10" }], /2 ENET adapters answered/],
  ] as const) {
    let made = 0;
    const d = createDispatcher(new DesktopSession(() => (made++, openTransport({ adapter: "sim" })), { find: async () => [...found] }));
    await rejects(d.invoke("session:connect", { adapter: "enet" }), re);
    assert.equal(made, 0);
  }
});

test("requests on one link are run one at a time", async () => {
  let active = 0;
  let overlap = false;
  const base = openTransport({ adapter: "sim" });
  const t: DiagTransport = {
    name: base.name,
    open: () => base.open(),
    close: () => base.close(),
    request: async (a, b, c) => {
      if (++active > 1) overlap = true;
      await new Promise((r) => setTimeout(r, 1));
      try {
        return await base.request(a, b, c);
      } finally {
        active--;
      }
    },
  };
  const d = createDispatcher(new DesktopSession(() => t));
  await d.invoke("session:connect", { adapter: "sim" });
  await Promise.all([d.invoke("faults:read", undefined), d.invoke("vehicle:info", undefined), d.invoke("faults:read", { target: 0x12 })]);
  assert.equal(overlap, false);
});

test("source: the preload exposes only allow-listed channels and no raw ipcRenderer", () => {
  const text = read("preload.cts");
  const used = [...text.matchAll(/call\(\s*"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)].sort(), [...ALLOWED_CHANNELS].sort());
  assert.doesNotMatch(text, /exposeInMainWorld\([^)]*ipcRenderer/);
  assert.doesNotMatch(text, /\bsend\s*\(|\.on\s*\(|\.once\s*\(|\.sendSync|\.postMessage/);
  const exposed = text.slice(text.indexOf("exposeInMainWorld"));
  assert.doesNotMatch(exposed, /ipcRenderer/);
  assert.equal([...text.matchAll(/exposeInMainWorld\(/g)].length, 1);
});

test("source: the main process registers exactly the allow-list and nothing that can change a car is imported", () => {
  const main = read("main.ts");
  assert.match(main, /for \(const channel of ALLOWED_CHANNELS\)/);
  assert.equal([...main.matchAll(/ipcMain\.(handle|on)\(/g)].length, 1);
  for (const f of ["main.ts", "handlers.ts", "preload.cts", "security.ts"]) {
    const text = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(text, /ClearingClient|client-clear|clearUdsDtcs|clearObdDtcs|writeDataByIdentifier|restore|saveBackup|createBackup|readOnlyExcept|store\.ts|backup-export|node:fs\b.*write|writeFile/i, f);
  }
  // The only core entry point is the index; the guard that makes the link read-only must be applied.
  const handlers = read("handlers.ts");
  assert.match(handlers, /const raw = this\.make\(a\);\s*const t = readOnly\(raw\);/);
  assert.doesNotMatch(handlers, /raw\.(request|open)\(/);
  assert.match(handlers, /readOnly\(this\.link\.noReconnect\(\)\)/);
});

test("channel table has no entry that was not reviewed", () => {
  assert.deepEqual(Object.keys(CHANNELS).sort(), ["adaptersList", "connect", "disconnect", "doctor", "faults", "find", "live", "scan", "sensors", "status", "vehicleInfo", "vehicleOrder"]);
});

test("live: only the short list of plain gauges and listed sensors can be asked for", async () => {
  const d = sim();
  await d.invoke("session:connect", { adapter: "demo" });
  const rows = (await d.invoke("live:read", { pids: [0x0c, 0x0d, 0x05] })) as { pid: number; name: string; value: number; unit: string }[];
  assert.deepEqual(rows.map((r) => r.pid), [0x0c, 0x0d, 0x05]);
  assert.ok(rows.every((r) => typeof r.value === "number" && r.name.length > 0));
  // Not on the list: raw OBD modes/PIDs, freeze frame, vehicle-specific values, anything out of range.
  for (const bad of [0x00, 0x01, 0x02, 0x03, 0x0a, 0x20, 0xf1, 0x100, -1, 1.5, "12", null]) {
    await rejects(d.invoke("live:read", { pids: [bad] }), /pid must be|not on the allowed list/);
  }
  await rejects(d.invoke("live:read", { pids: [] }), /short list/);
  await rejects(d.invoke("live:read", { pids: new Array(300).fill(0x0c) }), /short list/);
  await rejects(d.invoke("live:read", { pids: [0x0c], mode: 0x04 }), /unknown field "mode"/);
  await rejects(d.invoke("live:read", { pids: [0x0c], write: true }), /unknown field/);
  await rejects(d.invoke("live:read", {}), /short list/);
  await rejects(d.invoke("live:read", undefined), /must be an object/);
});

test("live: only OBD mode 01 reads reach the car", async () => {
  const sent: number[][] = [];
  const base = openTransport({ adapter: "demo" });
  const d = createDispatcher(new DesktopSession(() => ({ name: base.name, open: () => base.open(), close: () => base.close(), request: (t, data, ms) => (sent.push([...data]), base.request(t, data, ms)) })));
  await d.invoke("session:connect", { adapter: "demo" });
  await d.invoke("live:read", { pids: [0x0c, 0x42] });
  assert.deepEqual(sent, [[0x01, 0x0c], [0x01, 0x42]]);
});

test("scan: a slice of the range is allowed, and stays inside the ENET limits", async () => {
  const d = sim();
  await d.invoke("session:connect", { adapter: "demo" });
  const part = (await d.invoke("scan:run", { range: [0x10, 0x1f] })) as { range: number[]; modules: { address: string }[] };
  assert.deepEqual(part.range, [0x10, 0x1f]);
  assert.ok(part.modules.some((m) => m.address === "0x12"));
  for (const bad of [[0x10], [0x1f, 0x10], [0, 0xf0], [0, 0x100], [-1, 5], ["0", "5"], "0-5", [0, 5, 9], null]) {
    await rejects(d.invoke("scan:run", { range: bad }), /range|whole number|two numbers/);
  }
  await rejects(d.invoke("scan:run", { range: [0, 5], quick: true }), /not both/);
});

test("scan: the excluded tester and broadcast addresses are never sent, even inside a slice", async () => {
  const seen: number[] = [];
  const base = openTransport({ adapter: "demo" });
  const d = createDispatcher(new DesktopSession(() => ({ name: base.name, open: () => base.open(), close: () => base.close(), request: (t, data, ms) => (seen.push(t), base.request(t, data, ms)) })));
  await d.invoke("session:connect", { adapter: "demo" });
  await d.invoke("scan:run", { range: [0xd0, 0xef] });
  assert.ok(seen.length > 0);
  assert.ok(!seen.includes(0xdf));
});

test("demo car: connect, 15 modules, fault counts, order hint", async () => {
  const d = sim();
  const c = (await d.invoke("session:connect", { adapter: "demo" })) as { orderHint: { target: number; did: number } | null; readOnly: boolean };
  assert.equal(c.readOnly, true);
  assert.ok(c.orderHint);
  const s = (await d.invoke("scan:run", {})) as { modules: unknown[] };
  assert.equal(s.modules.length, 15);
  const o = (await d.invoke("vehicle:order", c.orderHint)) as { ok: boolean };
  assert.equal(o.ok, true);
  await rejects(d.invoke("session:connect", { adapter: "demo", host: "10.0.0.1" }), /no host/);
  await rejects(d.invoke("session:connect", { adapter: "sim", port: 6801 }), /no host/);
});

test("connect: ENET port is optional and must be a real port", async () => {
  for (const bad of [0, 65536, -1, 1.5, "6801", NaN, null]) {
    await rejects(sim().invoke("session:connect", { adapter: "enet", host: "192.168.0.10", port: bad }), /port must be/);
  }
  const server = await startSimHsfzServer(demoVehicle());
  try {
    const d = createDispatcher();
    const c = (await d.invoke("session:connect", { adapter: "enet", host: "127.0.0.1", port: server.port })) as { connected: boolean; orderHint: unknown };
    assert.equal(c.connected, true);
    assert.equal(c.orderHint, null);
    await d.invoke("session:disconnect", undefined);
  } finally {
    await server.close();
  }
});

test("a real car gets no order hint: the method is unconfirmed, so the app is never told where to look", async () => {
  const d = createDispatcher(new DesktopSession(() => openTransport({ adapter: "sim" })));
  const c = (await d.invoke("session:connect", { adapter: "enet", host: "127.0.0.1" })) as { orderHint: unknown };
  assert.equal(c.orderHint, null);
});

test("no channel, argument name or preload call can clear, write or reset (all of them, by name)", () => {
  const all = [...ALLOWED_CHANNELS, ...Object.keys(CHANNELS)];
  for (const n of all) assert.doesNotMatch(n, /clear|write|erase|reset|restore|flash|code(?!s)|routine|security/i, n);
  const preload = read("preload.cts");
  for (const m of preload.matchAll(/^\s{2}(\w+): /gm)) assert.doesNotMatch(m[1] as string, /clear|write|erase|reset|restore|flash/i, m[1]);
});

const DOCTOR_OK: DoctorResult = { ok: true, host: "192.168.0.10", checks: [{ id: "network", status: "ok", text: "fine" }] };

test("find: only local network addresses are passed on, and it takes no arguments", async () => {
  const d = createDispatcher(new DesktopSession(openTransport, { find: async () => [{ host: "169.254.9.9", diagAddress: 0x10 }, { host: "8.8.8.8" }] }));
  assert.deepEqual(await d.invoke("adapters:find", undefined), [{ host: "169.254.9.9", diagAddress: 0x10 }]);
  await rejects(d.invoke("adapters:find", { host: "10.0.0.1" }), /no arguments/);
});

test("doctor: only a local address and a real port are accepted", async () => {
  const seen: DoctorOptions[] = [];
  const d = createDispatcher(new DesktopSession(openTransport, { doctor: async (o) => (seen.push(o), DOCTOR_OK) }));
  for (const bad of [{ host: "8.8.8.8" }, { host: "example.com" }, { host: 1 }, { port: 6801 }, { host: "10.0.0.1", port: 0 }, { host: "10.0.0.1", clear: true }, "x", []]) {
    await rejects(d.invoke("doctor:run", bad), /doctor|port must be|unknown field/);
  }
  assert.equal(seen.length, 0);
  assert.deepEqual(await d.invoke("doctor:run", undefined), DOCTOR_OK);
  await d.invoke("doctor:run", { host: "10.0.0.1", port: 7000 });
  assert.equal(seen[0]?.host, undefined);
  assert.deepEqual([seen[1]?.host, seen[1]?.port], ["10.0.0.1", 7000]);
});

test("status and doctor with an open ENET link: the link is paused for the checks and comes back", async () => {
  const server = await startSimHsfzServer(demoVehicle());
  try {
    let link: EnetLink | undefined;
    const states: string[] = [];
    const session = new DesktopSession((a) => (link = new EnetLink({ host: a.host ?? "", port: server.port })), {
      doctor: async (o) => (states.push(`${link?.state} ${o.host}`), DOCTOR_OK),
    });
    const d = createDispatcher(session);
    assert.deepEqual(await d.invoke("link:status", undefined), { connected: false, adapter: null, state: "idle", stats: null });
    await d.invoke("session:connect", { adapter: "enet", host: "127.0.0.1" });
    await d.invoke("doctor:run", {});
    assert.deepEqual(states, ["closed 127.0.0.1"]);
    await d.invoke("faults:read", { target: 0x12 });
    const s = (await d.invoke("link:status", undefined)) as { state: string; adapter: string; stats: { requests: number } };
    assert.deepEqual([s.state, s.adapter], ["ready", "enet"]);
    assert.ok(s.stats.requests > 0);
    await rejects(d.invoke("link:status", { reset: true }), /no arguments/);
    await d.invoke("session:disconnect", undefined);
  } finally {
    await server.close();
  }
});

test("what was read is kept in memory for this connection only", async () => {
  const session = new DesktopSession();
  const d = createDispatcher(session);
  await d.invoke("session:connect", { adapter: "demo" });
  await d.invoke("vehicle:info", undefined);
  await d.invoke("faults:read", { target: 0x12 });
  await d.invoke("scan:run", { range: [0x00, 0x1f] });
  await d.invoke("live:read", { pids: [0x0c] });
  const snap = session.state.exportSnapshot();
  assert.equal(snap.vin, undefined);
  assert.equal(snap.faults[0]?.address, 0x12);
  assert.ok(snap.modules && !snap.modules.value.complete);
  assert.equal(snap.live[0]?.samples.length, 1);
  await d.invoke("session:disconnect", undefined);
  assert.deepEqual([session.state.vin(), session.state.exportSnapshot().faults], [undefined, []]);
});

test("sensors: the car's own list is offered, and only listed sensors are read", async () => {
  const d = createDispatcher();
  await d.invoke("session:connect", { adapter: "demo" });
  const list = (await d.invoke("live:sensors", undefined)) as { pid: number; name: string }[];
  assert.ok(list.length > 0);
  const rows = (await d.invoke("live:read", { pids: list.map((x) => x.pid) })) as { pid: number }[];
  assert.deepEqual(rows.map((r) => r.pid), list.map((x) => x.pid));
  assert.ok(!list.some((x) => x.pid === 0xa6));
  await rejects(d.invoke("live:read", { pids: [0xa6] }), /not on the allowed list/);
});
