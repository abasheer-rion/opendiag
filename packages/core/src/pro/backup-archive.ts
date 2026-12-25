import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import { MIN_PASSPHRASE, passphraseCheck } from "./passphrase.ts";
import type { Anchor, HistoryRecord } from "./history-store.ts";
import type { VaultEntry } from "./vault.ts";

/**
 * The encrypted backup file. One file, made on this computer, opened with a passphrase only the owner knows.
 *
 * Layout (all numbers big-endian). Everything before the ciphertext is the "header" and is covered by the GCM tag as
 * additional data, so a changed byte anywhere in it, in the ciphertext or in the tag makes opening fail:
 *
 *    0   4  "ODBK"
 *    4   1  format version (1)
 *    5   1  flags (bit 0: the history is inside)
 *    6   1  key method (1 = scrypt)
 *    7   1  log2 of scrypt N (17 now; opening accepts 15 to 18)
 *    8   1  scrypt r (8)
 *    9   1  scrypt p (1)
 *   10   2  zero
 *   12  16  salt, random per file
 *   28  12  nonce, random per file
 *   40   4  length M of the label block
 *   44   M  label block: JSON, readable without the passphrase and covered by the tag. Holds a car number hash, a label,
 *           counts, the app version and the time. No car number, no codes, no coding bytes.
 *  44+M  4  length C of the ciphertext
 *  48+M  C  AES-256-GCM of the gzip of the JSON content
 * 48+M+C 16 GCM tag
 *
 * The file must be exactly that long: a cut file and a file with extra bytes are both refused.
 * The passphrase is never stored, logged or sent. A lost passphrase is a lost file: there is no recovery.
 */

export const ARCHIVE_MAGIC = "ODBK";
export const ARCHIVE_VERSION = 1;
export const KDF_LOG_N = 17;
export const KDF_MIN_LOG_N = 15;
export const KDF_MAX_LOG_N = 18;
const SALT = 16;
const IV = 12;
const TAG = 16;
const FIXED = 44;
const MAX_META = 4096;
/** Largest file or content this reads. A guard against a file made to exhaust memory. */
export const MAX_ARCHIVE_BYTES = 256 * 1024 * 1024;

export class ArchiveError extends Error {
  readonly code: "format" | "version" | "limits" | "open" | "weak" | "content";
  constructor(message: string, code: ArchiveError["code"]) {
    super(message);
    this.name = "ArchiveError";
    this.code = code;
  }
}

/** The one message for a wrong passphrase, a changed file and a damaged file: the tag cannot tell them apart, and a different message would help a guesser. */
export const OPEN_FAILED = "That passphrase does not open this file, or the file was changed or damaged. Nothing was imported.";

export interface ArchiveMeta {
  format: "opendiag-backup";
  version: 1;
  /** One-way short hash of the car number. Not a secret: a guessed number can be checked against it. */
  vinHash: string;
  label: string;
  backups: number;
  historyRecords: number;
  appVersion: string;
  created: string;
}

export interface ArchivePlain {
  schema: 1;
  vin: string;
  /** Whole vault entries, as saved, so each one can be checked against the hash it carries. */
  entries: VaultEntry[];
  history?: { records: HistoryRecord[]; anchor?: Anchor };
}

export const vinHash = (vin: string): string => createHash("sha256").update(`opendiag-archive-v1\0${vin}`, "utf8").digest("hex").slice(0, 16);

export interface SealOptions {
  /** Test only: a cheaper key method. The real default is 2^17. */
  logN?: number;
  /** Test only: fixed salt and nonce, for a known-answer test. */
  random?: (n: number) => Buffer;
}

const derive = (pass: Buffer, salt: Buffer, logN: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const N = 2 ** logN;
    scrypt(pass, salt, 32, { N, r: 8, p: 1, maxmem: 160 * N * 8 + 64 * 1024 * 1024 }, (e, k) => (e ? reject(e) : resolve(k)));
  });

const passBytes = (p: string): Buffer => Buffer.from(p.normalize("NFKC"), "utf8");

function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n, 0);
  return b;
}

/** Makes the file. The caller checks the passphrase with `passphraseCheck` first; this refuses a weak one too. */
export async function sealArchive(plain: ArchivePlain, meta: ArchiveMeta, passphrase: string, o: SealOptions = {}): Promise<Buffer> {
  const pc = passphraseCheck(passphrase);
  if (!pc.ok) throw new ArchiveError(pc.problems[0] ?? "Choose a longer passphrase.", "weak");
  const logN = o.logN ?? KDF_LOG_N;
  const rnd = o.random ?? randomBytes;
  const salt = rnd(SALT);
  const iv = rnd(IV);
  const metaBytes = Buffer.from(JSON.stringify(meta), "utf8");
  if (metaBytes.length > MAX_META) throw new ArchiveError("The label block is too long.", "limits");
  const body = gzipSync(Buffer.from(JSON.stringify(plain), "utf8"));
  if (body.length > MAX_ARCHIVE_BYTES) throw new ArchiveError("This backup is larger than a backup file may be.", "limits");
  const flags = plain.history ? 1 : 0;
  const head = Buffer.concat([Buffer.from(ARCHIVE_MAGIC, "ascii"), Buffer.from([ARCHIVE_VERSION, flags, 1, logN, 8, 1, 0, 0]), salt, iv, u32(metaBytes.length), metaBytes, u32(body.length)]);
  const pass = passBytes(passphrase);
  let key: Buffer | undefined;
  try {
    key = await derive(pass, salt, logN);
    const c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(head);
    const ct = Buffer.concat([c.update(body), c.final()]);
    return Buffer.concat([head, ct, c.getAuthTag()]);
  } finally {
    pass.fill(0);
    key?.fill(0);
    body.fill(0);
  }
}

interface Parsed {
  flags: number;
  logN: number;
  salt: Buffer;
  iv: Buffer;
  meta: ArchiveMeta;
  head: Buffer;
  ct: Buffer;
  tag: Buffer;
}

function parse(bytes: Uint8Array): Parsed {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length > MAX_ARCHIVE_BYTES) throw new ArchiveError("This file is larger than a backup file may be.", "limits");
  if (b.length < FIXED + 4 + TAG || b.subarray(0, 4).toString("ascii") !== ARCHIVE_MAGIC) throw new ArchiveError("This is not an OpenDiag backup file.", "format");
  if (b[4] !== ARCHIVE_VERSION) throw new ArchiveError(`This backup file is version ${b[4]}. This app opens version ${ARCHIVE_VERSION}.`, "version");
  if (b[6] !== 1) throw new ArchiveError("This backup file uses a key method this app does not know.", "version");
  const logN = b[7] as number;
  if ((b[5] as number) & ~1 || b[8] !== 8 || b[9] !== 1 || b[10] !== 0 || b[11] !== 0) throw new ArchiveError("This is not an OpenDiag backup file, or it is damaged.", "format");
  if (logN < 1 || logN > KDF_MAX_LOG_N) throw new ArchiveError("The file asks for key settings this app refuses.", "limits");
  const mLen = b.readUInt32BE(40);
  if (mLen > MAX_META || FIXED + mLen + 4 > b.length) throw new ArchiveError("This backup file is cut short or damaged.", "format");
  const cLen = b.readUInt32BE(FIXED + mLen);
  const total = FIXED + mLen + 4 + cLen + TAG;
  if (b.length < total) throw new ArchiveError("This backup file is cut short. Nothing was imported.", "format");
  if (b.length > total) throw new ArchiveError("This backup file has extra bytes after its end, so it is not the file that was saved. Nothing was imported.", "format");
  let meta: ArchiveMeta;
  try {
    meta = JSON.parse(b.subarray(FIXED, FIXED + mLen).toString("utf8")) as ArchiveMeta;
  } catch {
    throw new ArchiveError("The label block of this backup file is damaged.", "format");
  }
  if (meta?.format !== "opendiag-backup" || meta.version !== 1 || typeof meta.vinHash !== "string" || !Number.isInteger(meta.backups) || !Number.isInteger(meta.historyRecords)) throw new ArchiveError("The label block of this backup file is damaged.", "format");
  return { flags: b[5] as number, logN, salt: b.subarray(12, 28), iv: b.subarray(28, 40), meta, head: b.subarray(0, FIXED + mLen + 4), ct: b.subarray(FIXED + mLen + 4, total - TAG), tag: b.subarray(total - TAG, total) };
}

/**
 * The label block, without the passphrase. NOT proven yet: nothing has checked the tag, so a changed file can show a changed
 * label here. Use it to say which file this is, never to trust it. `openArchive` is the check.
 */
export function peekArchive(bytes: Uint8Array): ArchiveMeta {
  return parse(bytes).meta;
}

export interface OpenOptions {
  /** Test only: accept a cheaper key method. The app uses the default floor of 2^15. */
  minLogN?: number;
}

/** Decrypts and checks the tag. Any failure is `OPEN_FAILED` or a plain format message. Returns nothing on failure. */
export async function openArchive(bytes: Uint8Array, passphrase: string, o: OpenOptions = {}): Promise<{ meta: ArchiveMeta; plain: ArchivePlain }> {
  const p = parse(bytes);
  if (p.logN < (o.minLogN ?? KDF_MIN_LOG_N)) throw new ArchiveError("The file asks for weaker key settings than this app accepts. Nothing was imported.", "limits");
  if (typeof passphrase !== "string" || passphrase.length === 0 || passphrase.length > 1024) throw new ArchiveError(OPEN_FAILED, "open");
  const pass = passBytes(passphrase);
  let key: Buffer | undefined;
  let body: Buffer | undefined;
  try {
    key = await derive(pass, p.salt, p.logN);
    const d = createDecipheriv("aes-256-gcm", key, p.iv);
    d.setAAD(p.head);
    d.setAuthTag(p.tag);
    try {
      body = Buffer.concat([d.update(p.ct), d.final()]);
    } catch {
      throw new ArchiveError(OPEN_FAILED, "open");
    }
    let plain: ArchivePlain;
    try {
      plain = JSON.parse(gunzipSync(body, { maxOutputLength: MAX_ARCHIVE_BYTES }).toString("utf8")) as ArchivePlain;
    } catch {
      throw new ArchiveError("The file opened but its contents are not readable. Nothing was imported.", "content");
    }
    if (plain?.schema !== 1 || typeof plain.vin !== "string" || !Array.isArray(plain.entries)) throw new ArchiveError("The file opened but its contents are not a backup. Nothing was imported.", "content");
    if (vinHash(plain.vin) !== p.meta.vinHash || plain.entries.length !== p.meta.backups || (plain.history?.records.length ?? 0) !== p.meta.historyRecords || (plain.history ? 1 : 0) !== p.flags) throw new ArchiveError("The file opened but its label does not match its contents. Nothing was imported.", "content");
    return { meta: p.meta, plain };
  } finally {
    pass.fill(0);
    key?.fill(0);
    body?.fill(0);
  }
}
