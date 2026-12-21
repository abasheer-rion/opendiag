import { createHash } from "node:crypto";
import { NRC_NAMES } from "../uds.ts";
import type { Bytes } from "../util.ts";

/**
 * The frame log: every frame that goes through the guarded link, as it happened, for the Expert window.
 *
 *  - Look only. Nothing can be sent from here. It records frames, it never makes one.
 *  - Secrets stay out. The data of an unlock exchange (service 0x27, its answer 0x67) and of authentication
 *    (0x29, 0x69) is replaced with a count before the entry is stored, so it never exists in the log.
 *  - Tamper evident. Each entry carries the hash of the one before it. Changing, removing or reordering an
 *    entry inside the log breaks the chain from that entry on. This is a check on this computer's memory
 *    and its export, not a signature: whoever can run the app can start a new log.
 *  - Bounded. A ring of `cap` entries. The oldest fall off, and the hash of the last one to fall off is kept
 *    so what is left can still be checked.
 */

export type FrameDir = "tx" | "rx" | "err" | "evt";

export interface FrameEntry {
  readonly seq: number;
  /** Wall clock, ms since 1970. */
  readonly t: number;
  readonly dir: FrameDir;
  readonly target: number | null;
  /** Upper-case hex with spaces. Redacted data shows as bullets. Cut at `MAX_SHOWN` bytes. */
  readonly hex: string;
  /** How many data bytes were hidden by redaction. */
  readonly hidden: number;
  /** A short plain reading of the frame. */
  readonly decode: string;
  /** Reply time for a reply, ms. Null otherwise. */
  readonly ms: number | null;
  /** The request would change the car (everything the look-only list does not name). */
  readonly changes: boolean;
  readonly prev: string;
  readonly hash: string;
}

export const GENESIS = "0".repeat(64);
export const DEFAULT_CAP = 4000;
/** Bytes of one frame kept for display. The cut is a bound on memory, not a rule about the car. */
export const MAX_SHOWN = 64;

/** Services whose data holds a secret: unlock (0x27, answer 0x67) and authentication (0x29, answer 0x69). */
const SECRET_SIDS = new Set([0x27, 0x67, 0x29, 0x69]);

const SERVICE: Record<number, string> = {
  0x01: "OBD live data",
  0x02: "OBD freeze frame",
  0x03: "OBD stored codes",
  0x04: "OBD clear codes",
  0x07: "OBD pending codes",
  0x09: "OBD vehicle info",
  0x0a: "OBD permanent codes",
  0x10: "session",
  0x11: "reset",
  0x14: "clear fault memory",
  0x19: "read fault memory",
  0x22: "read data",
  0x23: "read memory",
  0x27: "unlock",
  0x28: "communication control",
  0x29: "authentication",
  0x2e: "write data",
  0x2f: "io control",
  0x31: "routine",
  0x34: "request download",
  0x36: "transfer data",
  0x37: "transfer exit",
  0x3e: "tester present",
  0x85: "fault recording control",
};

const h2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");

/** Redacts, cuts and spells out one frame. Pure, so the rule is tested on its own. */
export function shapeFrame(data: Bytes): { hex: string; hidden: number } {
  const sid = data[0] ?? 0;
  // Keeps the service and its sub-function. Everything after is the secret (seed, key, token) and goes.
  if (SECRET_SIDS.has(sid) && data.length > 2) {
    const hidden = data.length - 2;
    return { hex: `${h2(sid)} ${h2(data[1] as number)} ${"•".repeat(Math.min(hidden, 4))}`, hidden };
  }
  const shown = data.length > MAX_SHOWN ? data.subarray(0, MAX_SHOWN) : data;
  const hex = Array.from(shown, h2).join(" ");
  return { hex: data.length > MAX_SHOWN ? `${hex} …+${data.length - MAX_SHOWN}` : hex, hidden: 0 };
}

/** What the frame says, in a few words. A request names its service, an answer says yes or what the refusal was. */
export function decodeFrame(dir: FrameDir, data: Bytes): string {
  const sid = data[0] ?? 0;
  if (dir === "rx" && sid === 0x7f) {
    const asked = data[1] ?? 0;
    const nrc = data[2] ?? 0;
    return `no to ${SERVICE[asked] ?? `0x${h2(asked)}`}: ${NRC_NAMES[nrc] ?? "unknown"} 0x${h2(nrc)}`;
  }
  if (dir === "rx") {
    const asked = sid - 0x40;
    return `yes to ${SERVICE[asked] ?? `0x${h2(asked)}`}`;
  }
  const name = SERVICE[sid] ?? `service 0x${h2(sid)}`;
  if ((sid === 0x22 || sid === 0x2e) && data.length >= 3) return `${name} ${h2(data[1] as number)}${h2(data[2] as number)}`;
  return name;
}

export function hashEntry(e: Omit<FrameEntry, "hash">): string {
  return createHash("sha256")
    .update(JSON.stringify([e.prev, e.seq, e.t, e.dir, e.target, e.hex, e.hidden, e.decode, e.ms, e.changes]))
    .digest("hex");
}

export interface ChainResult {
  ok: boolean;
  /** The first entry that does not fit the one before it. */
  badSeq?: number;
}

/** Checks a run of entries against the hash that came before the first one. */
export function verifyChain(entries: readonly FrameEntry[], anchor: string = GENESIS): ChainResult {
  let prev = anchor;
  let seq: number | undefined;
  for (const e of entries) {
    if (e.prev !== prev || (seq !== undefined && e.seq !== seq + 1) || hashEntry(e) !== e.hash) return { ok: false, badSeq: e.seq };
    prev = e.hash;
    seq = e.seq;
  }
  return { ok: true };
}

export interface FrameLogOptions {
  cap?: number;
  wall?: () => number;
}

export class FrameLog {
  readonly cap: number;
  private readonly wall: () => number;
  private ring: FrameEntry[] = [];
  /** Hash of the entry that fell off the front last. The start of what is left. */
  private anchor = GENESIS;
  private nextSeq = 1;
  private lost = 0;

  constructor(o: FrameLogOptions = {}) {
    const cap = o.cap ?? DEFAULT_CAP;
    if (!Number.isInteger(cap) || cap < 2 || cap > 100_000) throw new RangeError("The log size must be a whole number from 2 to 100000.");
    this.cap = cap;
    this.wall = o.wall ?? Date.now;
  }

  get count(): number {
    return this.ring.length;
  }
  /** Entries that fell off the front since the log began. */
  get dropped(): number {
    return this.lost;
  }
  /** The hash of the newest entry. Anyone holding it can tell later whether the log still ends in it. */
  get head(): string {
    return this.ring[this.ring.length - 1]?.hash ?? this.anchor;
  }
  get lastSeq(): number {
    return this.nextSeq - 1;
  }
  /** The hash the kept entries start from, for a check made elsewhere. */
  get start(): string {
    return this.anchor;
  }

  private add(dir: FrameDir, target: number | null, hex: string, hidden: number, decode: string, ms: number | null, changes: boolean): void {
    const base = { seq: this.nextSeq++, t: this.wall(), dir, target, hex, hidden, decode, ms, changes, prev: this.head };
    const e: FrameEntry = Object.freeze({ ...base, hash: hashEntry(base) });
    this.ring.push(e);
    if (this.ring.length > this.cap) {
      const gone = this.ring.shift() as FrameEntry;
      this.anchor = gone.hash;
      this.lost++;
    }
  }

  /** A request on its way out. `changes` is the link's own verdict on whether it would change the car. */
  tx(target: number, data: Bytes, changes: boolean): void {
    const s = shapeFrame(data);
    this.add("tx", target, s.hex, s.hidden, decodeFrame("tx", data), null, changes);
  }

  rx(target: number, data: Bytes, ms: number): void {
    const s = shapeFrame(data);
    this.add("rx", target, s.hex, s.hidden, decodeFrame("rx", data), Math.round(ms * 10) / 10, false);
  }

  /** A request that got no usable answer: a timeout or a refusal. Only a short text is kept. */
  err(target: number | null, text: string, ms: number | null = null): void {
    this.add("err", target, "", 0, text.replace(/\s+/g, " ").slice(0, 80), ms === null ? null : Math.round(ms * 10) / 10, false);
  }

  /** A line that is not a frame: a connection change. */
  note(text: string): void {
    this.add("evt", null, "", 0, text.replace(/\s+/g, " ").slice(0, 80), null, false);
  }

  /** Entries after `seq`, oldest first, at most `limit`. */
  since(seq: number, limit = 500): FrameEntry[] {
    const out: FrameEntry[] = [];
    for (const e of this.ring) {
      if (e.seq <= seq) continue;
      out.push(e);
      if (out.length >= limit) break;
    }
    return out;
  }

  all(): FrameEntry[] {
    return [...this.ring];
  }

  verify(): ChainResult {
    return verifyChain(this.ring, this.anchor);
  }
}
