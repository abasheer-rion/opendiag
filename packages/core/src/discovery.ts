import dgram from "node:dgram";
import os from "node:os";
import { HSFZ_CTRL, HsfzDecoder, encodeHsfz } from "./hsfz.ts";
import { classifyAddress, parseIdentText } from "./link-trust.ts";
import type { CarIdentity } from "./link-trust.ts";
import type { Bytes } from "./util.ts";
import { ascii } from "./util.ts";

/**
 * Find ENET adapters with one HSFZ identification datagram (UDP 6811) per local IPv4 interface,
 * or to one host typed by the owner. The subnet is never walked address by address.
 *
 * The request and reply layouts are NOT verified on a car: public pages name the port but not the
 * bytes (see docs/research/deep/bmw-enet-hsfz-wire-protocol.md, section 3).
 */
export const HSFZ_DISCOVERY_PORT = 6811;
export const DISCOVERY_WAIT_MS = 1500;

export interface LocalInterface {
  name: string;
  address: string;
  netmask: string;
  /** 169.254.x.x: the computer gave itself an address because no router handed one out. */
  linkLocal: boolean;
}

export interface FoundAdapter {
  host: string;
  /** Diagnostic address the reply names, when it names one. */
  diagAddress?: number;
}

export function localInterfaces(all: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): LocalInterface[] {
  const out: LocalInterface[] = [];
  for (const [name, list] of Object.entries(all)) {
    for (const i of list ?? []) {
      // A /32 address is a VPN tunnel: nothing to broadcast to.
      if (i.family !== "IPv4" || i.internal || i.netmask === "255.255.255.255") continue;
      out.push({ name, address: i.address, netmask: i.netmask, linkLocal: i.address.startsWith("169.254.") });
    }
  }
  return out;
}

export function directedBroadcast(address: string, netmask: string): string {
  const m = netmask.split(".").map(Number);
  return address.split(".").map((a, i) => (Number(a) | (~(m[i] ?? 255) & 0xff)) & 0xff).join(".");
}

export const discoveryRequest = (): Bytes => encodeHsfz(HSFZ_CTRL.IDENT, new Uint8Array(0));

/** Read a reply. The VIN it may carry is deliberately not kept. */
export function parseDiscoveryReply(datagram: Bytes, host: string): FoundAdapter | undefined {
  let frames;
  try {
    frames = new HsfzDecoder().push(datagram);
  } catch {
    return undefined;
  }
  const f = frames.find((x) => x.control === HSFZ_CTRL.IDENT && x.payload.length > 0);
  if (!f) return undefined;
  const diag = /DIAGADR([0-9A-F]{2})/i.exec(ascii(f.payload))?.[1];
  return diag === undefined ? { host } : { host, diagAddress: parseInt(diag, 16) };
}

export interface DiscoveryOptions {
  /** Ask only this address, instead of broadcasting. */
  host?: string;
  port?: number;
  waitMs?: number;
  interfaces?: readonly LocalInterface[];
}

/**
 * Whose answer to an identify message is heard. When one address was asked, only that address. Never an address
 * that is not on the local network: a broadcast can be answered by anyone, and a public source is not an adapter.
 */
export function mayAnswer(from: string, asked?: string): boolean {
  if (asked !== undefined && from !== asked) return false;
  const c = classifyAddress(from);
  return c !== "public" && c !== "invalid";
}

/**
 * Ask ONE adapter who it is (the same identify message discovery sends, to the one address) and read the answer's identity:
 * gateway address, hardware id and car number if it gives them. Used only to remember and compare, never shown or stored in the
 * clear. Undefined when it says nothing in time. Sends to no module.
 */
export async function identifyAdapter(host: string, opts: { port?: number; waitMs?: number; localAddress?: string } = {}): Promise<CarIdentity | undefined> {
  if (!mayAnswer(host)) return undefined;
  const s = dgram.createSocket("udp4");
  try {
    return await new Promise<CarIdentity | undefined>((resolve) => {
      const timer = setTimeout(() => resolve(undefined), opts.waitMs ?? 800);
      s.on("error", () => resolve(undefined));
      s.on("message", (msg, from) => {
        if (!mayAnswer(from.address, host)) return;
        try {
          for (const f of new HsfzDecoder().push(msg)) {
            const id = parseIdentText(ascii(f.payload));
            if (id.vin !== undefined || id.eid !== undefined || id.logical !== undefined) {
              clearTimeout(timer);
              return resolve(id);
            }
          }
        } catch {
          /* a bad datagram is ignored */
        }
      });
      // Bound to the one network the adapter is on when it is known, so the short-lived socket is not open on every network of this computer.
      s.bind({ port: 0, ...(opts.localAddress === undefined ? {} : { address: opts.localAddress }) }, () => s.send(discoveryRequest(), opts.port ?? HSFZ_DISCOVERY_PORT, host, () => undefined));
    });
  } finally {
    s.close();
  }
}

export async function discoverAdapters(opts: DiscoveryOptions = {}): Promise<FoundAdapter[]> {
  const port = opts.port ?? HSFZ_DISCOVERY_PORT;
  const found = new Map<string, FoundAdapter>();
  const sockets: dgram.Socket[] = [];
  const request = discoveryRequest();

  const ask = (bind: string | undefined, destinations: string[]): Promise<void> =>
    new Promise((resolve) => {
      const s = dgram.createSocket("udp4");
      sockets.push(s);
      // An interface that is down or refuses broadcast is skipped, not fatal.
      s.on("error", () => resolve());
      s.on("message", (msg, from) => {
        if (!mayAnswer(from.address, opts.host)) return;
        const a = parseDiscoveryReply(msg, from.address);
        if (a) found.set(a.host, a);
      });
      s.bind({ port: 0, ...(bind === undefined ? {} : { address: bind }) }, () => {
        if (opts.host === undefined) s.setBroadcast(true);
        for (const d of destinations) s.send(request, port, d, () => resolve());
      });
    });

  try {
    if (opts.host !== undefined) await ask(undefined, [opts.host]);
    else {
      const list = opts.interfaces ?? localInterfaces();
      const directed = [...new Set(list.map((i) => directedBroadcast(i.address, i.netmask)))];
      // One socket per interface so the broadcast leaves on that interface, and one unbound
      // socket so a reply that is itself broadcast is heard too.
      await Promise.all(list.map((i) => ask(i.address, ["255.255.255.255", directedBroadcast(i.address, i.netmask)])));
      if (directed.length > 0) await ask(undefined, directed);
    }
    await new Promise((r) => setTimeout(r, opts.waitMs ?? DISCOVERY_WAIT_MS));
  } finally {
    for (const s of sockets) {
      try {
        s.close();
      } catch {
        /* already closed */
      }
    }
  }
  return [...found.values()];
}

/** For "enet:auto": exactly one adapter, or a plain error. Never guesses between two. */
export async function findOneAdapter(opts: DiscoveryOptions = {}): Promise<string> {
  const found = await discoverAdapters(opts);
  if (found.length === 1) return (found[0] as FoundAdapter).host;
  if (found.length === 0) throw new Error("no ENET adapter answered discovery. Run: opendiag doctor, or give enet:HOST");
  throw new Error(`${found.length} adapters answered (${found.map((f) => f.host).join(", ")}). Choose one with enet:HOST`);
}
