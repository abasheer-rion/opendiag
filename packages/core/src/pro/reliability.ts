import { NEGATIVE_RESPONSE, answers } from "../uds.ts";
import { TimeoutError } from "../util.ts";
import type { Bytes } from "../util.ts";

/**
 * The reliability rules, as data and pure functions. Nothing here sends a frame or reads a clock: a
 * caller gives it what happened and it says what the class of the failure is, whether asking again is
 * allowed, how long to wait, and what to tell the owner.
 *
 * One rule sits above all the others: a write is never sent again by a retry rule alone. A failed or
 * unconfirmed write is only asked again when the write is proven harmless to repeat, a read of the module
 * says it still holds what it held before, the car's own checks still pass, and the budgets are not
 * spent. Everything unknown is treated as permanent. Every timing number here is a guess until a real
 * car has been tried (see docs/design/pro-reliability.md).
 */

/** Every way an exchange with a car can go wrong. A closed list: an unknown outcome is "unknown". */
export const FAILURE_CLASSES = [
  // Refusals from the module (ISO 14229 negative response codes)
  "general-reject", "unsupported", "format", "response-too-long", "busy", "pending", "conditions", "sequence", "no-subnet-reply",
  "action-prevented", "out-of-range", "security-denied", "key-wrong", "attempts-exceeded", "delay-required", "programming", "wrong-session",
  "engine-condition", "speed-condition", "temperature-condition", "pedal-gear-condition", "voltage-high", "voltage-low", "maker-condition",
  // Trouble on the wire
  "no-reply", "timeout", "frame-short", "frame-garbled", "frame-overlong", "checksum", "isotp-sequence", "isotp-overflow", "isotp-timeout",
  "duplicate-reply", "out-of-order-reply", "stale-reply",
  // Trouble with the adapter, the bus or the car
  "adapter-disconnect", "bus-off", "low-voltage", "ecu-reset", "tester-present-lapse",
  // Our own limits
  "circuit-open", "error-budget", "runner-bypass",
  // Anything else
  "unknown",
] as const;
export type FailureClass = (typeof FAILURE_CLASSES)[number];

/**
 * transient: may clear by itself, a read may ask again.
 * permanent: asking again gives the same answer.
 * dangerous: the car may be left changed or locked, or the rules were broken. Stop and put back.
 * needs-owner: only a person can fix the cause (ignition, charger, a switch).
 */
export type FailureKind = "transient" | "permanent" | "dangerous" | "needs-owner";

export interface FailureRule {
  kind: FailureKind;
  /** The class may be asked again at all (a write also needs the guards in `decideRetry`). */
  retry: boolean;
  /** Most asks of one request, the first included. 1 means never again. */
  maxAttempts: number;
  /** First wait before an ask again, ms. Doubles each time, capped, with jitter. */
  baseMs: number;
  capMs: number;
  /** Plain words for the owner: what happened. */
  plain: string;
  /** What the app does about it. */
  action: string;
}

const R = (kind: FailureKind, retry: boolean, maxAttempts: number, baseMs: number, capMs: number, plain: string, action: string): FailureRule => ({ kind, retry, maxAttempts, baseMs, capMs, plain, action });
const STOP = "It stopped and did not ask again.";

export const RULES: Readonly<Record<FailureClass, FailureRule>> = Object.freeze({
  "general-reject": R("permanent", false, 1, 0, 0, "The module said no and gave no reason.", STOP),
  unsupported: R("permanent", false, 1, 0, 0, "The module does not offer that.", STOP),
  format: R("permanent", false, 1, 0, 0, "The module did not understand the length or format of the request.", STOP),
  "response-too-long": R("permanent", false, 1, 0, 0, "The module's answer would be too long to send.", STOP),
  busy: R("transient", true, 4, 50, 400, "The module was busy.", "It waited and asked a read again, a few times at most. A write is only asked again when the module is read first and shown unchanged."),
  pending: R("transient", false, 1, 0, 0, "The module said it is still working.", "It waited, up to a hard limit, and never sent the request a second time."),
  conditions: R("needs-owner", false, 1, 0, 0, "The module says the conditions are not right (ignition, engine, battery or session).", "It stopped. Fix the cause, then start again."),
  sequence: R("permanent", false, 1, 0, 0, "The module got the steps in the wrong order.", STOP),
  "no-subnet-reply": R("transient", false, 1, 0, 0, "A module behind the gateway did not answer the gateway.", "It stopped. Nothing was asked again."),
  "action-prevented": R("permanent", false, 1, 0, 0, "The module said something inside it prevents the action.", STOP),
  "out-of-range": R("permanent", false, 1, 0, 0, "The module does not know that value or block. The layout may be wrong for this car.", STOP),
  "security-denied": R("needs-owner", false, 1, 0, 0, "The module wants an unlock this app never attempts.", "It stopped and did not try keys."),
  "key-wrong": R("dangerous", false, 1, 0, 0, "The module did not accept an unlock key.", "It stopped at once so the module is not locked out."),
  "attempts-exceeded": R("dangerous", false, 1, 0, 0, "Too many unlock attempts. The module may lock for a while.", "It stopped and handed this to you."),
  "delay-required": R("dangerous", false, 1, 0, 0, "The module wants a wait before another unlock attempt.", "It stopped. It never keeps trying."),
  programming: R("dangerous", false, 1, 0, 0, "The module reported a problem with a transfer or programming step.", "It stopped, put the saved copy back where it could, and handed this to you."),
  "wrong-session": R("transient", true, 2, 100, 400, "The module was not in the right session for this.", "A read is only sent again inside a session its own owner allows. Otherwise it stopped and said so."),
  "engine-condition": R("needs-owner", false, 1, 0, 0, "The module says the engine is running, not running or at the wrong speed for this.", "It stopped. Fix the cause, then start again."),
  "speed-condition": R("needs-owner", false, 1, 0, 0, "The module says the car is moving too fast or too slow for this.", "It stopped. Fix the cause, then start again."),
  "temperature-condition": R("needs-owner", false, 1, 0, 0, "The module says it is too hot or too cold for this.", "It stopped. Let the car settle, then start again."),
  "pedal-gear-condition": R("needs-owner", false, 1, 0, 0, "The module says the pedal, brake, gear or shifter is not in the position this needs.", "It stopped. Fix the cause, then start again."),
  "voltage-high": R("dangerous", false, 1, 0, 0, "The module says the battery voltage is too high.", "It stopped and did not write."),
  "voltage-low": R("dangerous", false, 1, 0, 0, "The module says the battery voltage is too low.", "It stopped and did not write. Connect a charger, then start again."),
  "maker-condition": R("needs-owner", false, 1, 0, 0, "The module gave a maker-specific reason it cannot do this now.", STOP),
  "no-reply": R("transient", true, 2, 100, 800, "The module did not answer.", "A read was asked once more, only for a module that had answered before."),
  timeout: R("transient", true, 2, 100, 800, "The answer did not arrive in time.", "A read was asked once more. A write was never sent again without checking the module first."),
  "frame-short": R("transient", true, 3, 50, 400, "An answer arrived cut short.", "It was not trusted. A read was asked again."),
  "frame-garbled": R("transient", true, 3, 50, 400, "An answer arrived damaged.", "It was not trusted. A read was asked again."),
  "frame-overlong": R("permanent", false, 1, 0, 0, "An answer was longer than any real answer can be.", "It was thrown away and not trusted."),
  checksum: R("transient", true, 3, 50, 400, "An answer failed its checksum.", "It was not trusted. A read was asked again."),
  "isotp-sequence": R("transient", true, 2, 100, 800, "Pieces of a long answer arrived out of order.", "It was not trusted. A read was asked again."),
  "isotp-overflow": R("permanent", false, 1, 0, 0, "The module could not take a long message (its buffer is too small).", STOP),
  "isotp-timeout": R("transient", true, 2, 100, 800, "The rest of a long answer never arrived.", "A read was asked once more."),
  "duplicate-reply": R("transient", true, 3, 50, 400, "The same answer arrived twice.", "The copy was not trusted. A read was asked again."),
  "out-of-order-reply": R("transient", true, 3, 50, 400, "An answer arrived that belongs to another request.", "It was not trusted. A read was asked again."),
  "stale-reply": R("transient", true, 3, 50, 400, "An old answer arrived late.", "It was not trusted. A read was asked again after the module was left quiet."),
  "adapter-disconnect": R("dangerous", false, 1, 0, 0, "The adapter or cable was disconnected.", "It stopped. If a change was under way, it tries to read the car again and put the saved copy back when the link returns."),
  "bus-off": R("dangerous", false, 1, 0, 0, "The car's network went quiet or was shut off by an error.", "It stopped. Nothing more was sent."),
  "low-voltage": R("dangerous", false, 1, 0, 0, "The battery voltage fell under the lowest allowed value.", "It stopped writing and put the saved copy back where it could. Connect a charger."),
  "ecu-reset": R("dangerous", false, 1, 0, 0, "The module restarted by itself in the middle of the job.", "It stopped, read the module again and put the saved copy back if it holds a changed value."),
  "tester-present-lapse": R("transient", true, 2, 100, 400, "The module dropped out of its session because it was not kept awake in time.", "A read is only sent again inside a session its own owner allows. Otherwise it stopped and said so."),
  "circuit-open": R("dangerous", false, 1, 0, 0, "The same failure happened again and again, so the app stopped trying.", "It dropped to read only and handed this to you."),
  "error-budget": R("dangerous", false, 1, 0, 0, "Too many things went wrong in this job.", "It stopped the job and put the saved copy back where it could."),
  "runner-bypass": R("dangerous", false, 1, 0, 0, "A request tried to reach the car outside a protected operation.", "It was counted and written down. The request had already gone out, so check what the car holds."),
  unknown: R("permanent", false, 1, 0, 0, "Something went wrong that the app does not recognise.", "It was treated as permanent, so it stopped and did not ask again."),
});

/** Seeds, keys and other secrets are never put into these texts: the classes and codes are all that is named. */
export const failureRule = (c: FailureClass): FailureRule => RULES[c];

/* ------------------------------------------------------------------ negative response codes */

const NRC_NAMES_ALL: Record<number, string> = {
  0x10: "general reject", 0x11: "service not supported", 0x12: "sub-function not supported", 0x13: "incorrect message length or invalid format", 0x14: "response too long",
  0x21: "busy, repeat request", 0x22: "conditions not correct", 0x24: "request sequence error", 0x25: "no response from sub-net component", 0x26: "failure prevents execution of requested action",
  0x31: "request out of range", 0x33: "security access denied", 0x35: "invalid key", 0x36: "exceeded number of attempts", 0x37: "required time delay not expired",
  0x70: "upload or download not accepted", 0x71: "transfer data suspended", 0x72: "general programming failure", 0x73: "wrong block sequence counter",
  0x78: "request correctly received, response pending", 0x7e: "sub-function not supported in active session", 0x7f: "service not supported in active session",
  0x81: "rpm too high", 0x82: "rpm too low", 0x83: "engine is running", 0x84: "engine is not running", 0x85: "engine run time too low", 0x86: "temperature too high", 0x87: "temperature too low",
  0x88: "vehicle speed too high", 0x89: "vehicle speed too low", 0x8a: "throttle or pedal too high", 0x8b: "throttle or pedal too low", 0x8c: "transmission range not in neutral",
  0x8d: "transmission range not in gear", 0x8f: "brake switch not closed", 0x90: "shifter lever not in park", 0x91: "torque converter clutch locked", 0x92: "voltage too high", 0x93: "voltage too low",
};

/** The class of one negative response code. Every value from 0x00 to 0xFF has an answer. Reserved and unlisted values are "unknown". */
export function nrcClass(nrc: number): FailureClass {
  const n = nrc & 0xff;
  switch (n) {
    case 0x10: return "general-reject";
    case 0x11: case 0x12: return "unsupported";
    case 0x13: return "format";
    case 0x14: return "response-too-long";
    case 0x21: return "busy";
    case 0x22: return "conditions";
    case 0x24: return "sequence";
    case 0x25: return "no-subnet-reply";
    case 0x26: return "action-prevented";
    case 0x31: return "out-of-range";
    case 0x33: return "security-denied";
    case 0x35: return "key-wrong";
    case 0x36: return "attempts-exceeded";
    case 0x37: return "delay-required";
    case 0x70: case 0x71: case 0x72: case 0x73: return "programming";
    case 0x78: return "pending";
    case 0x7e: case 0x7f: return "wrong-session";
    case 0x81: case 0x82: case 0x83: case 0x84: case 0x85: return "engine-condition";
    case 0x86: case 0x87: return "temperature-condition";
    case 0x88: case 0x89: return "speed-condition";
    case 0x8a: case 0x8b: case 0x8c: case 0x8d: case 0x8f: case 0x90: case 0x91: return "pedal-gear-condition";
    case 0x92: return "voltage-high";
    case 0x93: return "voltage-low";
    default:
      // 0xF0 to 0xFE: maker-specific "conditions not correct". Everything else is reserved: unknown, permanent.
      return n >= 0xf0 && n <= 0xfe ? "maker-condition" : "unknown";
  }
}

export const nrcNameOf = (nrc: number): string => NRC_NAMES_ALL[nrc & 0xff] ?? (nrc >= 0xf0 && nrc <= 0xfe ? "maker specific condition" : "reserved or unknown");

/* ------------------------------------------------------------------ classify an outcome */

/** What a caller saw. One of these goes into `classify`. */
export type FailureOutcome =
  | { t: "nrc"; sid: number; nrc: number }
  | { t: "class"; cls: FailureClass; detail?: string }
  | { t: "error"; error: unknown }
  | { t: "reply"; req: Bytes; reply: Bytes };

export interface Classified {
  cls: FailureClass;
  kind: FailureKind;
  retry: boolean;
  maxAttempts: number;
  /** Plain words: what happened. Includes the code when there is one. */
  plain: string;
  /** What the app did about it. */
  action: string;
  /** The code, when the module gave one. */
  nrc?: number;
}

const hex2 = (n: number) => `0x${(n & 0xff).toString(16).toUpperCase().padStart(2, "0")}`;

function build(cls: FailureClass, extra?: string, nrc?: number): Classified {
  const r = RULES[cls];
  const code = nrc !== undefined ? ` (code ${hex2(nrc)}, ${nrcNameOf(nrc)})` : "";
  return { cls, kind: r.kind, retry: r.retry, maxAttempts: r.maxAttempts, plain: `${r.plain}${code}${extra ? ` ${extra}` : ""}`, action: r.action, ...(nrc !== undefined ? { nrc } : {}) };
}

/** The most bytes any real answer can have (ISO-TP classic is 4095). More than this is not a real answer. */
export const MAX_REPLY_BYTES = 4095;

/** Classifies a thrown error by what it is, then by what it says. Never throws. Anything unrecognised is "unknown". */
export function classifyError(e: unknown): Classified {
  try {
    const name = e instanceof Error ? e.name : "";
    const text = e instanceof Error ? e.message : typeof e === "string" ? e : "";
    const t = text.toLowerCase();
    if (name === "NegativeResponse") {
      const r = e as { sid?: number; nrc?: number };
      return build(nrcClass(r.nrc ?? 0), undefined, r.nrc ?? 0);
    }
    // A refusal that was turned into text on the way (a job's reason) still says its code.
    const m = /negative response to 0x[0-9a-f]{1,2}: 0x([0-9a-f]{1,2})\b/i.exec(text);
    if (m) return build(nrcClass(parseInt(m[1] as string, 16)), undefined, parseInt(m[1] as string, 16));
    // A module that kept saying "still working" and was given up on is not asked the same thing again.
    if (/response-pending/.test(t)) return build("pending", "The wait ended without an answer.");
    // Words that name a refusal needing the owner, or a dangerous one, win over the word "timeout" in the same text.
    for (const n of [0x33, 0x35, 0x36, 0x37, 0x70, 0x71, 0x72, 0x73, 0x92, 0x93, 0x22]) {
      const label = (NRC_NAMES_ALL[n] as string).toLowerCase();
      if (t.includes(label)) return build(nrcClass(n), undefined, n);
    }
    if (name === "ReplyMismatch") return build("out-of-order-reply");
    if (name === "CircuitOpen") return build("circuit-open");
    if (name === "ErrorBudgetSpent") return build("error-budget");
    if (name === "RunnerBypass") return build("runner-bypass");
    if (name === "IsoTpError") {
      if (/sequence/.test(t)) return build("isotp-sequence");
      if (/overflow/.test(t)) return build("isotp-overflow");
      if (/wait more than|timeout|never arrived/.test(t)) return build("isotp-timeout");
      return build("frame-garbled");
    }
    // A write that got no answer, then a read that showed the old value: the write did not take. For retry purposes it is an unconfirmed write.
    if (/read-back of 0x[0-9a-f]+ differs from what was written/.test(t)) return build("timeout", "The write was not confirmed: the module did not hold the new value when it was read back. What it holds now is checked before anything is sent again.");
    if (/checksum|crc|bcc/.test(t)) return build("checksum");
    if (/bus.?off|bus is off/.test(t)) return build("bus-off");
    if (/low voltage|battery voltage fell|voltage too low/.test(t)) return build("low-voltage");
    if (/tester.?present/.test(t)) return build("tester-present-lapse");
    if (/\bmodule\b.*\breset\b|\breset\b.*\b(module|ecu)\b|\becu\b.*\breset\b|restarted/.test(t)) return build("ecu-reset");
    if (/disconnect|unplug|connection closed|link went silent|not open|adapter.*(gone|lost)|econnreset|epipe|ebadf/.test(t)) return build("adapter-disconnect");
    if (/unparseable|garbled|malformed|invalid frame/.test(t)) return build("frame-garbled");
    if (/too short|truncated|cut short/.test(t)) return build("frame-short");
    if (/too long|overlong/.test(t)) return build("frame-overlong");
    if (e instanceof TimeoutError || name === "TimeoutError" || /no response|no answer|timed out|timeout|took longer/.test(t)) return build(/no data|no response/.test(t) ? "no-reply" : "timeout");
    return build("unknown");
  } catch {
    return build("unknown");
  }
}

/** Looks at a reply to a request. Returns the class of what is wrong, or undefined when it is a clean positive answer. Never throws. */
export function classifyReply(request: Bytes, reply: Bytes): Classified | undefined {
  try {
    if (reply.length === 0) return build("frame-short", "It was empty.");
    if (reply.length > MAX_REPLY_BYTES) return build("frame-overlong");
    if (reply[0] === NEGATIVE_RESPONSE) {
      if (reply.length < 3) return build("frame-short");
      if (!answers(request, reply)) return build("out-of-order-reply");
      return build(nrcClass(reply[2] ?? 0), undefined, reply[2] ?? 0);
    }
    if (!answers(request, reply)) return build(reply[0] === ((request[0] ?? 0) + 0x40) % 256 ? "stale-reply" : "out-of-order-reply");
    if (malformedPositive(reply)) return build(reply.length < 4 ? "frame-short" : "frame-garbled");
    return undefined;
  } catch {
    return build("unknown");
  }
}

/**
 * A positive answer that cannot be a real one: a write acknowledgement is exactly three bytes (service, identifier), and a
 * block read carries at least one byte of data. Such an answer is damaged. It is never taken as an answer to anything.
 */
export function malformedPositive(resp: Bytes): boolean {
  if (resp[0] === 0x6e) return resp.length !== 3;
  if (resp[0] === 0x62) return resp.length < 4;
  return false;
}

/** One entry point. Whatever it is given, it answers with a class from the closed list. */
export function classify(o: FailureOutcome): Classified {
  try {
    switch (o.t) {
      case "nrc": return build(nrcClass(o.nrc), undefined, o.nrc);
      case "class": return build((FAILURE_CLASSES as readonly string[]).includes(o.cls) ? o.cls : "unknown", o.detail);
      case "error": return classifyError(o.error);
      case "reply": return classifyReply(o.req, o.reply) ?? build("unknown", "It was fine, so there is nothing to classify.");
    }
  } catch {
    return build("unknown");
  }
  return build("unknown");
}

/* ------------------------------------------------------------------ backoff */

/** A small seeded random source for jitter. The same seed gives the same waits. */
export function jitterSource(seed: number): () => number {
  let s = seed >>> 0 || 0x9e3779b9;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The wait before ask number `attempt` (1 is the first ask again). Doubles, is capped, and is jittered between half and full. Never over the cap. */
export function backoffMs(rule: Pick<FailureRule, "baseMs" | "capMs">, attempt: number, rand: () => number = Math.random): number {
  if (!(rule.baseMs > 0) || !(rule.capMs > 0)) return 0;
  // A number that is not a number (NaN) must never give a wait that is not a number: the first ask counts, and a bad random is the longest wait.
  const step = Number.isFinite(attempt) ? Math.max(0, Math.min(30, attempt - 1)) : attempt === Infinity ? 30 : 0;
  const exp = Math.min(rule.capMs, rule.baseMs * 2 ** step);
  const r0 = rand();
  const r = Number.isFinite(r0) ? Math.min(1, Math.max(0, r0)) : 1;
  return Math.max(0, Math.min(rule.capMs, Math.round(exp / 2 + (exp / 2) * r)));
}

/* ------------------------------------------------------------------ the retry decision */

export type OpKind = "read" | "write" | "clear" | "session";

export interface RetryInput {
  cls: FailureClass;
  op: OpKind;
  /** Asks of this request so far, the first included. */
  attempt: number;
  /** Milliseconds spent on this request so far, all asks together. */
  elapsedMs: number;
  /** The most one request may take in total, all asks together. */
  budgetMs: number;
  /** The circuit breaker has opened. */
  breakerOpen?: boolean;
  /** The job's error budget is spent. */
  budgetSpent?: boolean;
  /** For writes: this identifier takes an absolute value, so sending the same bytes twice leaves the same module state. */
  idempotent?: boolean;
  /** For writes: a read of the module after the failure showed it still holds exactly what it held before the write. */
  readBackUnchanged?: boolean;
  /** The car's own checks (battery, link mode, lock) pass right now. */
  vehicleOk?: boolean;
  /** The put-back limits of the job have room for the extra frames. */
  putBackCapsOk?: boolean;
  /** For wrong-session and tester-present: the session to go back to is the one this job is already allowed to use. */
  sessionAllowed?: boolean;
  /** Jitter source. */
  rand?: () => number;
}

export type RetryAction = "ask-again" | "re-enter-session" | "stop" | "escalate" | "abort" | "read-only";

export interface RetryDecision {
  retry: boolean;
  action: RetryAction;
  waitMs: number;
  /** Plain words, for the journal and the owner. */
  why: string;
}

const no = (action: RetryAction, why: string): RetryDecision => ({ retry: false, action, waitMs: 0, why });

/**
 * Whether one failed request may be asked again, and after how long. The order of the checks is the
 * order of authority: our own stops first, then the class, then the extra guards a write needs.
 */
export function decideRetry(i: RetryInput): RetryDecision {
  const rule = RULES[(FAILURE_CLASSES as readonly string[]).includes(i.cls) ? i.cls : "unknown"];
  if (i.breakerOpen) return no("read-only", "The same failure kept happening, so nothing is asked again and writing is off.");
  if (i.budgetSpent) return no("abort", "This job has used up the errors it is allowed, so it is stopping.");
  if (rule.kind === "dangerous") return no("escalate", `${rule.plain} It is not asked again.`);
  if (rule.kind === "needs-owner") return no("stop", `${rule.plain} It is not asked again until it is fixed.`);
  if (!rule.retry) return no("stop", `${rule.plain} Asking again would give the same answer.`);
  // Written as "not below" so that a number that is not a number (NaN) stops instead of asking again.
  if (!(i.attempt < rule.maxAttempts)) return no("stop", `${rule.plain} It was asked ${i.attempt} ${i.attempt === 1 ? "time" : "times"}, which is the most allowed.`);
  if (!(i.elapsedMs < i.budgetMs)) return no("stop", `${rule.plain} The time allowed for this request is used up.`);
  const wait = Math.min(backoffMs(rule, i.attempt, i.rand ?? Math.random), Math.max(0, i.budgetMs - i.elapsedMs));
  const session = i.cls === "wrong-session" || i.cls === "tester-present-lapse";
  if (session && i.sessionAllowed !== true) return no("stop", `${rule.plain} The session it needs is not one this job is allowed to use, so it stopped.`);
  if (i.op !== "read") {
    // Writes, clears and session changes: every guard must say yes. Missing means no.
    if (i.cls === "pending") return no("stop", "A module that is still working is waited for, never sent the request again.");
    if (i.idempotent !== true) return no("stop", `${rule.plain} The write is not one that can be repeated without changing the result, so it was not asked again.`);
    if (i.readBackUnchanged !== true) return no("stop", `${rule.plain} The module was not shown to be unchanged, so the write was not asked again.`);
    if (i.vehicleOk !== true) return no("stop", `${rule.plain} The battery, the link or the lock was not in order, so the write was not asked again.`);
    if (i.putBackCapsOk !== true) return no("stop", `${rule.plain} The put-back limits had no room for another try, so the write was not asked again.`);
    if (i.op === "clear") return no("stop", `${rule.plain} A clear is never asked again by a rule.`);
  }
  return { retry: true, action: session ? "re-enter-session" : "ask-again", waitMs: wait, why: `${rule.plain} Asking again (${i.attempt + 1} of at most ${rule.maxAttempts}) after ${wait} ms.` };
}

/* ------------------------------------------------------------------ 0x78 patience */

/** The most "response pending" answers one request accepts. Matches `MAX_PENDING_FRAMES` in the link. */
export const PENDING_MAX_FRAMES = 100;
/** The most time one request may spend waiting on "response pending", ms. A guess. */
export const PENDING_MAX_MS = 30_000;

export interface PatienceState {
  frames: number;
  waitedMs: number;
}

/** Whether to keep waiting after another "response pending". The request is never sent a second time. */
export function pendingPatience(s: PatienceState): { wait: boolean; why: string } {
  if (!(s.frames <= PENDING_MAX_FRAMES)) return { wait: false, why: `The module said it was still working ${s.frames} times in a row. That is more than allowed, so the wait ended.` };
  if (!(s.waitedMs < PENDING_MAX_MS)) return { wait: false, why: `The module kept us waiting ${Math.round(s.waitedMs / 1000)} seconds. That is more than allowed, so the wait ended.` };
  return { wait: true, why: "The module is still working. Waiting. The request is not sent again." };
}

/* ------------------------------------------------------------------ circuit breaker and error budget */

export class CircuitOpen extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CircuitOpen";
  }
}

export class ErrorBudgetSpent extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErrorBudgetSpent";
  }
}

/**
 * Opens after `limit` failures of the same kind in a row on the same target and service, or after
 * `totalLimit` failures of any kind in a row. A success of that target and service resets its run. Once
 * open it stays open for the rest of the operation.
 */
export class CircuitBreaker {
  readonly limit: number;
  readonly totalLimit: number;
  private readonly runs = new Map<string, number>();
  private anyRun = 0;
  private openWhy: string | undefined;

  constructor(o: { limit?: number; totalLimit?: number } = {}) {
    // A limit that is not a number would never be reached: it falls back to the default.
    const num = (v: number | undefined, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
    this.limit = Math.max(2, num(o.limit, 4));
    this.totalLimit = Math.max(2, num(o.totalLimit, 12));
  }
  get open(): boolean {
    return this.openWhy !== undefined;
  }
  get why(): string | undefined {
    return this.openWhy;
  }
  /** Notes one outcome. Returns true when this outcome opened the breaker. */
  note(key: string, ok: boolean, cls?: FailureClass): boolean {
    if (ok) {
      for (const k of [...this.runs.keys()]) if (k.startsWith(`${key}|`)) this.runs.delete(k);
      this.anyRun = 0;
      return false;
    }
    const k = `${key}|${cls ?? "unknown"}`;
    // A different failure on the same key restarts that key's run.
    for (const other of [...this.runs.keys()]) if (other.startsWith(`${key}|`) && other !== k) this.runs.delete(other);
    const n = (this.runs.get(k) ?? 0) + 1;
    this.runs.set(k, n);
    this.anyRun++;
    if (this.openWhy === undefined && (n >= this.limit || this.anyRun >= this.totalLimit)) {
      this.openWhy = n >= this.limit ? `${RULES[cls ?? "unknown"].plain} It happened ${n} times in a row.` : `${this.anyRun} failures in a row.`;
      return true;
    }
    return false;
  }
}

/** The errors one job may have before it stops. Each classified failure spends one. A dangerous one spends more. */
export class ErrorBudget {
  readonly max: number;
  private used = 0;
  constructor(max = 30) {
    this.max = Math.max(1, Number.isFinite(max) ? max : 30);
  }
  spend(kind: FailureKind): number {
    this.used += kind === "dangerous" ? 5 : 1;
    return this.used;
  }
  get spent(): boolean {
    return this.used >= this.max;
  }
  get count(): number {
    return this.used;
  }
}

/* ------------------------------------------------------------------ guarded write retry */

export type ReadBack = "unchanged" | "applied" | "other" | "unreadable";

export interface GuardedWritePorts {
  /** Sends the write once and reports how it ended: undefined when the module took it, an outcome when it did not. */
  attempt(n: number): Promise<FailureOutcome | undefined>;
  /** Reads the module and says what it holds against what it held before and what the write meant. */
  readBack(): Promise<ReadBack>;
  /** The battery, the link mode and the lock still pass. */
  vehicleOk(): boolean | Promise<boolean>;
  /** The put-back limits have room for another try. */
  putBackCapsOk(): boolean;
  sleep(ms: number): Promise<void>;
  /** Journal line for each ask and each decision. */
  note(line: string): void;
  now(): number;
  /** Breaker or budget state, read before each ask. */
  stopped?: () => RetryAction | undefined;
}

export interface GuardedWriteResult {
  /** applied: the module holds the intended value (the caller still verifies it). not-applied: the module is unchanged. unknown: do not guess. escalate: stop and hand over. */
  state: "applied" | "not-applied" | "unknown" | "escalate";
  attempts: number;
  last?: Classified;
  lines: string[];
}

/**
 * Sends one write, and asks again only under every guard of `decideRetry`: the class allows it, the write
 * is idempotent, a read shows the module unchanged, the car's checks pass, the limits have room and the
 * time is not spent. A read that shows the write already landed ends it without sending again.
 */
export async function guardedWrite(p: GuardedWritePorts, o: { idempotent: boolean; budgetMs?: number; rand?: () => number; /** Most sends of the write, the first included. Default 2: one try and one more. */ maxAttempts?: number }): Promise<GuardedWriteResult> {
  const lines: string[] = [];
  const say = (l: string) => {
    lines.push(l);
    p.note(l);
  };
  const t0 = p.now();
  const budgetMs = o.budgetMs ?? 10_000;
  let last: Classified | undefined;
  for (let n = 1; ; n++) {
    const stop = p.stopped?.();
    if (stop) {
      say(`Attempt ${n} not made: ${stop === "read-only" ? "writing was switched off after repeated failures" : "the job's error limit was reached"}.`);
      return { state: "escalate", attempts: n - 1, ...(last ? { last } : {}), lines };
    }
    let out: FailureOutcome | undefined;
    try {
      out = await p.attempt(n);
    } catch (e) {
      out = { t: "error", error: e };
    }
    if (out === undefined) {
      if (n > 1) say(`Attempt ${n} was taken by the module.`);
      return { state: "applied", attempts: n, ...(last ? { last } : {}), lines };
    }
    last = classify(out);
    say(`Attempt ${n} failed: ${last.plain}`);
    const back = await p.readBack().catch((): ReadBack => "unreadable");
    if (back === "applied") {
      say("A read of the module shows the write did land, so it was not sent again.");
      return { state: "applied", attempts: n, last, lines };
    }
    if (back === "other" || back === "unreadable") {
      say(back === "other" ? "The module holds neither the old nor the new value. Nothing more was sent." : "The module could not be read to check, so nothing more was sent.");
      return { state: back === "other" ? "escalate" : "unknown", attempts: n, last, lines };
    }
    if (n >= Math.max(1, Math.min(o.maxAttempts ?? 2, 4))) {
      say(`The write was sent ${n} ${n === 1 ? "time" : "times"}, which is the most allowed, so it was not sent again.`);
      return { state: last.kind === "dangerous" || last.kind === "needs-owner" ? "escalate" : "not-applied", attempts: n, last, lines };
    }
    const vehicle = await Promise.resolve(p.vehicleOk()).catch(() => false);
    const d = decideRetry({ cls: last.cls, op: "write", attempt: n, elapsedMs: p.now() - t0, budgetMs, idempotent: o.idempotent, readBackUnchanged: true, vehicleOk: vehicle, putBackCapsOk: p.putBackCapsOk(), sessionAllowed: false, ...(o.rand ? { rand: o.rand } : {}) });
    if (!d.retry) {
      say(d.why);
      return { state: last.kind === "dangerous" || last.kind === "needs-owner" ? "escalate" : "not-applied", attempts: n, last, lines };
    }
    say(`The module is unchanged. ${d.why}`);
    await p.sleep(d.waitMs);
  }
}
