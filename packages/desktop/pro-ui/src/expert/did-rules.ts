// Rules for the data browser (the 0x22 read, nothing else): which data identifiers we can name, how a reply is turned into a
// reading, what stays unknown, when a read or a probe is allowed, and when a probe must stop. Plain TypeScript with only type
// imports, so the window, the main process and the tests run the same code on plain Node. Nothing here talks to the car.
//
// Wording is ours. The identifier numbers and the idea of each one come from the public data identifier list of the UDS
// standard (ISO 14229-1, identification block F180 to F19F); whether a given BMW module keeps to it is unverified until
// a capture on the car says so. Nothing is read from a maker's data files.
import type { Lang } from "./model.ts";

export type Tone = "ok" | "warn" | "alert" | "neutral";

const hex2 = (n: number): string => (n & 0xff).toString(16).toUpperCase().padStart(2, "0");
export const didHex = (n: number): string => (n & 0xffff).toString(16).toUpperCase().padStart(4, "0");

/** `F190`, `0xF190`, `f190` or `F1 90`. Four hex digits and nothing else, or undefined. */
export function parseDid(text: string): number | undefined {
  const t = text.trim().replace(/^0x/i, "").replace(/\s+/g, "");
  return /^[0-9A-Fa-f]{4}$/.test(t) ? parseInt(t, 16) : undefined;
}

/* ----------------------------------------------------------------- the identifiers we can name */

export type Kind = "ascii" | "vin" | "session" | "bytes";

export interface StdDid {
  did: number;
  en: string;
  de: string;
  kind: Kind;
}

const S = (did: number, de: string, en: string, kind: Kind): StdDid => ({ did, de, en, kind });

/**
 * The identification identifiers of the public UDS list. `ascii` and `vin` are decoded only when the bytes fit the
 * shape. `bytes` identifiers are named but not decoded: the layout of a date or a boot record is the maker's own.
 * The order is the order a full read asks in.
 */
export const STANDARD_DIDS: readonly StdDid[] = Object.freeze([
  S(0xf190, "Fahrgestellnummer", "VIN", "vin"),
  S(0xf187, "Ersatzteilnummer", "spare part number", "ascii"),
  S(0xf18c, "Seriennummer", "serial number", "ascii"),
  S(0xf191, "Hardwarenummer", "hardware number", "ascii"),
  S(0xf192, "Lieferant Hardwarenummer", "supplier hardware number", "ascii"),
  S(0xf193, "Lieferant Hardwareversion", "supplier hardware version", "ascii"),
  S(0xf194, "Lieferant Softwarenummer", "supplier software number", "ascii"),
  S(0xf195, "Lieferant Softwareversion", "supplier software version", "ascii"),
  S(0xf197, "Systemname", "system name", "ascii"),
  S(0xf186, "Aktive Sitzung", "active session", "session"),
  S(0xf18a, "Lieferant", "system supplier", "ascii"),
  S(0xf188, "Softwarenummer Steuergerät", "module software number", "ascii"),
  S(0xf189, "Softwareversion Steuergerät", "module software version", "ascii"),
  S(0xf18b, "Herstelldatum", "manufacturing date", "bytes"),
  S(0xf199, "Programmierdatum", "programming date", "bytes"),
  S(0xf19d, "Einbaudatum", "installation date", "bytes"),
  S(0xf180, "Bootsoftware-Kennung", "boot software id", "bytes"),
  S(0xf181, "Anwendungssoftware-Kennung", "application software id", "bytes"),
] satisfies StdDid[]);

const STD = new Map(STANDARD_DIDS.map((d) => [d.did, d]));
export const isStandardDid = (did: number): boolean => STD.has(did);

/** What a pack knows about one data identifier on one module. Comes with the reply, from our own pack. */
export interface PackDid {
  label: string;
  length: number;
  pack: string;
  confidence: string;
  simulatorOnly: boolean;
}

/* ----------------------------------------------------------------- what came back */

export type DidRead =
  | { did: number; ok: true; hex: string; ms: number; pack?: PackDid }
  | { did: number; ok: false; kind: "nrc"; nrc: number; name: string; ms: number }
  | { did: number; ok: false; kind: "timeout"; ms: number }
  | { did: number; ok: false; kind: "skipped"; why: string };

export interface ValueReadReply {
  /** When the read finished, ms since 1970. */
  at: number;
  target: number;
  reads: DidRead[];
  /** Why the run ended early, or `done`. */
  stopped: StopReason | "done";
  stopWhy: string;
}

export interface ProbeReply extends ValueReadReply {
  from: number;
  to: number;
  /** Identifiers asked before the run ended. */
  asked: number;
  ms: number;
}

/* ----------------------------------------------------------------- the decoder pipeline */

export type Stage = "pack" | "standard" | "none";
export type DecodeStatus = "ok" | "mismatch" | "unknown";

export interface Decoded {
  stage: Stage;
  status: DecodeStatus;
  /** The name we may give it: ours for a standard or pack identifier, empty for an unknown one. */
  en: string;
  de: string;
  /** The reading. Empty unless `status` is ok. */
  value: string;
  /** How sure we are of the name and the reading. */
  confidence: "standard" | "pack" | "none";
  /** Why a reading was refused, or what is not decoded. */
  note: string;
}

export function bytesOf(hex: string): number[] {
  const m = hex.replace(/\s+/g, "").match(/../g) ?? [];
  return m.map((h) => parseInt(h, 16));
}

/** Text of an ascii value: trailing padding (00, FF, space) removed, and every byte left must be printable. Else undefined. */
export function asciiText(b: readonly number[]): string | undefined {
  let n = b.length;
  while (n > 0 && (b[n - 1] === 0x00 || b[n - 1] === 0xff || b[n - 1] === 0x20)) n--;
  if (n === 0) return undefined;
  const body = b.slice(0, n);
  if (!body.every((x) => x >= 0x20 && x <= 0x7e)) return undefined;
  return String.fromCharCode(...body);
}

const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const SESSIONS: Record<number, { en: string; de: string }> = { 1: { en: "default", de: "Standard" }, 2: { en: "programming", de: "Programmierung" }, 3: { en: "extended", de: "erweitert" } };

const none: Decoded = { stage: "none", status: "unknown", en: "", de: "", value: "", confidence: "none", note: "no name for this identifier. Bytes only." };

/**
 * One reply to a reading, by three stages in order: a pack that knows this identifier on this module, then the public
 * identification list, then nothing. A stage that knows the name but whose shape check fails gives `mismatch` and no
 * reading: the bytes are never pushed into a reading they do not fit, and the next stage is not asked to guess. An
 * identifier no stage knows stays `unknown`, with its bytes.
 */
export function decodeDid(did: number, hex: string, pack?: PackDid): Decoded {
  const b = bytesOf(hex);
  if (pack) {
    const fits = b.length === pack.length;
    return {
      stage: "pack",
      status: fits ? "ok" : "mismatch",
      en: pack.label,
      de: "",
      value: fits ? `block of ${b.length} bytes` : "",
      confidence: "pack",
      note: fits
        ? `${pack.pack}${pack.simulatorOnly ? " (simulator layout)" : ""}, confidence ${pack.confidence}. Read it on the coding screen, not here.`
        : `pack says ${pack.length} bytes, the module sent ${b.length}. Not decoded: it may be another variant.`,
    };
  }
  const s = STD.get(did);
  if (!s) return none;
  const base = { stage: "standard" as const, en: s.en, de: s.de, confidence: "standard" as const };
  switch (s.kind) {
    case "vin": {
      const t = asciiText(b);
      return t && VIN.test(t) ? { ...base, status: "ok", value: t, note: "" } : { ...base, status: "mismatch", value: "", note: `not a 17 character VIN (${b.length} bytes). Not decoded.` };
    }
    case "ascii": {
      const t = asciiText(b);
      return t !== undefined ? { ...base, status: "ok", value: t, note: "" } : { ...base, status: "mismatch", value: "", note: "not plain text. Not decoded." };
    }
    case "session": {
      const n = b.length === 1 ? (b[0] as number) : -1;
      const name = SESSIONS[n];
      return name ? { ...base, status: "ok", value: `${name.en}  ${name.de}`, note: "" } : { ...base, status: n < 0 ? "mismatch" : "unknown", value: "", note: n < 0 ? `expected 1 byte, got ${b.length}. Not decoded.` : `session 0x${hex2(n)} has no name here.` };
    }
    case "bytes":
      return { ...base, status: "unknown", value: "", note: "named, not decoded: the layout is not public." };
  }
}

/** `—` for nothing, else the name in the chosen language. An unnamed identifier is `unknown`. */
export function nameCell(d: Decoded, lang: Lang): string {
  if (d.stage === "none") return "unknown";
  return lang === "orig" ? d.de || d.en : lang === "en" ? d.en : d.de ? `${d.de}  ${d.en}` : d.en;
}

/* ----------------------------------------------------------------- views of the bytes: display only */

export interface ViewLine {
  id: string;
  text: string;
}

/**
 * Other ways to read the same bytes, for the eye. They change nothing that is sent and decode nothing: a view is not a
 * name, and the table keeps saying `unknown` next to it. Up to four bytes get whole-number readings in both byte orders.
 */
export function views(hex: string): ViewLine[] {
  const b = bytesOf(hex);
  const out: ViewLine[] = [];
  const num = (bytes: number[], big: boolean, signed: boolean): string => {
    const o = big ? bytes : [...bytes].reverse();
    let v = 0n;
    for (const x of o) v = (v << 8n) | BigInt(x);
    if (signed && o.length > 0 && (o[0] as number) >= 0x80) v -= 1n << BigInt(8 * o.length);
    return v.toString();
  };
  for (const w of [1, 2, 4]) {
    if (b.length !== w) continue;
    out.push({ id: `u${8 * w}be`, text: `unsigned ${8 * w} bit, big endian  ${num(b, true, false)}` });
    if (w > 1) out.push({ id: `u${8 * w}le`, text: `unsigned ${8 * w} bit, little endian  ${num(b, false, false)}` });
    out.push({ id: `i${8 * w}be`, text: `signed ${8 * w} bit, big endian  ${num(b, true, true)}` });
    if (w > 1) out.push({ id: `i${8 * w}le`, text: `signed ${8 * w} bit, little endian  ${num(b, false, true)}` });
  }
  const t = asciiText(b);
  if (t !== undefined) out.push({ id: "text", text: `as text  ${t}` });
  return out;
}

export interface DumpRow {
  offset: string;
  bytes: string[];
  ascii: string;
}

/** 16 bytes a row: offset, hex, and the printable view with a dot for the rest. */
export function hexDump(hex: string): DumpRow[] {
  const b = bytesOf(hex);
  const rows: DumpRow[] = [];
  for (let i = 0; i < b.length; i += 16) {
    const part = b.slice(i, i + 16);
    rows.push({ offset: i.toString(16).toUpperCase().padStart(4, "0"), bytes: part.map(hex2), ascii: part.map((x) => (x >= 0x20 && x <= 0x7e ? String.fromCharCode(x) : ".")).join("") });
  }
  return rows;
}

export interface BitView {
  bit: number;
  set: boolean;
  /** No pack names single bits of a data identifier yet. Every bit says so. */
  name: string;
}

/** Eight cells of one byte, bit 7 first. Named only where a pack names it, and none does. */
export function bitView(byte: number): BitView[] {
  const out: BitView[] = [];
  for (let bit = 7; bit >= 0; bit--) out.push({ bit, set: (byte & (1 << bit)) !== 0, name: `bit ${bit} unknown` });
  return out;
}

/* ----------------------------------------------------------------- when a read or a probe is allowed */

export const READ_MAX = 32;

export interface Allowed {
  allowed: boolean;
  why: string;
}

/**
 * A single read of one identifier. The public identification list is allowed everywhere: the scan already reads it.
 * Anything else is a read of something we cannot name. On a real car, on a module on the protected list, that is
 * refused until a bench result says such reads are free of side effects (unverified that they are, on every module).
 */
export function readAllowed(o: { did: number; protectedModule: boolean; realCar: boolean }): Allowed {
  if (isStandardDid(o.did)) return { allowed: true, why: "" };
  if (o.realCar && o.protectedModule) return { allowed: false, why: "this module is on the protected list and this is a real car. Only the public identification list is read here." };
  return { allowed: true, why: "" };
}

export const PROBE = Object.freeze({
  /** Most identifiers in one run. */
  maxDids: 256,
  /** Least time between two requests, ms. Enforced in main with a clock it owns. */
  minGapMs: 40,
  /** A run longer than this stops. */
  maxRunMs: 60_000,
  /** This many `response pending` frames in one run is a storm. */
  pendingStop: 3,
  /** This many silent requests in a row ends the run. */
  silentStop: 3,
  /** Replies counted as the module's normal speed. */
  baselineN: 5,
  /** The latest replies are compared with that speed. */
  riseWindow: 3,
  /** Slower than this many times the normal speed, and above the floor, is rising. */
  riseFactor: 4,
  riseFloorMs: 150,
});

/** Whether a probe may start at all. Refusals here are final: the window shows the reason and sends nothing. */
export function probeAllowed(o: { from: number; to: number; protectedModule: boolean; realCar: boolean; busy: boolean }): Allowed {
  if (o.from > o.to) return { allowed: false, why: "the range runs backwards." };
  if (o.to - o.from + 1 > PROBE.maxDids) return { allowed: false, why: `at most ${PROBE.maxDids} identifiers in one run.` };
  if (o.busy) return { allowed: false, why: "a job, a scan or another read holds the car. Probes wait for it." };
  if (o.realCar && o.protectedModule) return { allowed: false, why: "protected module on a real car. Probing is off here until a bench result says it has no side effects." };
  return { allowed: true, why: "" };
}

export type StopReason = "busy" | "pending-storm" | "slower" | "silent" | "refused" | "limit" | "time" | "stopped" | "job";

export const STOP_WORDS: Record<StopReason, string> = {
  busy: "the module said busy (0x21)",
  "pending-storm": "the module kept saying wait (0x78)",
  slower: "replies got much slower",
  silent: "no answer three times in a row",
  refused: "the module refused in a way that is not about one identifier",
  limit: "the run reached its limit",
  time: "the run reached its time limit",
  stopped: "stopped by you",
  job: "a job needs the car",
};

/** One outcome of one request, as the probe loop sees it. */
export type Outcome = { kind: "ok"; ms: number } | { kind: "nrc"; nrc: number; ms: number } | { kind: "timeout"; ms: number };

/** NRC 0x31 is how a module says it has no such identifier: normal for most of a sweep. NRC 0x33 says it has one and wants an unlock we never do. */
const CONTINUE_NRC = new Set([0x31, 0x33]);

export interface Judge {
  /** Feeds one outcome and the running count of pending frames. Returns why to stop, or undefined to go on. */
  next(o: Outcome, pendingTotal: number): StopReason | undefined;
}

const median = (xs: readonly number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
}

/**
 * The stop conditions, one outcome at a time. The first one that fits ends the run:
 *  - the first busy answer (0x21);
 *  - any refusal other than "no such identifier" and "needs an unlock";
 *  - three silent requests in a row;
 *  - three or more `response pending` frames in the run;
 *  - the latest three replies all much slower than the first five (4 times, and over 150 ms).
 * It is conservative on purpose: a probe that stops early costs a retry by hand, a probe that goes on can disturb a module.
 */
export function createJudge(): Judge {
  const replyMs: number[] = [];
  let silent = 0;
  return {
    next(o, pendingTotal) {
      if (o.kind === "timeout") {
        silent++;
        if (silent >= PROBE.silentStop) return "silent";
      } else {
        silent = 0;
        replyMs.push(o.ms);
      }
      if (o.kind === "nrc") {
        if (o.nrc === 0x21) return "busy";
        if (!CONTINUE_NRC.has(o.nrc)) return "refused";
      }
      if (pendingTotal >= PROBE.pendingStop) return "pending-storm";
      if (replyMs.length >= PROBE.baselineN + PROBE.riseWindow) {
        const base = median(replyMs.slice(0, PROBE.baselineN));
        const last = replyMs.slice(-PROBE.riseWindow);
        const limit = Math.max(PROBE.riseFloorMs, base * PROBE.riseFactor);
        if (last.every((x) => x > limit)) return "slower";
      }
      return undefined;
    },
  };
}

/** Time to wait before the next request so two are never closer than the rate limit. Zero when enough time has passed. */
export function gapWait(lastAt: number | undefined, now: number, minGap: number = PROBE.minGapMs): number {
  if (lastAt === undefined) return 0;
  return Math.max(0, minGap - (now - lastAt));
}

/** The DIDs a full read of one module asks, in order: the identification list, then what a pack knows here. At most `READ_MAX`. */
export function listFor(packDids: readonly number[]): number[] {
  const out = STANDARD_DIDS.map((d) => d.did);
  for (const d of packDids) if (!out.includes(d)) out.push(d);
  return out.slice(0, READ_MAX);
}

/** Row tone for a read. A refusal because the identifier does not exist is plain, anything else says so. */
export function readTone(r: DidRead): Tone {
  if (r.ok) return "ok";
  if (r.kind === "nrc") return r.nrc === 0x31 ? "neutral" : "warn";
  if (r.kind === "timeout") return "warn";
  return "neutral";
}
