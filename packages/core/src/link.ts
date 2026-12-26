import type net from "node:net";
import { Inbox, TimeoutError } from "./util.ts";
import type { Bytes } from "./util.ts";
import { DEFAULT_TIMEOUT_MS, DRAIN_MS } from "./transport.ts";
import type { DiagTransport } from "./transport.ts";
import { HSFZ_CTRL, HSFZ_DEFAULT_TESTER, HSFZ_PORT, HsfzDecoder, diagFrame, encodeHsfz, parseDiagPayload } from "./hsfz.ts";
import type { HsfzFrame } from "./hsfz.ts";
import { answers, isResponsePending, testerPresent } from "./uds.ts";
import { connectSocket } from "./tcp.ts";
import { ACK_SLACK, DUPLICATE_WINDOW_MS, impossibleReply, makeAnomaly, pinAddress } from "./link-trust.ts";
import type { Anomaly, AddressPolicy } from "./link-trust.ts";

/**
 * Persistent ENET (HSFZ) connection manager: one reused socket, an explicit state machine,
 * one request in flight per module, deadlines, half-open detection and bounded reconnect.
 *
 * Gateway behaviour assumed here comes from public pages and is NOT verified on a car:
 * the acknowledge frame, the alive-check reply and the control error words.
 *
 * It never invents a request. The only bytes it sends on its own are the alive-check reply
 * (to the gateway) and, for a module with a non-default session open, a tester present.
 */

/** A car that keeps saying "wait" for ever must not keep us waiting for ever. */
export const MAX_PENDING_FRAMES = 100;
/** How long to wait after "response pending" (ISO 14229 P2* is 5 s). */
export const PENDING_WAIT_MS = 5000;
/** Longest one request may take, however often the module says "wait". */
export const REQUEST_DEADLINE_MS = 30_000;
export const RECONNECT_BACKOFF_MS: readonly number[] = [250, 500, 1000, 2000, 4000];
const TESTER_PRESENT_MS = 2000;
/** A late answer to a request that timed out is believed this long, then not (real modules answer within seconds, if at all). */
export const TAINT_TTL_MS = 10_000;
/** Requests in a row with no byte at all, to a module that answered before, that mean the link is dead. */
const SILENT_LIMIT = 2;
/** Services that are safe to send twice. */
const IDEMPOTENT = new Set([0x01, 0x02, 0x03, 0x07, 0x09, 0x0a, 0x19, 0x22, 0x3e]);

export type LinkState = "idle" | "finding" | "connecting" | "ready" | "degraded" | "lost" | "closed";

export type LinkEvent =
  | { type: "state"; from: LinkState; to: LinkState; reason?: string }
  | { type: "reconnect"; attempt: number; delayMs: number }
  | { type: "retry"; target: number }
  /** A reply arrived from a module whose request had already timed out. It was dropped. */
  | { type: "late"; target: number }
  /** A reply arrived when nothing was waiting for one. It was dropped. */
  | { type: "stray"; target: number }
  | { type: "anomaly"; anomaly: Anomaly };

export interface LinkStats {
  requests: number;
  responses: number;
  timeouts: number;
  pendingFrames: number;
  acks: number;
  aliveChecks: number;
  gatewayErrors: number;
  linkDrops: number;
  reconnects: number;
  retries: number;
  /** Replies that came after their request had timed out. Dropped, never given to a later request. */
  lateReplies: number;
  /** Replies that came when no request was waiting for one. Dropped. */
  strayReplies: number;
  /** Answers that cannot be right: unknown source, two answers to one question, impossible values. */
  anomalies: number;
  /** Control word of the last gateway error, 0 when there was none. */
  lastGatewayCode: number;
  /** Bytes written to and read from the socket since it was made, framing included. */
  txBytes: number;
  rxBytes: number;
  /** Time from send to final answer, answered requests only. */
  lastMs: number;
  minMs: number;
  maxMs: number;
  totalMs: number;
}

/** The connection itself failed. Never a TimeoutError: a dead link is not a silent module. */
export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LinkError";
  }
}

export interface EnetLinkOptions {
  /** Adapter address. May be empty when `findHost` is given. */
  host: string;
  port?: number;
  tester?: number;
  /** Called by open() and by each reconnect attempt to find the adapter. */
  findHost?: () => Promise<string>;
  /** Reconnect after a drop and repeat the interrupted read once. Default true. */
  reconnect?: boolean;
  backoffMs?: readonly number[];
  connectTimeoutMs?: number;
  testerPresentMs?: number;
  /**
   * After a request to a module times out, the wire has no request number to tell its late reply from
   * the reply to the next request. So the module is held back until it has been quiet this long, then
   * anything it said meanwhile is thrown away. Default DRAIN_MS (a guess, not measured). 0 turns it off.
   */
  drainMs?: number;
  /**
   * How long after a timeout a reply from that module still counts as its own late answer. Past this, a reply nothing waits on
   * is treated like any other stranger. Without it a scan leaves every empty address "timed out" for the whole connection and a
   * device answering as one of them was never noticed. Default TAINT_TTL_MS (a guess, not measured).
   */
  taintTtlMs?: number;
  /** How long to wait after a "response pending" answer (P2*). Default PENDING_WAIT_MS. */
  pendingWaitMs?: number;
  /** Most "response pending" answers one request accepts. Default MAX_PENDING_FRAMES. */
  maxPending?: number;
  /** Longest one request may take, however often the module says "wait". Default REQUEST_DEADLINE_MS. */
  deadlineMs?: number;
  /**
   * Which addresses and ports may be connected to. Checked on every connect and reconnect, on the number address
   * about to be used. Without it the link connects wherever it is told (the command line and tests).
   */
  addressPolicy?: AddressPolicy;
  /** The address of this computer's own network to connect from. Ties the link to one network. */
  localAddress?: string;
}

export const GATEWAY_ERRORS: Record<number, string> = {
  0x40: "incorrect tester address",
  0x41: "incorrect control word",
  0x42: "incorrect format",
  0x43: "incorrect destination address",
  0x44: "message too large",
  0x45: "diagnostic application not ready",
  0xff: "out of memory",
};

/** The link saw something that cannot be right and stopped the request. Never retried. */
export class LinkAnomaly extends LinkError {
  readonly anomaly: Anomaly;
  constructor(anomaly: Anomaly) {
    super(anomaly.plain);
    this.name = "LinkAnomaly";
    this.anomaly = anomaly;
  }
}

export class EnetLink implements DiagTransport {
  readonly stats: LinkStats = {
    requests: 0, responses: 0, timeouts: 0, pendingFrames: 0, acks: 0, aliveChecks: 0,
    gatewayErrors: 0, linkDrops: 0, reconnects: 0, retries: 0, lateReplies: 0, strayReplies: 0, anomalies: 0, lastGatewayCode: 0, txBytes: 0, rxBytes: 0, lastMs: 0, minMs: 0, maxMs: 0, totalMs: 0,
  };
  private readonly opts: EnetLinkOptions;
  private _state: LinkState = "idle";
  private _since = Date.now();
  private listeners = new Set<(e: LinkEvent) => void>();
  private socket: net.Socket | undefined;
  private inbox = new Inbox<HsfzFrame>();
  private connecting: Promise<void> | undefined;
  /** Counts close() calls. Work started before a close never touches a connection opened after it. */
  private generation = 0;
  private queues = new Map<number, Promise<unknown>>();
  private busy = new Set<number>();
  private answered = new Set<number>();
  /** Modules whose last request timed out: when it did, and when they last spoke since. */
  private tainted = new Map<number, { at: number; last: number }>();
  private sessions = new Set<number>();
  private keepalive: ReturnType<typeof setInterval> | undefined;
  private wake = new Set<() => void>();
  private frames = 0;
  private silent = 0;
  private ackSeen = false;
  /** Modules we have sent a request to on this connection. A reply from anyone else did not come from a question of ours. */
  private contacted = new Set<number>();
  /** The request each busy module is being asked, and whether a final answer already arrived for it. */
  private inflight = new Map<number, { req: Bytes; final: Bytes | undefined }>();
  /** The last finished request and answer per module, to catch a second answer arriving after the first. */
  private lastDone = new Map<number, { req: Bytes; resp: Bytes; at: number }>();
  private diagSent = 0;
  private acksSeen = 0;
  /** Set when a conflicting answer is seen. The request that was waiting must not return what it got. */
  private compromised: Anomaly | undefined;

  constructor(opts: EnetLinkOptions) {
    this.opts = opts;
  }

  get name(): string {
    return `hsfz://${this.opts.host || "auto"}:${this.opts.port ?? HSFZ_PORT}`;
  }

  get state(): LinkState {
    return this._state;
  }

  /** When the link last changed state, ms since 1970. */
  get stateSince(): number {
    return this._since;
  }

  /** The timing this link was made with, for the screen. Defaults are filled in. */
  get timing(): { testerPresentMs: number; pendingWaitMs: number; maxPending: number; deadlineMs: number; connectTimeoutMs: number; backoffMs: readonly number[] } {
    return {
      testerPresentMs: this.opts.testerPresentMs ?? TESTER_PRESENT_MS,
      pendingWaitMs: this.opts.pendingWaitMs ?? PENDING_WAIT_MS,
      maxPending: this.opts.maxPending ?? MAX_PENDING_FRAMES,
      deadlineMs: this.opts.deadlineMs ?? REQUEST_DEADLINE_MS,
      connectTimeoutMs: this.opts.connectTimeoutMs ?? 5000,
      backoffMs: this.opts.backoffMs ?? RECONNECT_BACKOFF_MS,
    };
  }

  /** Listen for state changes, reconnects and retries. Returns a function that stops listening. */
  on(listener: (e: LinkEvent) => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private emit(e: LinkEvent): void {
    for (const l of this.listeners) l(e);
  }

  private to(next: LinkState, reason?: string): void {
    const from = this._state;
    if (from === next) return;
    this._state = next;
    this._since = Date.now();
    this.emit({ type: "state", from, to: next, ...(reason === undefined ? {} : { reason }) });
  }

  private get tester(): number {
    return this.opts.tester ?? HSFZ_DEFAULT_TESTER;
  }

  /** Callers that overlap share one attempt, so there is never a second, forgotten socket. */
  async open(): Promise<void> {
    if (this.socket) return;
    if (!this.connecting) this._state = "idle";
    const gen = this.generation;
    await this.single(async () => {
      try {
        await this.connect(gen);
      } catch (e) {
        if (gen === this.generation) this.to("lost", e instanceof Error ? e.message : String(e));
        throw e;
      }
    });
  }

  async close(): Promise<void> {
    this.generation++;
    this.connecting = undefined;
    this.to("closed");
    for (const w of this.wake) w();
    this.detach("ENET connection closed");
  }

  private single(attempt: () => Promise<void>): Promise<void> {
    if (this.connecting) return this.connecting;
    const p: Promise<void> = attempt().finally(() => {
      if (this.connecting === p) this.connecting = undefined;
    });
    return (this.connecting = p);
  }

  /** One connection attempt. */
  private async connect(gen: number): Promise<void> {
    let host = this.opts.host;
    if (this.opts.findHost) {
      this.to("finding");
      host = await this.opts.findHost();
    }
    if (gen !== this.generation) throw new LinkError("ENET connection closed");
    this.to("connecting");
    const port = this.opts.port ?? HSFZ_PORT;
    // Checked here, on the number about to be used, on every connect: a name that changes its answer cannot send us elsewhere.
    if (this.opts.addressPolicy) host = await pinAddress(host, port, this.opts.addressPolicy);
    const s = await connectSocket(host, port, this.opts.connectTimeoutMs ?? 5000, this.opts.localAddress);
    if (gen !== this.generation) {
      s.destroy();
      throw new LinkError("ENET connection closed");
    }
    const decoder = new HsfzDecoder();
    const inbox = new Inbox<HsfzFrame>();
    this.socket = s;
    this.inbox = inbox;
    this.silent = 0;
    this.ackSeen = false;
    this.contacted.clear();
    this.inflight.clear();
    this.lastDone.clear();
    this.diagSent = 0;
    this.acksSeen = 0;
    this.compromised = undefined;
    s.on("data", (chunk) => {
      if (this.socket !== s) return;
      this.stats.rxBytes += chunk.length;
      let frames: HsfzFrame[];
      try {
        frames = decoder.push(chunk);
      } catch (e) {
        this.drop(e instanceof Error ? e.message : String(e));
        return;
      }
      for (const f of frames) this.receive(s, inbox, f);
    });
    const gone = () => {
      if (this.socket === s) this.drop("ENET connection closed");
    };
    s.on("close", gone);
    s.on("error", gone);
    this.to("ready");
  }

  /** Something cannot be right. Count it, tell the listeners, and close the link when it must not be trusted at all. */
  private flag(a: Anomaly): Anomaly {
    this.stats.anomalies++;
    this.emit({ type: "anomaly", anomaly: a });
    if (a.abort) {
      this.compromised = a;
      this.drop(`${a.plain} (${a.detail})`);
    }
    return a;
  }

  /** Every write goes through here so the byte counter is true. */
  private put(s: net.Socket, frame: Bytes): void {
    this.stats.txBytes += frame.length;
    s.write(frame);
  }

  private receive(s: net.Socket, inbox: Inbox<HsfzFrame>, f: HsfzFrame): void {
    this.frames++;
    this.silent = 0;
    if (this._state === "degraded") this.to("ready");
    if (f.control === HSFZ_CTRL.ACK) {
      this.stats.acks++;
      this.ackSeen = true;
      if (++this.acksSeen > this.diagSent + ACK_SLACK) this.flag(makeAnomaly("unsolicited-ack", `${this.acksSeen} acknowledgements for ${this.diagSent} frames sent`, false));
    } else if (f.control === HSFZ_CTRL.ALIVE_CHECK) {
      this.stats.aliveChecks++;
      this.put(s, encodeHsfz(HSFZ_CTRL.ALIVE_CHECK, Uint8Array.of(0x00, this.tester)));
    } else if (f.control === HSFZ_CTRL.DIAG) {
      if (f.payload.length < 3) return;
      const { source: from, uds } = parseDiagPayload(f.payload);
      const taint = this.tainted.get(from);
      const t = taint && performance.now() - taint.at <= (this.opts.taintTtlMs ?? Math.max(TAINT_TTL_MS, (this.opts.drainMs ?? DRAIN_MS) * 3)) ? taint : undefined;
      if (from === this.tester) {
        this.flag(makeAnomaly("spoofed-tester", `a reply claiming to be from 0x${from.toString(16)}`, false));
        return;
      }
      const flight = this.inflight.get(from);
      // Never asked, or asked in a scan but never once answered, and nothing is waiting on it now: a scan asks every address, so "asked" alone proves little.
      if (!this.contacted.has(from) || (!flight && !t && !this.answered.has(from))) {
        this.flag(makeAnomaly("unexpected-source", `a reply from 0x${from.toString(16)}, never asked`, false));
        return;
      }
      const done = this.lastDone.get(from);
      if (flight && !t && !isResponsePending(uds) && answers(flight.req, uds)) {
        if (flight.final) {
          const same = flight.final.length === uds.length && flight.final.every((x, i) => x === uds[i]);
          this.flag(makeAnomaly(same ? "duplicate-reply" : "conflicting-reply", `two answers from 0x${from.toString(16)} to one request`, !same));
          return;
        }
        flight.final = uds;
      } else if (!flight && !t && done && performance.now() - done.at <= DUPLICATE_WINDOW_MS && answers(done.req, uds) && !isResponsePending(uds)) {
        const same = done.resp.length === uds.length && done.resp.every((x, i) => x === uds[i]);
        this.flag(makeAnomaly(same ? "duplicate-reply" : "conflicting-reply", `a second answer from 0x${from.toString(16)} after the first was used`, !same));
        return;
      }
      if (t) {
        // The module is answering a request that already timed out. Never hand this to a later request.
        t.last = performance.now();
        this.stats.lateReplies++;
        this.emit({ type: "late", target: from });
      } else if (!this.busy.has(from)) {
        this.stats.strayReplies++;
        this.emit({ type: "stray", target: from });
      } else inbox.push(f);
    } else if (GATEWAY_ERRORS[f.control] !== undefined) {
      this.stats.gatewayErrors++;
      this.stats.lastGatewayCode = f.control;
      inbox.push(f);
    }
  }

  /** Let go of the socket and fail everything waiting on it. */
  private detach(reason: string): boolean {
    const s = this.socket;
    this.socket = undefined;
    this.sessions.clear();
    this.tainted.clear();
    this.stopKeepalive();
    this.inbox.fail(new LinkError(reason));
    s?.destroy();
    return s !== undefined;
  }

  private drop(reason: string): void {
    if (!this.detach(reason)) return;
    this.stats.linkDrops++;
    this.to("lost", reason);
  }

  private async ensure(mayReconnect: boolean): Promise<void> {
    if (this.socket) return;
    if (!mayReconnect) throw new LinkError("ENET connection closed");
    await this.single(() => this.reconnect(this.generation));
  }

  private async reconnect(gen: number): Promise<void> {
    const delays = this.opts.backoffMs ?? RECONNECT_BACKOFF_MS;
    let last = "";
    for (let i = 0; i < delays.length; i++) {
      const delayMs = delays[i] as number;
      this.emit({ type: "reconnect", attempt: i + 1, delayMs });
      await this.pause(delayMs);
      if (gen !== this.generation) break;
      try {
        await this.connect(gen);
        this.stats.reconnects++;
        return;
      } catch (e) {
        last = e instanceof Error ? e.message : String(e);
        if (gen !== this.generation) break;
        this.to("lost", last);
      }
    }
    throw new LinkError(`ENET connection closed; could not reconnect${last ? ` (${last})` : ""}`);
  }

  private pause(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        this.wake.delete(done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      this.wake.add(done);
    });
  }

  /** The same link for work that must stop on a drop (scan, order): never reconnects, never repeats. */
  noReconnect(): DiagTransport {
    return {
      name: this.name,
      open: () => this.open(),
      close: () => this.close(),
      request: (target, data, timeoutMs = DEFAULT_TIMEOUT_MS) => this.enqueue(target, data, timeoutMs, false),
    };
  }

  request(target: number, data: Bytes, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Bytes> {
    return this.enqueue(target, data, timeoutMs, this.opts.reconnect ?? true);
  }

  private enqueue(target: number, data: Bytes, timeoutMs: number, reconnect: boolean): Promise<Bytes> {
    const gen = this.generation;
    const job = () => this.run(gen, target, data, timeoutMs, reconnect);
    const run = (this.queues.get(target) ?? Promise.resolve()).then(job, job);
    this.queues.set(target, run.catch(() => undefined));
    return run;
  }

  private async run(gen: number, target: number, data: Bytes, timeoutMs: number, reconnect: boolean): Promise<Bytes> {
    if (this._state === "idle" || this._state === "closed") {
      throw new Error(this._state === "idle" ? "transport not open" : "ENET connection closed");
    }
    // Asked for before a close(): never sent on a later connection.
    if (gen !== this.generation) throw new Error("ENET connection closed");
    const mayRepeat = reconnect && IDEMPOTENT.has(data[0] ?? -1);
    for (let attempt = 0; ; attempt++) {
      await this.ensure(mayRepeat);
      this.busy.add(target);
      try {
        return await this.exchange(target, data, timeoutMs);
      } catch (e) {
        if (!(e instanceof LinkError) || e instanceof LinkAnomaly || !mayRepeat || attempt > 0 || gen !== this.generation) throw e;
        this.stats.retries++;
        this.emit({ type: "retry", target });
      } finally {
        this.busy.delete(target);
      }
    }
  }

  /**
   * Holds a module back after a timeout until it has been quiet for the drain window, then forgets
   * anything it said meanwhile. Bounded: three windows at most, however chatty it is.
   */
  private async drain(target: number): Promise<void> {
    const window = this.opts.drainMs ?? DRAIN_MS;
    for (let t = this.tainted.get(target); t; t = this.tainted.get(target)) {
      const now = performance.now();
      const quiet = now - Math.max(t.at, t.last);
      const total = now - t.at;
      if (window <= 0 || (quiet >= window && total >= window) || total >= window * 3) break;
      await this.pause(Math.max(1, Math.min(window - quiet, window * 3 - total)));
      if (!this.socket) return;
    }
    this.tainted.delete(target);
  }

  private async exchange(target: number, data: Bytes, timeoutMs: number): Promise<Bytes> {
    await this.drain(target);
    const s = this.socket;
    if (!s) throw new LinkError("ENET connection closed");
    const inbox = this.inbox;
    const mine = (f: HsfzFrame): boolean => {
      if (f.control !== HSFZ_CTRL.DIAG) return true;
      const d = parseDiagPayload(f.payload);
      return d.source === target && answers(data, d.uds);
    };
    inbox.drop((f) => f.control !== HSFZ_CTRL.DIAG || f.payload[0] === target);
    const framesBefore = this.frames;
    const started = performance.now();
    const deadline = started + Math.max(timeoutMs, this.opts.deadlineMs ?? REQUEST_DEADLINE_MS);
    let until = started + timeoutMs;
    let said = "";
    this.stats.requests++;
    this.contacted.add(target);
    this.diagSent++;
    this.inflight.set(target, { req: data, final: undefined });
    try {
      return await this.waitFor(s, inbox, target, data, timeoutMs, mine, framesBefore, started, deadline, until, said);
    } finally {
      this.inflight.delete(target);
    }
  }

  private async waitFor(s: net.Socket, inbox: Inbox<HsfzFrame>, target: number, data: Bytes, timeoutMs: number, mine: (f: HsfzFrame) => boolean, framesBefore: number, started: number, deadline: number, until: number, said: string): Promise<Bytes> {
    this.put(s, diagFrame(this.tester, target, data));
    for (let pending = 0; ; ) {
      let f: HsfzFrame;
      try {
        f = await inbox.next(mine, Math.max(0, Math.min(until, deadline) - performance.now()));
      } catch (e) {
        if (this.compromised) throw new LinkAnomaly(this.compromised);
        if (!(e instanceof TimeoutError)) throw e;
        this.stats.timeouts++;
        if ((this.opts.drainMs ?? DRAIN_MS) > 0) this.tainted.set(target, { at: performance.now(), last: performance.now() });
        if (this.frames === framesBefore) this.noteSilence(target);
        throw new TimeoutError(`no response within ${Math.round(performance.now() - started)} ms${said}`);
      }
      if (f.control !== HSFZ_CTRL.DIAG) {
        said = ` (gateway said: ${GATEWAY_ERRORS[f.control]})`;
        continue;
      }
      const { uds } = parseDiagPayload(f.payload);
      if (!isResponsePending(uds)) {
        const bad = impossibleReply(data, uds);
        if (bad !== undefined) throw new LinkAnomaly(this.flag(makeAnomaly("impossible-value", bad, false)));
        // A second, different answer may have landed while this one was being read.
        if (this.compromised) throw new LinkAnomaly(this.compromised);
        this.finished(target, data, uds, performance.now() - started);
        return uds;
      }
      this.stats.pendingFrames++;
      const limit = this.opts.maxPending ?? MAX_PENDING_FRAMES;
      if (++pending > limit) throw new TimeoutError(`gave up after ${limit} response-pending answers`);
      until = performance.now() + Math.max(timeoutMs, this.opts.pendingWaitMs ?? PENDING_WAIT_MS);
    }
  }

  /**
   * Not even an acknowledge came back. Only counted for a module that answered before, on a gateway
   * that has been acknowledging, so a scan of empty addresses can never look like a dead link.
   */
  private noteSilence(target: number): void {
    if (!this.ackSeen || !this.answered.has(target)) return;
    this.to("degraded", "no byte from the gateway");
    if (++this.silent < SILENT_LIMIT) return;
    this.drop("ENET connection closed: the link went silent (half-open)");
    throw new LinkError("ENET connection closed: the link went silent (half-open)");
  }

  private finished(target: number, req: Bytes, resp: Bytes, ms: number): void {
    const s = this.stats;
    s.minMs = s.responses === 0 ? ms : Math.min(s.minMs, ms);
    s.responses++;
    s.lastMs = ms;
    s.maxMs = Math.max(s.maxMs, ms);
    s.totalMs += ms;
    this.answered.add(target);
    if (req[0] !== 0x3e) this.lastDone.set(target, { req, resp, at: performance.now() });
    if (resp[0] === 0x50 && req[1] !== undefined) {
      if ((req[1] & 0x7f) === 0x01) this.sessions.delete(target);
      else this.sessions.add(target);
    } else if (resp[0] === 0x51) this.sessions.delete(target);
    if (this.sessions.size === 0) this.stopKeepalive();
    else this.startKeepalive();
  }

  private startKeepalive(): void {
    if (this.keepalive) return;
    this.keepalive = setInterval(() => {
      for (const t of this.sessions) {
        if (!this.busy.has(t) && this.socket) {
          this.diagSent++;
          this.put(this.socket, diagFrame(this.tester, t, testerPresent(true)));
        }
      }
    }, this.opts.testerPresentMs ?? TESTER_PRESENT_MS);
    this.keepalive.unref();
  }

  private stopKeepalive(): void {
    clearInterval(this.keepalive);
    this.keepalive = undefined;
  }
}

/** The manager with reconnect off: a dropped link stays dropped, and every later request says so. */
export class HsfzTransport extends EnetLink {
  constructor(opts: Omit<EnetLinkOptions, "reconnect">) {
    super({ ...opts, reconnect: false });
  }
}
