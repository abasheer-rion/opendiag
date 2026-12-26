import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ArchiveError, openArchive, peekArchive, vinHash } from "../src/pro/backup-archive.ts";
import { HistoryStore, canonJson, recordSha, verifyRecords } from "../src/pro/history-store.ts";
import type { HistoryRecord, HistoryStorage } from "../src/pro/history-store.ts";
import { passphraseCheck } from "../src/pro/passphrase.ts";
import { rustRelated } from "../../../scripts/ci-run.ts";

// The Rust port of the backup file and history chain (packages/core-rs/backup) is compared with answers recorded from the TypeScript. The Rust
// tests replay the recorded file; this test keeps the recording honest (the TypeScript still gives those answers) and needs no Rust toolchain.

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const read = (p: string): string => readFileSync(join(root, p), "utf8");
const H = (s: string): string => (s.length === 0 ? "-" : Buffer.from(s, "utf8").toString("hex"));
const un = (s: string | undefined): Buffer => (s === undefined || s === "-" ? Buffer.alloc(0) : Buffer.from(s, "hex"));
const refused = (e: unknown): string => {
  if (!(e instanceof ArchiveError)) throw e;
  return `ERR ${e.code} ${H(e.message)}`;
};

async function answer(cmd: string): Promise<string> {
  const [op, a, b, c] = cmd.split(" ");
  const text = (): string => un(a).toString("utf8");
  if (op === "canon") {
    try {
      return `OK ${H(canonJson(JSON.parse(text())))}`;
    } catch {
      return "ERR";
    }
  }
  if (op === "recsha") return `OK ${recordSha(JSON.parse(text()) as HistoryRecord)}`;
  if (op === "vinhash") return `OK ${vinHash(JSON.parse(text()) as string)}`;
  if (op === "pass") {
    const p = passphraseCheck(text());
    return p.ok ? "OK" : `WEAK ${H(p.problems[0] as string)}`;
  }
  if (op === "verify") {
    const v = JSON.parse(text()) as { records: HistoryRecord[]; anchor?: never; vin?: string };
    const r = verifyRecords(v.records, v.anchor, v.vin);
    return r.ok ? "OK" : `BAD ${H(r.problem as string)} ${r.badSeq}`;
  }
  if (op === "folder") {
    const v = JSON.parse(text()) as { files: Record<string, string>; vin: string };
    const files = new Map(Object.entries(v.files));
    const store: HistoryStorage = { names: () => [...files.keys()].sort(), read: (n) => files.get(n), write: () => assert.fail("the check writes nothing"), probe: () => ({ writable: true }) };
    const k = new HistoryStore(store, { vin: v.vin, appVersion: "0.0.0-test" }).check();
    return `OK ${k.problem ? H(k.problem) : "-"} ${typeof k.badSeq === "number" ? k.badSeq : "-"} ${k.count} ${k.bytes} ${k.problem ? "- -" : `${k.headSeq} ${k.head}`}`;
  }
  if (op === "peek") {
    try {
      return `OK ${H(canonJson(peekArchive(un(a))))}`;
    } catch (e) {
      return refused(e);
    }
  }
  assert.equal(op, "open");
  try {
    const r = await openArchive(un(a), un(b).toString("utf8"), { minLogN: Number(c) });
    return `OK ${H(canonJson(r.meta))} ${H(canonJson(r.plain))}`;
  } catch (e) {
    return refused(e);
  }
}

test("[SR-200] every recorded answer the Rust tests are held to is still what TypeScript answers", async () => {
  const lines = read("packages/core-rs/backup/testdata/vectors.tsv").split("\n").filter(Boolean);
  assert.ok(lines.length >= 600, `only ${lines.length} vectors`);
  const seen = new Set<string>();
  for (const line of lines) {
    const [cmd, want] = line.split("\t") as [string, string];
    seen.add(cmd.split(" ")[0] as string);
    assert.equal(await answer(cmd), want, cmd.slice(0, 200));
  }
  assert.deepEqual([...seen].sort(), ["canon", "folder", "open", "pass", "peek", "recsha", "verify", "vinhash"]);
});

test("[SR-200] the app does not use the Rust port: nothing in any package's source refers to it", () => {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = join(d, n);
      if (n === "node_modules" || n === "dist" || n === "core-rs" || n === "test") return [];
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx|js|mjs|json)$/.test(n) ? [p] : [];
    });
  const files = walk(join(root, "packages"));
  assert.ok(files.length > 100, "found the sources");
  for (const f of files) assert.doesNotMatch(readFileSync(f, "utf8"), /opendiag_backup|core-rs\/backup|odbk_diff/, f);
});

test("[SR-200] the Rust port pins its crypto crates exactly, forbids unsafe, and keeps the TypeScript limits", () => {
  const toml = read("packages/core-rs/backup/Cargo.toml");
  const deps = toml.slice(toml.indexOf("[dependencies]"), toml.indexOf("[dev-dependencies]"));
  const lines = deps.split("\n").filter((l) => /^[\w-]+\s*=/.test(l));
  assert.deepEqual(lines.map((l) => l.split(/\s*=/)[0]).sort(), ["aes-gcm", "flate2", "scrypt", "sha2", "subtle", "unicode-normalization", "zeroize"], "a new dependency needs its reason written down first");
  for (const l of lines) assert.match(l, /version = "=\d+\.\d+\.\d+"/, l);
  assert.match(read("packages/core-rs/backup/src/lib.rs"), /#!\[forbid\(unsafe_code\)\]/);
  const ts = read("packages/core/src/pro/backup-archive.ts");
  const rs = read("packages/core-rs/backup/src/archive.rs") + read("packages/core-rs/backup/src/layout.rs");
  for (const [name, value] of [["KDF_LOG_N", "17"], ["KDF_MIN_LOG_N", "15"], ["KDF_MAX_LOG_N", "18"]] as const) {
    assert.match(ts, new RegExp(`${name} = ${value};`));
    assert.match(rs, new RegExp(`${name}: u8 = ${value};`));
  }
  assert.match(ts, /MAX_META = 4096;/);
  assert.match(rs, /MAX_META: usize = 4096;/);
  assert.match(ts, /MAX_ARCHIVE_BYTES = 256 \* 1024 \* 1024;/);
  assert.match(rs, /MAX_ARCHIVE_BYTES: usize = 256 \* 1024 \* 1024;/);
});

test("[SR-200] a change to the TypeScript the Rust port copies runs the Rust job", () => {
  for (const f of ["backup-archive", "history-store", "passphrase", "log-file"]) assert.equal(rustRelated([`packages/core/src/pro/${f}.ts`]), true, f);
});
