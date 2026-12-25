// Rules for the frame console (Rohdaten): how frames are filtered and read, which single frame the owner may ask a module,
// and how a frame list is exported. Plain TypeScript with only sibling imports, so the window, the main process and the
// tests run the same code on plain Node. Nothing here talks to the car.
//
// The console is look only. One frame at a time, from a short list of services that only read. Anything that could change
// the car is refused here and again in main, and the hard ceiling under the link refuses it a third time. There is no
// script, no list of frames, no repeat and no timer: a frame is one line of hex and one answer.
import { isStandardDid } from "./did-rules.ts";
import type { LogEntry } from "../bridge.ts";

const hex2 = (n: number): string => (n & 0xff).toString(16).toUpperCase().padStart(2, "0");

/* ----------------------------------------------------------------- the one frame the owner may ask */

/** Longest frame the console takes, in bytes. A look is short; a long frame is a sign it is something else. */
export const MAX_FRAME = 20;
/** Most data identifiers in one 0x22 frame. */
export const MAX_DIDS = 8;
/** Least time between two composed frames, ms. Enforced in main with a clock it owns. */
export const COMPOSE_GAP_MS = 150;

export type Parsed = { ok: true; bytes: number[] } | { ok: false; why: string };

/**
 * One frame as the owner typed it: `22 F1 90`, `22F190` or `0x22 0xF1 0x90`. One line, one frame. A line break, a
 * semicolon, a comma or a second frame is refused: there is no script entry here, and none is planned.
 */
export function parseFrameText(text: string): Parsed {
  if (/[\r\n;,|]/.test(text)) return { ok: false, why: "one frame on one line. There is no script, list or repeat here." };
  const t = text.trim().replace(/0x/gi, "");
  if (!t) return { ok: false, why: "type a frame in hex, for example 22 F1 90" };
  if (/[^0-9A-Fa-f\s]/.test(t)) return { ok: false, why: "hex digits only" };
  const compact = t.replace(/\s+/g, "");
  if (compact.length % 2 !== 0) return { ok: false, why: "an odd number of hex digits" };
  const bytes = (compact.match(/../g) ?? []).map((h) => parseInt(h, 16));
  if (bytes.length > MAX_FRAME) return { ok: false, why: `at most ${MAX_FRAME} bytes` };
  return { ok: true, bytes };
}

export interface Verdict {
  allowed: boolean;
  /** Plain words. Empty when allowed. */
  why: string;
  /** The service as we word it, for the line under the input. */
  reads: string;
}

const NO = (why: string): Verdict => ({ allowed: false, why, reads: "" });
const YES = (reads: string): Verdict => ({ allowed: true, why: "", reads });

/** Services the console names when it refuses, so the reason says what was asked. Our own words. */
const REFUSED: Readonly<Record<number, string>> = Object.freeze({
  0x11: "reset",
  0x14: "clear fault memory",
  0x23: "read memory by address",
  0x27: "unlock",
  0x28: "communication control",
  0x29: "authentication",
  0x2a: "periodic data",
  0x2c: "define data identifier",
  0x2e: "write data",
  0x2f: "output control",
  0x31: "routine",
  0x34: "request download",
  0x35: "request upload",
  0x36: "transfer data",
  0x37: "transfer exit",
  0x38: "file transfer",
  0x3d: "write memory by address",
  0x83: "timing change",
  0x84: "secured data",
  0x85: "fault recording control",
  0x86: "event response",
  0x87: "link control",
});

/**
 * May this one frame be asked of a module? A list of what is allowed, so a service nobody thought of is refused.
 *
 * Allowed: fault memory read (0x19), data read of up to eight identifiers (0x22), tester present (0x3E 00 or 80), the
 * default session (0x10 01), and the OBD reads 01 02 03 07 09 0A. Refused, whatever else is true: the extended session
 * (0x10 03) and every other session, every service that changes anything, unlock, and memory read (the hard ceiling does
 * not list it, so it would be refused underneath anyway, and this says so first).
 *
 * On a protected module of a real car only 0x19, 0x22 of the public identification list and 0x3E go through. The default
 * session request and the OBD reads are not asked there. That is our guess at a careful line, not a measured one.
 */
export function composeCheck(o: { bytes: readonly number[]; protectedModule: boolean; realCar: boolean }): Verdict {
  const b = o.bytes;
  const sid = b[0];
  if (sid === undefined) return NO("an empty frame");
  const strict = o.protectedModule && o.realCar;
  if (sid === 0x10) {
    if (b.length !== 2) return NO("a session request has exactly two bytes");
    const sub = b[1] as number;
    if (sub === 0x03) return NO("the extended session is never opened from the console: it changes how the module behaves, and it can end a job's session");
    if (sub === 0x02) return NO("the programming session is never opened by this app");
    if (sub !== 0x01) return NO(`session type 0x${hex2(sub)} is not allowed here`);
    if (strict) return NO("protected module on a real car: only fault, identification and keep-alive reads are asked here");
    return YES("default session");
  }
  if (sid === 0x3e) {
    if (b.length !== 2 || (b[1] !== 0x00 && b[1] !== 0x80)) return NO("tester present is 3E 00 or 3E 80");
    return YES("tester present");
  }
  if (sid === 0x19) {
    if (b.length < 2 || b.length > 8) return NO("a fault memory read is 2 to 8 bytes");
    // A protected module on a real car, the airbag module among them, is asked only the report sub-functions the standard names. A
    // sub-function a maker made up is not asked there: we cannot say what it does.
    if (strict && !REPORT_SUBS.has(b[1] as number)) return NO("protected module on a real car: only the standard fault report sub-functions are asked here");
    return YES("fault memory read");
  }
  if (sid === 0x22) {
    if (b.length < 3 || (b.length - 1) % 2 !== 0) return NO("a data read is the service and then identifiers of two bytes each");
    const n = (b.length - 1) / 2;
    if (n > MAX_DIDS) return NO(`at most ${MAX_DIDS} identifiers in one frame`);
    if (strict) {
      for (let i = 1; i < b.length; i += 2) {
        const did = ((b[i] as number) << 8) | (b[i + 1] as number);
        if (!isStandardDid(did)) return NO("protected module on a real car: only the public identification list is read here");
      }
    }
    return YES(n === 1 ? "data read" : `data read of ${n} identifiers`);
  }
  if (sid === 0x01 || sid === 0x02 || sid === 0x03 || sid === 0x07 || sid === 0x09 || sid === 0x0a) {
    if (strict) return NO("protected module on a real car: only fault, identification and keep-alive reads are asked here");
    const want = sid === 0x03 || sid === 0x07 || sid === 0x0a ? 1 : sid === 0x02 ? 3 : 2;
    if (b.length !== want) return NO(`this OBD read is ${want} byte${want === 1 ? "" : "s"}`);
    return YES("OBD read");
  }
  const named = REFUSED[sid];
  if (named) return NO(`${named} is not asked from the console: it can change the car or it is not on the list of reads`);
  return NO(`service 0x${hex2(sid)} is not on the console's list of reads`);
}

/** The report sub-functions of ISO 14229 service 0x19. Every one only reads. */
const REPORT_SUBS: ReadonlySet<number> = new Set([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x14, 0x15, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x42, 0x55, 0x56]);

/** What one composed frame got back. The frames themselves are in the log, redacted like every other. */
export interface LookFrameReply {
  at: number;
  target: number;
  request: string;
  response: string;
  kind: "ok" | "nrc" | "timeout";
  nrc?: number;
  name?: string;
  ms: number;
  /** The log's own reading of the answer. */
  reading: string;
  /** What the request was, in our words. */
  reads: string;
}

/** Hex as the log shows it. */
export const hexOfBytes = (b: readonly number[]): string => b.map(hex2).join(" ");

/* ----------------------------------------------------------------- why the console is off */

export interface OffFacts {
  connected: boolean;
  /** A job is under way in this window. */
  jobPhase: string | null;
  busy: boolean;
  lock: "free" | "mine" | "other" | "waiting";
  lockMessage: string;
}

/**
 * Why the console cannot ask anything right now, or an empty string. The same refusal is made in main, so this only
 * saves a round trip and says it in words. While any job holds the car, even a default session request is off: it
 * would end the extended session the job is in.
 */
export function consoleOff(f: OffFacts): string {
  if (!f.connected) return "not connected to a car. F2 for the link.";
  if (f.jobPhase) return `a job is running (${f.jobPhase}). The console waits for it to finish: even a default session request would end the job's session.`;
  if (f.lock === "other" || f.lock === "waiting") return f.lockMessage || "another Pro window holds this car. The console waits.";
  if (f.busy) return "the car is busy with a scan or a read. The console waits for it.";
  return "";
}

/* ----------------------------------------------------------------- filter */

export type Dir = LogEntry["dir"];
export const DIRS: readonly Dir[] = ["tx", "rx", "err", "evt"];

export interface Filter {
  text: string;
  dirs: readonly Dir[];
  /** Two hex digits, or empty for every module. */
  target: string;
  /** Only negative answers and errors. */
  negOnly: boolean;
  /** Only requests the link marked as changing the car. */
  changesOnly: boolean;
  /** Only replies slower than this many ms, or 0. */
  slowMs: number;
}

export const NO_FILTER: Filter = Object.freeze({ text: "", dirs: DIRS, target: "", negOnly: false, changesOnly: false, slowMs: 0 });

export const isNegative = (e: Pick<LogEntry, "dir" | "hex" | "decode">): boolean => (e.dir === "rx" && /^7F\b/i.test(e.hex)) || e.dir === "err" || (e.dir === "rx" && e.decode.startsWith("no "));

export const filterActive = (f: Filter): boolean => f.text.trim() !== "" || f.dirs.length !== DIRS.length || f.target !== "" || f.negOnly || f.changesOnly || f.slowMs > 0;

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, "");

/** What the filter keeps. The text matches the hex, the reading, the module address or the direction. */
export function filterFrames(entries: readonly LogEntry[], f: Filter): { shown: LogEntry[]; hidden: number } {
  const q = norm(f.text);
  const t = f.target.trim().toUpperCase().replace(/^0X/, "");
  const shown = entries.filter((e) => {
    if (!f.dirs.includes(e.dir)) return false;
    if (t && (e.target === null || hex2(e.target) !== t.padStart(2, "0"))) return false;
    if (f.negOnly && !isNegative(e)) return false;
    if (f.changesOnly && !e.changes) return false;
    if (f.slowMs > 0 && !(e.ms !== null && e.ms >= f.slowMs)) return false;
    if (q && ![e.hex, e.decode, e.dir, e.target === null ? "" : hex2(e.target)].some((x) => norm(x).includes(q))) return false;
    return true;
  });
  return { shown, hidden: entries.length - shown.length };
}

/** The request or the reply that goes with this frame: the next answer at the same address for a request, the request before for an answer. */
export function pairOf(entries: readonly LogEntry[], seq: number): LogEntry | undefined {
  const i = entries.findIndex((e) => e.seq === seq);
  const e = entries[i];
  if (!e || e.target === null) return undefined;
  if (e.dir === "tx") {
    for (let k = i + 1; k < entries.length; k++) {
      const n = entries[k] as LogEntry;
      if (n.target !== e.target) continue;
      return n.dir === "rx" || n.dir === "err" ? n : undefined;
    }
    return undefined;
  }
  if (e.dir === "rx" || e.dir === "err") {
    for (let k = i - 1; k >= 0; k--) {
      const p = entries[k] as LogEntry;
      if (p.target !== e.target) continue;
      return p.dir === "tx" ? p : undefined;
    }
  }
  return undefined;
}

/* ----------------------------------------------------------------- reading one frame */

const SERVICE: Readonly<Record<number, string>> = Object.freeze({
  0x01: "OBD live data", 0x02: "OBD freeze frame", 0x03: "OBD stored codes", 0x04: "OBD clear codes", 0x07: "OBD pending codes", 0x09: "OBD vehicle info", 0x0a: "OBD permanent codes",
  0x10: "session", 0x11: "reset", 0x14: "clear fault memory", 0x19: "read fault memory", 0x22: "read data", 0x23: "read memory", 0x27: "unlock", 0x28: "communication control",
  0x29: "authentication", 0x2e: "write data", 0x2f: "output control", 0x31: "routine", 0x34: "request download", 0x36: "transfer data", 0x37: "transfer exit", 0x3e: "tester present", 0x85: "fault recording control",
});

/** The bytes of a log line. Redacted bullets and the cut marker end the list. */
export function bytesOfLog(hex: string): number[] {
  const out: number[] = [];
  for (const tok of hex.trim().split(/\s+/)) {
    if (!/^[0-9A-Fa-f]{2}$/.test(tok)) break;
    out.push(parseInt(tok, 16));
  }
  return out;
}

export interface Piece {
  /** Offset of the first byte, or -1 for a note. */
  at: number;
  bytes: string;
  what: string;
}

/**
 * A frame taken apart: the service, its sub-function or identifiers, and the rest. Only what the bytes say, in our
 * words. A reply is read from its first byte (the service plus 0x40, or 7F and the refusal).
 */
export function pieces(e: Pick<LogEntry, "dir" | "hex" | "hidden">): Piece[] {
  const b = bytesOfLog(e.hex);
  if (b.length === 0) return [];
  const out: Piece[] = [];
  const sid = b[0] as number;
  const rest = (from: number, what: string) => {
    if (b.length > from) out.push({ at: from, bytes: hexOfBytes(b.slice(from)), what });
  };
  if (e.dir === "rx" && sid === 0x7f) {
    out.push({ at: 0, bytes: "7F", what: "negative answer" });
    if (b.length > 1) out.push({ at: 1, bytes: hex2(b[1] as number), what: `to service 0x${hex2(b[1] as number)}${SERVICE[b[1] as number] ? `, ${SERVICE[b[1] as number]}` : ""}` });
    if (b.length > 2) out.push({ at: 2, bytes: hex2(b[2] as number), what: "refusal code" });
    rest(3, "more");
    return out;
  }
  const asked = e.dir === "rx" ? sid - 0x40 : sid;
  const name = SERVICE[asked] ?? `service 0x${hex2(asked & 0xff)}`;
  out.push({ at: 0, bytes: hex2(sid), what: e.dir === "rx" ? `positive answer to ${name}` : name });
  if (asked === 0x22 && b.length >= 3) {
    if (e.dir === "rx") {
      // An answer is one identifier and then its data.
      out.push({ at: 1, bytes: `${hex2(b[1] as number)} ${hex2(b[2] as number)}`, what: "data identifier" });
      rest(3, "data");
    } else {
      for (let i = 1; i + 1 < b.length; i += 2) out.push({ at: i, bytes: `${hex2(b[i] as number)} ${hex2(b[i + 1] as number)}`, what: "data identifier" });
    }
    return out;
  }
  if ((asked === 0x10 || asked === 0x3e || asked === 0x19 || asked === 0x27 || asked === 0x29) && b.length >= 2) {
    out.push({ at: 1, bytes: hex2(b[1] as number), what: "sub-function" });
    rest(2, e.hidden ? "hidden by redaction" : "data");
    return out;
  }
  rest(1, e.hidden ? "hidden by redaction" : "data");
  return out;
}

/* ----------------------------------------------------------------- export */

const SECRET = new Set([0x27, 0x29, 0x67, 0x69]);

/**
 * The hex of one line as it may leave the window. The log already hides unlock and authentication data before it stores
 * a frame; this does it again, so a line from any other source (a hand-edited list, a later change to the log) still
 * cannot carry it out. The service byte and the sub-function stay.
 */
export function redactHex(hex: string): string {
  const tok = hex.trim().split(/\s+/);
  const first = /^[0-9A-Fa-f]{2}$/.test(tok[0] ?? "") ? parseInt(tok[0] as string, 16) : -1;
  if (!SECRET.has(first)) return hex;
  const keep = tok.slice(0, 2);
  const hidden = tok.slice(2).filter((x) => x !== "").length;
  if (hidden === 0) return keep.join(" ");
  return `${keep.join(" ")} ${"•".repeat(Math.min(hidden, 4))}`;
}

export interface ExportMeta {
  count: number;
  cap: number;
  dropped: number;
  head: string;
  chainOk: boolean;
}

/**
 * The frames of the console as text, tab separated, with a header that names the chain head. It takes the frames it is
 * given and nothing else: no rule of the owner's (a hide rule, a read-skip rule) is applied to an export, so the file is
 * what the log held. The owner's own filter is the only thing that narrows it, and the header says so.
 */
export function exportText(entries: readonly LogEntry[], meta: ExportMeta | undefined, filter: Filter): string {
  const lines = [
    "# OpenDiag Pro frame export",
    `# frames ${entries.length}${meta ? ` of ${meta.count} kept (cap ${meta.cap}, dropped ${meta.dropped})` : ""}`,
    `# chain ${meta ? (meta.chainOk ? "ok" : "BROKEN") : "unknown"}  head ${meta?.head ?? "-"}`,
    `# filter ${filterActive(filter) ? JSON.stringify({ text: filter.text, dirs: filter.dirs, target: filter.target, neg: filter.negOnly, changes: filter.changesOnly, slow: filter.slowMs }) : "none"}`,
    "# redaction unlock and authentication data is replaced by bullets",
    "# seq\ttime\tdir\ttarget\thex\treading\tms\tchanges\thash",
  ];
  for (const e of entries) {
    lines.push([e.seq, new Date(e.t).toISOString(), e.dir, e.target === null ? "-" : hex2(e.target), redactHex(e.hex), e.decode.replace(/[\t\r\n]+/g, " "), e.ms === null ? "-" : e.ms, e.changes ? "W" : "-", e.hash].join("\t"));
  }
  return lines.join("\n");
}
