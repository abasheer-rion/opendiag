import { createHash, timingSafeEqual } from "node:crypto";
import type { VaultStorage } from "./vault.ts";
import { isLogPointer } from "./log-file.ts";
import type { LogPointer } from "./log-file.ts";

/**
 * Car history: what the car held, each time we looked. Local only.
 *
 *  - Append only. One file per record, written whole (temp file, flush, rename) and read back. A record is never
 *    changed and this code never deletes one. The only way records leave the live list is `prune`, which needs the
 *    owner's explicit confirm and the head hash of an export that was already written and read back.
 *  - Hash chain. Each record carries the hash of the one before. A changed, dropped, reordered or foreign record shows
 *    as a broken chain from that record on. A broken chain is reported and stops new records; it is never repaired here.
 *  - Not a signature. Someone who can write this folder can rebuild a whole chain. The chain finds accidents and casual edits.
 *  - Odometer: only ever read and recorded. Nothing in this file can ask a car for anything.
 *  - Bounded by bytes, with a warning before the limit. At the limit new records are refused with a plain message. Nothing is
 *    deleted to make room.
 */

export const HISTORY_SCHEMA = 1;
export const HISTORY_GENESIS = "0".repeat(64);
/** The most the live history may hold. A scan is a few tens of kilobytes, so this is years of use. */
export const HISTORY_CAP_BYTES = 64 * 1024 * 1024;
export const HISTORY_WARN_FRACTION = 0.8;

export type HistoryKind = "scan" | "clear" | "coding" | "backup" | "note";
export type HistoryMode = "practice" | "real-car";

/** What the app said about its own guards when the record was made. The ceiling is always on: it is listed so a record shows it was. */
export interface SafetyState {
  /** `safe` read only, `armed` for one job, `stopped` after a put-back that was stopped. */
  state: "safe" | "armed" | "stopped";
  realCarMode: boolean;
  writesEnabled: boolean;
  link: "read-only" | "armed";
  ceiling: "on";
}

export interface FaultEntry {
  code: string;
  raw: string;
  status: number;
  statusHex: string;
  flags: string[];
  active: boolean;
  pending: boolean;
  permanent: boolean;
  text: string;
  snapshotHex?: string;
  extendedHex?: string;
  source?: "uds" | "obd-permanent";
}

export interface ModuleEntry {
  address: number;
  hex: string;
  name: string;
  answered: boolean;
  /** Identifier texts as the module gave them (F187, F189, F191, F195). A block it did not give is absent, never empty. */
  ident: Record<string, string>;
  /** The module's 0x19 reply after the 0x59 byte, exactly as it came. */
  rawHex?: string;
  availability?: number;
  faults: FaultEntry[];
}

export interface OdometerReading {
  /** `unknown` when the car did not give one. We never fill it in from an earlier scan. */
  status: "read" | "unknown";
  km?: number;
  /** The module that answered. */
  module?: number;
  source?: string;
  rawHex?: string;
  why?: string;
}

export interface CodingObservation {
  address: number;
  did: number;
  /** SHA-256 of the block as the module gave it. */
  sha256: string;
  length: number;
}

export type ScanTrigger = "connect" | "scan" | "manual" | "before-clear" | "after-clear" | "before-job" | "after-job";

export interface ScanBody {
  scanId: string;
  trigger: ScanTrigger;
  /** False when the link dropped part way or a module could not be read. */
  complete: boolean;
  /** The clear or coding job this snapshot belongs to, when it does. */
  jobId?: string;
  odometer: OdometerReading;
  modules: ModuleEntry[];
  notRead: { address: number; why: string }[];
  coding: CodingObservation[];
  codingUnread: { address: number; did: number; why: string }[];
}

export interface ClearBody {
  jobId: string;
  scope: string;
  reason: string;
  /** The job's own end state, in the job's words. */
  state: string;
  ok: boolean;
  beforeScanId: string;
  afterScanId?: string;
  /** The modules this clear was meant to clear. A code that disappears from any other module is not credited to the clear. Missing in older records: then every module counts. */
  addresses?: number[];
  /** Codes that were in the module(s) just before the clear, so the list is kept even when the clear works. */
  before: { address: number; codes: string[]; /** `plan`: the module did not answer in the look just before the clear, so these are the codes the clear plan listed a moment earlier. */ source?: "plan" }[];
}

export interface CodingBody {
  jobId: string;
  kind: "write" | "undo";
  feature: string;
  address: number;
  did: number;
  /** The change reached the car and read back as asked. */
  ok: boolean;
  state: string;
  /** The block as read just before and just after. Missing when it could not be read. */
  shaBefore?: string;
  shaAfter?: string;
  by?: string;
}

export interface BackupBody {
  at: "connect" | "manual";
  state: "saved" | "fresh-exists" | "nothing-readable" | "failed";
  message: string;
  backupIds: string[];
}

export interface NoteBody {
  text: string;
  /** A sensor log that was recorded: where the file is and the hash of its last line. The readings stay in the file, not here. A note without this field reads as before. */
  log?: LogPointer;
}

export type HistoryBody = ScanBody | ClearBody | CodingBody | BackupBody | NoteBody;

export interface HistoryRecord<B = HistoryBody> {
  schema: 1;
  seq: number;
  kind: HistoryKind;
  /** ISO time the record was made. */
  t: string;
  vin: string;
  appVersion: string;
  mode: HistoryMode;
  safety: SafetyState;
  body: B;
  /** Hash of the record before this one. */
  prev: string;
  /** Hash of this record without this field. */
  sha: string;
}

/** What is left when the owner prunes: the hash of the last record moved aside, so the rest still checks. */
export interface Anchor {
  schema: 1;
  firstSeq: number;
  prevSha: string;
  prunedCount: number;
  prunedAt: string;
  /** Head hash of the export that was verified before the move. */
  exportHeadSha: string;
  sha: string;
}

export interface HistoryStorage extends VaultStorage {
  /** Moves a file aside under a new name in the same folder. Never overwrites. Missing means this storage cannot prune. */
  rename?(from: string, to: string): void;
  /** Creates a file only if no file of that name exists, whole or not at all. False when the name is taken. Missing means this storage cannot promise it. */
  writeNew?(name: string, text: string): boolean;
}

export type HistoryProblem = "damaged" | "full" | "unwritable" | "other";

export class HistoryError extends Error {
  readonly code: HistoryProblem;
  constructor(message: string, code: HistoryProblem = "other") {
    super(message);
    this.name = "HistoryError";
    this.code = code;
  }
}

/** Keys sorted, so the same record always hashes the same however it was built or read. */
export function canonJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonJson(x))).join(",")}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonJson(o[k])}`)
    .join(",")}}`;
}

export const sha256Text = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/** Equal-length strings compared without an early exit. */
export function sameHex(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
}

const withoutSha = <T extends { sha: string }>(r: T): Omit<T, "sha"> => {
  const { sha: _s, ...rest } = r;
  return rest;
};
export const recordSha = (r: HistoryRecord): string => sha256Text(canonJson(withoutSha(r)));
export const anchorSha = (a: Anchor): string => sha256Text(canonJson(withoutSha(a)));

const NAME_RE = /^(\d{6})-([a-z]+)\.json$/;
const KINDS: readonly HistoryKind[] = ["scan", "clear", "coding", "backup", "note"];
const fileOf = (seq: number, kind: HistoryKind): string => `${String(seq).padStart(6, "0")}-${kind}.json`;
const parseName = (n: string): { seq: number; kind: string } | undefined => {
  const m = n.match(NAME_RE);
  return m ? { seq: Number(m[1]), kind: m[2] as string } : undefined;
};
/** File names carry six digits. A record number past that would not be found again. */
export const MAX_SEQ = 999_999;
const HEX64 = /^[0-9a-f]{64}$/;
function anchorShapeOk(a: Anchor): boolean {
  return !!a && typeof a === "object" && a.schema === 1 && Number.isInteger(a.firstSeq) && a.firstSeq >= 2 && a.firstSeq <= MAX_SEQ && Number.isInteger(a.prunedCount) && a.prunedCount >= 1 && typeof a.prevSha === "string" && HEX64.test(a.prevSha) && typeof a.sha === "string";
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** The parts of a body that the screen reads without checking. A record whose body lacks them would break the screen for good, so it is refused as damaged. */
function bodyShapeOk(r: HistoryRecord): boolean {
  const b = r.body as unknown;
  if (!isObj(b) || !isObj(r.safety)) return false;
  if (r.kind === "scan") return Array.isArray(b.modules) && Array.isArray(b.coding) && Array.isArray(b.notRead) && Array.isArray(b.codingUnread) && isObj(b.odometer) && b.modules.every((m) => isObj(m) && Array.isArray(m.faults) && isObj(m.ident));
  if (r.kind === "clear") return Array.isArray(b.before) && typeof b.beforeScanId === "string" && typeof b.jobId === "string";
  if (r.kind === "coding") return typeof b.jobId === "string" && typeof b.address === "number" && typeof b.did === "number";
  if (r.kind === "note") return typeof b.text === "string" && (b.log === undefined || isLogPointer(b.log));
  return typeof b.state === "string" && typeof b.message === "string";
}
const ANCHOR = "anchor.json";
const HEAD = "head.json";

export interface HistoryChainResult {
  ok: boolean;
  problem?: string;
  badSeq?: number;
}

/** Pure chain check, used on disk and on records that came out of an archive. */
export function verifyRecords(records: readonly HistoryRecord[], anchor?: Anchor, vin?: string): HistoryChainResult {
  if (anchor && !anchorShapeOk(anchor)) return { ok: false, problem: "the prune note has a layout this version does not know", badSeq: 1 };
  let prev = anchor?.prevSha ?? HISTORY_GENESIS;
  let seq = (anchor?.firstSeq ?? 1) - 1;
  if (records.length > MAX_SEQ) return { ok: false, problem: "there are more records than the file names can number", badSeq: MAX_SEQ };
  for (const r of records) {
    const bad = (problem: string): HistoryChainResult => ({ ok: false, problem, badSeq: typeof r?.seq === "number" ? r.seq : seq + 1 });
    if (!r || typeof r !== "object" || r.schema !== HISTORY_SCHEMA) return bad("a record has a layout this version does not know");
    if (!KINDS.includes(r.kind) || typeof r.t !== "string" || typeof r.vin !== "string" || typeof r.sha !== "string" || typeof r.prev !== "string") return bad("a record is missing a field");
    if (!Number.isInteger(r.seq) || r.seq < 1 || r.seq > MAX_SEQ) return bad("a record has a number outside the allowed range");
    if (!bodyShapeOk(r)) return bad("a record body has a layout this version does not know");
    if (r.seq !== seq + 1) return bad(r.seq > seq + 1 ? `a record is missing before number ${r.seq}` : "records are out of order");
    if (!sameHex(recordSha(r), r.sha)) return bad("a record was changed after it was saved");
    if (!sameHex(r.prev, prev)) return bad("a record does not follow the one before it");
    if (vin !== undefined && r.vin !== vin) return bad("a record belongs to another car");
    prev = r.sha;
    seq = r.seq;
  }
  return { ok: true };
}

export interface HistoryCheck {
  ok: boolean;
  problem?: string;
  badSeq?: number;
  count: number;
  bytes: number;
  capBytes: number;
  /** At or over the warning line, below the limit. */
  nearFull: boolean;
  /** At the limit: new records are refused. */
  full: boolean;
  headSeq: number;
  head: string;
  /** Records the owner moved aside earlier. Zero if never pruned. */
  prunedCount: number;
  writable: boolean;
  /** One plain sentence about the state, for the screen. */
  line: string;
}

export interface HistoryOptions {
  vin: string;
  appVersion: string;
  now?: () => Date;
  capBytes?: number;
}

export interface AppendContext {
  mode: HistoryMode;
  safety: SafetyState;
}

export interface Loaded {
  records: HistoryRecord[];
  anchor?: Anchor;
  check: HistoryCheck;
}

const mb = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`;

export class HistoryStore {
  private readonly store: HistoryStorage;
  private readonly vin: string;
  private readonly appVersion: string;
  private readonly now: () => Date;
  readonly capBytes: number;

  constructor(store: HistoryStorage, o: HistoryOptions) {
    this.store = store;
    this.vin = o.vin;
    this.appVersion = o.appVersion;
    this.now = o.now ?? (() => new Date());
    this.capBytes = o.capBytes ?? HISTORY_CAP_BYTES;
  }

  private readAnchor(): { anchor?: Anchor; problem?: string } {
    const text = this.store.read(ANCHOR);
    if (text === undefined) return {};
    try {
      const a = JSON.parse(text) as Anchor;
      if (a.schema !== 1 || typeof a.sha !== "string" || !sameHex(anchorSha(a), a.sha)) return { problem: "the prune note was changed after it was saved" };
      return { anchor: a };
    } catch {
      return { problem: "the prune note cannot be read" };
    }
  }

  /** Every record that can be read, in order, with a verdict on the whole chain. Reads only. */
  load(): Loaded {
    const names = this.store.names().filter((n) => NAME_RE.test(n));
    const { anchor, problem: anchorProblem } = this.readAnchor();
    const records: HistoryRecord[] = [];
    let bytes = 0;
    let problem: string | undefined = anchorProblem;
    let badSeq: number | undefined;
    for (const n of names) {
      const text = this.store.read(n);
      const parsed = parseName(n);
      if (text === undefined) {
        problem ??= `file ${n} cannot be read`;
        continue;
      }
      bytes += Buffer.byteLength(text, "utf8");
      try {
        const r = JSON.parse(text) as HistoryRecord;
        if (r.seq !== parsed?.seq || r.kind !== parsed?.kind) {
          problem ??= `file ${n} does not match its own number or kind`;
          badSeq ??= r.seq;
        }
        // Left over from an interrupted prune: already exported and covered by the prune note, so not part of the live chain.
        if (anchor && typeof r.seq === "number" && r.seq < anchor.firstSeq) continue;
        records.push(r);
      } catch {
        problem ??= `file ${n} cannot be read`;
        badSeq ??= parsed?.seq;
      }
    }
    if (!problem) {
      const c = verifyRecords(records, anchor, this.vin);
      if (!c.ok) {
        problem = c.problem;
        badSeq = c.badSeq;
      }
    }
    const last = records[records.length - 1];
    const headSeq = last?.seq ?? (anchor ? anchor.firstSeq - 1 : 0);
    const head = last?.sha ?? anchor?.prevSha ?? HISTORY_GENESIS;
    // The head note catches newest records that went missing. It may lag by one: a crash between the record and the note.
    const headText = this.store.read(HEAD);
    // A head note is written with every record. Without one, only a single record can be explained (a stop between the record and its note).
    if (!problem && headText === undefined && records.length > 1) {
      problem = "the head note is missing";
      badSeq = headSeq;
    }
    if (!problem && headText !== undefined) {
      try {
        const h = JSON.parse(headText) as { seq: number; sha: string };
        if (h.seq > headSeq) problem = "the newest records are missing";
        else if (h.seq < headSeq - 1) problem = "the head note is behind the records";
        else if (h.seq === headSeq && !sameHex(h.sha, head)) problem = "the head note does not match the newest record";
        if (problem) badSeq = headSeq;
      } catch {
        problem = "the head note cannot be read";
      }
    }
    let writable = true;
    try {
      writable = this.store.probe?.().writable ?? true;
    } catch {
      writable = false;
    }
    const full = bytes >= this.capBytes;
    const nearFull = !full && bytes >= this.capBytes * HISTORY_WARN_FRACTION;
    const check: HistoryCheck = {
      ok: !problem,
      ...(problem ? { problem } : {}),
      ...(badSeq === undefined ? {} : { badSeq }),
      count: records.length,
      bytes,
      capBytes: this.capBytes,
      nearFull,
      full,
      headSeq,
      head,
      prunedCount: anchor?.prunedCount ?? 0,
      writable,
      line: "",
    };
    check.line = problem
      ? `The history for this car does not check out (${problem}). It is shown as it is and no new records are added until you look at it.`
      : full
        ? `The history is full (${mb(bytes)} of ${mb(this.capBytes)}). New records are not added. Nothing was deleted. Export it, then move the older records aside.`
        : nearFull
          ? `The history is nearly full (${mb(bytes)} of ${mb(this.capBytes)}). Export it soon.`
          : !writable
            ? "The history folder cannot be written to right now."
            : `${records.length} record${records.length === 1 ? "" : "s"}, ${mb(bytes)} of ${mb(this.capBytes)}. The chain checks out.`;
    return { records, ...(anchor ? { anchor } : {}), check };
  }

  check(): HistoryCheck {
    return this.load().check;
  }

  /** Adds one record. Refuses plainly when the chain is broken, the folder is full or read-only, or the write does not read back. */
  append(kind: HistoryKind, body: HistoryBody, ctx: AppendContext): HistoryRecord {
    const { records, anchor, check } = this.load();
    if (!check.ok) throw new HistoryError(`The history for this car does not check out (${check.problem}), so nothing more is added to it. Nothing on the car was changed.`, "damaged");
    if (!check.writable) throw new HistoryError("The history folder cannot be written to. Nothing on the car was changed.", "unwritable");
    const last = records[records.length - 1];
    const prev = last?.sha ?? anchor?.prevSha ?? HISTORY_GENESIS;
    const seq = check.headSeq + 1;
    const draft: HistoryRecord = {
      schema: 1,
      seq,
      kind,
      t: this.now().toISOString(),
      vin: this.vin,
      appVersion: this.appVersion,
      mode: ctx.mode,
      safety: ctx.safety,
      body,
      prev,
      sha: "",
    };
    const rec: HistoryRecord = { ...draft, sha: recordSha(draft) };
    const text = `${JSON.stringify(rec)}\n`;
    if (check.bytes + Buffer.byteLength(text, "utf8") > this.capBytes) throw new HistoryError(`The history is full (${mb(check.bytes)} of ${mb(this.capBytes)}), so this record was not added. Nothing was deleted. Export the history, then move the older records aside.`, "full");
    const name = fileOf(seq, kind);
    if (this.store.names().some((n) => n.startsWith(`${String(seq).padStart(6, "0")}-`))) throw new HistoryError("A history file with that number already exists. Nothing was changed.", "damaged");
    // Whole or not at all, and never over a file that is already there: a second window or a second copy of the app cannot overwrite a record.
    if (this.store.writeNew) {
      if (!this.store.writeNew(name, text)) throw new HistoryError("A history file with that number already exists. Nothing was changed.", "damaged");
    } else this.store.write(name, text);
    if (this.store.read(name) !== text) throw new HistoryError("The history record did not read back the same. Nothing on the car was changed.", "damaged");
    // Two writers that picked the same number for different kinds of record would make a fork. It is shown as a broken chain, never hidden.
    if (this.store.names().filter((n) => n.startsWith(`${String(seq).padStart(6, "0")}-`)).length !== 1) throw new HistoryError("Two history files were made with the same number. The history is marked as damaged and nothing more is added until you look at it.", "damaged");
    this.store.write(HEAD, `${JSON.stringify({ seq, sha: rec.sha })}\n`);
    return rec;
  }

  /**
   * Moves the older records aside, keeping the newest `keepLast`. Needs `proof.headSha`: the head hash of an export that was already
   * written and read back, and it has to be this history's head right now. Nothing is deleted: the files are renamed `pruned-...`.
   */
  prune(o: { keepLast: number; proof: { headSha: string }; confirm: true }): { moved: number; kept: number } {
    if (o.confirm !== true) throw new HistoryError("Moving records aside needs an explicit yes.");
    if (!Number.isInteger(o.keepLast) || o.keepLast < 1) throw new HistoryError("Keep at least one record.");
    if (!this.store.rename) throw new HistoryError("This storage cannot move files aside.");
    const { records, anchor: old, check } = this.load();
    if (!check.ok) throw new HistoryError(`The history does not check out (${check.problem}), so nothing is moved. Export it first.`, "damaged");
    if (typeof o.proof?.headSha !== "string" || !sameHex(o.proof.headSha, check.head)) throw new HistoryError("The verified export is not of the history as it is now, so nothing was moved.");
    const move = records.slice(0, Math.max(0, records.length - o.keepLast));
    if (move.length === 0) return { moved: 0, kept: records.length };
    const lastMoved = move[move.length - 1] as HistoryRecord;
    const a: Anchor = { schema: 1, firstSeq: lastMoved.seq + 1, prevSha: lastMoved.sha, prunedCount: (old?.prunedCount ?? 0) + move.length, prunedAt: this.now().toISOString(), exportHeadSha: check.head, sha: "" };
    a.sha = anchorSha(a);
    // The prune note goes in whole first. A crash after it and before the moves leaves old files that the chain check reports, never lost ones.
    this.store.write(ANCHOR, `${JSON.stringify(a)}\n`);
    let moved = 0;
    for (const r of move) {
      const n = fileOf(r.seq, r.kind);
      this.store.rename?.(n, `pruned-${n}`);
      moved++;
    }
    return { moved, kept: records.length - moved };
  }

  /**
   * Puts a verified chain from an archive into an empty history. It refuses when this computer already has history for the car,
   * so two chains are never mixed and nothing is overwritten.
   */
  importChain(records: readonly HistoryRecord[], anchor?: Anchor): { written: number } {
    const have = this.load();
    if (have.records.length > 0 || have.anchor) throw new HistoryError("This computer already has history for this car, so the history in the file was not added.");
    if (!have.check.ok) throw new HistoryError(`The history folder does not check out (${have.check.problem}).`, "damaged");
    const c = verifyRecords(records, anchor, this.vin);
    if (!c.ok) throw new HistoryError(`The history in the file does not check out (${c.problem}).`, "damaged");
    if (anchor && !sameHex(anchorSha(anchor), anchor.sha)) throw new HistoryError("The prune note in the file does not check out.", "damaged");
    const bytes = records.reduce((n, r) => n + Buffer.byteLength(JSON.stringify(r), "utf8") + 1, 0);
    if (bytes > this.capBytes) throw new HistoryError("The history in the file is larger than this history may hold.", "full");
    // The head note goes in first. A stop part way through then leaves a history that says its newest records are missing,
    // never one that looks whole and is cut short.
    const last = records[records.length - 1];
    if (last) this.store.write(HEAD, `${JSON.stringify({ seq: last.seq, sha: last.sha })}\n`);
    if (anchor) this.store.write(ANCHOR, `${JSON.stringify(anchor)}\n`);
    for (const r of records) {
      const text = `${JSON.stringify(r)}\n`;
      const name = fileOf(r.seq, r.kind);
      if (this.store.writeNew) {
        if (!this.store.writeNew(name, text)) throw new HistoryError("A history file with that number already exists. Nothing was overwritten.", "damaged");
      } else this.store.write(name, text);
      if (this.store.read(name) !== text) throw new HistoryError("A history record did not read back the same.", "damaged");
    }
    return { written: records.length };
  }
}
