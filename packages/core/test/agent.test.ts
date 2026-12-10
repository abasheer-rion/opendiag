import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inspect } from "node:util";
import {
  AGENT_TOOLS,
  CarState,
  DEMO_CAR_VIN,
  EnetLink,
  LIVE_HISTORY,
  SimTransport,
  createAgentTools,
  demoCar,
  demoVehicle,
  redactForTool,
  startSimHsfzServer,
  transportReader,
} from "../src/index.ts";
import type { DiagTransport, ToolResult } from "../src/index.ts";

function rig() {
  let now = 1_000_000;
  const sent: number[][] = [];
  const base = new SimTransport(demoCar());
  const spy: DiagTransport = {
    name: "spy",
    open: () => base.open(),
    close: () => base.close(),
    request: (t, d) => (sent.push([t, ...d]), base.request(t, d)),
  };
  const state = new CarState({ reader: transportReader(spy), clock: () => now });
  return { base, sent, state, tools: createAgentTools({ state }), tick: (ms: number) => (now += ms) };
}

const data = <T = Record<string, unknown>>(r: ToolResult): T => {
  assert.ok(r.ok, r.ok ? "" : r.error);
  return r.data as T;
};

test("tools: the list is fixed, read-only and described with strict JSON schemas", () => {
  assert.deepEqual(AGENT_TOOLS.map((t) => t.name), ["connection_status", "run_doctor", "vehicle_info", "list_modules", "read_faults", "read_live", "explain_fault", "snapshot_summary"]);
  for (const t of AGENT_TOOLS) {
    assert.doesNotMatch(t.name, /clear|write|erase|reset|flash|restore|code|routine|security|raw|send|save|delete/i);
    assert.equal(t.parameters.type, "object");
    assert.equal(t.parameters.additionalProperties, false);
  }
});

test("tools: nothing is sent until a refresh is asked for, and answers show their age", async () => {
  const { base, sent, tools, tick } = rig();
  await base.open();
  for (const [name, args] of [["vehicle_info"], ["list_modules"], ["read_faults", { module: 0x12 }], ["read_live", { pids: [0x0c] }], ["snapshot_summary"], ["connection_status"], ["explain_fault", { code: "P0301" }]] as const) {
    data(await tools.call(name, args));
  }
  assert.deepEqual(sent, []);
  data(await tools.call("read_faults", { module: 0x12, refresh: true }));
  assert.equal(sent.length, 1);
  tick(30_000);
  const again = data<{ ageSeconds: number; faults: { code: string; meaning: string }[] }>(await tools.call("read_faults", { module: 0x12 }));
  assert.equal(again.ageSeconds, 30);
  assert.ok(again.faults.some((f) => f.code === "P0301" && f.meaning));
  assert.equal(sent.length, 1);
});

test("tools: a refresh that comes too soon is answered from memory", async () => {
  const { base, sent, tools, tick } = rig();
  await base.open();
  data(await tools.call("read_faults", { module: 0x12, refresh: true }));
  data(await tools.call("read_faults", { module: 0x12, refresh: true }));
  assert.equal(sent.length, 1);
  tick(10_000);
  data(await tools.call("read_faults", { module: 0x12, refresh: true }));
  assert.equal(sent.length, 2);
});

test("tools: other modules can only be read after they answered a scan, and only reads reach the car", async () => {
  const { base, sent, tools } = rig();
  await base.open();
  const early = await tools.call("read_faults", { module: 0x29, refresh: true });
  assert.ok(!early.ok && /list_modules/.test(early.error));
  assert.equal(sent.length, 0);
  const list = data<{ modules: { address: number }[] }>(await tools.call("list_modules", { refresh: true }));
  assert.equal(list.modules.length, 15);
  data(await tools.call("read_faults", { module: 0x29, refresh: true }));
  data(await tools.call("vehicle_info", { refresh: true }));
  data(await tools.call("read_live", { pids: [0x0c, 0x42], refresh: true }));
  for (const [target, sid] of sent) {
    assert.ok([0x01, 0x19, 0x22, 0x3e].includes(sid as number), `service ${sid}`);
    assert.ok((target as number) <= 0xef && target !== 0xdf);
  }
});

test("tools: bad arguments and unknown tools are refused before anything is sent", async () => {
  const { sent, tools } = rig();
  const bad: [string, unknown][] = [
    ["clear_faults", {}],
    ["read_faults", {}],
    ["read_faults", { module: 0xdf, refresh: true }],
    ["read_faults", { module: 0xf1, refresh: true }],
    ["read_faults", { module: "18" }],
    ["read_faults", { module: 0x12, clear: true }],
    ["read_faults", { module: 0x12, __proto__x: 1 }],
    ["read_live", { pids: [0x03] }],
    ["read_live", { pids: [] }],
    ["explain_fault", { code: "DROP" }],
    ["list_modules", { refresh: "yes" }],
    ["vehicle_info", []],
    ["run_doctor", {}],
  ];
  for (const [name, args] of bad) assert.equal((await tools.call(name, args)).ok, false, `${name} ${JSON.stringify(args)}`);
  assert.deepEqual(sent, []);
});

test("VIN: never in a tool result, a log line, JSON or an unasked export", async () => {
  const { base, state, tools } = rig();
  await base.open();
  const all: ToolResult[] = [];
  all.push(await tools.call("vehicle_info", { refresh: true }));
  all.push(await tools.call("snapshot_summary"));
  assert.equal(data<{ vin: string }>(all[0] as ToolResult).vin, "redacted");
  assert.equal(state.vin(), DEMO_CAR_VIN);
  for (const text of [JSON.stringify(all), JSON.stringify(state), inspect(state, { depth: 10, showHidden: true })]) {
    assert.ok(!text.includes(DEMO_CAR_VIN));
  }
  assert.equal(state.exportSnapshot().vin, undefined);
  assert.equal(state.exportSnapshot({ includeVin: true }).vin, DEMO_CAR_VIN);
  assert.deepEqual(redactForTool({ a: [`car ${DEMO_CAR_VIN} at 192.168.0.10`, `x${DEMO_CAR_VIN}x`] }, DEMO_CAR_VIN), { a: ["car [VIN] at [address]", "x[VIN]x"] });
  assert.equal(redactForTool(`unknown ${DEMO_CAR_VIN}`), "unknown [VIN]");
});

test("state: live history is a short ring, and a different VIN forgets the old car", () => {
  const state = new CarState();
  for (let i = 0; i < LIVE_HISTORY + 5; i++) state.recordLive([{ pid: 0x0c, name: "Engine speed", value: i, unit: "rpm" }]);
  assert.equal(state.history(0x0c).length, LIVE_HISTORY);
  assert.equal(state.history(0x0c)[0]?.value, 5);
  state.recordVin(DEMO_CAR_VIN);
  state.recordFaults(0x12, []);
  state.recordVin(DEMO_CAR_VIN.slice(0, 16) + "2");
  assert.deepEqual(state.exportSnapshot().faults, []);
  assert.deepEqual(state.history(0x0c), []);
});

test("state and tools never touch the disk", () => {
  for (const f of ["car-state.ts", "agent-tools.ts"]) {
    assert.doesNotMatch(readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8"), /node:fs|writeFile|appendFile|localStorage/);
  }
});

test("link: the no-reconnect view stops on a dropped link, a plain read comes back", async () => {
  let server = await startSimHsfzServer(demoVehicle());
  const port = server.port;
  const link = new EnetLink({ host: "127.0.0.1", port, backoffMs: [10] });
  try {
    await link.open();
    const lost = new Promise<void>((resolve) => link.on((e) => e.type === "state" && e.to === "lost" && resolve()));
    await server.close();
    await lost;
    server = await startSimHsfzServer(demoVehicle(), { port });
    const read = Uint8Array.of(0x22, 0xf1, 0x90);
    await assert.rejects(link.noReconnect().request(0x12, read), /connection closed/);
    assert.equal(link.stats.reconnects, 0);
    assert.equal((await link.request(0x12, read))[0], 0x62);
  } finally {
    await link.close();
    await server.close();
  }
});
