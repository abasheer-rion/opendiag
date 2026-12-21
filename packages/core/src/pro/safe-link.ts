import type { Bytes } from "../util.ts";
import { WriteBlockedError, wrappedBy } from "../transport.ts";
import type { DiagTransport } from "../transport.ts";
import { SimTransport } from "../sim.ts";
import { answers } from "../uds.ts";
import { checkFrame, restoreSpec } from "./ceiling.ts";
import type { ClearGrant, DidGrant, Grant, GrantSpec } from "./ceiling.ts";
import { ReplyMismatch } from "./nrc.ts";
import type { GuardedLink, LinkStats } from "./nrc.ts";

/**
 * Safe mode and armed writing, as two separate objects.
 *
 *  - `SafeLink` is the default and the only thing reads, scans and checks ever hold. Its type has no
 *    way to write, change a session or unlock. A bug upstream that wants to write has nothing to call,
 *    and the hard ceiling refuses the frame anyway.
 *  - `ArmedLink` is the only way to write. It does not exist until `arm` builds it for one job, one
 *    module and the exact blocks, with a time limit. It disarms itself on a timeout, a refused frame,
 *    a lost lock, a switched-off owner switch, a missed keep-alive or Cancel. After a disarm it can
 *    still put the saved copy back (and only that), until the job ends.
 *
 * Every frame of both goes through `checkFrame`. No car has run any of this; every number is a guess.
 */

export const SAFE_MODE_TEXT = {
  safe: "Read-only safe mode",
  safeLine: "Nothing can be written to the car. Reading, scanning and checking work. Writing needs a deliberate step for one job, and it ends by itself.",
  armed: "Armed for writing",
  armedLine: "One job may write one module, and only the bytes it listed. It ends by itself when the time runs out. Stop ends it now.",
  stopped: "Stopped",
} as const;

/** How long one job may write after arming. A guess. */
export const ARM_TTL_MS = 120_000;
/** How long after a disarm the saved copy may still be put back. A guess. */
export const RESTORE_TTL_MS = 600_000;
/** Settle time after a write before the next frame to the car. A guess. */
export const WRITE_GAP_MS = 300;
/** Keep-alive to the module being written, while armed. */
export const KEEP_ALIVE_MS = 2000;

export type DisarmCause = "expired" | "refused" | "owner" | "cancelled" | "drift" | "keepalive" | "health" | "battery" | "ended";

/**
 * Is this link a made-up car, judged by what it IS and never by what it is called? A link is a
 * simulator only if it is a `SimTransport` or forwards (through `WRAPS`) to one. A real adapter can
 * never pass: nothing in the app makes a `SimTransport` from an adapter, and a name proves nothing.
 */
export function isSimulatorLink(t: DiagTransport): boolean {
  let cur: DiagTransport | undefined = t;
  for (let i = 0; cur && i < 8; i++) {
    if (cur instanceof SimTransport) return true;
    cur = wrappedBy(cur);
  }
  return false;
}

const CAUSE_WORDS: Record<DisarmCause, string> = {
  expired: "The time allowed for writing ran out, so writing was switched off.",
  refused: "A request that is never allowed was refused, so writing was switched off.",
  owner: "You stopped it, so writing was switched off.",
  cancelled: "The job was cancelled, so writing was switched off.",
  drift: "Something changed on the car or the connection, so writing was switched off.",
  keepalive: "The module stopped answering the keep-alive, so writing was switched off.",
  health: "The adapter is answering out of step, so writing was switched off.",
  battery: "The car's battery is not steady enough, so writing was switched off.",
  ended: "The job ended.",
};

/** Thrown for any frame after a disarm that the put-back may not send, and for every frame after the end. */
export class Disarmed extends WriteBlockedError {
  readonly why: DisarmCause;
  readonly plain: string;
  constructor(why: DisarmCause, plain: string) {
    super(`writing is off: ${plain}`);
    this.name = "Disarmed";
    this.why = why;
    this.plain = plain;
  }
}

/** Reads only. Built on the same ceiling as the armed link, with no permission to write at all. */
export class SafeLink implements DiagTransport {
  readonly name: string;
  /** Private on purpose: a public handle to the link underneath would be a way round the ceiling. */
  readonly #inner: DiagTransport;
  /** Frames refused here. A bug that tries to write shows up as a count, not a silent drop. */
  refused = 0;
  /** Is the link underneath a made-up car? Decided by what it is, once, here. Never by a name. */
  readonly simulated: boolean;

  constructor(inner: DiagTransport) {
    this.#inner = inner;
    this.simulated = isSimulatorLink(inner);
    this.name = `${inner.name} (read-only)`;
  }

  open(): Promise<void> {
    return this.#inner.open();
  }

  close(): Promise<void> {
    return this.#inner.close();
  }

  request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    const v = checkFrame(target, data, undefined, 0);
    if (!v.ok) {
      this.refused++;
      return Promise.reject(new WriteBlockedError(`read-only mode: service 0x${(data[0] ?? 0).toString(16)} is not allowed (${v.plain})`));
    }
    return this.#inner.request(target, data, timeoutMs);
  }
}

/**
 * The link the checklists hold: read-only like `SafeLink`, with the link's own counts (loss, timing,
 * when each module last answered) to look at. It is a class with a private field, so the compiler
 * will not take a plain `GuardedLink` where this is asked for: a check can never be handed a link
 * that could write.
 */
export class GuardedReadLink extends SafeLink {
  readonly #guard: GuardedLink;
  constructor(guard: GuardedLink) {
    super(guard);
    this.#guard = guard;
  }
  snapshot(): LinkStats {
    return this.#guard.snapshot();
  }
  clock(): number {
    return this.#guard.clock();
  }
  get lastSeen(): ReadonlyMap<number, number> {
    return this.#guard.lastSeen;
  }
}

export interface ArmedStatus {
  state: "armed" | "disarmed" | "ended";
  /** `change` may write the listed bits. `restore` may only put the saved copy back. `clear` may only clear codes, once per module. */
  scope: "change" | "restore" | "clear";
  target: number;
  /** Time left to write, ms. Zero once disarmed. */
  remainingMs: number;
  cause?: DisarmCause;
  plain?: string;
  writes: number;
  refused: number;
  keepAliveMisses: number;
}

export interface ArmOptions {
  /** The clock for every time limit, in ms. Default performance.now. */
  now?: () => number;
  ttlMs?: number;
  restoreTtlMs?: number;
  gapMs?: number;
  sleep?: (ms: number) => Promise<void>;
  /** ms between keep-alives to the granted module while it is in a non-default session. `false` turns it off. */
  keepAliveMs?: number | false;
  /** Starts a repeating timer and returns its stop function. Tests pass their own. */
  schedule?: (fn: () => void, ms: number) => () => void;
  /** Read on every frame and every keep-alive. A string means something drifted: disarm with that reason. */
  drift?: () => string | undefined;
  /**
   * Watch the battery through the engine computer while armed. It is read through this link's own
   * queue, so it can never overlap a write: before every frame that changes the car, and on every
   * tick. Under `minVolts`, a drop of more than `sagVolts` from the first reading, or a reading that
   * cannot be had, switches writing off (the saved copy can still go back). A guess, never tried.
   */
  volts?: { target: number; minVolts: number; sagVolts: number };
  /** What the link must be: `simulator` refuses anything that is not a made-up car, `adapter` refuses a made-up car. Default: not checked. */
  kind?: "simulator" | "adapter";
  /** A running count of replies the adapter could not match. More than one since arming disarms. */
  health?: () => number;
  onChange?: (s: ArmedStatus) => void;
  log?: (event: string, data: Record<string, unknown>) => void;
}

function copySpec(spec: GrantSpec): GrantSpec {
  const dids = new Map<number, DidGrant>();
  for (const [did, g] of spec.dids) dids.set(did, { len: g.len, mask: Uint8Array.from(g.mask), saved: Uint8Array.from(g.saved) });
  const clear: ClearGrant | undefined = spec.clear ? { targets: new Set(spec.clear.targets) } : undefined;
  return { target: spec.target, dids, security: spec.security, ...(clear ? { clear } : {}) };
}

const realSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const realSchedule = (fn: () => void, ms: number): (() => void) => {
  const t = setInterval(fn, ms);
  t.unref();
  return () => clearInterval(t);
};

/** Only `arm` and `armRestore` may build one. Not exported. */
const BUILD = Symbol("armed-link");

export class ArmedLink implements DiagTransport {
  readonly name: string;
  /** Is the link underneath a made-up car? Decided by what it is, never by a name. */
  readonly simulated: boolean;
  private readonly raw: DiagTransport;
  private readonly clock: () => number;
  private readonly o: Required<Pick<ArmOptions, "gapMs" | "restoreTtlMs">> & ArmOptions;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly grant: Grant;
  private readonly restoreGrant: Grant;
  private readonly scope: "change" | "restore" | "clear";
  private state: ArmedStatus["state"] = "armed";
  private cause: DisarmCause | undefined;
  private plain: string | undefined;
  private writes = 0;
  private refusedCount = 0;
  private misses = 0;
  /** After a write the block named here must be read back before another write goes out. */
  private needsReadBack: number | undefined;
  private lastWriteEnd: number | undefined;
  private inSession = false;
  private inFlight = false;
  /** Modules a clear has been sent to in this arming. A second clear to one of them is never sent. */
  private readonly cleared = new Set<number>();
  /** The first battery reading, and the run of readings that could not be had. */
  private voltsBase: number | undefined;
  private voltsMisses = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private stopTimer: (() => void) | undefined;
  private readonly healthBase: number;
  private readonly savedOf: (did: number) => { saved: Uint8Array } | undefined;

  constructor(token: symbol, raw: DiagTransport, spec: GrantSpec, scope: "change" | "restore" | "clear", o: ArmOptions) {
    if (token !== BUILD) throw new TypeError("An armed link can only be made by arm(), armRestore() or armClear().");
    // By what the link is, never by its name: an adapter can be called anything.
    const simulated = isSimulatorLink(raw);
    if (spec.security === "sim-key" && !simulated) throw new Error("Only a simulator link may be armed to send unlock keys.");
    if (o.kind === "simulator" && !simulated) throw new Error("This permission is for the simulator, and the link is not one.");
    if (o.kind === "adapter" && simulated) throw new Error("This permission is for a real adapter, and the link is a simulator.");
    if (scope === "clear") {
      if (!spec.clear || spec.clear.targets.size === 0) throw new Error("Nothing to clear: the permission names no module.");
      if (spec.dids.size > 0) throw new Error("A clear permission cannot also write blocks.");
    } else {
      if (spec.clear) throw new Error("A write permission cannot also clear codes. Use armClear.");
      if (spec.dids.size === 0) throw new Error("Nothing to write: the permission names no block.");
    }
    this.raw = raw;
    this.simulated = simulated;
    this.name = `${raw.name} (armed)`;
    this.clock = o.now ?? (() => performance.now());
    this.sleep = o.sleep ?? realSleep;
    this.o = { gapMs: WRITE_GAP_MS, restoreTtlMs: RESTORE_TTL_MS, ...o };
    this.savedOf = (did) => own.dids.get(did);
    this.scope = scope;
    const t = this.clock();
    // No option may lengthen the limits, only shorten them. A bad number (NaN, negative, huge) is refused.
    const ttl = o.ttlMs ?? ARM_TTL_MS;
    const restoreTtl = o.restoreTtlMs ?? RESTORE_TTL_MS;
    if (!Number.isFinite(t) || !Number.isFinite(ttl) || ttl <= 0 || ttl > ARM_TTL_MS) throw new RangeError("The time allowed for writing must be a number between 0 and the limit.");
    if (!Number.isFinite(restoreTtl) || restoreTtl < 0 || restoreTtl > RESTORE_TTL_MS) throw new RangeError("The put-back time must be a number between 0 and the limit.");
    // A private copy, so nothing the caller does later can widen what was granted.
    const own = copySpec(spec);
    this.grant = { ...own, expiresAt: t + ttl };
    // What the put-back may send once writing is off: the saved copy, byte for byte, for a while longer.
    this.restoreGrant = { ...restoreSpec(own), expiresAt: t + ttl + restoreTtl };
    this.healthBase = o.health?.() ?? 0;
    const every = o.keepAliveMs ?? KEEP_ALIVE_MS;
    if (every !== false) this.stopTimer = (o.schedule ?? realSchedule)(() => void this.tick(), every);
    this.log("armed", { scope, module: spec.target, blocks: [...spec.dids.keys()], ttl_ms: ttl });
    this.emit();
  }

  /** The armed link does not own the car's link, so opening it does nothing. */
  async open(): Promise<void> {}

  /** Closing an armed link ends it. It never closes the car's link underneath. */
  async close(): Promise<void> {
    this.end();
  }

  status(): ArmedStatus {
    return {
      state: this.state,
      scope: this.scope,
      target: this.grant.target,
      remainingMs: this.state === "armed" ? Math.max(0, this.grant.expiresAt - this.clock()) : 0,
      ...(this.cause ? { cause: this.cause } : {}),
      ...(this.plain ? { plain: this.plain } : {}),
      writes: this.writes,
      refused: this.refusedCount,
      keepAliveMisses: this.misses,
    };
  }

  private isEnded(): boolean {
    return this.state === "ended";
  }

  get armed(): boolean {
    return this.state === "armed";
  }

  /** The module and blocks this link may write, for the engine and the screen. */
  get module(): number {
    return this.grant.target;
  }

  get security(): Grant["security"] {
    return this.grant.security;
  }

  /**
   * Writing off, now. Idempotent, always allowed, never waits. The saved copy can still be put back
   * until `end()`, because stopping half way would leave the module in between.
   */
  disarm(cause: DisarmCause, plain: string = CAUSE_WORDS[cause]): void {
    if (this.state !== "armed") return;
    this.state = "disarmed";
    this.cause = cause;
    this.plain = plain;
    this.log("disarmed", { cause, plain, writes: this.writes });
    this.emit();
  }

  /** The job is over. Everything is refused from here, reads included, and the keep-alive stops. */
  end(): void {
    if (this.state === "ended") return;
    this.stopTimer?.();
    this.stopTimer = undefined;
    const was = this.state;
    this.state = "ended";
    if (was === "armed") {
      this.cause = "ended";
      this.plain = CAUSE_WORDS.ended;
    }
    this.log("ended", { writes: this.writes, refused: this.refusedCount });
    this.emit();
  }

  request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    // One frame in flight on the whole link, so a write can never overlap another frame.
    const run = this.queue.then(() => this.send(target, data, timeoutMs));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private emit(): void {
    this.o.onChange?.(this.status());
  }

  private log(event: string, data: Record<string, unknown>): void {
    this.o.log?.(event, data);
  }

  /** Time, drift and the adapter's health, read every frame and every tick. */
  private watch(): void {
    if (this.state !== "armed") return;
    if (!(this.clock() < this.grant.expiresAt)) return this.disarm("expired");
    let d: string | undefined;
    try {
      d = this.o.drift?.();
    } catch {
      d = "A check on the car could not run.";
    }
    if (d) return this.disarm("drift", `${d} Writing was switched off.`);
    if (this.o.health && this.o.health() - this.healthBase > 1) this.disarm("health");
  }

  private async tick(): Promise<void> {
    if (this.state === "ended") return;
    this.watch();
    if (this.inFlight) return;
    // The module keeps its extended session only while it hears from us. A miss is a warning sign: stop writing.
    if (this.inSession) {
      const run = this.queue.then(() => this.keepAlive());
      this.queue = run.catch(() => undefined);
      await run.catch(() => undefined);
    }
    if (this.state === "armed" && this.o.volts) {
      const run = this.queue.then(() => this.checkVolts(false));
      this.queue = run.catch(() => undefined);
      await run.catch(() => undefined);
    }
  }

  /**
   * One battery reading, through this link's own queue so it never overlaps a write. `must` is true
   * right before a frame that changes the car: then a reading that cannot be had counts as a stop.
   * Between frames one miss is a warning and two in a row stop writing.
   */
  private async checkVolts(must: boolean): Promise<void> {
    const w = this.o.volts;
    if (!w || this.state !== "armed") return;
    this.inFlight = true;
    let v: number | undefined;
    try {
      const req = Uint8Array.of(0x01, 0x42);
      const resp = await this.raw.request(w.target, req);
      if (resp.length >= 4 && resp[0] === 0x41 && resp[1] === 0x42) v = (((resp[2] as number) << 8) | (resp[3] as number)) / 1000;
    } catch {
      v = undefined;
    } finally {
      this.inFlight = false;
    }
    if (this.state !== "armed") return;
    if (v === undefined || !Number.isFinite(v)) {
      this.voltsMisses++;
      this.log("battery_unreadable", { misses: this.voltsMisses });
      if (must || this.voltsMisses >= 2) this.disarm("battery", "The car's battery could not be read, so writing was switched off.");
      return;
    }
    this.voltsMisses = 0;
    if (this.voltsBase === undefined) this.voltsBase = v;
    if (v < w.minVolts) {
      this.log("battery_low", { volts: v });
      return this.disarm("battery", `The battery fell to ${v.toFixed(1)} V, so writing was switched off.`);
    }
    if (this.voltsBase - v > w.sagVolts) {
      this.log("battery_sag", { volts: v, from: this.voltsBase });
      this.disarm("battery", `The battery dropped from ${this.voltsBase.toFixed(1)} V to ${v.toFixed(1)} V, so writing was switched off.`);
    }
  }

  private async keepAlive(): Promise<void> {
    if (this.state === "ended" || !this.inSession) return;
    this.inFlight = true;
    try {
      const req = Uint8Array.of(0x3e, 0x00);
      const resp = await this.raw.request(this.grant.target, req);
      if (!answers(req, resp) || resp[0] === 0x7f) throw new ReplyMismatch("keep-alive was not answered");
    } catch {
      this.misses++;
      this.log("keep_alive_missed", { module: this.grant.target, misses: this.misses });
      this.disarm("keepalive");
    } finally {
      this.inFlight = false;
    }
  }

  private async send(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    if (this.state === "ended") throw new Disarmed("ended", "The job is over, so nothing more may be sent.");
    // Settle first, then check. Stop, a lost lock or the time limit can arrive while waiting, so every
    // check below runs after the wait and nothing is awaited between the last check and the send.
    if (this.lastWriteEnd !== undefined) {
      const wait = this.o.gapMs - (this.clock() - this.lastWriteEnd);
      if (wait > 0) await this.sleep(wait);
      if (this.isEnded()) throw new Disarmed("ended", "The job is over, so nothing more may be sent.");
    }
    // The battery is read before every frame that changes the car, in this same queue. Only while armed:
    // a put-back after a disarm is the way out and is never held back by a low reading.
    if ((data[0] === 0x2e || data[0] === 0x14) && this.state === "armed" && this.o.volts) {
      await this.checkVolts(true);
      if (this.isEnded()) throw new Disarmed("ended", "The job is over, so nothing more may be sent.");
    }
    this.watch();
    const live = this.state === "armed";
    const grant = live ? this.grant : this.restoreGrant;
    const now = this.clock();
    const v = checkFrame(target, data, grant, now);
    if (!v.ok) {
      this.refusedCount++;
      this.log("refused", { reason: v.reason, service: data[0] ?? null, module: target });
      // A frame that is never allowed means something upstream is wrong. Writing goes off.
      this.disarm(v.reason === "expired" ? "expired" : "refused", v.plain);
      // After a disarm, a change that is not the saved copy is refused because writing is off. Say that.
      const plain = !live && (v.reason === "outside-range" || v.reason === "clear") ? (this.plain ?? v.plain) : v.plain;
      throw new Disarmed(this.cause ?? "refused", plain);
    }
    const isWrite = data[0] === 0x2e;
    const isClear = data[0] === 0x14;
    if (isClear) {
      // One try per module, ever, in one arming. Nothing here can ask a module twice.
      if (this.cleared.has(target)) {
        this.refusedCount++;
        const plain = `Module 0x${target.toString(16)} was already sent a clear, and a clear is never sent twice.`;
        this.log("refused", { reason: "clear-twice", service: 0x14, module: target });
        this.disarm("refused", plain);
        throw new Disarmed("refused", plain);
      }
    }
    const did = isWrite ? (((data[1] as number) << 8) | (data[2] as number)) : undefined;
    // The saved copy going back is always allowed to follow an unverified write: it is the way out of one.
    const putBack = isWrite && did !== undefined && this.isSavedCopy(did, data);
    if (isWrite && !putBack && this.needsReadBack !== undefined) {
      this.refusedCount++;
      const plain = `Block 0x${this.needsReadBack.toString(16)} was written and has not been read back, so another write was refused.`;
      this.log("refused", { reason: "no-read-back", service: 0x2e, module: target });
      this.disarm("refused", plain);
      throw new Disarmed("refused", plain);
    }
    this.inFlight = true;
    try {
      if (isWrite) {
        this.writes++;
        this.needsReadBack = did;
      }
      if (isClear) {
        // Counted before the send: a lost reply must still count as a clear that may have happened.
        this.writes++;
        this.cleared.add(target);
      }
      const resp = await this.raw.request(target, data, timeoutMs);
      if (!answers(data, resp)) throw new ReplyMismatch(`The reply from 0x${target.toString(16)} did not match the request, so it was not trusted.`);
      this.learn(target, data, resp);
      return resp;
    } finally {
      if (isWrite || isClear) this.lastWriteEnd = this.clock();
      this.inFlight = false;
    }
  }

  /** Is this write exactly the saved copy of its block? Then it can only undo, never change. */
  private isSavedCopy(did: number, data: Bytes): boolean {
    const g = this.savedOf(did);
    if (!g || data.length !== 3 + g.saved.length) return false;
    for (let i = 0; i < g.saved.length; i++) if (data[3 + i] !== g.saved[i]) return false;
    return true;
  }

  /** Keeps track of the session and of which block still needs reading back. */
  private learn(target: number, data: Bytes, resp: Bytes): void {
    if (resp[0] === 0x7f) return;
    if (data[0] === 0x10 && target === this.grant.target) this.inSession = ((data[1] as number) & 0x7f) !== 0x01;
    if (data[0] === 0x22 && this.needsReadBack !== undefined && target === this.grant.target) {
      const did = ((data[1] as number) << 8) | (data[2] as number);
      if (did === this.needsReadBack) this.needsReadBack = undefined;
    }
  }
}

/** Arms writing for one job: one module, the listed blocks and bits, a time limit. Builds the only thing that can write. */
export function arm(raw: DiagTransport, spec: GrantSpec, o: ArmOptions = {}): ArmedLink {
  return new ArmedLink(BUILD, raw, spec, "change", o);
}

/**
 * Arms clearing for one job: the listed modules only, the all-codes group only, each module once,
 * a time limit. A clear cannot be put back, so nothing is allowed after the disarm: the put-back
 * permission this builds names no block at all. Built from `clearSpec`.
 */
export function armClear(raw: DiagTransport, spec: GrantSpec, o: ArmOptions = {}): ArmedLink {
  return new ArmedLink(BUILD, raw, spec, "clear", o);
}

/**
 * Permission to put a saved copy back and nothing else: every block must be written exactly as saved.
 * Used by Undo and by recovery after a crash, which have no new value to write.
 */
export function armRestore(raw: DiagTransport, spec: GrantSpec, o: ArmOptions = {}): ArmedLink {
  return new ArmedLink(BUILD, raw, restoreSpec(spec), "restore", o);
}
