/**
 * Scenario recorder for the Rust vault (packages/core-rs/vault). Test tooling only: it changes no production file, touches no car, no
 * keychain and no folder, and writes nothing but its output. It drives the TypeScript `Vault` (on `MemoryStorage`) and the backup
 * checksum with seeded random input, honest and damaged, and writes what each one was given and what it answered, one case per line.
 * Every id, time and car number is made up here. The Rust test `vault/tests/differential.rs` must answer the same, byte for byte.
 *
 *   node packages/core/test/rs-vault-record.ts [--seed N] [--vault N] [--backup N] [--out FILE]
 */
import { writeFileSync } from "node:fs";
import { MemoryStorage, Vault } from "../src/pro/vault.ts";
import type { VaultKind } from "../src/pro/vault.ts";
import { assertBackupShape, sha256Hex, verifyBackupHash, hashDids } from "../src/backup.ts";

/** Sizes of the committed corpus (vault/testdata/scenarios.jsonl). The TypeScript test regenerates it with these. */
export const COMMITTED = { seed: 1, vault: 260, backup: 200 };

type Rng = { (): number; int(n: number): number; pick<T>(a: readonly T[]): T; chance(p: number): boolean };
function rng(seed: number): Rng {
  let s = seed >>> 0;
  const f = (() => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  f.int = (n) => Math.floor(f() * n);
  f.pick = (a) => a[f.int(a.length)] as never;
  f.chance = (p) => f() < p;
  return f;
}

const WORDS = ["", "a", "Before the change", "Zündung aus \u{1f697}", 'q"uote\\ /', "\u0000\u0001\b\t\n\f\r\u001f\u007f", "lone \ud800 high", "lone \udc00 low", "\u2028\u2029\ufeff\u00a0", "é é"];
const KEYS = ["a", "b", "did", "0", "1", "2", "10", "007", "4294967294", "4294967295", "-1", "1.5", "__proto__", "toString", "valueOf", "", "Z", "é", "\ud800"];
// Number texts, not numbers: nothing here depends on the engine's arithmetic.
const NUMBERS = ["0", "-0", "1", "-1", "2", "255", "65536", "1.5", "0.1", "1e21", "1e20", "1e-7", "0.000001", "9007199254740993", "1820163521915674.25", "1e400", "-1e400", "5e-324", "1.7976931348623157e308", "4294967296", "-257"];
const KINDS: VaultKind[] = ["fault-snapshot", "adaptations", "coding-backup", "clear-report", "coding-change", "checklist", "srs-snapshot"];
const ODD_KINDS = ["", "a b", "x\ny", "ü", "sub/dir"];
const TIMES = ["2026-01-02T03:04:05.000Z", "2026-12-31T23:59:59.999Z", "2025-06-15T12:00:00.000Z"];
const VINS = [null, "TESTVIN0000000001", "", "WDEMO\u{1f697}"];

/** A JSON text built by hand, so that key order, repeated keys and odd numbers reach the reader as written. */
function json(r: Rng, depth: number): string {
  const n = r.int(depth > 2 ? 4 : 7);
  if (n === 0) return r.pick(["null", "true", "false"]);
  if (n === 1) return r.pick(NUMBERS);
  if (n < 4) return JSON.stringify(r.pick(WORDS));
  if (n === 4) return `[${Array.from({ length: r.int(4) }, () => json(r, depth + 1)).join(",")}]`;
  return `{${Array.from({ length: r.int(5) }, () => `${JSON.stringify(r.pick(KEYS))}:${json(r, depth + 1)}`).join(",")}}`;
}

let ids = 0;
const nextId = (): string => `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;

async function fixed<T>(id: string, work: () => Promise<T>): Promise<T> {
  const real = crypto.randomUUID;
  crypto.randomUUID = () => id as ReturnType<typeof real>;
  try {
    return await work();
  } finally {
    crypto.randomUUID = real;
  }
}

const outcome = async (work: () => unknown): Promise<unknown> => {
  try {
    return { ok: JSON.stringify(await work()) ?? null };
  } catch (e) {
    const err = e as Error;
    return { err: err.name, message: err.name === "TypeError" ? null : err.message };
  }
};

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
const HOSTILE: string[] = ["null", "true", "7", "0", '""', '"abc"', "[]", "[1,2]", "{}", '{"sha":1}', '{"sha":null,"prev":null}', "not json", "", "{", "01", "{'a':1}", "\ufeff{}", '{"a":1,}', `${"[".repeat(40)}${"]".repeat(40)}`];
/** Field values a hand-made entry can carry. Its hashes are made right afterwards, so only the value is odd. */
const ODD: string[] = ["null", "0", "-0", "1", "5", '""', '"0"', '"12"', '" 0x1F "', '"Infinity"', '"zz"', "[]", "[7]", "[null]", '[1,"2"]', "{}", '{"a":1}', '{"valueOf":1}', '{"toString":1}', '[{"toString":1}]', "true", "999999", "1e400", '"2027-01-01"'];
const FIELDS = ["schema", "id", "seq", "kind", "label", "vin", "created", "payload", "payloadSha256", "prev", "sha"];

/** Rewrite one stored entry with odd fields, then (usually) make its hashes right again so the odd value is read as good. */
async function forge(r: Rng, text: string, prevSha: string | undefined): Promise<string> {
  let e: Record<string, unknown>;
  try {
    e = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return text;
  }
  if (e === null || typeof e !== "object" || Array.isArray(e)) return text;
  for (let k = r.int(3); k >= 0; k--) {
    const f = r.pick(FIELDS);
    if (r.chance(0.2)) delete e[f];
    else e[f] = JSON.parse(r.pick(ODD));
  }
  if (r.chance(0.3)) e.prev = prevSha;
  if (r.chance(0.8) && "payload" in e) e.payloadSha256 = await sha256Hex(enc(JSON.stringify(e.payload)));
  if (r.chance(0.2)) e.payloadSha256 = await sha256Hex(enc(""));
  if (r.chance(0.85)) {
    const { sha: _sha, ...rest } = e;
    e.sha = await sha256Hex(enc(JSON.stringify(rest)));
  }
  return JSON.stringify(e, null, r.pick([0, 2, 4]));
}

async function damage(r: Rng, store: MemoryStorage): Promise<void> {
  const names = store.names();
  const name = names.length ? r.pick(names) : undefined;
  const text = name === undefined ? "" : (store.read(name) ?? "");
  const seqName = () => `${r.pick(["000000", "000001", "000002", "000009", "999999", "123456"])}-${r.pick([...KINDS, ...ODD_KINDS])}.json`;
  switch (r.int(10)) {
    case 0:
      if (name) store.files.delete(name);
      break;
    case 1: {
      if (!name || !text) break;
      const at = r.int(text.length);
      store.write(name, text.slice(0, at) + r.pick(["0", "a", '"', "}", " ", ""]) + text.slice(at + 1));
      break;
    }
    case 2:
      if (name) store.write(name, text.slice(0, r.int(text.length + 1)));
      break;
    case 3:
      store.write(seqName(), r.chance(0.5) ? r.pick(HOSTILE) : text);
      break;
    case 4:
      if (name) store.write(name, r.pick(HOSTILE));
      break;
    case 5:
      store.write(r.pick(["notes.txt", "000001-x.json.tmp", "00001-x.json", "0000001-x.json", "000001.json", "000001-a\u2028.json", "000001-.json", "٠٠٠٠٠١-x.json"]), r.pick(HOSTILE));
      break;
    default: {
      if (!name) break;
      const before = names[names.indexOf(name) - 1];
      let prev: string | undefined = "0".repeat(64);
      try {
        if (before) prev = (JSON.parse(store.read(before) ?? "") as { sha?: string }).sha;
      } catch {
        /* an unreadable file does not move the chain */
      }
      store.write(name, await forge(r, text, prev));
    }
  }
}

async function vaultCase(seed: number): Promise<unknown> {
  const r = rng(seed);
  const store = new MemoryStorage();
  const times = () => new Date(r.pick(TIMES));
  const anyKind = () => (r.chance(0.9) ? r.pick(KINDS) : (r.pick(ODD_KINDS) as VaultKind));
  const saves = r.pick([0, 1, 1, 2, 3, 4]);
  for (let i = 0; i < saves; i++) {
    await fixed(nextId(), () => new Vault(store, times).save(anyKind(), r.pick(WORDS), r.pick(VINS), JSON.parse(json(r, 0)))).catch(() => undefined);
  }
  const hurts = r.pick([0, 0, 1, 1, 2, 3]);
  for (let i = 0; i < hurts; i++) await damage(r, store);
  return answers(r, seed, store);
}

/** Everything the TypeScript says about one folder, and one save into it. */
async function answers(r: Rng, seed: number, store: MemoryStorage): Promise<unknown> {
  const times = () => new Date(r.pick(TIMES));
  const anyKind = () => (r.chance(0.9) ? r.pick(KINDS) : (r.pick(ODD_KINDS) as VaultKind));
  // What the one save below is asked for. Now and then a name that is taken by a file the listing does not count.
  let kind = anyKind();
  if (r.chance(0.08)) {
    kind = "x\ny" as VaultKind;
    const next = Math.max(0, ...store.names().filter((n) => /^\d{6}-.*\.json$/.test(n)).map((n) => Number(n.slice(0, 6)))) + 1;
    store.write(`${String(next).padStart(6, "0")}-${kind}.json`, "{}");
  }
  // A disk gives back well-formed text (UTF-8), so a cut through a surrogate pair does too.
  for (const [n, t] of store.files) store.files.set(n, Buffer.from(t, "utf8").toString("utf8"));
  const files = store.names().map((n) => [n, store.read(n) ?? null]);
  const v = new Vault(store, times);
  const listed = await v.list();
  const list = JSON.stringify(listed);
  const health = await outcome(async () => {
    const { damaged, newest } = await v.health();
    return { damaged, ...(newest ? { newest } : {}) };
  });
  const there = listed.map((m) => m.id).filter((i): i is string => typeof i === "string");
  const loads: unknown[] = [];
  for (const id of new Set(["nobody", ...there])) loads.push([id, await outcome(() => v.load(id))]);

  const payload = r.chance(0.05) ? undefined : (JSON.parse(json(r, 0)) as unknown);
  // Now and then an id that is already in the folder.
  const used = there.filter((i) => i.startsWith("0000"));
  const id = used.length && r.chance(0.12) ? r.pick(used) : nextId();
  const req = { kind, label: r.pick(WORDS), vin: r.pick(VINS), payload: JSON.stringify(payload) ?? null, id, created: r.pick(TIMES) };
  // The disk keeps the file, cuts it short, or loses it.
  const disk = r.pick(["good", "good", "good", "short", "lost"]);
  let wrote: [string, string] | null = null;
  const spy = new MemoryStorage();
  for (const [n, t] of store.files) spy.files.set(n, t);
  spy.write = (name, text) => {
    wrote = [name, text];
    if (disk === "good") spy.files.set(name, text);
    if (disk === "short") spy.files.set(name, text.slice(0, -1));
  };
  const saved = await outcome(() => fixed(req.id, () => new Vault(spy, () => new Date(req.created)).save(kind, req.label, req.vin, payload)));
  return { t: "vault", seed, files, list, health, loads, save: { req, disk, wrote, out: saved } };
}

/** A file written by hand: the members are JSON text as given, the hashes are right for what they read as. */
async function sealed(members: Record<string, string>): Promise<string> {
  const text = `{ ${Object.entries(members).map(([k, v]) => `"${k}" :\t${v}`).join(" ,\r\n")} }`;
  const read = JSON.parse(text) as Record<string, unknown>;
  const payload = "payloadSha256" in members ? "" : `,"payloadSha256":"${await sha256Hex(enc(JSON.stringify(read.payload) ?? ""))}"`;
  const body = `${text.slice(0, -1)}${payload}}`;
  return `${body.slice(0, -1)},"sha":"${await sha256Hex(enc(JSON.stringify(JSON.parse(body))))}"}`;
}

const GOOD: Record<string, string> = { schema: "1", id: '"one"', seq: "1", kind: '"note"', label: '"l"', vin: "null", created: '"2026-01-01T00:00:00.000Z"', payload: "1", prev: `"${"0".repeat(64)}"` };

/** Folders chance does not reach: how text is read, what follows what, which time is newest, which number comes next. */
async function edgeFolders(): Promise<[string, string][][]> {
  const shaOf = (t: string): string => JSON.stringify((JSON.parse(t) as { sha?: unknown }).sha) ?? "";
  const one = async (over: Record<string, string>): Promise<[string, string][]> => [["000001-note.json", await sealed({ ...GOOD, ...over })]];
  const chain = async (first: string, prev: string | null, over: Record<string, string> = {}): Promise<[string, string][]> => {
    const second: Record<string, string> = { ...GOOD, id: '"two"', seq: "2", ...over };
    if (prev === null) delete second.prev;
    else second.prev = prev;
    return [["000001-note.json", first], ["000002-note.json", await sealed(second)]];
  };
  const out: [string, string][][] = [];
  const payloads = [
    '{"z":1,"10":2,"2":3,"007":4,"4294967294":5,"4294967295":6,"0":7,"-1":8,"12345678901":9,"":0,"a":1,"1":2,"9999999999":3,"00":4,"1a":5,"a1":6,"4294967296":7,":":8,"3":9}',
    "[null,true,false,0,-0,10,1.5,-0.5e-2,1E+5,2e3,[ ],{ },[[1],{\"a\":[]}]]", '"\\u00e9\\u00C9\\/\\ud83d\\ude00 \\udc00"', "null", "true", "-12.5",
    `${"[".repeat(512)}${"]".repeat(512)}`,
  ];
  for (const p of payloads) out.push(await one({ payload: p }));
  for (const bad of ["-", "1.", "1e", "01", ".5", "+1", "1e+", "tru", "[1,]", "[1 2]", '{"a"1}', '{"a":1,}', "{a:1}", '"\\u12"', '"\\u+123"', '"\\x"', '"\t"']) out.push([["000001-note.json", `{"payload":${bad}}`]]);
  // What follows what, after a file that is itself damaged.
  for (const [sha, prev] of [["[1]", "[1]"], ["{}", "{}"], ["5", "5"], ["5", "6"], ["null", "null"], [null, null], [null, "null"], ['"x"', '"x"'], ['"x"', null], ["5", '"5"']] as const) {
    out.push(await chain(JSON.stringify({ id: "zero", ...(sha === null ? {} : { sha: JSON.parse(sha) }) }), prev));
  }
  // Which time is the newest.
  const times = ['"a"', '"b"', '""', "1", "5", '"1"', '"10"', '"9"', '["a"]', '["1","2"]', '"1,2"', '"1,3"', "[]", "[null,1]", '",1"', "{}", '"[object Object]"', '"[p"', "0", "false", "true", "null"];
  for (const a of times) {
    for (const b of times) {
      const first = await sealed({ ...GOOD, created: a });
      out.push(await chain(first, shaOf(first), { created: b }));
    }
  }
  // Which number comes next, and a file that reads as nothing much.
  for (const [seq, name] of [["0", "000005"], ["9", "000002"], ['"7"', "000001"], ['"z"', "000001"], ["null", "000003"], ["999998", "000001"], ['"0x200000000000011"', "000001"], ['"0b1' + "0".repeat(52) + '10001"', "000001"]] as const) out.push([[`${name}-note.json`, await sealed({ ...GOOD, seq })]]);
  for (const t of ["0", "5", '""', '"s"', "false", "true"]) out.push([["000001-note.json", t]]);
  return out;
}

async function backupCase(seed: number): Promise<unknown> {
  const r = rng(seed);
  const hex = () => r.pick(["", "00", "0A1B", "deadBEEF", "a", "abc", "de ad:be-ef", "zz", "0x12", "01".repeat(r.int(40)), "\u{1f697}12"]);
  const did = () => (r.chance(0.08) ? r.pick(["null", "5", '"ab"', "[]", "{}", '{"hex":5}', '{"len":{"toString":1},"hex":"00"}']) : `{"did":61840,"len":${r.pick([...NUMBERS, '"3"', '" 0x102 "', "null", "[5]", "true", "{}", '"x"'])},"hex":${JSON.stringify(hex())}}`);
  const dids = `[${Array.from({ length: r.int(4) }, did).join(",")}]`;
  let sha = "0".repeat(64);
  try {
    sha = await hashDids(JSON.parse(dids));
  } catch {
    /* stays wrong */
  }
  if (r.chance(0.2)) sha = sha.toUpperCase();
  const field = (good: string, bad: string[]) => (r.chance(0.12) ? r.pick(bad) : good);
  const parts = [`"schema_version":${field("1", ["2", '"1"', "null", "1.0"])}`, `"dids":${field(dids, ["null", "{}", '"00"', "5"])}`, `"sha256":${field(JSON.stringify(sha), ["null", "5", '""'])}`];
  if (r.chance(0.05)) parts.splice(r.int(3), 1);
  const text = r.chance(0.04) ? r.pick(["null", "7", '"x"', "[]", "{}"]) : `{${parts.join(",")}}`;
  const b = JSON.parse(text);
  const shape = await outcome(() => {
    assertBackupShape(b);
    return true;
  });
  const verify = Array.isArray(b?.dids) ? await outcome(() => verifyBackupHash(b)) : null;
  return { t: "backup", seed, text, shape, verify };
}

export async function record(n: { seed: number; vault: number; backup: number }): Promise<string> {
  ids = 0;
  const out: string[] = [];
  for (let i = 0; i < n.vault; i++) out.push(JSON.stringify(await vaultCase(n.seed * 1_000_000 + i)));
  for (let i = 0; i < n.backup; i++) out.push(JSON.stringify(await backupCase(n.seed * 2_000_000 + i)));
  const edges = await edgeFolders();
  for (let i = 0; i < edges.length; i++) {
    const store = new MemoryStorage();
    for (const [name, text] of edges[i]!) store.write(name, text);
    out.push(JSON.stringify(await answers(rng(i), 3_000_000 + i, store)));
  }
  return `${out.join("\n")}\n`;
}

if (import.meta.main) {
  const arg = (k: string, d: number): number => {
    const i = process.argv.indexOf(`--${k}`);
    return i < 0 ? d : Number(process.argv[i + 1]);
  };
  const o = process.argv.indexOf("--out");
  const text = await record({ seed: arg("seed", COMMITTED.seed), vault: arg("vault", COMMITTED.vault), backup: arg("backup", COMMITTED.backup) });
  if (o < 0) process.stdout.write(text);
  else writeFileSync(process.argv[o + 1]!, text);
}
