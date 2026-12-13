/**
 * Runs in the window's isolated world. Exposes twelve fixed read-only calls and nothing else:
 * no ipcRenderer, no generic "send this channel" function. Each call below names its own channel
 * as a literal string. A test checks every literal is in the main process allow-list.
 *
 * This file must stay self-contained (a sandboxed preload can only load "electron").
 */
const { contextBridge, ipcRenderer } = require("electron") as typeof import("electron");

type Reply = { ok: true; data: unknown } | { ok: false; error: string };

async function call(channel: string, args?: unknown): Promise<unknown> {
  const r = (await ipcRenderer.invoke(channel, args)) as Reply;
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

const api = Object.freeze({
  listAdapters: () => call("adapters:list"),
  connect: (args: { adapter: "sim" | "demo" | "enet"; host?: string; port?: number }) => call("session:connect", args),
  disconnect: () => call("session:disconnect"),
  scan: (args?: { quick?: boolean; range?: [number, number] }) => call("scan:run", args),
  readFaults: (args?: { target?: number }) => call("faults:read", args),
  vehicleInfo: () => call("vehicle:info"),
  vehicleOrder: (args: { target: number; did: number }) => call("vehicle:order", args),
  readLive: (args: { pids: number[] }) => call("live:read", args),
  listSensors: () => call("live:sensors"),
  findAdapters: () => call("adapters:find"),
  runDoctor: (args?: { host?: string; port?: number }) => call("doctor:run", args),
  linkStatus: () => call("link:status"),
});

contextBridge.exposeInMainWorld("opendiag", api);
