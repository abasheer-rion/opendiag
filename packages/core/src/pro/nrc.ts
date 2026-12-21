import { NRC_NAMES, answers } from "../uds.ts";
import { TimeoutError } from "../util.ts";
import type { Bytes } from "../util.ts";
import { DRAIN_MS, WRAPS } from "../transport.ts";
import type { DiagTransport } from "../transport.ts";
import type { FrameLog } from "./frame-log.ts";

/**
 * How Pro treats every kind of "no" a module can give. The rule behind all of it:
 * a read may be asked again a few times, a write is never sent twice by a retry rule.
 * When in doubt the job stops and says why. It never guesses.
 */
export type NrcClass = "pending" | "busy" | "conditions" | "security" | "range" | "session" | "voltage" | "format" | "unsupported" | "sequence" | "other";

export interface NrcPolicy {
  class: NrcClass;
  /** Asking a read again is allowed this many times. Zero means stop. */
  readRetries: number;
  /** Writes are never retried by a rule. Always false. Kept as data so a test can prove it. */
  writeRetry: false;
  /** First wait before a retry, in ms. It doubles each time. */
  delayMs: number;
  /** Plain words for the owner. */
  plain: string;
}

const P = (c: NrcClass, readRetries: number, delayMs: number, plain: string): NrcPolicy => ({ class: c, readRetries, writeRetry: false, delayMs, plain });

const TABLE: Record<number, NrcPolicy> = {
  0x78: P("pending", 0, 0, "The module is still working on it. We wait, up to a limit, and then stop."),
  0x21: P("busy", 3, 50, "The module is busy. A read is asked again up to 3 times. A write is never sent again."),
  0x22: P("conditions", 0, 0, "The module says the conditions are not right (ignition, engine, battery or session). Fix that, then start again."),
  0x33: P("security", 0, 0, "The module wants an unlock we do not have. We never guess keys."),
  0x35: P("security", 0, 0, "The module did not accept the unlock key. We stop so it does not lock us out."),
  0x36: P("security", 0, 0, "Too many unlock attempts. The module may lock for a while. We stop."),
  0x37: P("security", 0, 0, "The module wants us to wait before another unlock attempt. We stop."),
  0x31: P("range", 0, 0, "The module does not know that value or block. The layout may be wrong for this car. We stop."),
  0x7e: P("session", 0, 0, "The module is not in the right session for this. We stop."),
  0x7f: P("session", 0, 0, "The module is not in the right session for this. We stop."),
  0x92: P("voltage", 0, 0, "The module says the voltage is too high. We stop."),
  0x93: P("voltage", 0, 0, "The module says the voltage is too low. Connect a charger, then start again."),
  0x13: P("format", 0, 0, "The module did not understand the length or format of the request. We stop."),
  0x24: P("sequence", 0, 0, "The module got the steps in the wrong order. We stop."),
  0x10: P("other", 0, 0, "The module said no without a reason."),
  0x11: P("unsupported", 0, 0, "The module does not offer that."),
  0x12: P("unsupported", 0, 0, "The module does not offer that."),
};

/** The policy for a negative response code. Anything unknown stops and is never retried. */
export function nrcPolicy(nrc: number): NrcPolicy {
  return TABLE[nrc] ?? P("other", 0, 0, `The module refused (code 0x${nrc.toString(16)}). We stop.`);
}

export const nrcName = (nrc: number): string => NRC_NAMES[nrc] ?? "unknown";

/**
 * Services that only look. Everything else counts as a change and is never retried by a rule, so a
 * service nobody listed (memory write, clear emissions codes, timing change) fails safe.
 */
const LOOKING = new Set([0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22, 0x23, 0x3e]);
export function changesCar(data: Bytes): boolean {
  const sid = data[0] ?? 0;
  if (LOOKING.has(sid)) return false;
  if (sid !== 0x10) return true;
  // Session control: back to the default session is harmless, anything else counts as a change of state.
  return sid === 0x10 && data[1] !== 0x01;
}

/** The reply does not answer this request: a duplicate, a late frame, or another module's frame. */
export class ReplyMismatch extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReplyMismatch";
  }
}

export interface LinkStats {
  sent: number;
  replies: number;
  timeouts: number;
  retries: number;
  mismatches: number;
  busy: number;
  negatives: number;
  /** Requests held back because the module's last request had timed out and its late reply could still arrive. */
  quarantined: number;
  /** Longest wait for a reply, ms. */
  worstMs: number;
  /** Sum of reply waits, ms, for the average. */
  totalMs: number;
}

export interface LinkOptions {
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Most retries the whole link may spend before it stops retrying anything. */
  retryBudget?: number;
  /** How long a module must be left alone after one of its requests timed out. Default DRAIN_MS. */
  drainMs?: number;
  /** Where every frame is written down, as it goes out and comes back. Look only: the log cannot send. */
  frames?: FrameLog;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Sits between Pro and the real link. It
 *  - checks every reply answers its own request (a duplicate or out-of-order frame is rejected),
 *  - asks a read again after a busy answer, a lost frame or a stray frame, within strict limits,
 *  - never retries a request that changes the car, whatever happened,
 *  - keeps counts and the time each module last answered, for the link and session checks.
 */
export class GuardedLink implements DiagTransport {
  readonly inner: DiagTransport;
  get name(): string {
    return this.inner.name;
  }
  get [WRAPS](): DiagTransport {
    return this.inner;
  }
  readonly stats: LinkStats = { sent: 0, replies: 0, timeouts: 0, retries: 0, mismatches: 0, busy: 0, negatives: 0, quarantined: 0, worstMs: 0, totalMs: 0 };
  /** When each module last answered, by the link's clock. */
  readonly lastSeen = new Map<number, number>();
  readonly nrcCounts = new Map<number, number>();
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private spent = 0;
  private readonly budget: number;
  private readonly drainMs: number;
  /** Every frame through this link, redacted, in a hash chain. Undefined when nobody is watching. */
  readonly frames: FrameLog | undefined;
  /** When each module's last request timed out. It is left alone until the drain window has passed. */
  private readonly tainted = new Map<number, number>();

  constructor(inner: DiagTransport, o: LinkOptions = {}) {
    this.inner = inner;
    this.now = o.now ?? (() => performance.now());
    this.sleep = o.sleep ?? realSleep;
    this.budget = o.retryBudget ?? 12;
    this.drainMs = o.drainMs ?? DRAIN_MS;
    this.frames = o.frames;
  }

  open = () => this.inner.open();
  close = () => this.inner.close();

  clock(): number {
    return this.now();
  }
  snapshot(): LinkStats {
    return { ...this.stats };
  }

  private canRetry(): boolean {
    return this.spent < this.budget;
  }

  /**
   * The wire has no request number. After a timeout, the module's late reply could still arrive and
   * be taken for the answer to the next request. So the next request to that module waits until the
   * window has passed, which lets the late reply land (and be dropped by the link underneath) first.
   */
  private async settle(target: number): Promise<void> {
    const at = this.tainted.get(target);
    if (at === undefined) return;
    this.tainted.delete(target);
    const wait = this.drainMs - (this.now() - at);
    if (wait > 0) {
      this.stats.quarantined++;
      await this.sleep(wait);
    }
  }

  async request(target: number, data: Bytes, timeoutMs?: number): Promise<Bytes> {
    const changing = changesCar(data);
    const seenBefore = this.lastSeen.has(target);
    const s = this.stats;
    let busyTries = 0;
    let strayTries = 0;
    let lostTries = 0;
    for (;;) {
      await this.settle(target);
      s.sent++;
      const t0 = this.now();
      let resp: Bytes;
      this.frames?.tx(target, data, changing);
      try {
        resp = await this.inner.request(target, data, timeoutMs);
      } catch (e) {
        this.frames?.err(target, e instanceof TimeoutError ? "no answer in time" : `link error: ${e instanceof Error ? e.name : "unknown"}`, Math.max(0, this.now() - t0));
        if (!(e instanceof TimeoutError)) throw e;
        s.timeouts++;
        this.tainted.set(target, this.now());
        // A lost frame on a read is asked again once, but only to a module that has answered before.
        if (!changing && seenBefore && lostTries < 1 && this.canRetry()) {
          lostTries++;
          this.spent++;
          s.retries++;
          continue;
        }
        throw e;
      }
      const ms = Math.max(0, this.now() - t0);
      s.replies++;
      s.totalMs += ms;
      s.worstMs = Math.max(s.worstMs, ms);
      this.frames?.rx(target, resp, ms);
      if (!answers(data, resp)) {
        s.mismatches++;
        this.frames?.err(target, "reply does not match the request", null);
        if (!changing && strayTries < 2 && this.canRetry()) {
          strayTries++;
          this.spent++;
          s.retries++;
          continue;
        }
        throw new ReplyMismatch(`The reply from 0x${target.toString(16)} did not match the request, so it was not trusted.`);
      }
      this.lastSeen.set(target, this.now());
      if (resp[0] === 0x7f) {
        const nrc = resp[2] ?? 0;
        s.negatives++;
        this.nrcCounts.set(nrc, (this.nrcCounts.get(nrc) ?? 0) + 1);
        const pol = nrcPolicy(nrc);
        if (pol.class === "busy") s.busy++;
        if (!changing && pol.readRetries > busyTries && this.canRetry()) {
          await this.sleep(pol.delayMs * 2 ** busyTries);
          busyTries++;
          this.spent++;
          s.retries++;
          continue;
        }
      }
      return resp;
    }
  }
}
export { answers } from "../uds.ts";
