/**
 * Differential test of the Rust backup-file and history-chain port (packages/core-rs/backup) against the TypeScript it was ported from.
 * Test tooling only: it changes no production file, writes nothing to disk unless asked for the vectors file, and talks to nothing but the Rust test tool on a pipe.
 *
 *   cargo build --release -p opendiag-backup            (in packages/core-rs)
 *   node scripts/rs-backup-diff.ts PATH/TO/odbk_diff
 *
 * Every case is made from a fixed seed. The passphrases below are obviously fake, and the fixed salts and nonces exist only here.
 * With a second argument it also writes the thinned vectors file the Rust tests replay (packages/core-rs/backup/testdata/vectors.tsv).
 * Exit 1 on any difference that is not in the short list of known ones (printed as `ts-throws`), or if fewer cases ran than expected.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { ArchiveError, openArchive, peekArchive, sealArchive, vinHash } from "../packages/core/src/pro/backup-archive.ts";
import type { ArchiveMeta, ArchivePlain } from "../packages/core/src/pro/backup-archive.ts";
import { HistoryStore, anchorSha, canonJson, recordSha, verifyRecords } from "../packages/core/src/pro/history-store.ts";
import type { Anchor, HistoryRecord, HistoryStorage } from "../packages/core/src/pro/history-store.ts";
import { passphraseCheck } from "../packages/core/src/pro/passphrase.ts";
import { Rng } from "../packages/sim/src/rng.ts";

const bin = process.argv[2];
if (!bin) throw new Error("usage: node scripts/rs-backup-diff.ts PATH/TO/odbk_diff");

const PASS = "fake-test-passphrase not a secret";
const WRONG = "another-fake-passphrase for tests";
const VIN = "WBATESTVIN0000001";
const rng = new Rng(20261226);
const int = (n: number): number => Math.floor(rng.next() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)] as T;

const H = (s: string | Uint8Array): string => (s.length === 0 ? "-" : Buffer.from(s as string).toString("hex"));
const unH = (s: string): Buffer => (s === "-" ? Buffer.alloc(0) : Buffer.from(s, "hex"));

function rust(cmds: string[]): string[] {
  const r = spawnSync(bin as string, [], { input: `${cmds.join("\n")}\n`, encoding: "utf8", maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`the Rust tool stopped: ${r.status ?? r.signal} ${r.stderr}`);
  const out = r.stdout.split("\n").slice(0, -1);
  if (out.length !== cmds.length) throw new Error(`asked ${cmds.length}, answered ${out.length}`);
  return out;
}

const counts: Record<string, number> = {};
const bad: string[] = [];
let tsThrows = 0;
// A thinned copy of the comparisons, with the TypeScript answer as the expected one, for the Rust tests (they run without Node).
const vectors: string[] = [];
const kept: Record<string, number> = {};
function keep(group: string, ts: string, cmd: string): void {
  const n = (kept[group] = (kept[group] ?? 0) + 1);
  const step = { canon: 60, "record-hash": 12, "damaged-json": 30, passphrase: 7, "car-hash": 6, chain: 25, folder: 60, "ts-writes-rust-reads": 4, "tamper-flip": 101, "tamper-cut": 53, versions: 31, settings: 2, "huge-sizes": 21, crafted: 1, "wrong-passphrase": 2, "tamper-extra": 4 }[group] ?? 1;
  if (ts !== "TS-THROWS" && (n - 1) % step === 0 && cmd.length + ts.length < 9_000) vectors.push(`${cmd}\t${ts}`);
}
function same(group: string, what: string, ts: string, rs: string, cmd?: string): void {
  if (cmd) keep(group, ts, cmd);
  counts[group] = (counts[group] ?? 0) + 1;
  if (ts === "TS-THROWS") {
    tsThrows++;
    // Known: TypeScript throws a plain TypeError on crafted shapes; Rust must still refuse, never accept.
    // In the folder check the first word is always OK; "OK -" is the accepting answer.
    if (group === "folder" ? rs.startsWith("OK - ") : rs.startsWith("OK")) bad.push(`${group} ${what}: TypeScript threw, Rust accepted`);
    return;
  }
  if (ts !== rs) bad.push(`${group} ${what}\n    ts ${ts.slice(0, 300)}\n    rs ${rs.slice(0, 300)}`);
}

// ---- canonical JSON and record hashes ------------------------------------------------------------------------

const CHARS = ["a", "b", "Z", "0", " ", '"', "\\", "/", "\n", "\t", "\u0000", "\u001f", "\u007f", "é", "\u2028", "\u2029", "\ufeff", "\uff5e", "\u{1f600}", "\ud800", "\udc00", "_", "-", "."];
const str = (): string => Array.from({ length: int(8) }, () => pick(CHARS)).join("");
function num(): number {
  const k = int(6);
  if (k === 0) return int(1000) - 500;
  if (k === 1) return (rng.next() - 0.5) * 10 ** (int(60) - 30);
  if (k === 2) return pick([0, -0, 1e21, 1e20, 1e-7, 1e-6, 5e-324, 1.7976931348623157e308, 9007199254740993, 2 ** 53, -(2 ** 63)]);
  const b = Buffer.alloc(8);
  for (let i = 0; i < 8; i++) b[i] = int(256);
  const v = b.readDoubleBE(0);
  return Number.isFinite(v) ? v : 4.35;
}
function value(depth: number): unknown {
  const k = int(depth > 3 ? 4 : 6);
  if (k === 0) return pick([null, true, false]);
  if (k === 1) return num();
  if (k <= 3) return str();
  if (k === 4) return Array.from({ length: int(4) }, () => value(depth + 1));
  return Object.fromEntries(Array.from({ length: int(5) }, () => [pick([str(), "sha", "a", "10", "2", "__proto__"]), value(depth + 1)]));
}
{
  const texts: string[] = [];
  for (let i = 0; i < 4000; i++) texts.push(JSON.stringify(value(0)));
  // Text that JSON.stringify never makes, as a hand-edited file could hold.
  texts.push("[1e400,-1e400,1E+2,-0.0,100.0,0.1e1]", '{"a":1,"a":2}', ' { "b" : "\\u0041\\/" } ', '"\\ud83d\\ude00"', "123456789012345678901234567890");
  const out = rust(texts.flatMap((t) => [`canon ${H(t)}`, `recsha ${H(t)}`]));
  texts.forEach((t, i) => {
    const v = JSON.parse(t) as unknown;
    same("canon", t, `OK ${H(canonJson(v))}`, out[2 * i] as string, `canon ${H(t)}`);
    const isRec = v !== null && typeof v === "object" && !Array.isArray(v);
    if (isRec) same("record-hash", t, `OK ${recordSha(v as HistoryRecord)}`, out[2 * i + 1] as string, `recsha ${H(t)}`);
  });
  // Text both must refuse.
  const junk = ["", "01", "[1,]", "{,}", "'a'", "NaN", "\ufeff1", "1 2", '"\t"', '"\\x"', "tru", "{\"a\"}", "-", "1.", ".1", "+1"];
  for (let i = 0; i < 1500; i++) {
    const t = JSON.stringify(value(0));
    const at = int(t.length);
    junk.push(t.slice(0, at) + pick(["", "x", ",", '"', "{", "]", "\\"]) + t.slice(at + int(2)));
  }
  const clean = junk.map((t) => Buffer.from(t, "utf8"));
  const jo = rust(clean.map((t) => `canon ${H(t)}`));
  clean.forEach((t, i) => {
    let ts = "ERR";
    try {
      ts = `OK ${H(canonJson(JSON.parse(t.toString("utf8"))))}`;
    } catch {
      /* refused */
    }
    same("damaged-json", t.toString("utf8"), ts, jo[i] as string, `canon ${H(t)}`);
  });
}

// ---- passphrase rules and the car-number hash ----------------------------------------------------------------

{
  const ps = ["", "short", "aaaaaaaaaaaaaaaa", "abababababab", "abcdabcdabcd", "abcdeabcdeab", "abcdefghijk", "abcdefghijkl", "ﬁﬁﬁﬁﬁﬁ", "ΣΣΣΣΣΣσσσσσς", "İstanbul İstanbul", PASS, "x y z w v ".repeat(30), "Ａ１２３４５６７８９０１２"];
  for (let i = 0; i < 600; i++) ps.push(Array.from({ length: int(20) }, () => pick(["a", "b", "c", "d", "E", "1", " ", "é", "e\u0301", "ﬁ", "Ａ", "\u{1f600}", "½"])).join(""));
  for (const n of [255, 256, 257]) ps.push("abcde".repeat(60).slice(0, n));
  const out = rust(ps.map((p) => `pass ${H(p)}`));
  ps.forEach((p, i) => {
    const c = passphraseCheck(p);
    same("passphrase", JSON.stringify(p), c.ok ? "OK" : `WEAK ${H(c.problems[0] as string)}`, out[i] as string, `pass ${H(p)}`);
  });
  const vins = [VIN, "", "é\ud800", ...Array.from({ length: 100 }, str)];
  const vo = rust(vins.map((v) => `vinhash ${H(JSON.stringify(v))}`));
  vins.forEach((v, i) => same("car-hash", JSON.stringify(v), `OK ${vinHash(v)}`, vo[i] as string, `vinhash ${H(JSON.stringify(v))}`));
}

// ---- the history chain ---------------------------------------------------------------------------------------

class Mem implements HistoryStorage {
  readonly files = new Map<string, string>();
  names = (): string[] => [...this.files.keys()].sort();
  read = (n: string): string | undefined => this.files.get(n);
  write = (n: string, t: string): void => void this.files.set(n, t);
  rename = (a: string, b: string): void => {
    this.files.set(b, this.files.get(a) as string);
    this.files.delete(a);
  };
  probe = (): { writable: boolean } => ({ writable: true });
}

const safety = { state: "safe", realCarMode: false, writesEnabled: false, link: "read-only", ceiling: "on" } as const;
function body(): [HistoryRecord["kind"], HistoryRecord["body"]] {
  const k = pick(["scan", "clear", "coding", "backup", "note"] as const);
  if (k === "scan") return [k, { scanId: str(), trigger: "manual", complete: rng.next() < 0.5, odometer: { status: "read", km: num() }, modules: [{ address: int(255), hex: "12", name: str(), answered: true, ident: { F190: str() }, faults: [] }], notRead: [], coding: [], codingUnread: [] }];
  if (k === "clear") return [k, { jobId: str(), scope: str(), reason: str(), state: "done", ok: true, beforeScanId: str(), before: [{ address: 1, codes: [str()] }] }];
  if (k === "coding") return [k, { jobId: str(), kind: "write", feature: str(), address: int(255), did: int(65535), ok: true, state: "done" }];
  if (k === "backup") return [k, { at: "manual", state: "saved", message: str(), backupIds: [str()] }];
  return [k, { text: str(), ...(rng.next() < 0.4 ? { log: { file: pick(["log-a.odlog", "log-a..b.odlog", "x.odlog", "log-.odlog", "log-é.odlog"]), head: str(), rows: int(9), profile: "p", profileName: "P", profileStatus: "x", startedUtc: "t", durationMs: 5, stop: "owner", source: "sim" } as never } : {}) }];
}

interface Chain {
  mem: Mem;
  records: HistoryRecord[];
  anchor?: Anchor;
}
function chain(n: number, prune: boolean): Chain {
  const mem = new Mem();
  let t = Date.UTC(2026, 0, 1);
  const s = new HistoryStore(mem, { vin: VIN, appVersion: "0.0.0-test", now: () => new Date((t += 1000)) });
  let made = 0;
  while (made < n) {
    const [k, b] = body();
    const before = new Map(mem.files);
    s.append(k, b, { mode: "practice", safety });
    // A note with a bad log pointer is saved and then makes the history damaged: put the folder back and draw again.
    if (s.check().ok) made++;
    else {
      mem.files.clear();
      for (const [name, text] of before) mem.files.set(name, text);
    }
  }
  if (prune && made > 1) s.prune({ keepLast: 1 + int(made - 1), proof: { headSha: s.check().head }, confirm: true });
  const l = s.load();
  return { mem, records: l.records, ...(l.anchor ? { anchor: l.anchor } : {}) };
}

const verifyCmd = (records: unknown[], anchor: unknown, vin: string | undefined): string => `verify ${H(JSON.stringify({ records, anchor, vin }))}`;
const verdict = (records: unknown[], anchor: unknown, vin: string | undefined): string => {
  try {
    // Through JSON first, so TypeScript sees exactly what Rust reads.
    const a = JSON.parse(JSON.stringify({ records, anchor, vin })) as { records: HistoryRecord[]; anchor?: Anchor; vin?: string };
    const c = verifyRecords(a.records, a.anchor, a.vin);
    return c.ok ? "OK" : `BAD ${H(c.problem as string)} ${c.badSeq}`;
  } catch {
    return "TS-THROWS";
  }
};

/** One change to a chain, sometimes re-hashed so that only the deeper checks can see it. */
function tamper(records: HistoryRecord[], anchor: Anchor | undefined): { records: unknown[]; anchor: unknown; vin: string | undefined; what: string } {
  const rs = structuredClone(records) as unknown as Record<string, any>[];
  let a = anchor ? (structuredClone(anchor) as unknown as Record<string, any>) : undefined;
  let vin: string | undefined = VIN;
  const i = int(rs.length);
  const r = rs[i] as Record<string, any>;
  const k = int(14);
  const rehash = rng.next() < 0.5;
  const odd = (): unknown => pick([undefined, null, 0, -1, 1.5, 2, 999999, 1000000, 1e300, "", "x", true, [], {}, [{}], "é".repeat(64), "0".repeat(64)]);
  if (k === 0) rs.splice(i, 1);
  else if (k === 1) rs.splice(i, 0, structuredClone(r));
  else if (k === 2) rs.reverse();
  else if (k === 3) vin = pick([undefined, "OTHER", ""]);
  else if (k === 4) r[pick(["schema", "seq", "kind", "t", "vin", "sha", "prev", "body", "safety", "extra"])] = odd();
  else if (k === 5 && r.body) r.body[pick(Object.keys(r.body).concat("log", "modules", "odometer"))] = odd();
  else if (k === 6) r.sha = (r.sha as string).replace(/./, (c: string) => (c === "0" ? "1" : "0"));
  else if (k === 7) rs[i] = odd() as never;
  else if (k === 8 && a) a[pick(["schema", "firstSeq", "prevSha", "prunedCount", "sha"])] = odd();
  else if (k === 9) a = pick([undefined, null, 0, "", { schema: 1, firstSeq: 2, prevSha: "0".repeat(64), prunedCount: 1, sha: "x" }]) as never;
  else if (k === 10) r.appVersion = str();
  else if (k === 11 && r.body?.modules) r.body.modules[0][pick(["faults", "ident"])] = odd();
  else if (k === 12 && r.body?.log) r.body.log[pick(["file", "head", "rows", "profile", "profileName", "durationMs", "stop"])] = odd();
  if (rehash && rs[i] && typeof rs[i] === "object" && typeof (rs[i] as Record<string, unknown>).sha === "string") (rs[i] as Record<string, unknown>).sha = recordSha(rs[i] as unknown as HistoryRecord);
  return { records: rs, anchor: a, vin, what: `change ${k} at ${i}${rehash ? " rehashed" : ""}` };
}

{
  const cases: { records: unknown[]; anchor: unknown; vin: string | undefined; what: string }[] = [{ records: [], anchor: undefined, vin: VIN, what: "empty" }];
  const chains: Chain[] = [];
  for (let i = 0; i < 60; i++) chains.push(chain(1 + int(8), i % 3 === 0));
  for (const c of chains) {
    cases.push({ records: c.records, anchor: c.anchor, vin: VIN, what: "clean" });
    for (let j = 0; j < 60; j++) cases.push({ ...tamper(c.records, c.anchor) });
  }
  const out = rust(cases.map((c) => verifyCmd(c.records, c.anchor, c.vin)));
  cases.forEach((c, i) => same("chain", c.what, verdict(c.records, c.anchor, c.vin), out[i] as string, verifyCmd(c.records, c.anchor, c.vin)));

  // The folder: files changed on disk, a byte at a time and file by file.
  const folders: { files: Record<string, string>; what: string }[] = [];
  for (const c of chains) {
    const base = Object.fromEntries([...c.mem.files].filter(([n]) => !n.startsWith("pruned-")));
    folders.push({ files: base, what: "clean" });
    for (let j = 0; j < 80; j++) {
      const files = { ...base };
      const names = Object.keys(files).sort();
      const n = pick(names);
      const t = files[n] as string;
      const at = int(t.length);
      const k = int(9);
      if (k === 0) delete files[n];
      else if (k === 1) files[n] = t.slice(0, at);
      else if (k === 2) files[n] = t.slice(0, at) + pick(["0", "1", "a", " ", '"', "}", "é", ","]) + t.slice(at + 1);
      else if (k === 3) files[pick([`${String(1 + int(12)).padStart(6, "0")}-note.json`, "000001-zzz.json", "notes.txt", "0000001-note.json"])] = t;
      else if (k === 4) files["head.json"] = pick([JSON.stringify({ seq: int(12), sha: c.records.at(-1)?.sha }), "{}", "null", "5", "[]", "x", JSON.stringify({ seq: c.records.at(-1)?.seq, sha: 5 })]);
      else if (k === 5) {
        const a = { schema: 1, firstSeq: 2 + int(5), prevSha: c.records[0]?.prev ?? "0".repeat(64), prunedCount: 1, prunedAt: "t", exportHeadSha: "x", sha: "" } as Anchor;
        a.sha = rng.next() < 0.8 ? anchorSha(a) : "0".repeat(64);
        files["anchor.json"] = pick([JSON.stringify(a), "null", "{", "5"]);
      } else if (k === 6) delete files["head.json"];
      else if (k === 7) files[n] = pick(["null", "5", '"x"', "[]", "{}", ""]);
      else if (k === 8 && names.length > 1) {
        const m = pick(names);
        [files[n], files[m]] = [files[m] as string, t];
      }
      folders.push({ files, what: `change ${k} of ${n}` });
    }
  }
  const fo = rust(folders.map((f) => `folder ${H(JSON.stringify({ files: f.files, vin: VIN }))}`));
  folders.forEach((f, i) => {
    let ts: string;
    try {
      const mem = new Mem();
      for (const [n, t] of Object.entries(f.files)) mem.write(n, t);
      const c = new HistoryStore(mem, { vin: VIN, appVersion: "0.0.0-test" }).check();
      ts = `OK ${c.problem ? H(c.problem) : "-"} ${typeof c.badSeq === "number" ? c.badSeq : "-"} ${c.count} ${c.bytes} ${c.problem ? "- -" : `${c.headSeq} ${c.head}`}`;
    } catch {
      ts = "TS-THROWS";
    }
    same("folder", f.what, ts, fo[i] as string, `folder ${H(JSON.stringify({ files: f.files, vin: VIN }))}`);
  });
}

// ---- the backup file -----------------------------------------------------------------------------------------

const fixed = (salt: Buffer, iv: Buffer): ((n: number) => Buffer) => (n) => Buffer.from(n === 16 ? salt : iv);
const bytes = (n: number): Buffer => Buffer.from(Array.from({ length: n }, () => int(256)));
function content(historyN: number): { plain: ArchivePlain; meta: ArchiveMeta } {
  const c = historyN > 0 ? chain(historyN, false) : undefined;
  const entries = Array.from({ length: int(3) }, () => ({ id: str(), did: int(65535), dataHex: bytes(int(40)).toString("hex"), note: str(), n: num() })) as never[];
  const plain: ArchivePlain = { schema: 1, vin: VIN, entries, ...(c ? { history: { records: c.records } } : {}) };
  const meta: ArchiveMeta = { format: "opendiag-backup", version: 1, vinHash: vinHash(VIN), label: str(), backups: entries.length, historyRecords: c?.records.length ?? 0, appVersion: "0.0.0-test", created: "2026-12-26T00:00:00.000Z" };
  return { plain, meta };
}
const openCmd = (file: Buffer, pass: string, min = 1): string => `open ${H(file)} ${H(pass)} ${min}`;
async function tsOpen(file: Buffer, pass: string, min = 1): Promise<string> {
  try {
    const r = await openArchive(file, pass, { minLogN: min });
    return `OK ${H(canonJson(r.meta))} ${H(canonJson(r.plain))}`;
  } catch (e) {
    return e instanceof ArchiveError ? `ERR ${e.code} ${H(e.message)}` : "TS-THROWS";
  }
}
function tsPeek(file: Buffer): string {
  try {
    return `OK ${H(canonJson(peekArchive(file)))}`;
  } catch (e) {
    return e instanceof ArchiveError ? `ERR ${e.code} ${H(e.message)}` : "TS-THROWS";
  }
}
async function openSame(group: string, files: { file: Buffer; what: string; pass?: string; min?: number }[]): Promise<void> {
  const out = rust(files.flatMap((f) => [openCmd(f.file, f.pass ?? PASS, f.min ?? 1), `peek ${H(f.file)}`]));
  for (const [i, f] of files.entries()) {
    same(group, f.what, await tsOpen(f.file, f.pass ?? PASS, f.min ?? 1), out[2 * i] as string, openCmd(f.file, f.pass ?? PASS, f.min ?? 1));
    same(group, `peek ${f.what}`, tsPeek(f.file), out[2 * i + 1] as string, `peek ${H(f.file)}`);
  }
}

{
  const made: { file: Buffer; plain: ArchivePlain; meta: ArchiveMeta; salt: Buffer; iv: Buffer; logN: number; pass: string }[] = [];
  for (let i = 0; i < 44; i++) {
    // Mostly cheap keys; a few at the accepted floor and at the app's real setting.
    const logN = i < 40 ? 1 + int(8) : ([15, 17, 17, 18][i - 40] as number);
    const pass = i % 5 === 1 ? "fake pässwörd ﬁ Ａ for tests" : i % 5 === 2 ? "e\u0301e\u0301 fake decomposed passphrase" : PASS;
    const { plain, meta } = content(i % 2 === 0 ? 1 + int(4) : 0);
    const salt = bytes(16);
    const iv = bytes(12);
    made.push({ file: await sealArchive(plain, meta, pass, { logN, random: fixed(salt, iv) }), plain, meta, salt, iv, logN, pass });
  }
  // TypeScript writes, Rust reads.
  await openSame("ts-writes-rust-reads", made.map((m, i) => ({ file: m.file, what: `file ${i} logN ${m.logN}`, pass: m.pass })));
  // The same passphrase typed the other Unicode way opens the same file.
  await openSame("ts-writes-rust-reads", made.filter((_, i) => i % 5 === 2).slice(0, 4).map((m, i) => ({ file: m.file, what: `composed ${i}`, pass: m.pass.normalize("NFC") })));
  // Rust writes, TypeScript reads: header identical, content identical.
  const rw = rust(made.map((m) => `seal ${m.logN} ${H(m.salt)} ${H(m.iv)} ${H(m.pass)} ${H(JSON.stringify(m.meta))} ${H(JSON.stringify(m.plain))}`));
  for (const [i, m] of made.entries()) {
    const r = rw[i] as string;
    if (!r.startsWith("OK ")) {
      bad.push(`seal ${i}: ${r}`);
      continue;
    }
    const file = unH(r.slice(3));
    const head = 48 + m.file.readUInt32BE(40);
    same("rust-writes-ts-reads", `header ${i}`, m.file.subarray(0, head - 4).toString("hex"), file.subarray(0, head - 4).toString("hex"));
    same("rust-writes-ts-reads", `content ${i}`, `OK ${H(canonJson(JSON.parse(JSON.stringify(m.meta))))} ${H(canonJson(JSON.parse(JSON.stringify(m.plain))))}`, await tsOpen(file, m.pass));
    same("rust-writes-ts-reads", `exact length ${i}`, String(head + file.readUInt32BE(head - 4) + 16), String(file.length));
  }
  // Weak passphrases and unknown key settings are refused by both writers.
  const w = made[0] as (typeof made)[number];
  for (const p of ["short", "aaaaaaaaaaaaaaaa"]) {
    let ts = "OK";
    try {
      await sealArchive(w.plain, w.meta, p, { logN: 4 });
    } catch (e) {
      ts = `ERR ${(e as ArchiveError).code} ${H((e as ArchiveError).message)}`;
    }
    same("refused", `weak ${p}`, ts, rust([`seal 4 ${H(w.salt)} ${H(w.iv)} ${H(p)} ${H(JSON.stringify(w.meta))} ${H(JSON.stringify(w.plain))}`])[0] as string);
  }

  // Tamper: every byte of two files, three ways each; every cut; extra bytes.
  for (const base of [made.find((m) => m.pass === PASS && m.meta.historyRecords > 0 && m.logN <= 8), made.find((m) => m.pass === PASS && m.meta.historyRecords === 0 && m.logN <= 8)]) {
    if (!base) throw new Error("no small file to tamper with");
    const f = base.file;
    const flips: { file: Buffer; what: string }[] = [];
    // A long history makes a long file: every header, label and tag byte, and a step through the ciphertext.
    const head = 48 + f.readUInt32BE(40);
    for (let at = 0; at < f.length; at++) {
      if (at > head + 64 && at < f.length - 32 && at % 7 !== 0) continue;
      for (const m of [0x01, 0x80, 0xff]) {
        const c = Buffer.from(f);
        c[at] = (c[at] as number) ^ m;
        flips.push({ file: c, what: `flip ${at} ^${m}` });
      }
    }
    await openSame("tamper-flip", flips);
    const cuts = Array.from({ length: f.length }, (_, n) => n).filter((n) => n < head + 24 || n > f.length - 24 || n % 11 === 0);
    await openSame("tamper-cut", cuts.map((n) => ({ file: f.subarray(0, n), what: `cut to ${n}` })));
    await openSame("tamper-extra", [1, 2, 16, 4096].map((n) => ({ file: Buffer.concat([f, bytes(n)]), what: `plus ${n}` })));
  }

  const b = (made.find((m) => m.pass === PASS && m.logN <= 8) as (typeof made)[number]).file;
  const set = (at: number, v: number[]): Buffer => {
    const c = Buffer.from(b);
    Buffer.from(v).copy(c, at);
    return c;
  };
  const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const mLen = b.readUInt32BE(40);
  const cLen = b.readUInt32BE(44 + mLen);
  await openSame("versions", Array.from({ length: 256 }, (_, v) => ({ file: set(4, [v]), what: `version ${v}` })));
  await openSame("settings", [
    ...[5, 6, 8, 9].flatMap((at) => [0, 1, 2, 3, 16, 255].map((v) => ({ file: set(at, [v]), what: `byte ${at} = ${v}` }))),
    ...[0, 1, 14, 19, 20, 31, 64, 255].map((v) => ({ file: set(7, [v]), what: `logN ${v}` })),
    { file: b, what: "below the floor", min: 15 },
  ]);
  const huge = [0, 1, mLen - 1, mLen + 1, 4096, 4097, 65536, 2 ** 24, 2 ** 31, 2 ** 32 - 49, 2 ** 32 - 1];
  await openSame("huge-sizes", [
    ...huge.map((n) => ({ file: set(40, u32(n >>> 0)), what: `label length ${n}` })),
    ...[0, 1, cLen - 1, cLen + 1, 2 ** 28, 2 ** 31, 2 ** 32 - 1].map((n) => ({ file: set(44 + mLen, u32(n >>> 0)), what: `cipher length ${n}` })),
    { file: Buffer.concat([b.subarray(0, 44), Buffer.alloc(4096)]), what: "zeros" },
    ...Array.from({ length: 300 }, (_, i) => ({ file: Buffer.concat([b.subarray(0, int(50)), bytes(int(120))]), what: `noise ${i}` })),
  ]);
  await openSame("wrong-passphrase", [WRONG, "", " ", `${PASS} `, PASS.toUpperCase(), "x".repeat(1024), "x".repeat(1025), "\u{1f600}".repeat(513)].map((pass) => ({ file: b, what: JSON.stringify(pass.slice(0, 40)), pass })));

  // Files whose tag is good but whose content or label is wrong: written here the way the format says, with the test key.
  const { createCipheriv, scryptSync } = await import("node:crypto");
  const salt = bytes(16);
  const iv = bytes(12);
  const key = scryptSync(Buffer.from(PASS.normalize("NFKC")), salt, 32, { N: 16, r: 8, p: 1 });
  const raw = (metaText: Buffer, gz: Buffer, flags: number): Buffer => {
    const head = Buffer.concat([Buffer.from("ODBK"), Buffer.from([1, flags, 1, 4, 8, 1, 0, 0]), salt, iv, Buffer.from(u32(metaText.length)), metaText, Buffer.from(u32(gz.length))]);
    const c = createCipheriv("aes-256-gcm", key, iv);
    c.setAAD(head);
    return Buffer.concat([head, c.update(gz), c.final(), c.getAuthTag()]);
  };
  const meta = { format: "opendiag-backup", version: 1, vinHash: vinHash(VIN), label: "", backups: 0, historyRecords: 0, appVersion: "t", created: "t" };
  const plain = { schema: 1, vin: VIN, entries: [] };
  const M = (o: unknown): Buffer => Buffer.from(JSON.stringify(o));
  const G = (t: string): Buffer => gzipSync(Buffer.from(t));
  const good = G(JSON.stringify(plain));
  const crafted: [string, Buffer][] = [
    ["ok", raw(M(meta), good, 0)],
    ["two members", raw(M(meta), Buffer.concat([G(JSON.stringify(plain).slice(0, 9)), G(JSON.stringify(plain).slice(9))]), 0)],
    ["trailing zeros", raw(M(meta), Buffer.concat([good, Buffer.alloc(5)]), 0)],
    ["trailing junk", raw(M(meta), Buffer.concat([good, Buffer.from([9, 9])]), 0)],
    ["trailing 1f", raw(M(meta), Buffer.concat([good, Buffer.from([0x1f])]), 0)],
    ["not gzip", raw(M(meta), Buffer.from("hello there"), 0)],
    ["empty", raw(M(meta), Buffer.alloc(0), 0)],
    ["cut gzip", raw(M(meta), good.subarray(0, good.length - 3), 0)],
    ["not json", raw(M(meta), G("{"), 0)],
    ["flag without history", raw(M(meta), good, 1)],
  ];
  for (const p of [null, 5, [], {}, { ...plain, schema: 2 }, { ...plain, vin: 1 }, { ...plain, entries: {} }, { ...plain, vin: "OTHER" }, { ...plain, entries: [1] }, { ...plain, history: null }, { ...plain, history: {} }, { ...plain, history: 0 }, { ...plain, history: { records: null } }, { ...plain, history: { records: [] } }, { ...plain, history: { records: "" } }]) crafted.push([`content ${JSON.stringify(p)}`, raw(M(meta), G(JSON.stringify(p)), 0)]);
  crafted.push(["history ok", raw(M(meta), G(JSON.stringify({ ...plain, history: { records: [] } })), 1)]);
  for (const m of [null, 5, [], {}, { ...meta, format: "x" }, { ...meta, version: 2 }, { ...meta, vinHash: 1 }, { ...meta, backups: 1.5 }, { ...meta, backups: "0" }, { ...meta, backups: 1 }, { ...meta, historyRecords: 1 }, { ...meta, vinHash: "0".repeat(16) }, { ...meta, extra: [1] }]) crafted.push([`label ${JSON.stringify(m)}`, raw(M(m), good, 0)]);
  crafted.push(["label not json", raw(Buffer.from("{"), good, 0)], ["label with BOM", raw(Buffer.from(`\ufeff${JSON.stringify(meta)}`), good, 0)], ["label bad utf8", raw(Buffer.concat([M(meta).subarray(0, 40), Buffer.from([0xff, 0xc3]), M(meta).subarray(40)]), good, 0)]);
  await openSame("crafted", crafted.map(([what, file]) => ({ file, what })));
}

// ---- result --------------------------------------------------------------------------------------------------

const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(JSON.stringify({ compared: total, groups: counts, typescriptThrew: tsThrows, differences: bad.length }, null, 1));
if (bad.length) console.error(bad.slice(0, 20).join("\n"));
// A run that lost its cases must fail, not pass with less.
if (bad.length || total < 22_600) process.exit(1);
if (process.argv[3]) writeFileSync(process.argv[3], `${vectors.join("\n")}\n`);
