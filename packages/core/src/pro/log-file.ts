/**
 * The log session file: `*.odlog`, one file per session, one JSON object per line.
 *
 *   line 1   header   { format, kind:"header", session, startedUtc, car, source, profile, signals, plan, ... }
 *   line n   sample   { n, ms, s, q, raw, v?, h }          h = first 16 hex of sha256(previous h + this line without h)
 *   or       marker   { n, ms, kind:"marker", text, h }
 *   last     footer   { kind:"footer", rows, head, endedUtc, stop, why, stats, warnings }
 *
 *  - Append only. The writer never rewrites or truncates a file. A crash leaves a file with no footer, and the reader says so.
 *  - Checked. Each line carries the hash of the one before, so a changed, dropped or reordered line shows from that line on.
 *    That finds accidents and casual edits. It is not a signature: whoever can write the folder can rebuild a file.
 *  - Bounded, out loud. A session stops at its size limit with a warning in the footer. Nothing is ever deleted to make room.
 *  - No raw VIN. The car is named by the first 8 hex of the hash of its VIN.
 *  - The unit, the scale and the byte layout are in the header, and the reader recomputes every value from its raw bytes, so a value
 *    that does not match its bytes (a wrong unit or scale) is reported.
 */
import { createHash } from "node:crypto";
import { decodeValue } from "./log-profile.ts";
import type { Decode, LogProfile } from "./log-profile.ts";
import type { Quality, RunResult, Sample, SignalPlan, StopWhy } from "./log-sched.ts";

export const LOG_FORMAT = "opendiag.log/1";
export const LOG_EXT = ".odlog";
/** One session stops here. */
export const LOG_CAP_BYTES = 16 * 1024 * 1024;
/** A warning shows from here. */
export const LOG_WARN_FRACTION = 0.8;
/** Kept free for the footer. */
const FOOTER_RESERVE = 4096;
/** All sessions together: past this, a new session is refused with a message. Nothing is deleted. */
export const LOG_FOLDER_CAP_BYTES = 512 * 1024 * 1024;
export const GENESIS16 = "0".repeat(16);

export type LogSource = "car" | "practice-car" | "built-in-simulation";

export interface HeaderSignal {
  idx: number;
  id: string;
  label: string;
  module: number;
  did: number;
  decode: Decode;
  basis: "guess" | "owner" | "read-on-car";
}

export interface LogHeader {
  format: typeof LOG_FORMAT;
  kind: "header";
  session: string;
  startedUtc: string;
  /** First 8 hex of the hash of the VIN. Never the VIN. */
  car: string;
  source: LogSource;
  app: string;
  profile: { id: string; name: string; version: number; status: "unverified" | "owner-verified"; description: string; car: string };
  signals: HeaderSignal[];
  plan: SignalPlan[];
  budget: { budgetHz: number; minGapMs: number };
  /** The profile as it ran: its checks go with the recording so they can be run again later. */
  checks: LogProfile["checks"];
  triggers: LogProfile["triggers"];
  durationS: number | null;
}

export interface LogFooter {
  kind: "footer";
  rows: number;
  head: string;
  endedUtc: string;
  stop: StopWhy;
  why: string;
  elapsedMs: number;
  slowedBy: number;
  stats: RunResult["stats"];
  warnings: string[];
}

export interface Marker {
  ms: number;
  text: string;
}

export interface LogStorage {
  /** Creates the file whole. False when the name is taken. */
  createNew(name: string, text: string): boolean;
  /** Adds text to the end of an existing file. Never rewrites what is there. */
  append(name: string, text: string): void;
  read(name: string): string | undefined;
  names(): string[];
  bytes(name: string): number | undefined;
  /** Flushes to the disk. Optional: a memory store has nothing to flush. */
  sync?(name: string): void;
}

export const sha16 = (prev: string, body: string): string => createHash("sha256").update(prev).update(body).digest("hex").slice(0, 16);
const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");

export const carKeyOf = (vin: string): string => sha256(`opendiag-log-car:${vin}`).slice(0, 8);

/** The header line text. */
function headerLine(h: LogHeader): string {
  return `${JSON.stringify(h)}\n`;
}

export class LogError extends Error {
  readonly problem: "full" | "unwritable" | "other";
  constructor(message: string, problem: "full" | "unwritable" | "other" = "other") {
    super(message);
    this.problem = problem;
  }
}

export interface WriterOptions {
  capBytes?: number;
  /** Bytes already in the folder, for the all-sessions cap. */
  folderBytes?: number;
  folderCapBytes?: number;
}

/** Writes one session. `add` returns "cap" when the next line would not fit. */
export class LogWriter {
  readonly name: string;
  private readonly store: LogStorage;
  private readonly cap: number;
  private prev: string;
  private rows = 0;
  private size: number;
  private lastMs = 0;
  private closed = false;
  warned = false;
  readonly header: LogHeader;

  constructor(store: LogStorage, header: LogHeader, o: WriterOptions = {}) {
    this.store = store;
    this.header = header;
    this.cap = o.capBytes ?? LOG_CAP_BYTES;
    const folderCap = o.folderCapBytes ?? LOG_FOLDER_CAP_BYTES;
    if ((o.folderBytes ?? 0) >= folderCap) throw new LogError(`The folder of recordings is full (${Math.round((o.folderBytes ?? 0) / 1048576)} MB). Nothing was deleted and nothing new was started. Move some recordings out of the logs folder to make room.`, "full");
    const text = headerLine(header);
    this.name = `log-${header.startedUtc.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${header.session.slice(0, 8)}${LOG_EXT}`;
    if (!/^[\w.-]+$/.test(this.name)) throw new LogError("The log file name is not usable.");
    try {
      if (!store.createNew(this.name, text)) throw new LogError("A recording with that name is already there. Nothing was changed.");
    } catch (e) {
      if (e instanceof LogError) throw e;
      throw new LogError("The recording could not be started: the logs folder cannot be written to.", "unwritable");
    }
    this.size = Buffer.byteLength(text, "utf8");
    this.prev = sha16(GENESIS16, text.trimEnd());
  }

  get bytes(): number {
    return this.size;
  }
  get count(): number {
    return this.rows;
  }
  /** True from 80 % of the size limit. */
  get nearCap(): boolean {
    return this.size >= (this.cap - FOOTER_RESERVE) * LOG_WARN_FRACTION;
  }

  private put(body: Record<string, unknown>): "ok" | "cap" | "disk" {
    if (this.closed) return "disk";
    const n = this.rows + 1;
    const core = JSON.stringify({ n, ...body });
    const line = JSON.stringify({ ...JSON.parse(core), h: sha16(this.prev, core) });
    const bytes = Buffer.byteLength(line, "utf8") + 1;
    if (this.size + bytes > this.cap - FOOTER_RESERVE) return "cap";
    try {
      this.store.append(this.name, `${line}\n`);
    } catch {
      return "disk";
    }
    this.prev = sha16(this.prev, core);
    this.rows = n;
    this.size += bytes;
    return "ok";
  }

  /** A sample. Time never goes back: a sample that would be earlier than the last is refused as a defect. */
  add(s: Sample): "ok" | "cap" | "disk" {
    if (!Number.isFinite(s.ms) || s.ms < this.lastMs) return "disk";
    const r = this.put({ ms: Math.round(s.ms), s: s.sig, q: s.q, raw: s.raw, ...(s.v === undefined ? {} : { v: s.v }) });
    if (r === "ok") this.lastMs = Math.round(s.ms);
    return r;
  }

  marker(ms: number, text: string): "ok" | "cap" | "disk" {
    const t = Math.max(Math.round(ms), this.lastMs);
    const r = this.put({ ms: t, kind: "marker", text: text.slice(0, 200) });
    if (r === "ok") this.lastMs = t;
    return r;
  }

  /** Writes the footer. The file is complete after this and nothing more is added. */
  finish(run: RunResult, endedUtc: string): LogFooter {
    const warnings: string[] = [];
    if (run.stop === "cap") warnings.push(`The recording reached its size limit of ${Math.round(this.cap / 1048576)} MB and was stopped. Nothing was removed.`);
    if (run.slowedBy > 1) warnings.push(`The pace was slowed to 1 in ${run.slowedBy} because the car answered slowly or not at all.`);
    for (const s of run.stats) if (s.dropped) warnings.push(`${s.label}: ${s.dropped}`);
    for (const s of run.stats) if (s.skipped) warnings.push(`${s.label} was not asked: ${s.skipped}`);
    const footer: LogFooter = { kind: "footer", rows: this.rows, head: this.prev, endedUtc, stop: run.stop, why: run.why, elapsedMs: run.elapsedMs, slowedBy: run.slowedBy, stats: run.stats, warnings };
    try {
      this.store.append(this.name, `${JSON.stringify(footer)}\n`);
      this.store.sync?.(this.name);
    } catch {
      // The file stays without a footer: the reader reports it as interrupted, and the samples already in it stay.
    }
    this.closed = true;
    return footer;
  }

  /** Flushes what is written to the disk. */
  sync(): void {
    try {
      this.store.sync?.(this.name);
    } catch {
      // A failed flush shows up as a short file at the next read, never as a changed one.
    }
  }
}

export interface LogRead {
  header: LogHeader;
  samples: Sample[];
  markers: Marker[];
  footer?: LogFooter;
  /** `complete`: header, footer and every line check out. `interrupted`: no footer or a cut last line, everything before it checks out. `damaged`: a line does not fit. */
  state: "complete" | "interrupted" | "damaged";
  /** Plain sentences about what was found, empty when all is well. */
  problems: string[];
}

export type ReadResult = { ok: true; log: LogRead } | { ok: false; why: string };

/** Reads and checks a session file. Never throws. Refuses a newer format, and a file that is too large. */
export function readLog(text: string, o: { capBytes?: number } = {}): ReadResult {
  const cap = o.capBytes ?? LOG_CAP_BYTES;
  if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > cap + 1024 * 1024) return { ok: false, why: "That recording is larger than a recording can be." };
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  if (lines.length === 0) return { ok: false, why: "That recording is empty." };
  let header: LogHeader;
  try {
    const h = JSON.parse(lines[0] as string) as Partial<LogHeader>;
    if (typeof h.format === "string" && h.format !== LOG_FORMAT) return { ok: false, why: `This recording was made by a newer version (${String(h.format).slice(0, 40)}). Update OpenDiag Pro to open it.` };
    if (h.format !== LOG_FORMAT || h.kind !== "header" || !Array.isArray(h.signals) || h.signals.length === 0 || typeof h.session !== "string" || !h.profile) return { ok: false, why: "That is not a recording this app can read." };
    header = h as LogHeader;
  } catch {
    return { ok: false, why: "That is not a recording this app can read." };
  }
  const problems: string[] = [];
  let state: LogRead["state"] = "complete";
  const samples: Sample[] = [];
  const markers: Marker[] = [];
  let footer: LogFooter | undefined;
  let prev = sha16(GENESIS16, (lines[0] as string).trimEnd());
  let rows = 0;
  let lastMs = 0;
  const decodeOf = new Map(header.signals.map((s) => [s.idx, s.decode]));
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i] as string;
    let o2: Record<string, unknown>;
    try {
      o2 = JSON.parse(line) as Record<string, unknown>;
    } catch {
      if (i === lines.length - 1) {
        problems.push("The last line was cut off, as if the app stopped in the middle of writing. It is ignored.");
        if (state === "complete") state = "interrupted";
      } else {
        problems.push(`Line ${i + 1} cannot be read. Nothing after it is shown.`);
        state = "damaged";
      }
      break;
    }
    if (o2.kind === "footer") {
      if (i !== lines.length - 1) {
        problems.push(`Line ${i + 1} is an end marker, but more lines follow it. Nothing after it is shown.`);
        state = "damaged";
        break;
      }
      footer = o2 as unknown as LogFooter;
      break;
    }
    const { h, ...rest } = o2;
    if (typeof h !== "string" || sha16(prev, JSON.stringify(rest)) !== h || rest.n !== rows + 1) {
      problems.push(`Line ${i + 1} does not fit the line before it. It and everything after it are not shown.`);
      state = "damaged";
      break;
    }
    prev = h;
    rows++;
    const ms = rest.ms;
    if (typeof ms !== "number" || !Number.isFinite(ms) || ms < lastMs) {
      problems.push(`Time goes backwards at line ${i + 1}. It and everything after it are not shown.`);
      state = "damaged";
      break;
    }
    lastMs = ms;
    if (rest.kind === "marker") {
      markers.push({ ms, text: String(rest.text ?? "").slice(0, 200) });
      continue;
    }
    const sig = rest.s;
    const dec = typeof sig === "number" ? decodeOf.get(sig) : undefined;
    if (!dec || typeof rest.q !== "string" || typeof rest.raw !== "string") {
      problems.push(`Line ${i + 1} is not a reading. It and everything after it are not shown.`);
      state = "damaged";
      break;
    }
    const sample: Sample = { ms, sig: sig as number, q: rest.q as Quality, raw: rest.raw, ...(typeof rest.v === "number" ? { v: rest.v } : {}) };
    // The value must be what its bytes say with the layout in the header. A mismatch means a wrong scale or unit somewhere.
    if (sample.v !== undefined) {
      const bytes = Uint8Array.from((sample.raw.match(/../g) ?? []).map((x) => parseInt(x, 16)));
      const d = decodeValue(dec, bytes);
      if (!d.ok || Math.abs(d.value - sample.v) > 1e-6 * Math.max(1, Math.abs(d.value))) {
        problems.push(`The value on line ${i + 1} does not match its bytes. It and everything after it are not shown.`);
        state = "damaged";
        break;
      }
    }
    samples.push(sample);
  }
  if (state !== "damaged") {
    if (!footer) {
      if (state === "complete") state = "interrupted";
      problems.push("This recording has no end marker: the app or the computer stopped before it was finished. The readings in it are kept.");
    } else if (footer.rows !== rows || footer.head !== prev) {
      state = "damaged";
      problems.push("The end marker does not match the readings above it. They may have been changed.");
    }
  }
  return { ok: true, log: { header, samples, markers, ...(footer ? { footer } : {}), state, problems } };
}

export interface Peek {
  header: LogHeader;
  footer?: LogFooter;
  bytes: number;
}

/** First and last line only, for a list. Not a check: opening the recording does the check. */
export function peekLog(text: string): Peek | undefined {
  const nl = text.indexOf("\n");
  if (nl < 0) return undefined;
  try {
    const header = JSON.parse(text.slice(0, nl)) as LogHeader;
    if (header.format !== LOG_FORMAT || header.kind !== "header") return undefined;
    const tailStart = text.lastIndexOf("\n", text.length - 2);
    const last = text.slice(tailStart + 1).trim();
    let footer: LogFooter | undefined;
    if (last.startsWith('{"kind":"footer"')) footer = JSON.parse(last) as LogFooter;
    return { header, ...(footer ? { footer } : {}), bytes: Buffer.byteLength(text, "utf8") };
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ CSV */

const csvCell = (v: string | number): string => {
  let s = String(v);
  // A cell that starts like a formula would run in a spreadsheet. A leading quote keeps it text.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_HEADER = "time_s,signal,label,module,identifier,raw_hex,value,unit,quality,source";

/** One row per reading, in time order. A reading that did not come has no value and says why in the quality column. */
export function toCsv(log: LogRead, label: "live" | "replay" = "live"): string {
  const src = label === "replay" ? "replay" : log.header.source === "car" ? "car" : log.header.source === "practice-car" ? "practice car" : "built-in simulation";
  const out = [CSV_HEADER];
  for (const s of log.samples) {
    const sig = log.header.signals[s.sig];
    if (!sig) continue;
    out.push(
      [
        (s.ms / 1000).toFixed(3),
        sig.id,
        sig.label,
        `0x${sig.module.toString(16).toUpperCase().padStart(2, "0")}`,
        `0x${sig.did.toString(16).toUpperCase().padStart(4, "0")}`,
        s.raw,
        s.v === undefined ? "" : s.v,
        s.v === undefined ? "" : sig.decode.unit,
        s.q,
        src,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  for (const m of log.markers) out.push([(m.ms / 1000).toFixed(3), "marker", m.text, "", "", "", "", "", "marker", src].map(csvCell).join(","));
  return `${out.join("\n")}\n`;
}

/* ------------------------------------------------------------------ the pointer the car history keeps */

/** What the car history keeps of a session: where the file is and the hash of its last line. The data stays in the file. */
export interface LogPointer {
  file: string;
  head: string;
  rows: number;
  profile: string;
  profileName: string;
  profileStatus: "unverified" | "owner-verified";
  startedUtc: string;
  durationMs: number;
  stop: StopWhy;
  source: LogSource;
}

export function pointerOf(name: string, header: LogHeader, footer: LogFooter): LogPointer {
  return { file: name, head: footer.head, rows: footer.rows, profile: header.profile.id, profileName: header.profile.name, profileStatus: header.profile.status, startedUtc: header.startedUtc, durationMs: footer.elapsedMs, stop: footer.stop, source: header.source };
}

export const isLogPointer = (v: unknown): v is LogPointer => {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  return typeof p.file === "string" && /^[\w.-]+$/.test(p.file) && typeof p.head === "string" && typeof p.rows === "number" && typeof p.profile === "string" && typeof p.profileName === "string" && typeof p.durationMs === "number" && typeof p.stop === "string";
};

/** The words for a duration, for the timeline and the screens. */
export function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
}

export class MemoryLogStorage implements LogStorage {
  readonly files = new Map<string, string>();
  /** Test hook: the next append writes only this many characters and then throws, like a crash part way through a line. */
  tearNext: number | undefined;
  failAppend = false;
  createNew(name: string, text: string): boolean {
    if (this.files.has(name)) return false;
    this.files.set(name, text);
    return true;
  }
  append(name: string, text: string): void {
    if (this.failAppend) throw new Error("disk full");
    const cur = this.files.get(name);
    if (cur === undefined) throw new Error("no such file");
    if (this.tearNext !== undefined) {
      this.files.set(name, cur + text.slice(0, this.tearNext));
      this.tearNext = undefined;
      throw new Error("crash");
    }
    this.files.set(name, cur + text);
  }
  read(name: string): string | undefined {
    return this.files.get(name);
  }
  names(): string[] {
    return [...this.files.keys()].sort();
  }
  bytes(name: string): number | undefined {
    const t = this.files.get(name);
    return t === undefined ? undefined : Buffer.byteLength(t, "utf8");
  }
}
