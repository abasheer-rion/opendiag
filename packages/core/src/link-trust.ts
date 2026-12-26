import { createHash } from "node:crypto";
import { ascii } from "./util.ts";
import type { Bytes } from "./util.ts";
import { NEGATIVE_RESPONSE } from "./uds.ts";

/**
 * Trust rules for the link between the Mac and the adapter. Plain functions, no sockets, no network.
 *
 * What this can do: refuse an adapter address that is not on the local network, notice that the
 * adapter or the car changed, and notice answers that cannot be from the module we asked.
 * What it cannot do: the car's own diagnostic protocol has no login and no encryption on the wire.
 * Anyone who can put frames on the cable or the adapter's network can still talk to the car.
 * This only makes the software side hard to trick, and loud when something looks wrong.
 * See docs/design/pro-link-security.md.
 */

/* ------------------------------------------------------------------ address policy */

export type AddressClass = "link-local" | "private" | "loopback" | "public" | "invalid";

/** The ports an ENET or DoIP adapter listens on. Anything else is refused for a real adapter. */
export const ADAPTER_PORTS: readonly number[] = Object.freeze([6801, 13400]);

export interface AddressPolicy {
  /** Loopback is for the simulator and tests only. The shipped app turns it off. */
  allowLoopback: boolean;
  /** The ports an adapter may be on, or "any" (tests and the browser preview, which run their own pretend adapters). */
  ports: readonly number[] | "any";
  /** Tie the connection to the one network of this computer that the adapter is on, and ask the adapter who it is. The shipped app turns it on. */
  bindInterface: boolean;
}

/** What the shipped app uses. */
export const STRICT_POLICY: AddressPolicy = Object.freeze({ allowLoopback: false, ports: ADAPTER_PORTS, bindInterface: true });
/** Tests and the browser preview only. Public addresses and names are still refused. */
export const LAX_POLICY: AddressPolicy = Object.freeze({ allowLoopback: true, ports: "any", bindInterface: false });

function ipv4Class(h: string): AddressClass | undefined {
  const m = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return undefined;
  const p = m.slice(1);
  if (p.some((s) => (s.length > 1 && s.startsWith("0")) || Number(s) > 255)) return "invalid";
  const a = Number(p[0]);
  const b = Number(p[1]);
  if (a === 127) return "loopback";
  if (a === 169 && b === 254) return "link-local";
  if (a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)) return "private";
  return "public";
}

/** Eight 16-bit groups of an IPv6 literal, or undefined when it is not one. A zone ("%en0") is allowed and ignored. */
function ipv6Groups(h: string): number[] | undefined {
  const bare = h.replace(/%[0-9A-Za-z._~-]+$/, "");
  if (!/^[0-9a-fA-F:]+$/.test(bare) || !bare.includes(":") || bare.includes(":::")) return undefined;
  const halves = bare.split("::");
  if (halves.length > 2) return undefined;
  const take = (s: string): number[] | undefined => {
    if (s === "") return [];
    const parts = s.split(":");
    if (parts.some((x) => !/^[0-9a-fA-F]{1,4}$/.test(x))) return undefined;
    return parts.map((x) => parseInt(x, 16));
  };
  const head = take(halves[0] as string);
  const tail = halves.length === 2 ? take(halves[1] as string) : [];
  if (!head || !tail) return undefined;
  if (halves.length === 1) return head.length === 8 ? head : undefined;
  if (head.length + tail.length > 7) return undefined;
  return [...head, ...new Array<number>(8 - head.length - tail.length).fill(0), ...tail];
}

/** Which kind of address this literal is. Names, IPv4-mapped IPv6 and unique-local IPv6 are never accepted. */
export function classifyAddress(host: string): AddressClass {
  const v4 = ipv4Class(host);
  if (v4 !== undefined) return v4;
  const g = ipv6Groups(host);
  if (!g) return "invalid";
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return "loopback";
  if (((g[0] as number) & 0xffc0) === 0xfe80) return "link-local";
  return "public";
}

/** Plain reason an address and port may not be used, or undefined when they may. */
export function addressRefusal(host: string, port: number, policy: AddressPolicy = STRICT_POLICY): string | undefined {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return "that port is not valid";
  const c = classifyAddress(host);
  if (c === "invalid") return "an adapter must be given as a number address such as 169.254.1.1, not as a name";
  if (c === "public") return "that address is not on your local network, so it is not an adapter on a cable or a private network";
  if (c === "loopback") {
    if (!policy.allowLoopback) return "that address is this computer itself, not an adapter";
    return undefined;
  }
  if (policy.ports !== "any" && !policy.ports.includes(port)) return `port ${port} is not one an ENET or DoIP adapter uses (${policy.ports.join(" or ")})`;
  return undefined;
}

export type Resolver = (name: string) => Promise<readonly string[]>;

/**
 * The address to connect to, checked. A number address is checked as it is. A name is resolved ONCE through the
 * resolver given, every answer must pass, and the first one is returned: the caller connects to that number, never
 * to the name again, so a second lookup cannot send it somewhere else (DNS rebinding). With no resolver a name is
 * refused. The app passes none: adapters are typed as numbers.
 */
export async function pinAddress(host: string, port: number, policy: AddressPolicy = STRICT_POLICY, resolve?: Resolver): Promise<string> {
  let ips: readonly string[];
  if (classifyAddress(host) !== "invalid") ips = [host];
  else {
    if (!resolve) throw new Error(`Refused: ${addressRefusal(host, port, policy)}.`);
    ips = await resolve(host);
    if (ips.length === 0) throw new Error("Refused: the adapter's name did not resolve to any address.");
  }
  for (const ip of ips) {
    const why = addressRefusal(ip, port, policy);
    if (why !== undefined) throw new Error(`Refused: ${why}.`);
  }
  return ips[0] as string;
}

/**
 * The rules any web page that talks to an adapter (WebSerial, WebUSB, a WebSocket) must pass first. Today no OpenDiag web page
 * does that, and a test fails if one starts without this gate. Undefined means allowed.
 */
export function webLinkRefusal(i: { secureContext: boolean; userGesture: boolean; chosenByOwner: boolean; autoReconnect?: boolean; url?: string }): string | undefined {
  if (!i.secureContext) return "A page that is not on a secure address (https) may not talk to an adapter.";
  if (!i.userGesture) return "Talking to an adapter needs a click or a key press by the owner, not a script.";
  if (!i.chosenByOwner) return "The owner must pick the adapter in the browser's own device chooser.";
  if (i.autoReconnect === true) return "A page may not reconnect to an adapter by itself.";
  if (i.url !== undefined) {
    let u: URL;
    try {
      u = new URL(i.url);
    } catch {
      return "That is not a usable address.";
    }
    if (u.username !== "" || u.password !== "") return "An address with a user name or password in it is refused.";
    if (u.protocol === "ws:") {
      const c = classifyAddress(u.hostname.replace(/^\[|\]$/g, ""));
      if (c !== "private" && c !== "link-local") return "An unencrypted ws:// address is only allowed for an adapter on your own network, given as a number.";
    } else if (u.protocol !== "wss:") return "Only ws:// on your own network or wss:// is allowed.";
  }
  return undefined;
}

/* ------------------------------------------------------------------ the interface the adapter is reached on */

export interface Iface {
  name: string;
  address: string;
  netmask: string;
}

const ip4 = (s: string): number => s.split(".").reduce((n, x) => n * 256 + Number(x), 0);
const sameNet = (a: string, b: string, mask: string): boolean => ((ip4(a) & ip4(mask)) >>> 0) === ((ip4(b) & ip4(mask)) >>> 0);

export type IfacePick = { ok: true; local?: string; name?: string } | { ok: false; reason: string };

/**
 * Which of this computer's networks the adapter is on. The connection is bound to that one address, so it can
 * never leave through another network (a VPN, a second Wi-Fi). Loopback needs none. Zero matches, or more than
 * one match without the owner naming one, is refused, never guessed.
 */
export function pickInterface(host: string, ifaces: readonly Iface[], selected?: string): IfacePick {
  if (classifyAddress(host) === "loopback") return { ok: true };
  if (ipv4Class(host) === undefined) return { ok: true }; // an IPv6 link-local needs a zone the system picks; the policy has already checked it
  const hit = ifaces.filter((i) => ipv4Class(i.address) !== undefined && i.address !== host && sameNet(i.address, host, i.netmask));
  const chosen = selected === undefined ? hit : hit.filter((i) => i.address === selected);
  if (chosen.length === 1) return { ok: true, local: (chosen[0] as Iface).address, name: (chosen[0] as Iface).name };
  if (chosen.length === 0) {
    return { ok: false, reason: selected === undefined ? `none of this Mac's networks is on the same network as ${host}. Plug the adapter in with its cable and wait a few seconds` : "the network you picked is not on the same network as the adapter" };
  }
  return { ok: false, reason: `more than one of this Mac's networks reaches ${host} (${chosen.map((c) => c.name).join(", ")}). Unplug the others, or pick one` };
}

/** What kind of link this probably is. A guess from the address alone: the Mac does not tell us what hardware the network runs on. */
export type LinkKind = "cable" | "network" | "none";
export function guessLinkKind(host: string | undefined): LinkKind {
  if (host === undefined) return "none";
  const c = classifyAddress(host);
  if (c === "link-local") return "cable";
  if (c === "private") return "network";
  return "none";
}

/* ------------------------------------------------------------------ who the adapter and the car are */

export interface CarIdentity {
  vin?: string;
  /** Adapter or gateway hardware id (EID for DoIP, MAC for ENET). */
  eid?: string;
  logical?: number;
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const hex = (b: Bytes): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");

/**
 * A DoIP vehicle announcement or identification answer (ISO 13400-2): VIN 17, logical address 2, EID 6, GID 6, further action 1,
 * optional sync status 1. Undefined when it is not well formed: wrong length, a VIN with letters a VIN never has or
 * all one byte, a logical address of 0 or in the tester range 0x0E00 to 0x0FFF, an EID of all zeros or all 0xFF.
 */
export function parseVehicleAnnouncement(p: Bytes): { vin: string; logical: number; eid: string; gid: string } | undefined {
  if (p.length !== 32 && p.length !== 33) return undefined;
  const vin = ascii(p.subarray(0, 17));
  if (!VIN_RE.test(vin) || /^(.)\1{16}$/.test(vin)) return undefined;
  const logical = ((p[17] as number) << 8) | (p[18] as number);
  if (logical === 0 || (logical >= 0x0e00 && logical <= 0x0fff)) return undefined;
  const eid = p.subarray(19, 25);
  if (eid.every((x) => x === 0) || eid.every((x) => x === 0xff)) return undefined;
  return { vin, logical, eid: hex(eid), gid: hex(p.subarray(25, 31)) };
}

/** The text of an ENET identify answer: DIAGADRxx, a MAC and a VIN. Layout from public sources, not checked on a live car. */
export function parseIdentText(text: string): CarIdentity {
  const out: CarIdentity = {};
  const diag = text.match(/DIAGADR([0-9A-F]{2})/i)?.[1];
  const mac = text.match(/BMWMAC([0-9A-F]{12})/i)?.[1];
  const vin = text.match(/BMWVIN([A-HJ-NPR-Z0-9]{17})/i)?.[1];
  if (diag) out.logical = parseInt(diag, 16);
  if (mac && !/^(0{12}|F{12})$/i.test(mac)) out.eid = mac.toLowerCase();
  if (vin && !/^(.)\1{16}$/.test(vin)) out.vin = vin.toUpperCase();
  return out;
}

/** The adapter says one car, the car says another. Undefined when they agree or the adapter did not say. */
export function identityMismatch(announced: CarIdentity | undefined, vinFromCar: string): string | undefined {
  if (announced?.vin === undefined) return undefined;
  if (announced.vin.toUpperCase() !== vinFromCar.toUpperCase()) return "The adapter announced a different car number than the car itself gave. It may be a different device answering.";
  return undefined;
}

const sha = (s: string): string => createHash("sha256").update(`opendiag-link-pin-v1|${s}`).digest("hex");

export interface Pin {
  vin?: string;
  eid?: string;
  logical?: string;
  /** Day first seen, UTC. */
  since: string;
}

/** The identity as hashes. The car number, the adapter id and the address are not kept in the clear. */
export function hashIdentity(id: CarIdentity): Omit<Pin, "since"> {
  return {
    ...(id.vin === undefined ? {} : { vin: sha(`vin|${id.vin.toUpperCase()}`) }),
    ...(id.eid === undefined ? {} : { eid: sha(`eid|${id.eid.toLowerCase()}`) }),
    ...(id.logical === undefined ? {} : { logical: sha(`la|${id.logical}`) }),
  };
}

export const adapterKey = (host: string, port: number): string => sha(`addr|${host}|${port}`);

export interface PinStorage {
  read(): string | undefined;
  save(text: string): void;
}

export type PinField = "car number" | "adapter id" | "gateway address";
export type PinVerdict = { state: "new" | "same" } | { state: "changed"; fields: PinField[] };

/** Remembers, per adapter address, who answered last time. A change needs the owner's yes. */
export class PinBook {
  private readonly storage: PinStorage;
  constructor(storage: PinStorage) {
    this.storage = storage;
  }
  private load(): Record<string, Pin> {
    try {
      const j = JSON.parse(this.storage.read() ?? "{}") as unknown;
      if (typeof j !== "object" || j === null || Array.isArray(j)) return {};
      const out: Record<string, Pin> = {};
      for (const [k, v] of Object.entries(j)) {
        if (/^[0-9a-f]{64}$/.test(k) && typeof v === "object" && v !== null) out[k] = v as Pin;
      }
      return out;
    } catch {
      return {};
    }
  }
  check(key: string, id: CarIdentity): PinVerdict {
    const old = this.load()[key];
    if (!old) return { state: "new" };
    const now = hashIdentity(id);
    const fields: PinField[] = [];
    if (old.vin !== undefined && now.vin !== undefined && old.vin !== now.vin) fields.push("car number");
    if (old.eid !== undefined && now.eid !== undefined && old.eid !== now.eid) fields.push("adapter id");
    if (old.logical !== undefined && now.logical !== undefined && old.logical !== now.logical) fields.push("gateway address");
    return fields.length ? { state: "changed", fields } : { state: "same" };
  }
  /** Keep this identity for this address. With `replace` the old one is forgotten (the owner said yes to a change). */
  pin(key: string, id: CarIdentity, day: string, replace: boolean): void {
    const all = this.load();
    const now = hashIdentity(id);
    const old = replace ? undefined : all[key];
    all[key] = { ...(old ?? {}), ...now, since: old?.since ?? day };
    this.storage.save(JSON.stringify(all));
  }
}

/* ------------------------------------------------------------------ answers that cannot be right */

export type AnomalyKind = "unexpected-source" | "spoofed-tester" | "conflicting-reply" | "duplicate-reply" | "impossible-value" | "unsolicited-ack" | "identity-changed" | "identity-mismatch";

export interface Anomaly {
  kind: AnomalyKind;
  /** One plain sentence for the owner. */
  plain: string;
  /** Short technical detail for the log. No car number. */
  detail: string;
  /** True when the link must be closed at once, not only made read only. */
  abort: boolean;
  at: number;
}

export const ANOMALY_WORDS: Record<AnomalyKind, string> = {
  "unexpected-source": "Something answered from an address we never asked.",
  "spoofed-tester": "A frame arrived that claims to come from this computer.",
  "conflicting-reply": "Two different answers arrived for one question.",
  "duplicate-reply": "The same answer arrived twice for one question.",
  "impossible-value": "An answer arrived that the car cannot have sent.",
  "unsolicited-ack": "The adapter confirmed more messages than we sent.",
  "identity-changed": "The adapter or the car is not the one we saw before.",
  "identity-mismatch": "The adapter and the car disagree about which car this is.",
};

export function makeAnomaly(kind: AnomalyKind, detail: string, abort: boolean, at: number = Date.now()): Anomaly {
  return { kind, plain: `${ANOMALY_WORDS[kind]} Writing is off for this connection.`, detail, abort, at };
}

const PRINTABLE = (b: number): boolean => b >= 0x20 && b <= 0x7e;

/**
 * Is this answer impossible for this question? `answers()` has already said it fits. This catches what still cannot be
 * true: an answer larger than any frame, a negative answer with no code or with the code 0, a car-number answer
 * that is not a car number.
 */
export function impossibleReply(req: Bytes, resp: Bytes): string | undefined {
  if (resp.length === 0) return "empty answer";
  if (resp.length > 4100) return "answer larger than any diagnostic frame";
  if (resp[0] === NEGATIVE_RESPONSE) {
    if (resp.length < 3 || resp[2] === 0x00) return "negative answer with no code";
    return undefined;
  }
  if (req[0] === 0x22 && req[1] === 0xf1 && req[2] === 0x90 && resp.length === 20) {
    const body = resp.subarray(3);
    const unset = body.every((x) => x === 0xff) || body.every((x) => x === 0x00);
    if (!unset && !body.every(PRINTABLE)) return "car number with bytes that are not text";
  }
  return undefined;
}

/** How long after an answer a second one for the same question still counts as a second answer. */
export const DUPLICATE_WINDOW_MS = 3000;
/** More acknowledgements than frames sent, by this much, is not a late packet any more. */
export const ACK_SLACK = 4;

/* ------------------------------------------------------------------ the owner's security panel */

export type Light = "green" | "yellow" | "red";

export interface SecurityItem {
  id: "link" | "address" | "identity" | "listeners" | "writing" | "anomaly";
  label: string;
  light: Light;
  text: string;
}

export interface SecurityStatus {
  overall: Light;
  items: SecurityItem[];
}

export interface SecurityInput {
  /** What is connected. "none" before a connection. */
  stage: "simulator" | "car" | "none";
  host?: string;
  policyOk?: boolean;
  /** The network the connection is bound to, if one was needed. */
  boundTo?: string;
  identity: "pinned" | "new" | "unannounced" | "changed" | "none";
  armed: boolean;
  anomaly?: { plain: string; at: number };
  /** Listening sockets this app has open. Always 0: counted by a test and shown as fact. */
  listeners: number;
}

export const WIFI_WARNING = "This looks like a shared or Wi-Fi network. Anyone on it could answer in place of the adapter. Use the adapter's own cable, and never connect to a car over public or shared Wi-Fi.";

const worst = (a: Light, b: Light): Light => (a === "red" || b === "red" ? "red" : a === "yellow" || b === "yellow" ? "yellow" : "green");

/** Plain-words panel. Green means we checked what we can, never that the car is protected. */
export function securityStatus(i: SecurityInput): SecurityStatus {
  const items: SecurityItem[] = [];
  const car = i.stage === "car";
  const kind = guessLinkKind(i.host);
  if (i.stage === "none") items.push({ id: "link", label: "Link", light: "green", text: "Not connected." });
  else if (!car) items.push({ id: "link", label: "Link", light: "green", text: "Pretend car. Nothing leaves this computer." });
  else if (kind === "cable") items.push({ id: "link", label: "Link", light: "green", text: "Direct cable address, the least exposed way to connect. Bluetooth is not used." });
  else items.push({ id: "link", label: "Link", light: "yellow", text: WIFI_WARNING });
  items.push({
    id: "address",
    label: "Adapter address",
    light: i.policyOk === false ? "red" : "green",
    text: i.policyOk === false ? "The address was refused: it is not an adapter on your local network. Nothing was sent." : !car ? "Not used." : `On your local network only${i.boundTo ? `, through ${i.boundTo}` : ""}. Car traffic goes to the adapter only.`,
  });
  items.push({
    id: "identity",
    label: "Car and adapter",
    light: i.identity === "changed" ? "red" : !car ? "green" : i.identity === "pinned" ? "green" : "yellow",
    text: i.identity === "changed" ? "Different from last time on this address. Nothing was sent to any module."
      : !car
      ? "Not used."
      : i.identity === "pinned" ? "Same adapter and car as last time."
      : i.identity === "new" ? "First time on this address. Remembered now. Check this is your adapter."
      : "The adapter did not say who it is, so only the car's own number was checked.",
  });
  items.push({ id: "listeners", label: "Open doors", light: i.listeners === 0 ? "green" : "red", text: i.listeners === 0 ? "No listening port is open in this app. It only calls out, to the adapter." : `${i.listeners} listening sockets are open.` });
  items.push({ id: "writing", label: "Writing", light: i.armed ? "yellow" : "green", text: i.armed ? "Armed for one job. It ends by itself." : "Read-only. Nothing can be written." });
  items.push({ id: "anomaly", label: "Last warning", light: i.anomaly ? "red" : "green", text: i.anomaly ? i.anomaly.plain : "None." });
  return { overall: items.reduce<Light>((w, it) => worst(w, it.light), "green"), items };
}
