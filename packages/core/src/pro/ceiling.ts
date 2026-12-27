import type { Bytes } from "../util.ts";
import { runShadow } from "./ceiling-shadow.ts";

/**
 * The hard ceiling. One pure function that every frame leaving the app for a car goes through, at the
 * link, below every job and feature. It is a list of what is allowed, so anything nobody thought of is
 * refused. There is no flag, setting, environment variable or pack that loosens it.
 *
 * Never allowed, whatever a job says: flashing and software transfer (0x34 to 0x38, 0x3D), the
 * programming session (0x10 0x02) and every other session type, routines (0x31), module resets
 * (0x11), key guessing, turning other modules off (0x28, 0x85, 0x87, 0x83), memory writes, and
 * anything else not named below.
 *
 * Clean-room: written from the general shape of ISO 14229 service ids and our own rules. Nothing
 * here comes from a vendor procedure. No car has run it. Every limit is a guess until one does.
 */

/** How a grant lets security access through. The key is never sent to a real car. */
export type Security =
  /** No 0x27 frame at all. A module that wants an unlock stops the write ("nobody guesses keys"). */
  | "none"
  /** The seed request (0x27 0x01) only, to see whether the module wants an unlock. No key leaves. */
  | "seed"
  /** Seed and key. Only a simulator link may be armed with this; arming refuses it anywhere else. */
  | "sim-key";

/** One block a grant lets through. */
export interface DidGrant {
  /** The exact length of the block. A frame of any other length is refused. */
  len: number;
  /** Per byte, the bits that may differ from `saved`. Zero means the byte must stay as it was saved. */
  mask: Uint8Array;
  /** The verified saved copy of the block. */
  saved: Uint8Array;
}

/** Permission to write: one module, named blocks, a time limit. Without one, nothing is written. */
export interface Grant {
  target: number;
  dids: ReadonlyMap<number, DidGrant>;
  security: Security;
  /** Permission to clear fault codes, with its own list of modules. Only `clearSpec` builds one. */
  clear?: ClearGrant;
  /** On the link's clock, in ms. Read on every frame. */
  expiresAt: number;
}

/** The only group a clear may name: every stored code of one module. Anything narrower or wider is refused. */
export const CLEAR_ALL_CODES = 0xffffff;
/** The group the standard sets aside for emissions-related codes. Never sent by this app. */
export const CLEAR_EMISSIONS_GROUP = 0xffff33;

/** The modules a grant lets one clear request reach. Each at most once per arming. */
export interface ClearGrant {
  targets: ReadonlySet<number>;
}

export type GrantSpec = Omit<Grant, "expiresAt">;

export type FrameVerdict = { ok: true } | { ok: false; reason: CeilingReason; plain: string };

export type CeilingReason =
  | "empty"
  | "bad-target"
  | "service-not-listed"
  | "flash"
  | "routine"
  | "reset"
  | "comms-control"
  | "memory"
  | "io-control"
  | "clear"
  | "clear-group"
  | "emissions-hidden"
  | "clear-twice"
  | "session-type"
  | "programming-session"
  | "security-key"
  | "security-sub"
  | "security-not-granted"
  | "no-grant"
  | "wrong-module"
  | "expired"
  | "identifier-not-listed"
  | "length"
  | "outside-range"
  | "malformed";

const refuse = (reason: CeilingReason, plain: string): FrameVerdict => ({ ok: false, reason, plain });
const OK: FrameVerdict = { ok: true };

/** Services that only look. Allowed with or without a grant. */
const LOOKING = new Set([0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22]);

const NAMED: ReadonlyMap<number, [CeilingReason, string]> = new Map([
  [0x34, ["flash", "Flashing and software transfer are not possible in this app, by design."]],
  [0x35, ["flash", "Flashing and software transfer are not possible in this app, by design."]],
  [0x36, ["flash", "Flashing and software transfer are not possible in this app, by design."]],
  [0x37, ["flash", "Flashing and software transfer are not possible in this app, by design."]],
  [0x38, ["flash", "Flashing and software transfer are not possible in this app, by design."]],
  [0x3d, ["memory", "Writing a module's memory by address is not possible in this app, by design."]],
  [0x23, ["memory", "Reading a module's memory by address is not on the list, so it is refused."]],
  [0x31, ["routine", "Routines (erase, checksum, tests) are not possible in this app, by design."]],
  [0x11, ["reset", "Resetting a module is not possible in this app, by design."]],
  [0x28, ["comms-control", "Switching other modules off the bus is not possible in this app, by design."]],
  [0x83, ["comms-control", "Changing module timing is not possible in this app, by design."]],
  [0x85, ["comms-control", "Switching fault recording off is not possible in this app, by design."]],
  [0x87, ["comms-control", "Changing the link speed is not possible in this app, by design."]],
  [0x2f, ["io-control", "Taking over a module's outputs is not possible in this app, by design."]],
  [0x2a, ["service-not-listed", "Periodic data is not on the list, so it is refused."]],
]);

/** Every service the ceiling can let through, with what it needs. For the docs and the sweep test. */
export const CEILING_SERVICES: ReadonlyMap<number, string> = new Map([
  [0x01, "reads, no grant"],
  [0x02, "reads, no grant"],
  [0x03, "reads, no grant"],
  [0x07, "reads, no grant"],
  [0x09, "reads, no grant"],
  [0x0a, "reads, no grant"],
  [0x19, "reads, no grant"],
  [0x22, "reads, no grant"],
  [0x3e, "keep-alive 0x00 or 0x80, no grant"],
  [0x10, "default session without a grant; extended session with a grant for that module"],
  [0x27, "seed request only, and only if the grant says so; the key only on a simulator"],
  [0x2e, "only a listed block on the granted module, same length, only the allowed bits changed"],
  [0x14, "only with a clear grant: a listed module, the all-codes group, nothing narrower, never the emissions group"],
]);

const hexOf = (n: number): string => "0x" + n.toString(16).padStart(2, "0");

/**
 * Is this one frame allowed out? `grant` is undefined in safe mode, and then nothing that changes the
 * car can pass. `now` is on the same clock as `grant.expiresAt`.
 *
 * The answer is always the TypeScript one. When a shadow check is switched on (only by a test or the
 * simulator check, never by a setting or the environment), the Rust ceiling answers the same question
 * afterwards and any difference is written down. The shadow cannot change or replace this answer: it runs
 * after it, sees only copies, its failures are caught, and the value returned is the one computed above it.
 * It does run before the frame goes out, so a slow one would slow a test run; it is never on in the product.
 */
export function checkFrame(target: number, data: Bytes, grant: Grant | undefined, now: number): FrameVerdict {
  const v = checkFrameTs(target, data, grant, now);
  runShadow(target, data, grant, now, v);
  return v;
}

function checkFrameTs(target: number, data: Bytes, grant: Grant | undefined, now: number): FrameVerdict {
  if (!Number.isInteger(target) || target < 0 || target > 0xffff) return refuse("bad-target", "The request named a module address that does not exist.");
  const sid = data[0];
  if (sid === undefined) return refuse("empty", "An empty request was refused.");
  if (LOOKING.has(sid)) return OK;
  const named = NAMED.get(sid);
  if (named) return refuse(named[0], named[1]);

  switch (sid) {
    case 0x3e:
      return data.length === 2 && (data[1] === 0x00 || data[1] === 0x80) ? OK : refuse("malformed", "A keep-alive must be 0x3E 0x00 or 0x3E 0x80.");
    case 0x10: {
      if (data.length !== 2) return refuse("malformed", "A session request has exactly two bytes.");
      const sub = data[1] as number;
      if (sub === 0x01) return OK;
      if (sub === 0x02) return refuse("programming-session", "The programming session is never opened by this app, by design.");
      if (sub !== 0x03) return refuse("session-type", `Session type ${hexOf(sub)} is not allowed. Only the default and extended sessions are.`);
      return needGrant(target, grant, now, "Opening the extended session needs permission to write, and there is none.");
    }
    case 0x27: {
      const sub = data[1];
      if (sub === undefined) return refuse("malformed", "A security request needs a sub-function.");
      if (sub !== 0x01 && sub !== 0x02) return refuse("security-sub", `Security access ${hexOf(sub)} is not allowed.`);
      const v = needGrant(target, grant, now, "Security access needs permission to write, and there is none.");
      if (!v.ok) return v;
      if (sub === 0x01) return data.length === 2 && grant && grant.security !== "none" ? OK : refuse("security-not-granted", "This job may not ask a module for an unlock seed.");
      if (grant?.security !== "sim-key") return refuse("security-key", "An unlock key is never sent to a real car. This app does not guess keys.");
      return OK;
    }
    case 0x2e:
      return checkWrite(target, data, grant, now);
    case 0x14:
      return checkClear(target, data, grant, now);
    default:
      return refuse("service-not-listed", `Service ${hexOf(sid)} is not on the list of allowed requests.`);
  }
}

function needGrant(target: number, grant: Grant | undefined, now: number, none: string): FrameVerdict {
  if (!grant) return refuse("no-grant", none);
  // A permission to clear codes is for clearing only: it opens no session and writes nothing.
  if (grant.clear) return refuse("no-grant", "This permission is for clearing codes only. It opens no session and writes nothing.");
  if (target !== grant.target) return refuse("wrong-module", `Permission to write covers module ${hexOf(grant.target)}, not ${hexOf(target)}.`);
  // Written so that a clock that is not a number counts as run out, never as no limit.
  if (!(now < grant.expiresAt)) return refuse("expired", "The time allowed for writing has run out.");
  return OK;
}

function checkClear(target: number, data: Bytes, grant: Grant | undefined, now: number): FrameVerdict {
  const c = grant?.clear;
  if (!grant || !c) return refuse("clear", "Clearing codes needs its own permission, and there is none.");
  if (!(now < grant.expiresAt)) return refuse("expired", "The time allowed for clearing has run out.");
  if (!c.targets.has(target)) return refuse("wrong-module", `Permission to clear does not cover module ${hexOf(target)}.`);
  if (data.length !== 4) return refuse("malformed", "A clear request names one group of codes and nothing else.");
  const group = ((data[1] as number) << 16) | ((data[2] as number) << 8) | (data[3] as number);
  if (group === CLEAR_EMISSIONS_GROUP) return refuse("emissions-hidden", "Clearing the emissions group is never done by this app. It would hide emissions codes.");
  if (group !== CLEAR_ALL_CODES) return refuse("clear-group", "Only a clear of every stored code of one module is allowed.");
  return OK;
}

function checkWrite(target: number, data: Bytes, grant: Grant | undefined, now: number): FrameVerdict {
  const g = needGrant(target, grant, now, "Writing needs permission, and there is none. The app is in read-only safe mode.");
  if (!g.ok || !grant) return g;
  if (data.length < 4) return refuse("malformed", "A write needs an identifier and a value.");
  const did = ((data[1] as number) << 8) | (data[2] as number);
  const entry = grant.dids.get(did);
  if (!entry) return refuse("identifier-not-listed", `Block 0x${did.toString(16)} is not one this job may write.`);
  const value = data.subarray(3);
  if (value.length !== entry.len || entry.saved.length !== entry.len || entry.mask.length !== entry.len) {
    return refuse("length", `Block 0x${did.toString(16)} must be ${entry.len} bytes. This write is ${value.length}.`);
  }
  for (let i = 0; i < value.length; i++) {
    if (((value[i] as number) ^ (entry.saved[i] as number)) & ~(entry.mask[i] as number) & 0xff) {
      return refuse("outside-range", `Byte ${i} of block 0x${did.toString(16)} differs from the saved copy, and this job may not change it.`);
    }
  }
  return OK;
}

/** The bits that differ between two blocks of the same length: the only bits a write may change. */
export function changedBits(saved: Bytes, intended: Bytes): Uint8Array {
  const m = new Uint8Array(saved.length);
  for (let i = 0; i < saved.length; i++) m[i] = ((saved[i] as number) ^ (intended[i] ?? (saved[i] as number))) & 0xff;
  return m;
}

/**
 * A grant for one change: each listed block may differ from its saved copy only in the bits the
 * intended block changes. Writing the saved copy itself (a no-change write, or a put-back) always passes.
 */
export function changeSpec(target: number, saved: ReadonlyMap<number, Bytes>, intended: ReadonlyMap<number, Bytes>, security: Security): GrantSpec {
  const dids = new Map<number, DidGrant>();
  for (const [did, s] of saved) {
    const i = intended.get(did) ?? s;
    if (i.length !== s.length) throw new RangeError(`block 0x${did.toString(16)}: intended and saved copies differ in length`);
    dids.set(did, { len: s.length, mask: changedBits(s, i), saved: Uint8Array.from(s) });
  }
  return { target, dids, security };
}

/**
 * Permission to clear codes, with a list of its own. `blocked` says, per module, why it may never be
 * cleared (safety systems, unknown modules); a listed module that is blocked makes the whole request
 * fail, so a plan that slipped one in cannot be armed. No block may be written under this permission.
 */
export function clearSpec(targets: readonly number[], blocked: (address: number) => string | undefined): GrantSpec {
  const list = [...new Set(targets)];
  if (list.length === 0) throw new RangeError("Nothing to clear: the permission names no module.");
  for (const a of list) {
    if (!Number.isInteger(a) || a < 0 || a > 0xffff) throw new RangeError("A module address that does not exist cannot be cleared.");
    const why = blocked(a);
    if (why !== undefined) throw new RangeError(`Module ${hexOf(a)} may never be cleared: ${why}`);
  }
  return { target: list[0] as number, dids: new Map(), security: "none", clear: { targets: new Set(list) } };
}

/** The same blocks with no bit allowed to change: only the saved copy itself may be written. Clearing is dropped: it cannot be put back. */
export function restoreSpec(spec: GrantSpec): GrantSpec {
  const dids = new Map<number, DidGrant>();
  for (const [did, g] of spec.dids) dids.set(did, { len: g.len, saved: g.saved, mask: new Uint8Array(g.len) });
  return { target: spec.target, dids, security: spec.security };
}
