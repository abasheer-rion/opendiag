/**
 * The whole surface between the window and the car code: a short, fixed list of read-only calls.
 * No electron import here, so the tests run on plain Node.
 *
 * There is no clear, write, reset, restore or backup call in this list, and none can be added by
 * sending a different name: the main process only runs names found in CHANNELS, and every
 * argument is checked before anything touches an adapter.
 */
import { LIVE_PIDS } from "../../core/src/car-state.ts";
import { isSensor } from "../../core/src/sensors.ts";

export const CHANNELS = {
  adaptersList: "adapters:list",
  connect: "session:connect",
  disconnect: "session:disconnect",
  scan: "scan:run",
  faults: "faults:read",
  vehicleInfo: "vehicle:info",
  vehicleOrder: "vehicle:order",
  live: "live:read",
  sensors: "live:sensors",
  find: "adapters:find",
  doctor: "doctor:run",
  status: "link:status",
} as const;

export type ChannelName = (typeof CHANNELS)[keyof typeof CHANNELS];

export const ALLOWED_CHANNELS: readonly string[] = Object.freeze(Object.values(CHANNELS));

export function isAllowedChannel(name: unknown): name is ChannelName {
  return typeof name === "string" && ALLOWED_CHANNELS.includes(name);
}

/** Words that must never appear in a channel name in this build. Checked by a test. */
export const FORBIDDEN_CHANNEL_WORDS = /clear|write|erase|reset|flash|restore|code|program|routine|security|session-control|backup|save|delete|remove|run-command|shell|spawn/i;

export class IpcRejected extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IpcRejected";
  }
}

export type AdapterId = "sim" | "demo" | "enet";

export interface ConnectArgs {
  adapter: AdapterId;
  /**
   * ENET only. A private network address, for example 169.254.1.1 or 192.168.0.10.
   * Left out means: find the adapter with the UDP discovery message and connect to the
   * one that answers (the normal ENET cable flow, where the address is not known ahead).
   */
  host?: string;
  /** ENET only. Left out means the standard ENET port (6801). */
  port?: number;
}
export interface ScanArgs {
  quick: boolean;
  /** Optional slice of the scan, so the window can show progress. Inside 0x00 to 0xEF. */
  range?: [number, number];
}
export interface LiveArgs {
  pids: number[];
}

/** The gauges shown first. Anything else must be on the list the connected car itself reported. */
export { LIVE_PIDS };

export interface DoctorArgs {
  /** Left out: the connected adapter, or find one. */
  host?: string;
  port?: number;
}

export interface LinkStatus {
  connected: boolean;
  adapter: AdapterId | null;
  state: "idle" | "finding" | "connecting" | "ready" | "degraded" | "lost" | "closed";
  /** ENET only. */
  stats: { requests: number; timeouts: number; reconnects: number; drops: number; lastMs: number } | null;
}
export interface FaultsArgs {
  /** Module address. Left out means the adapter's default module. */
  target?: number;
}
export interface OrderArgs {
  target: number;
  did: number;
}

export interface AdapterInfo {
  id: AdapterId;
  label: string;
  /** Names of the extra values needed to connect. */
  needs: string[];
  note: string;
}

export const ADAPTERS: readonly AdapterInfo[] = Object.freeze([
  { id: "demo", label: "SIMULATED: demo car (no car connected)", needs: [], note: "Pretend car with 15 modules, faults and live data. Nothing leaves this computer." },
  { id: "sim", label: "SIMULATED: basic car (no car connected)", needs: [], note: "Smallest pretend car. Nothing leaves this computer." },
  { id: "enet", label: "ENET cable or WiFi (real car)", needs: [], note: "BMW ENET adapter on your local network. Found automatically, or type its address. Reads only." },
]);

function plainObject(v: unknown, what: string): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new IpcRejected(`${what} must be an object`);
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) throw new IpcRejected(`${what} must be a plain object`);
  return v as Record<string, unknown>;
}

/** Unknown keys are refused, not ignored: a stray "clear: true" must not slip through unseen. */
function onlyKeys(o: Record<string, unknown>, allowed: readonly string[], what: string): void {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) throw new IpcRejected(`${what}: unknown field "${k}"`);
}

function int(v: unknown, what: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new IpcRejected(`${what} must be a whole number from ${min} to ${max}`);
  return v;
}

/**
 * ENET gateways sit on the local link. Only loopback, private and link-local IPv4 addresses are
 * accepted, so a window can never be told to talk to a host on the internet.
 */
export function isLocalIpv4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const parts = m.slice(1);
  if (parts.some((s) => (s.length > 1 && s.startsWith("0")) || Number(s) > 255)) return false;
  const a = Number(parts[0]);
  const b = Number(parts[1]);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

export function parseConnect(v: unknown): ConnectArgs {
  const o = plainObject(v, "connect");
  onlyKeys(o, ["adapter", "host", "port"], "connect");
  if (o.adapter === "sim" || o.adapter === "demo") {
    if (o.host !== undefined || o.port !== undefined) throw new IpcRejected("connect: the simulator takes no host");
    return { adapter: o.adapter };
  }
  if (o.adapter === "enet") {
    // No host: the main process finds the adapter by UDP discovery. A typed host must
    // still be a local network address; internet addresses are refused either way.
    if (o.host !== undefined && (typeof o.host !== "string" || !isLocalIpv4(o.host))) {
      throw new IpcRejected("connect: ENET needs a local network address such as 169.254.1.1 or 192.168.0.10");
    }
    const port = o.port === undefined ? undefined : int(o.port, "port", 1, 65535);
    return { adapter: "enet", ...(o.host === undefined ? {} : { host: o.host as string }), ...(port === undefined ? {} : { port }) };
  }
  throw new IpcRejected("connect: unknown adapter");
}

export function parseScan(v: unknown): ScanArgs {
  const o = plainObject(v ?? {}, "scan");
  onlyKeys(o, ["quick", "range"], "scan");
  if (o.quick !== undefined && typeof o.quick !== "boolean") throw new IpcRejected("scan: quick must be true or false");
  if (o.range === undefined) return { quick: o.quick === true };
  if (o.quick === true) throw new IpcRejected("scan: give a range or quick, not both");
  if (!Array.isArray(o.range) || o.range.length !== 2) throw new IpcRejected("scan: range must be two numbers");
  const lo = int(o.range[0], "range start", 0, 0xef);
  const hi = int(o.range[1], "range end", 0, 0xef);
  if (lo > hi) throw new IpcRejected("scan: range start is after its end");
  return { quick: false, range: [lo, hi] };
}

export function parseLive(v: unknown): LiveArgs {
  const o = plainObject(v, "live");
  onlyKeys(o, ["pids"], "live");
  const p = o.pids;
  if (!Array.isArray(p) || p.length === 0 || p.length > 0x100) throw new IpcRejected("live: pids must be a short list");
  const pids = p.map((x) => int(x, "pid", 0, 0xff));
  for (const x of pids) if (!isSensor(x)) throw new IpcRejected(`live: value 0x${x.toString(16)} is not on the allowed list`);
  return { pids: [...new Set(pids)] };
}

/** The same one-byte read range the command line uses for reads. */
export function parseTarget(v: unknown, what: string): number {
  return int(v, what, 0x10, 0x7f);
}

/**
 * Any module the full scan can find: 0x00 to 0xEF, minus the broadcast address 0xDF. The tester
 * range (0xF0 and up) is never a module. Reading faults is one request each, so this is safe.
 */
export function parseModuleAddress(v: unknown, what: string): number {
  const n = int(v, what, 0x00, 0xef);
  if (n === 0xdf) throw new IpcRejected(`${what} must be a whole number from 0 to 239, not 223`);
  return n;
}

export function parseFaults(v: unknown): FaultsArgs {
  const o = plainObject(v ?? {}, "faults");
  onlyKeys(o, ["target"], "faults");
  return o.target === undefined ? {} : { target: parseModuleAddress(o.target, "target") };
}

export function parseOrder(v: unknown): OrderArgs {
  const o = plainObject(v, "order");
  onlyKeys(o, ["target", "did"], "order");
  return { target: parseTarget(o.target, "target"), did: int(o.did, "did", 0, 0xffff) };
}

export function parseDoctor(v: unknown): DoctorArgs {
  const o = plainObject(v ?? {}, "doctor");
  onlyKeys(o, ["host", "port"], "doctor");
  if (o.host === undefined) {
    if (o.port !== undefined) throw new IpcRejected("doctor: a port needs an address");
    return {};
  }
  if (typeof o.host !== "string" || !isLocalIpv4(o.host)) throw new IpcRejected("doctor: give a local network address");
  return o.port === undefined ? { host: o.host } : { host: o.host, port: int(o.port, "port", 1, 65535) };
}

export function parseNoArgs(v: unknown, what: string): void {
  if (v !== undefined && v !== null) throw new IpcRejected(`${what} takes no arguments`);
}
