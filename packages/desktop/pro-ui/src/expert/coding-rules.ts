// Rules for the coding view (Codierung) of one module: a block as bytes and as bits, the bytes a pack names and the ones it does
// not, a diff against any saved copy, a checksum self-test, and a draft that lives in this window's memory and nowhere else.
// Plain TypeScript with only sibling imports, so the window, the main process and the tests run the same code on plain Node.
//
// Look only. Nothing here talks to the car, and nothing here builds a request. A draft is a what-if on a copy of the bytes:
// no function in this file, and no call in the pane that uses it, hands a draft to the bridge.

const hex2 = (n: number): string => (n & 0xff).toString(16).toUpperCase().padStart(2, "0");
const hex4 = (n: number): string => (n & 0xffff).toString(16).toUpperCase().padStart(4, "0");
export const byteHex = hex2;
export const didHex4 = hex4;

/** Bytes of a hex string such as `00 1A FF`. Anything that is not a pair of hex digits ends the list. */
export function bytesOf(hex: string): number[] {
  const out: number[] = [];
  for (const t of hex.trim().split(/\s+/)) {
    if (!/^[0-9A-Fa-f]{2}$/.test(t)) break;
    out.push(parseInt(t, 16));
  }
  return out;
}
export const hexOf = (b: readonly number[]): string => b.map(hex2).join(" ");

/* ----------------------------------------------------------------- what main sends */

/** A checksum a pack names for a block. `from` and `to` are the bytes it covers, both included. */
export interface ChecksumDef {
  kind: "crc16_ccitt_false" | "sum8";
  from: number;
  to: number;
  at: number;
  len: number;
}

/** The setting a pack finds in a block. `bit` counts from the low bit of the last byte it spans. */
export interface FieldDef {
  byte: number;
  bit: number;
  bits: number;
  label: string;
  values: { raw: number; label: string }[];
}

export interface BlockView {
  featureId: string;
  did: number;
  length: number;
  label: string;
  module: number;
  confidence: string;
  simulatorOnly: boolean;
  /** The bytes as the module gave them now. Empty when it did not. */
  hex: string;
  error?: string;
  /** The setting the pack finds here. A block read by hand has none. */
  field?: FieldDef;
  checksum?: ChecksumDef;
  /** The pack's default for the setting, or null when the pack names none. */
  defaultRaw: number | null;
  fieldRaw: number | null;
  /** The pack names this block for this module. A block typed in by hand has no entry. */
  hasEntry: boolean;
}

export interface BackupBlock {
  did: number;
  len: number;
  hex: string;
}

export interface BackupView {
  id: string;
  seq: number;
  label: string;
  created: string;
  vin: string;
  /** The copy is of this car. A copy of another car is shown and labelled, never compared by accident. */
  vinMatch: boolean;
  /** Made from a real car (a pack for a real car), not from the simulator. */
  real: boolean;
  /** The two reads matched when the copy was made. */
  verified: boolean;
  /** The copy's own hash holds. */
  hashOk: boolean;
  blocks: BackupBlock[];
}

export interface CodingViewReply {
  at: number;
  target: number;
  vin: string;
  protectedModule: boolean;
  protectedWhy: string;
  blocks: BlockView[];
  backups: BackupView[];
  /** Files in the vault that could not be read or did not verify. */
  badFiles: number;
}

/* ----------------------------------------------------------------- checksums */

/** CRC-16 with polynomial 0x1021, start value 0xFFFF, no reflection, no final xor (the one called CCITT-FALSE). */
export function crc16(data: readonly number[]): number {
  let crc = 0xffff;
  for (const byte of data) {
    crc ^= (byte & 0xff) << 8;
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
export const sum8 = (data: readonly number[]): number => data.reduce((s, b) => (s + b) & 0xff, 0);

export function checksumOf(def: ChecksumDef, bytes: readonly number[]): number {
  const covered = bytes.slice(def.from, def.to + 1);
  return def.kind === "crc16_ccitt_false" ? crc16(covered) : sum8(covered);
}

export interface Check {
  ok: boolean;
  expected: number;
  actual: number;
  /** The block is too short to hold the covered bytes or the stored value. */
  short: boolean;
}

/** Does the stored value match the bytes it covers? Big endian, as the packs store it. */
export function checkBlock(def: ChecksumDef, bytes: readonly number[]): Check {
  if (bytes.length < def.at + def.len || bytes.length <= def.to) return { ok: false, expected: 0, actual: 0, short: true };
  let actual = 0;
  for (let i = 0; i < def.len; i++) actual = actual * 256 + (bytes[def.at + i] as number);
  const expected = checksumOf(def, bytes);
  return { ok: expected === actual, expected, actual, short: false };
}

export const checkWord = (c: Check, def: ChecksumDef): string => {
  const w = def.len * 2;
  const h = (n: number) => n.toString(16).toUpperCase().padStart(w, "0");
  return c.short ? "block too short" : c.ok ? `OK  ${h(c.actual)}` : `FAIL  stored ${h(c.actual)}  computed ${h(c.expected)}`;
};

/* ----------------------------------------------------------------- what each byte is */

export type Role = "stored" | "field" | "covered" | "free";

/**
 * What a pack says about byte `i`: the stored checksum (locked), the byte that holds the setting, a byte the checksum covers,
 * or nothing. The checksum range is tagged and locked: a draft cannot change the stored bytes directly.
 */
export function roleOf(i: number, field: FieldDef | undefined, sum: ChecksumDef | undefined): Role {
  if (sum && i >= sum.at && i < sum.at + sum.len) return "stored";
  if (field && i >= field.byte && i < field.byte + Math.ceil((field.bit + field.bits) / 8)) return "field";
  if (sum && i >= sum.from && i <= sum.to) return "covered";
  return "free";
}

export const ROLE_WORD: Record<Role, string> = { stored: "checksum, locked", field: "setting", covered: "covered by the checksum", free: "unknown" };

export interface Cell {
  /** 7 down to 0. */
  bit: number;
  set: boolean;
  /** Named where the pack names it, else `bit n unknown`. */
  name: string;
  named: boolean;
}

/**
 * Eight cells of byte `i`, high bit first. A bit is named only when the pack's setting covers it. The setting is counted
 * from the low bit of the last byte it spans, so a setting that spans two bytes names bits in both.
 */
export function bitCells(i: number, value: number, field: FieldDef | undefined): Cell[] {
  const out: Cell[] = [];
  const span = field ? Math.ceil((field.bit + field.bits) / 8) : 0;
  for (let bit = 7; bit >= 0; bit--) {
    const set = (value & (1 << bit)) !== 0;
    if (field && i >= field.byte && i < field.byte + span) {
      const g = (field.byte + span - 1 - i) * 8 + bit;
      if (g >= field.bit && g < field.bit + field.bits) {
        out.push({ bit, set, name: `${field.label} bit ${g - field.bit}`, named: true });
        continue;
      }
    }
    out.push({ bit, set, name: `bit ${bit} unknown`, named: false });
  }
  return out;
}

/** The setting's value in these bytes, or undefined if they are too short. */
export function fieldValue(bytes: readonly number[], f: FieldDef): number | undefined {
  const span = Math.ceil((f.bit + f.bits) / 8);
  if (bytes.length < f.byte + span) return undefined;
  let v = 0;
  for (let i = 0; i < span; i++) v = v * 256 + (bytes[f.byte + i] as number);
  return Math.floor(v / 2 ** f.bit) % 2 ** f.bits;
}

/** The bytes with the setting put to `raw`. Memory only: a what-if copy, never a request. */
export function setField(bytes: readonly number[], f: FieldDef, raw: number): number[] {
  const span = Math.ceil((f.bit + f.bits) / 8);
  if (bytes.length < f.byte + span || raw < 0 || raw >= 2 ** f.bits) return [...bytes];
  const out = [...bytes];
  let v = 0;
  for (let i = 0; i < span; i++) v = v * 256 + (out[f.byte + i] as number);
  const unit = 2 ** f.bit;
  v = v - (Math.floor(v / unit) % 2 ** f.bits) * unit + raw * unit;
  for (let i = span - 1; i >= 0; i--) {
    out[f.byte + i] = v % 256;
    v = Math.floor(v / 256);
  }
  return out;
}

/** The live block with only the setting at the pack's default and a fresh checksum. Not a block from any car. */
export function defaultBytes(b: Pick<BlockView, "hex" | "field" | "checksum" | "defaultRaw">): number[] | undefined {
  const live = bytesOf(b.hex);
  if (!live.length || b.defaultRaw === null || !b.field) return undefined;
  const moved = setField(live, b.field, b.defaultRaw);
  if (!b.checksum) return moved;
  return recompute({ did: 0, base: moved, bytes: moved }, b.checksum).bytes as number[];
}

export interface GridRow {
  offset: string;
  cells: { i: number; hex: string }[];
  ascii: string;
}

/** 16 bytes a row. */
export function gridRows(bytes: readonly number[]): GridRow[] {
  const rows: GridRow[] = [];
  for (let at = 0; at < bytes.length; at += 16) {
    const part = bytes.slice(at, at + 16);
    rows.push({ offset: hex4(at), cells: part.map((b, k) => ({ i: at + k, hex: hex2(b) })), ascii: part.map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".")).join("") });
  }
  return rows;
}

/* ----------------------------------------------------------------- diff */

export interface ByteDiff {
  offset: number;
  a: number | undefined;
  b: number | undefined;
  /** Bits that differ, high first. Empty when one side has no byte there. */
  bits: number[];
}

/** Every offset where the two lists differ, a missing byte counting as a difference. */
export function diffBytes(a: readonly number[], b: readonly number[]): ByteDiff[] {
  const out: ByteDiff[] = [];
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    const bits: number[] = [];
    if (x !== undefined && y !== undefined) for (let k = 7; k >= 0; k--) if (((x ^ y) >> k) & 1) bits.push(k);
    out.push({ offset: i, a: x, b: y, bits });
  }
  return out;
}

export type CompareId = "none" | "live" | "default" | `backup:${string}`;

export interface Compared {
  id: CompareId;
  label: string;
  bytes: number[] | undefined;
  /** Why there is nothing to compare, or a note about the source. */
  note: string;
}

/** The bytes of the chosen comparison source for one block, with a plain label. */
export function compareSource(id: CompareId, block: BlockView, backups: readonly BackupView[]): Compared {
  if (id === "none") return { id, label: "nothing", bytes: undefined, note: "" };
  if (id === "live") {
    const b = bytesOf(block.hex);
    return { id, label: "live", bytes: b.length ? b : undefined, note: b.length ? "" : "the module did not give this block now" };
  }
  if (id === "default") {
    const b = defaultBytes(block);
    return { id, label: "pack default", bytes: b, note: b ? "the live block with only the setting at the pack's default and a fresh checksum. Not a block from any car." : "no pack default, or the live block was not read" };
  }
  const bk = backups.find((x) => `backup:${x.id}` === id);
  const blk = bk?.blocks.find((x) => x.did === block.did);
  if (!bk || !blk) return { id, label: "backup", bytes: undefined, note: "that copy has no such block" };
  return { id, label: `backup #${bk.seq}`, bytes: bytesOf(blk.hex), note: bk.vinMatch ? "" : "a copy of another car" };
}

/* ----------------------------------------------------------------- the draft: memory only */

/**
 * A draft of one block: the bytes as they were when it began, and the bytes as the owner moved them. It exists in this
 * window's memory. It is never put into a request: the bridge has no call that takes bytes of a block, and nothing here
 * could serialise one into a channel.
 */
export interface Draft {
  did: number;
  base: readonly number[];
  bytes: readonly number[];
}

export const startDraft = (did: number, bytes: readonly number[]): Draft => ({ did, base: [...bytes], bytes: [...bytes] });
export const draftChanged = (d: Draft): number[] => d.bytes.flatMap((b, i) => (b !== d.base[i] ? [i] : []));

export interface DraftResult {
  draft: Draft;
  /** Why nothing changed, or a note. Empty when it worked. */
  note: string;
}

function lockedNote(i: number, sum: ChecksumDef | undefined): string {
  return sum && i >= sum.at && i < sum.at + sum.len ? "that byte is the stored checksum and is locked. Recompute it instead." : "";
}

export function setByte(d: Draft, i: number, value: number, sum?: ChecksumDef): DraftResult {
  if (!Number.isInteger(i) || i < 0 || i >= d.bytes.length) return { draft: d, note: "no such byte" };
  if (!Number.isInteger(value) || value < 0 || value > 0xff) return { draft: d, note: "a byte is 00 to FF" };
  const lock = lockedNote(i, sum);
  if (lock) return { draft: d, note: lock };
  if (d.bytes[i] === value) return { draft: d, note: "" };
  const bytes = [...d.bytes];
  bytes[i] = value;
  return { draft: { ...d, bytes }, note: "" };
}

export function flipBit(d: Draft, i: number, bit: number, sum?: ChecksumDef): DraftResult {
  if (!Number.isInteger(i) || i < 0 || i >= d.bytes.length || !Number.isInteger(bit) || bit < 0 || bit > 7) return { draft: d, note: "no such bit" };
  return setByte(d, i, (d.bytes[i] as number) ^ (1 << bit), sum);
}

export const revertByte = (d: Draft, i: number): Draft => (i >= 0 && i < d.bytes.length && d.bytes[i] !== d.base[i] ? { ...d, bytes: d.bytes.map((b, k) => (k === i ? (d.base[i] as number) : b)) } : d);
export const revertAll = (d: Draft): Draft => ({ ...d, bytes: [...d.base] });

/** Puts the computed checksum into the draft's stored bytes. This is the only way those bytes change, and it is memory only. */
export function recompute(d: Draft, sum: ChecksumDef): Draft {
  if (d.bytes.length < sum.at + sum.len || d.bytes.length <= sum.to) return d;
  const v = checksumOf(sum, d.bytes);
  const bytes = [...d.bytes];
  for (let i = 0; i < sum.len; i++) bytes[sum.at + i] = (v >> (8 * (sum.len - 1 - i))) & 0xff;
  return { ...d, bytes };
}

/** Parses a typed byte: one or two hex digits. */
export function parseByte(text: string): number | undefined {
  const t = text.trim().replace(/^0x/i, "");
  return /^[0-9A-Fa-f]{1,2}$/.test(t) ? parseInt(t, 16) : undefined;
}

/* ----------------------------------------------------------------- the self-test */

export const REAL_BLOCKS_NEEDED = 7;

export interface Vector {
  name: string;
  got: number;
  want: number;
  ok: boolean;
}

/**
 * Known answers for the two checksums, worked out by hand or taken from the public catalogue of CRC parameters
 * (CRC-16/CCITT-FALSE of the ASCII digits 1 to 9 is 0x29B1). If one of them fails, nothing else on the panel is trusted.
 */
export function vectors(): Vector[] {
  const digits = [0x31, 0x32, 0x33, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39];
  const v = (name: string, got: number, want: number): Vector => ({ name, got, want, ok: got === want });
  return [
    v("crc16 ccitt-false, 123456789", crc16(digits), 0x29b1),
    v("crc16 ccitt-false, empty", crc16([]), 0xffff),
    v("crc16 ccitt-false, one zero byte", crc16([0]), 0xe1f0),
    v("sum8, FF 01", sum8([0xff, 0x01]), 0x00),
    v("sum8, 1 to 10", sum8([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), 55),
  ];
}

export interface TestedBlock {
  where: string;
  did: number;
  real: boolean;
  check: Check;
  def: ChecksumDef;
}

export interface SelfTest {
  vectors: Vector[];
  vectorsOk: boolean;
  blocks: TestedBlock[];
  /** Blocks that have a checksum to test. */
  stored: number;
  passed: number;
  /** Real-car blocks that passed, and how many are needed before a checksum rule may be called proven. */
  realPassed: number;
  realFailed: number;
  need: number;
  proven: boolean;
  /** One line for the panel. */
  line: string;
}

/**
 * The checksum self-test over every block this window holds: the live blocks and every block of every saved copy that a pack
 * gives a checksum for. A rule counts as proven only when the known answers hold and `need` real-car blocks have passed with
 * none failing. The number seven is a proposal that waits for the owner's answer.
 */
export function selfTest(blocks: readonly BlockView[], backups: readonly BackupView[]): SelfTest {
  const vs = vectors();
  const vectorsOk = vs.every((x) => x.ok);
  const tested: TestedBlock[] = [];
  const defs = new Map<number, ChecksumDef>(blocks.flatMap((b) => (b.checksum ? [[b.did, b.checksum] as const] : [])));
  for (const b of blocks) {
    const bytes = bytesOf(b.hex);
    if (b.checksum && bytes.length) tested.push({ where: `live ${didHex4(b.did)}`, did: b.did, real: !b.simulatorOnly, check: checkBlock(b.checksum, bytes), def: b.checksum });
  }
  for (const bk of backups) {
    for (const blk of bk.blocks) {
      const def = defs.get(blk.did);
      if (!def) continue;
      tested.push({ where: `backup #${bk.seq} ${didHex4(blk.did)}`, did: blk.did, real: bk.real, check: checkBlock(def, bytesOf(blk.hex)), def });
    }
  }
  const passed = tested.filter((t) => t.check.ok).length;
  const realPassed = tested.filter((t) => t.real && t.check.ok).length;
  const realFailed = tested.filter((t) => t.real && !t.check.ok).length;
  const proven = vectorsOk && realPassed >= REAL_BLOCKS_NEEDED && realFailed === 0;
  const line = !vectorsOk
    ? "a known answer failed: no checksum on this panel is trusted"
    : `${passed} of ${tested.length} stored blocks pass  real-car blocks ${realPassed} of ${REAL_BLOCKS_NEEDED} needed${realFailed ? `  ${realFailed} real FAILED` : ""}  ${proven ? "rule proven" : "no proven checksum rule"}`;
  return { vectors: vs, vectorsOk, blocks: tested, stored: tested.length, passed, realPassed, realFailed, need: REAL_BLOCKS_NEEDED, proven, line };
}

/* ----------------------------------------------------------------- why a draft cannot become a job */

export interface EditFacts {
  stage: "simulator" | "car" | undefined;
  /** The merged gate's own words, straight from the status. */
  safeMode?: { state: string; label: string; line: string };
  realCarMode: boolean;
  stageMessage: string;
  carLock?: { state: string; message: string };
  protectedModule: boolean;
  protectedWhy: string;
  hasEntry: boolean;
  proven: boolean;
  realPassed: number;
}

export interface Reason {
  id: "build" | "safe-mode" | "real-car" | "entry" | "protected" | "lock" | "checksum";
  text: string;
}

/**
 * Every reason this draft cannot be sent as a change, in the gate's own wording where the gate has words: the safe mode
 * line, the real car line, the protected module's reason and the lock's sentence come from the status the app returned,
 * not from text written here. The first reason is ours and always there: this build has no "make a job from this draft".
 */
export function writeReasons(f: EditFacts): Reason[] {
  const out: Reason[] = [{ id: "build", text: "this build cannot turn a draft into a change. The draft stays in this window. A change goes through Coding in Simple." }];
  if (f.safeMode && f.safeMode.state !== "armed") out.push({ id: "safe-mode", text: `${f.safeMode.label}. ${f.safeMode.line}` });
  if (f.stage === "car" && !f.realCarMode) out.push({ id: "real-car", text: f.stageMessage });
  if (f.protectedModule) out.push({ id: "protected", text: f.protectedWhy || "this module is protected and read only" });
  if (!f.hasEntry) out.push({ id: "entry", text: "no coding entry covers this block, so it is read only here." });
  if (f.carLock && (f.carLock.state === "other" || f.carLock.state === "waiting")) out.push({ id: "lock", text: f.carLock.message || "another Pro window holds this car." });
  if (!f.proven) out.push({ id: "checksum", text: `no proven checksum rule: ${f.realPassed} of ${REAL_BLOCKS_NEEDED} real-car blocks have been read and passed.` });
  return out;
}
