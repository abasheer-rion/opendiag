import type { ClearBody, CodingBody, HistoryRecord, NoteBody, ScanBody } from "./history-store.ts";

/**
 * What the history says, worked out from the records. Pure: it reads records and returns plain data, so the screen and the
 * tests see the same thing. It never hides a code, never edits a mileage and never guesses who coded a module.
 */

type Rec<B> = HistoryRecord<B>;
export const scansOf = (records: readonly HistoryRecord[]): Rec<ScanBody>[] => records.filter((r): r is Rec<ScanBody> => r.kind === "scan");

const hex2 = (n: number): string => n.toString(16).toUpperCase().padStart(2, "0");

/* ------------------------------------------------------------------ the list of scans */

export interface ScanRow {
  seq: number;
  t: string;
  trigger: ScanBody["trigger"];
  mode: HistoryRecord["mode"];
  complete: boolean;
  modules: number;
  answered: number;
  codes: number;
  km: number | null;
  /** True for a snapshot taken around a clear or a job. */
  aroundJob: boolean;
  jobId?: string;
}

export function scanRows(records: readonly HistoryRecord[]): ScanRow[] {
  return scansOf(records).map((r) => {
    const b = r.body;
    return {
      seq: r.seq,
      t: r.t,
      trigger: b.trigger,
      mode: r.mode,
      complete: b.complete,
      modules: b.modules.length,
      answered: b.modules.filter((m) => m.answered).length,
      codes: b.modules.reduce((n, m) => n + m.faults.length, 0),
      km: b.odometer.status === "read" && typeof b.odometer.km === "number" ? b.odometer.km : null,
      aroundJob: b.trigger === "before-clear" || b.trigger === "after-clear" || b.trigger === "before-job" || b.trigger === "after-job",
      ...(b.jobId ? { jobId: b.jobId } : {}),
    };
  });
}

/**
 * The codes listed just before a clear, for the clear's record. From the look taken first; a module that did not answer in that look
 * but was going to be cleared keeps the codes the clear plan listed a moment earlier, marked as such. A code is never dropped from the record because a read failed.
 */
export function clearBeforeList(look: ScanBody, plan: readonly { address: number; willClear: boolean; faults: readonly { code: string }[] }[]): ClearBody["before"] {
  const seen = new Set(look.modules.filter((m) => m.answered).map((m) => m.address));
  const out: ClearBody["before"] = look.modules.filter((m) => m.answered).map((m) => ({ address: m.address, codes: m.faults.map((f) => f.code) }));
  for (const m of plan) if (m.willClear && !seen.has(m.address)) out.push({ address: m.address, codes: m.faults.map((f) => f.code), source: "plan" });
  return out;
}

/* ------------------------------------------------------------------ fault timeline */

export type FaultState = "present" | "cleared-by-us" | "not-seen-now";
/**
 * What the module's own status byte said the last time the code was listed (ISO 14229 status bits), worst first:
 * `active` bit 0 testFailed, failing now. `lamp` bit 7 only: the module asks for a warning lamp, which is never shown as merely stored.
 * `intermittent` bit 1 or 5 without bit 0: it failed this cycle or since the last clear and is not failing right now.
 * `stored` bit 3 confirmed, with both "not completed" bits clear and the module reporting bit 0. `pending` bit 2 without bit 3.
 * `unchecked` bit 3 with bit 4 or 6 set, or only those bits: the check has not finished, so nothing is known about now.
 * `listed` anything else (no bits, or a module that does not report bit 0): listed, and nothing more is claimed.
 */
export type FaultKind = "active" | "lamp" | "intermittent" | "pending" | "stored" | "unchecked" | "listed";
export type FaultEventKind = "first-seen" | "cleared-by-us" | "returned" | "not-seen";

export interface FaultEvent {
  kind: FaultEventKind;
  seq: number;
  t: string;
}

export interface FaultLife {
  address: number;
  hex: string;
  module: string;
  code: string;
  /** The three code bytes exactly as the module gave them, hex. BMW workshop software and parts lookups use this form (for example 480D01), not the SAE-style letter code. */
  raw: string;
  text: string;
  state: FaultState;
  firstSeen: { seq: number; t: string };
  lastSeen: { seq: number; t: string };
  /** How many scans listed it. */
  seen: number;
  /** Times it came back after it had gone or been cleared. */
  returned: number;
  /** An emissions code the car keeps until it passes its own tests. Shown like any other. */
  permanent: boolean;
  /** From the status byte of the latest scan that listed it. A code in memory is not always failing now. */
  kind: FaultKind;
  /** The status byte of that latest listing, as the module gave it. */
  lastStatusHex: string;
  /** Bit 7 of that status byte: the module is asking for a warning lamp for this code. */
  lampRequested: boolean;
  events: FaultEvent[];
}

export function faultKindOf(status: number, availability?: number): FaultKind {
  const s = status & 0xff;
  if (s & 0x01) return "active";
  if (s & 0x80) return "lamp";
  if (s & 0x02) return "intermittent";
  if (s & 0x08) return s & 0x50 ? "unchecked" : availability !== undefined && (availability & 0x01) === 0 ? "listed" : "stored";
  if (s & 0x04) return "pending";
  if (s & 0x20) return "intermittent";
  return s & 0x50 ? "unchecked" : "listed";
}

const statusOf = (f: { status: number }, availability?: number): Pick<FaultLife, "kind" | "lastStatusHex" | "lampRequested"> => ({
  kind: faultKindOf(f.status, availability),
  lastStatusHex: `0x${hex2(f.status & 0xff)}`,
  lampRequested: (f.status & 0x80) !== 0,
});

/**
 * Every code ever listed, with when it was first and last seen, when we cleared it and when it came back. A module that did not
 * answer in a scan says nothing about its codes in that scan: they are neither present nor gone. Nothing is filtered by kind:
 * emissions, airbag, brake, steering and immobiliser codes are all here.
 */
export function faultTimeline(records: readonly HistoryRecord[]): FaultLife[] {
  const lives = new Map<string, FaultLife>();
  const clearedJobs = new Map(records.filter((r): r is Rec<ClearBody> => r.kind === "clear").filter((r) => r.body.ok).map((r) => [r.body.jobId, r.body.addresses] as const));
  for (const r of scansOf(records)) {
    const b = r.body;
    for (const m of b.modules) {
      if (!m.answered) continue;
      const now = new Set<string>();
      for (const f of m.faults) {
        const key = `${m.address}:${f.code}`;
        now.add(key);
        const have = lives.get(key);
        if (!have) {
          lives.set(key, { address: m.address, hex: `0x${hex2(m.address)}`, module: m.name, code: f.code, raw: f.raw, text: f.text, state: "present", firstSeen: { seq: r.seq, t: r.t }, lastSeen: { seq: r.seq, t: r.t }, seen: 1, returned: 0, permanent: f.permanent, ...statusOf(f, m.availability), events: [{ kind: "first-seen", seq: r.seq, t: r.t }] });
          continue;
        }
        if (have.state !== "present") {
          have.returned++;
          have.events.push({ kind: "returned", seq: r.seq, t: r.t });
        }
        have.state = "present";
        have.lastSeen = { seq: r.seq, t: r.t };
        have.seen++;
        have.permanent ||= f.permanent;
        have.text = f.text;
        Object.assign(have, statusOf(f, m.availability));
      }
      for (const [key, l] of lives) {
        if (l.address !== m.address || l.state !== "present" || now.has(key)) continue;
        // Only a module the clear was aimed at can have its codes credited to it. A code that went from another module went by itself.
        const aimed = b.jobId === undefined ? undefined : clearedJobs.get(b.jobId);
        const byUs = b.trigger === "after-clear" && b.jobId !== undefined && clearedJobs.has(b.jobId) && (aimed === undefined || (Array.isArray(aimed) && aimed.includes(m.address)));
        l.state = byUs ? "cleared-by-us" : "not-seen-now";
        l.events.push({ kind: byUs ? "cleared-by-us" : "not-seen", seq: r.seq, t: r.t });
      }
    }
  }
  return [...lives.values()].sort((a, b) => (a.state === "present" ? 0 : 1) - (b.state === "present" ? 0 : 1) || a.address - b.address || a.code.localeCompare(b.code));
}

/* ------------------------------------------------------------------ compare two scans */

export interface CompareReply {
  a: { seq: number; t: string };
  b: { seq: number; t: string };
  added: { address: number; module: string; code: string; text: string }[];
  removed: { address: number; module: string; code: string; text: string }[];
  kept: number;
  /** Same code, different status bits. */
  changed: { address: number; module: string; code: string; from: string; to: string }[];
  /** A module that answered in one scan and not the other: its codes cannot be compared. */
  notComparable: { address: number; module: string; why: string }[];
  /** Identifier text that differs, such as a software version. */
  identChanged: { address: number; module: string; id: string; from: string; to: string }[];
  odometer: { from: number | null; to: number | null; delta: number | null; note: string; tone: "ok" | "warn" | "alert" };
  coding: { address: number; did: number; from: string | null; to: string | null; same: boolean }[];
}

const kmText = (n: number | null): string => (n === null ? "unknown" : `${n.toLocaleString("en-GB", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`);

export function compareScans(records: readonly HistoryRecord[], seqA: number, seqB: number): CompareReply | undefined {
  const all = scansOf(records);
  const ra = all.find((r) => r.seq === seqA);
  const rb = all.find((r) => r.seq === seqB);
  if (!ra || !rb) return undefined;
  // Older first, whatever order they were asked for.
  const [x, y] = ra.seq <= rb.seq ? [ra, rb] : [rb, ra];
  const modsX = new Map(x.body.modules.map((m) => [m.address, m]));
  const modsY = new Map(y.body.modules.map((m) => [m.address, m]));
  const out: CompareReply = { a: { seq: x.seq, t: x.t }, b: { seq: y.seq, t: y.t }, added: [], removed: [], kept: 0, changed: [], notComparable: [], identChanged: [], odometer: { from: null, to: null, delta: null, note: "", tone: "ok" }, coding: [] };
  for (const address of [...new Set([...modsX.keys(), ...modsY.keys()])].sort((p, q) => p - q)) {
    const mx = modsX.get(address);
    const my = modsY.get(address);
    const name = (my ?? mx)?.name ?? `Module ${hex2(address)}`;
    if (!mx || !my) {
      out.notComparable.push({ address, module: name, why: mx ? "not in the later scan" : "not in the earlier scan" });
      continue;
    }
    if (mx.answered !== my.answered) {
      out.notComparable.push({ address, module: name, why: mx.answered ? "did not answer in the later scan" : "did not answer in the earlier scan" });
      continue;
    }
    if (mx.answered) {
      const fx = new Map(mx.faults.map((f) => [f.code, f]));
      const fy = new Map(my.faults.map((f) => [f.code, f]));
      for (const [code, f] of fy) {
        const o = fx.get(code);
        if (!o) out.added.push({ address, module: name, code, text: f.text });
        else {
          out.kept++;
          if (o.status !== f.status) out.changed.push({ address, module: name, code, from: o.statusHex, to: f.statusHex });
        }
      }
      for (const [code, f] of fx) if (!fy.has(code)) out.removed.push({ address, module: name, code, text: f.text });
    }
    for (const id of new Set([...Object.keys(mx.ident), ...Object.keys(my.ident)])) {
      const p = mx.ident[id];
      const q = my.ident[id];
      if (p !== q) out.identChanged.push({ address, module: name, id, from: p ?? "not given", to: q ?? "not given" });
    }
  }
  const kx = x.body.odometer.status === "read" ? (x.body.odometer.km ?? null) : null;
  const ky = y.body.odometer.status === "read" ? (y.body.odometer.km ?? null) : null;
  out.odometer = { from: kx, to: ky, delta: kx !== null && ky !== null ? Math.round((ky - kx) * 10) / 10 : null, note: "", tone: "ok" };
  if (kx === null || ky === null) {
    out.odometer.note = `Mileage: ${kmText(kx)} then ${kmText(ky)}. A scan the car gave no mileage for stays unknown. It is never filled in.`;
    out.odometer.tone = "warn";
  } else if (ky < kx) {
    out.odometer.note = `Mileage went down: ${kmText(kx)} then ${kmText(ky)}. This is what the car reported. We do not say why.`;
    out.odometer.tone = "alert";
  } else out.odometer.note = `Mileage ${kmText(kx)} then ${kmText(ky)}: ${kmText(Math.round((ky - kx) * 10) / 10)} apart.`;
  const cx = new Map(x.body.coding.map((c) => [`${c.address}:${c.did}`, c.sha256]));
  const cy = new Map(y.body.coding.map((c) => [`${c.address}:${c.did}`, c.sha256]));
  for (const key of [...new Set([...cx.keys(), ...cy.keys()])]) {
    const [a, d] = key.split(":").map(Number) as [number, number];
    const p = cx.get(key) ?? null;
    const q = cy.get(key) ?? null;
    out.coding.push({ address: a, did: d, from: p, to: q, same: p === q });
  }
  return out;
}

/* ------------------------------------------------------------------ mileage */

export interface MileagePoint {
  seq: number;
  t: string;
  km: number;
  module?: number;
  source?: string;
}

export interface MileageNotice {
  kind: "went-down" | "big-jump" | "unknown";
  tone: "alert" | "warn";
  fromSeq: number;
  toSeq: number;
  text: string;
}

export interface MileageView {
  points: MileagePoint[];
  /** Scans the car gave no mileage for. Counted, never filled in. */
  unknownScans: number;
  notices: MileageNotice[];
  /** Kilometres per day between the first and last reading, when there are two and they are not the same day. */
  perDay: number | null;
}

/** A rise larger than this per day is shown as a note. It is a prompt to look, not a verdict. */
export const BIG_JUMP_KM_PER_DAY = 2000;

export function mileageView(records: readonly HistoryRecord[]): MileageView {
  const points: MileagePoint[] = [];
  let unknownScans = 0;
  for (const r of scansOf(records)) {
    const o = r.body.odometer;
    if (o.status === "read" && typeof o.km === "number" && Number.isFinite(o.km)) points.push({ seq: r.seq, t: r.t, km: o.km, ...(o.module === undefined ? {} : { module: o.module }), ...(o.source ? { source: o.source } : {}) });
    else unknownScans++;
  }
  const notices: MileageNotice[] = [];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as MileagePoint;
    const q = points[i] as MileagePoint;
    if (q.km < p.km) {
      const other = p.module !== q.module || p.source !== q.source ? " The two readings came from different sources." : "";
      notices.push({ kind: "went-down", tone: "alert", fromSeq: p.seq, toSeq: q.seq, text: `Mileage went down between scan ${p.seq} and scan ${q.seq}: ${kmText(p.km)} then ${kmText(q.km)}. This is what the car reported. We do not say why, and we do not change it.${other}` });
      continue;
    }
    const days = (Date.parse(q.t) - Date.parse(p.t)) / 86_400_000;
    if (days > 0.04 && (q.km - p.km) / days > BIG_JUMP_KM_PER_DAY) notices.push({ kind: "big-jump", tone: "warn", fromSeq: p.seq, toSeq: q.seq, text: `Mileage rose ${kmText(Math.round((q.km - p.km) * 10) / 10)} between scan ${p.seq} and scan ${q.seq}, which is more than ${BIG_JUMP_KM_PER_DAY.toLocaleString("en-GB")} km a day. Worth a look.` });
  }
  const first = points[0];
  const last = points[points.length - 1];
  let perDay: number | null = null;
  if (first && last && last !== first) {
    const days = (Date.parse(last.t) - Date.parse(first.t)) / 86_400_000;
    if (days >= 1 && last.km >= first.km) perDay = Math.round(((last.km - first.km) / days) * 10) / 10;
  }
  return { points, unknownScans, notices, perDay };
}

/* ------------------------------------------------------------------ coding markers */

export type MarkerState = "ours" | "ours-unverified" | "elsewhere" | "unknown";

export interface CodingMarker {
  address: number;
  did: number;
  module: string;
  state: MarkerState;
  /** One plain sentence. Never says who coded a module unless we did it. */
  text: string;
  lastWrite?: { t: string; jobId: string; seq: number };
  changedBetween?: { fromSeq: number; toSeq: number };
}

const when = (t: string): string => `${t.slice(0, 16).replace("T", " ")} UTC`;

/**
 * Per coded block: did we write it, and does it still hold what we wrote?
 *  - `ours`: our last write read back, and every scan since still shows exactly that.
 *  - `elsewhere`: the block differs from what we last wrote, or changed between two scans with no write of ours in between.
 *    We say it changed. We do not say who changed it.
 *  - `unknown`: we never wrote it. It holds whatever it held.
 */
export function codingMarkers(records: readonly HistoryRecord[]): CodingMarker[] {
  interface S { state: MarkerState; expect?: string; seen?: string; seenSeq?: number; lastWrite?: { t: string; jobId: string; seq: number }; changed?: { fromSeq: number; toSeq: number }; module: string }
  const by = new Map<string, S>();
  const get = (a: number, d: number, module: string): S => {
    const k = `${a}:${d}`;
    let s = by.get(k);
    if (!s) by.set(k, (s = { state: "unknown", module }));
    else if (module) s.module = module;
    return s;
  };
  for (const r of records) {
    if (r.kind === "scan") {
      const b = (r as Rec<ScanBody>).body;
      for (const c of b.coding) {
        const name = b.modules.find((m) => m.address === c.address)?.name ?? `Module ${hex2(c.address)}`;
        const s = get(c.address, c.did, name);
        if (s.state === "ours" || s.state === "ours-unverified") {
          if (s.expect !== undefined && c.sha256 !== s.expect) {
            s.state = "elsewhere";
            s.changed = { fromSeq: s.seenSeq ?? r.seq, toSeq: r.seq };
          } else if (s.expect === undefined) {
            // We wrote it but could not read it back then. This is the first look since: take it as the reference, without calling it verified.
            s.expect = c.sha256;
          }
        } else if (s.seen !== undefined && c.sha256 !== s.seen) {
          s.state = "elsewhere";
          s.changed = { fromSeq: s.seenSeq ?? r.seq, toSeq: r.seq };
        }
        s.seen = c.sha256;
        s.seenSeq = r.seq;
      }
    } else if (r.kind === "coding") {
      const b = (r as Rec<CodingBody>).body;
      if (!b.ok) continue;
      const s = get(b.address, b.did, `Module ${hex2(b.address)}`);
      s.lastWrite = { t: r.t, jobId: b.jobId, seq: r.seq };
      if (b.shaAfter) {
        s.state = "ours";
        s.expect = b.shaAfter;
        s.seen = b.shaAfter;
      } else {
        s.state = "ours-unverified";
        delete s.expect;
        delete s.seen;
      }
      s.seenSeq = r.seq;
      delete s.changed;
    }
  }
  return [...by.entries()].map(([k, s]) => {
    const [address, did] = k.split(":").map(Number) as [number, number];
    const m: CodingMarker = { address, did, module: s.module, state: s.state, text: "" };
    if (s.lastWrite) m.lastWrite = s.lastWrite;
    if (s.changed) m.changedBetween = s.changed;
    m.text =
      s.state === "ours" && s.lastWrite
        ? `Last coded by OpenDiag at ${when(s.lastWrite.t)} (job ${s.lastWrite.jobId.slice(0, 8)}). It still holds what we wrote.`
        : s.state === "ours-unverified" && s.lastWrite
          ? `Coded by OpenDiag at ${when(s.lastWrite.t)} (job ${s.lastWrite.jobId.slice(0, 8)}), but it was not read back afterwards, so this is not confirmed.`
          : s.state === "elsewhere"
            ? `${s.lastWrite ? "It no longer holds what OpenDiag last wrote" : "It changed between two scans with no change from OpenDiag"}${s.changed ? ` (between scan ${s.changed.fromSeq} and scan ${s.changed.toSeq})` : ""}. Coded elsewhere or unknown. We cannot say by whom.`
            : "OpenDiag has not coded this. Who set it is unknown.";
    return m;
  }).sort((p, q) => p.address - q.address || p.did - q.did);
}

/* ------------------------------------------------------------------ one reply for the screen */

export interface HistoryView {
  scans: ScanRow[];
  faults: FaultLife[];
  mileage: MileageView;
  markers: CodingMarker[];
  /** Everything else that happened: clears, coding jobs, backups at connect. Newest last. */
  events: { seq: number; t: string; kind: string; text: string; tone: "ok" | "warn" | "alert" | "info" }[];
}

export function historyView(records: readonly HistoryRecord[]): HistoryView {
  const events: HistoryView["events"] = [];
  for (const r of records) {
    if (r.kind === "clear") {
      const b = (r as Rec<ClearBody>).body;
      const n = b.before.reduce((s, m) => s + m.codes.length, 0);
      const fromPlan = b.before.filter((m) => m.source === "plan").reduce((s, m) => s + m.codes.length, 0);
      const planNote = fromPlan > 0 ? ` ${fromPlan} of them are from the clear plan, because that module did not answer in the scan.` : "";
      events.push({ seq: r.seq, t: r.t, kind: "clear", tone: b.ok ? "info" : "warn", text: b.ok ? `Codes cleared by OpenDiag (${b.scope}, ${b.reason}). ${n} code${n === 1 ? "" : "s"} were listed just before, and they are kept in scan ${b.beforeScanId.slice(0, 8)}.${planNote}` : `A clear was tried (${b.scope}) and did not finish: ${b.state}.` });
    } else if (r.kind === "coding") {
      const b = (r as Rec<CodingBody>).body;
      events.push({ seq: r.seq, t: r.t, kind: "coding", tone: b.ok ? "info" : "warn", text: b.ok ? `Coding ${b.kind === "undo" ? "put back" : "changed"} by OpenDiag in module ${hex2(b.address)} (${b.feature}).` : `A coding ${b.kind} was tried in module ${hex2(b.address)} (${b.feature}) and did not finish: ${b.state}.` });
    } else if (r.kind === "backup") {
      const b = r.body as { state: string; message: string };
      events.push({ seq: r.seq, t: r.t, kind: "backup", tone: b.state === "failed" ? "alert" : "ok", text: b.message });
    } else if (r.kind === "note") {
      const b = r.body as NoteBody;
      // A sensor log shows as its own kind of event, with the profile and how long it ran. Older apps show it as a plain note.
      if (b.log) events.push({ seq: r.seq, t: r.t, kind: "log", tone: b.log.stop === "done" || b.log.stop === "stopped" ? "info" : "warn", text: b.text });
      else events.push({ seq: r.seq, t: r.t, kind: "note", tone: "info", text: b.text });
    }
  }
  // Records are in the order they were made. If the computer's clock went back between two of them, say so: the times alone would read as out of order.
  for (let i = 1; i < records.length; i++) {
    const p = records[i - 1] as HistoryRecord;
    const q = records[i] as HistoryRecord;
    if (Date.parse(q.t) < Date.parse(p.t)) events.push({ seq: q.seq, t: q.t, kind: "clock", tone: "warn", text: `This computer's clock went back between record ${p.seq} (${when(p.t)}) and record ${q.seq} (${when(q.t)}). The records are kept in the order they were made.` });
  }
  events.sort((x, y) => x.seq - y.seq);
  return { scans: scanRows(records), faults: faultTimeline(records), mileage: mileageView(records), markers: codingMarkers(records), events };
}
