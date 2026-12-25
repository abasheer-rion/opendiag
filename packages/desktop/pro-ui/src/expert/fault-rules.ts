// Rules for the bare fault table (Fehlerspeicher): the status byte as eight cells, what a row is called, which rows are
// emissions rows, what a filter may hide, and when a code may carry a letter. Plain TypeScript with only type imports, so the window and
// the tests run the same code on plain Node. Nothing here talks to the car.
//
// Wording is ours. The German is public vocabulary used as labels, not text from any maker's tables. The module's own
// reply decides what is on a row; we add a name only where a rule below says we may.
import type { Lang } from "./model.ts";

export type Tone = "ok" | "warn" | "alert" | "neutral";

export interface StatusBit {
  bit: number;
  mask: number;
  /** The short tag on the cell. */
  tag: string;
  en: string;
  de: string;
  /** A set bit here means a test did not finish, which is not a pass. */
  notRun: boolean;
}

/** The eight status bits of a stored code, in the order the standard numbers them (bit 0 first). */
export const STATUS_BITS: readonly StatusBit[] = Object.freeze([
  { bit: 0, mask: 0x01, tag: "TF", en: "test failed", de: "Prüfung fehlgeschlagen", notRun: false },
  { bit: 1, mask: 0x02, tag: "TFC", en: "failed this cycle", de: "in diesem Zyklus fehlgeschlagen", notRun: false },
  { bit: 2, mask: 0x04, tag: "PEN", en: "pending", de: "anstehend", notRun: false },
  { bit: 3, mask: 0x08, tag: "CON", en: "confirmed", de: "bestätigt", notRun: false },
  { bit: 4, mask: 0x10, tag: "NCL", en: "not run since clear", de: "seit Löschen nicht geprüft", notRun: true },
  { bit: 5, mask: 0x20, tag: "FSC", en: "failed since clear", de: "seit Löschen fehlgeschlagen", notRun: false },
  { bit: 6, mask: 0x40, tag: "NCC", en: "not run this cycle", de: "in diesem Zyklus nicht geprüft", notRun: true },
  { bit: 7, mask: 0x80, tag: "WIR", en: "warning lamp requested", de: "Warnlampe angefordert", notRun: false },
] satisfies StatusBit[]);

export interface BitCell {
  bit: number;
  set: boolean;
  tag: string;
  en: string;
  de: string;
  tone: Tone;
}

const hex2 = (n: number): string => (n & 0xff).toString(16).toUpperCase().padStart(2, "0");
export const statusHex = (status: number): string => hex2(status);

/** Eight cells, bit 7 first, so they read left to right like the byte written in binary. */
export function statusCells(status: number): BitCell[] {
  const b = status & 0xff;
  return [...STATUS_BITS].reverse().map((s) => {
    const set = (b & s.mask) !== 0;
    const tone: Tone = !set ? "neutral" : s.bit === 0 ? "alert" : "warn";
    return { bit: s.bit, set, tag: s.tag, en: s.en, de: s.de, tone };
  });
}

/** `0000 1001`: the byte in binary, high nibble first. */
export function statusBin(status: number): string {
  const s = (status & 0xff).toString(2).padStart(8, "0");
  return `${s.slice(0, 4)} ${s.slice(4)}`;
}

export type StateId = "PERMANENT" | "ACTIVE" | "CONFIRMED" | "PENDING" | "SINCE_CLEAR" | "THIS_CYCLE" | "NOT_RUN" | "LAMP" | "PASS";

export const STATE_WORDS: Record<StateId, { en: string; de: string }> = {
  PERMANENT: { en: "PERMANENT", de: "PERMANENT" },
  ACTIVE: { en: "ACTIVE", de: "AKTIV" },
  CONFIRMED: { en: "CONFIRMED", de: "BESTÄTIGT" },
  PENDING: { en: "PENDING", de: "ANSTEHEND" },
  SINCE_CLEAR: { en: "SINCE CLEAR", de: "SEIT LÖSCHEN" },
  THIS_CYCLE: { en: "THIS CYCLE", de: "DIESER ZYKLUS" },
  NOT_RUN: { en: "NOT RUN", de: "NICHT GEPRÜFT" },
  LAMP: { en: "LAMP REQ", de: "LAMPE ANGEF." },
  PASS: { en: "PASS", de: "I.O." },
};

export interface RowState {
  id: StateId;
  tone: Tone;
  /** True only for a status of exactly zero: the test ran, did not fail, and nothing is left over. */
  clean: boolean;
}

/**
 * One word for a status byte. The first line that fits wins, worst first. A byte with a "not run" bit is never
 * a pass: a test that did not finish says nothing about the part. Only 0x00 is `PASS`, and it is the only clean byte.
 */
export function rowState(status: number, permanent = false): RowState {
  const b = status & 0xff;
  if (permanent) return { id: "PERMANENT", tone: "warn", clean: false };
  if (b & 0x01) return { id: "ACTIVE", tone: "alert", clean: false };
  if (b & 0x08) return { id: "CONFIRMED", tone: "warn", clean: false };
  if (b & 0x04) return { id: "PENDING", tone: "warn", clean: false };
  if (b & 0x20) return { id: "SINCE_CLEAR", tone: "warn", clean: false };
  if (b & 0x02) return { id: "THIS_CYCLE", tone: "warn", clean: false };
  if (b & 0x50) return { id: "NOT_RUN", tone: "warn", clean: false };
  if (b & 0x80) return { id: "LAMP", tone: "warn", clean: false };
  return { id: "PASS", tone: "ok", clean: true };
}

export const stateWord = (id: StateId, lang: Lang): string => (lang === "orig" ? STATE_WORDS[id].de : lang === "en" ? STATE_WORDS[id].en : id === "PERMANENT" ? "PERMANENT" : `${STATE_WORDS[id].en}  ${STATE_WORDS[id].de}`);

/* ----------------------------------------------------------------- letters and emissions */

/**
 * Modules whose 3-byte codes follow the SAE layout (the first two bytes make a letter and four digits): the engine
 * computer at 0x12 and the emissions addresses 0x7E0 to 0x7EF. Every other module keeps its own numbering, and the same
 * three bytes there mean something we do not know. They get no letter.
 */
export function usesSaeLetters(address: number): boolean {
  return address === 0x12 || (address >= 0x7e0 && address <= 0x7ef) || address === 0x7df;
}

/** What the module list gives for one stored code. Mirrors the reply of the faults channel, with only what the table needs. */
export interface FaultIn {
  code: string;
  raw: string;
  status: number;
  permanent: boolean;
  text: string;
  textKnown: boolean;
  source?: "uds" | "obd-permanent";
}

export interface FaultView {
  /** The 3 bytes the module sent, `9C 4A 10`. For a permanent entry that came from the emissions list, the code itself. */
  hex: string;
  /** `P0301` when the code is on the SAE layout, else empty. Never a guess. */
  letter: string;
  mapped: boolean;
  statusHex: string;
  cells: BitCell[];
  state: RowState;
  /** Our English line, only where the code is mapped and we have a line for exactly this code. */
  en: string;
  /** Our German line. We hold none, so it is empty, and the table says so. */
  de: string;
  emissions: boolean;
  /** A row of the airbag module. A filter never hides it, whatever the text or the switch says. */
  safety: boolean;
  /** The rest of the key for expanding and for remembering a row. */
  key: string;
}

/** The airbag control module. Same address as the rules file and the core investigator (a test keeps the three equal). */
const isAirbagModule = (address: number): boolean => address === 0x01;

const RAW3 = /^[0-9A-Fa-f]{6}$/;
const spaced = (raw: string): string => (RAW3.test(raw) ? (raw.toUpperCase().match(/../g) ?? []).join(" ") : raw);

/**
 * One row of the table. A letter and a line of text are shown only for a code on the SAE layout (an engine computer
 * code, or one from the emissions list). On any other module the three bytes are shown as bytes and the code column
 * says nothing more: a letter would be a guess that looks like a fact.
 */
export function faultView(address: number, f: FaultIn): FaultView {
  const mapped = f.permanent || f.source === "obd-permanent" || usesSaeLetters(address);
  const letter = mapped && /^[PCBU][0-9A-F]{4}$/.test(f.code) ? f.code : "";
  const emissions = f.permanent || (letter.startsWith("P") && mapped) || ((f.status & 0x80) !== 0 && mapped);
  const known = mapped && f.textKnown;
  return {
    hex: spaced(f.raw),
    letter,
    mapped,
    statusHex: hex2(f.status),
    cells: statusCells(f.status),
    state: rowState(f.status, f.permanent),
    en: known ? f.text : "",
    de: "",
    emissions,
    safety: isAirbagModule(address),
    key: `${address}:${f.raw.toUpperCase()}`,
  };
}

/** The text cell for the chosen language. Never empty: it says what is missing. */
export function textCell(v: FaultView, lang: Lang): { text: string; known: boolean } {
  if (!v.mapped) return { text: "unmapped: bytes only", known: false };
  if (lang === "orig") return { text: v.de || "kein Text", known: v.de !== "" };
  if (v.en) return { text: v.en, known: true };
  return { text: lang === "both" ? "no text  kein Text" : "no text", known: false };
}

/* ----------------------------------------------------------------- filtering */

export interface FilterOpts {
  /** Matches the hex, the letter code, either language's state word and either language's text. Case does not matter. */
  text: string;
  /** Only rows that are failing now or are permanent. Emissions rows still show. */
  onlyActive: boolean;
}

export interface Filtered {
  shown: FaultView[];
  /** Rows the filter took out. */
  hidden: number;
  /** Emissions and airbag rows the filter would have taken out and did not. */
  pinned: number;
}

const norm = (s: string): string => s.toLowerCase().replace(/\s+/g, "");

function matchesText(v: FaultView, q: string): boolean {
  const n = norm(q);
  if (!n) return true;
  return [v.hex, v.letter, v.statusHex, STATE_WORDS[v.state.id].en, STATE_WORDS[v.state.id].de, v.en, v.de].some((x) => norm(x).includes(n));
}

/**
 * A view filter. It can take rows off the screen and nothing else. A row that is an emissions row (the list the engine
 * computer keeps, a permanent entry, a lamp request on an emissions code), or any row of the airbag module, is always kept,
 * whatever the text or the switch says. That is a rule of the table and has no setting.
 */
export function filterFaults(rows: readonly FaultView[], o: FilterOpts): Filtered {
  const shown: FaultView[] = [];
  let hidden = 0;
  let pinned = 0;
  for (const v of rows) {
    const pass = matchesText(v, o.text) && (!o.onlyActive || v.state.id === "ACTIVE" || v.state.id === "PERMANENT");
    if (pass) shown.push(v);
    else if (v.emissions || v.safety) {
      shown.push(v);
      pinned++;
    } else hidden++;
  }
  return { shown, hidden, pinned };
}

/* ----------------------------------------------------------------- what this window saw, and when */

export interface Seen {
  first: number;
  last: number;
  /** Reads of this module's list in which the code was present. */
  reads: number;
  /** The latest read did not list it. A cleared code sits here until it comes back. */
  away: boolean;
  /** Times it was gone and came back. */
  back: number;
}

export interface SeenBook {
  /** How many reads of the list were made. */
  reads: number;
  codes: Record<string, Seen>;
}

export const emptyBook = (): SeenBook => ({ reads: 0, codes: {} });

/**
 * Records one read. A code present gets its last time and count moved on, a new one gets a first time, one that was
 * listed before and is not now is marked away, and an away code that is listed again counts as back. The times are
 * this window's clock: the module does not tell us when it set a code.
 */
export function noteRead(book: SeenBook, keys: readonly string[], t: number): SeenBook {
  const now = new Set(keys);
  const codes: Record<string, Seen> = {};
  for (const [k, s] of Object.entries(book.codes)) codes[k] = now.has(k) ? s : { ...s, away: true };
  for (const k of now) {
    const s = codes[k];
    codes[k] = s ? { ...s, last: t, reads: s.reads + 1, away: false, back: s.back + (s.away ? 1 : 0) } : { first: t, last: t, reads: 1, away: false, back: 0 };
  }
  return { reads: book.reads + 1, codes };
}

/* ----------------------------------------------------------------- the raw reply */

/** The module's 0x19 reply, grouped the way it is built: the 0x59 byte, the sub-function, the availability byte, then one 4-byte record per code. */
export function rawReplyLines(rawHex: string): string[] {
  const bytes = rawHex.trim() ? rawHex.trim().split(/\s+/) : [];
  if (bytes.length === 0) return [];
  const out = [`59 ${bytes.slice(0, 2).join(" ")}  reply, sub-function, availability`];
  for (let i = 2; i < bytes.length; i += 4) {
    const rec = bytes.slice(i, i + 4);
    out.push(rec.length === 4 ? `   ${rec.slice(0, 3).join(" ")} | ${rec[3]}  code | status` : `   ${rec.join(" ")}  short record, ${rec.length} of 4 bytes`);
  }
  return out;
}
