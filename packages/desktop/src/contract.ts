/**
 * The whole surface between the window and the car code: a short, fixed list of read-only calls.
 * No electron import here, so the tests run on plain Node.
 *
 * There is no clear, write, reset, restore or backup call in this list, and none can be added by
 * sending a different name: the main process only runs names found in CHANNELS, and every
 * argument is checked before anything touches an adapter.
 */

export const CHANNELS = {
  adaptersList: "adapters:list",
  connect: "session:connect",
  disconnect: "session:disconnect",
  scan: "scan:run",
  faults: "faults:read",
  vehicleInfo: "vehicle:info",
  vehicleOrder: "vehicle:order",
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

export type AdapterId = "sim" | "enet";

export interface ConnectArgs {
  adapter: AdapterId;
  /** ENET only. A private network address, for example 169.254.1.1 or 192.168.0.10. */
  host?: string;
}
export interface ScanArgs {
  quick: boolean;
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
  { id: "sim", label: "Simulator", needs: [], note: "Pretend car for trying things. Nothing leaves this computer." },
  { id: "enet", label: "WiFi or cable ENET", needs: ["host"], note: "BMW ENET adapter on your local network. Reads only." },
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
  onlyKeys(o, ["adapter", "host"], "connect");
  if (o.adapter === "sim") {
    if (o.host !== undefined) throw new IpcRejected("connect: the simulator takes no host");
    return { adapter: "sim" };
  }
  if (o.adapter === "enet") {
    if (typeof o.host !== "string" || !isLocalIpv4(o.host)) {
      throw new IpcRejected("connect: ENET needs a local network address such as 169.254.1.1 or 192.168.0.10");
    }
    return { adapter: "enet", host: o.host };
  }
  throw new IpcRejected("connect: unknown adapter");
}

export function parseScan(v: unknown): ScanArgs {
  const o = plainObject(v ?? {}, "scan");
  onlyKeys(o, ["quick"], "scan");
  if (o.quick !== undefined && typeof o.quick !== "boolean") throw new IpcRejected("scan: quick must be true or false");
  return { quick: o.quick === true };
}

/** The same one-byte read range the command line uses for reads. */
export function parseTarget(v: unknown, what: string): number {
  return int(v, what, 0x10, 0x7f);
}

export function parseFaults(v: unknown): FaultsArgs {
  const o = plainObject(v ?? {}, "faults");
  onlyKeys(o, ["target"], "faults");
  return o.target === undefined ? {} : { target: parseTarget(o.target, "target") };
}

export function parseOrder(v: unknown): OrderArgs {
  const o = plainObject(v, "order");
  onlyKeys(o, ["target", "did"], "order");
  return { target: parseTarget(o.target, "target"), did: int(o.did, "did", 0, 0xffff) };
}

export function parseNoArgs(v: unknown, what: string): void {
  if (v !== undefined && v !== null) throw new IpcRejected(`${what} takes no arguments`);
}
