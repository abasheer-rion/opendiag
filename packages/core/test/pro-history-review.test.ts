import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  ArchiveError, BundleError, HistoryError, HistoryStore, MemoryStorage, Vault, anchorSha, applyRestore, clearBeforeList, collectBundle, historyView, openArchive, planRestore, recordSha, sealArchive, verifyRecords, PRO_CAR_VIN,
} from "../src/pro/index.ts";
import type { Anchor, HistoryBody, HistoryRecord, HistoryStorage, SafetyState, ScanBody } from "../src/pro/index.ts";

const VIN = PRO_CAR_VIN;
const PASS = "correct horse battery staple";
const SAFE: SafetyState = { state: "safe", realCarMode: false, writesEnabled: true, link: "read-only", ceiling: "on" };
let clock = Date.parse("2026-12-01T10:00:00Z");
const tick = (): Date => new Date((clock += 3_600_000));

/** A map store that can also create a file only if the name is free, like the disk one. */
class Mem extends MemoryStorage implements HistoryStorage {
  /** Called with the file list just handed out, to let a test slip a rival file in right after a check. */
  onNames: ((files: Map<string, string>, call: number) => void) | undefined;
  private calls = 0;
  override names(): string[] {
    const r = super.names();
    this.onNames?.(this.files, ++this.calls);
    return r;
  }
  rename(from: string, to: string): void {
    const t = this.files.get(from);
    if (t === undefined || this.files.has(to)) throw new Error("cannot move");
    this.files.set(to, t);
    this.files.delete(from);
  }
  writeNew(name: string, text: string): boolean {
    if (this.files.has(name)) return false;
    this.files.set(name, text);
    return true;
  }
}
/** The same, with no way to create a file exclusively: the old behaviour. */
class MemPlain extends Mem {
  override writeNew = undefined as unknown as Mem["writeNew"];
}
const mk = <M extends Mem>(m: M, cap?: number) => new HistoryStore(m, { vin: VIN, appVersion: "0.1.0", now: tick, ...(cap ? { capBytes: cap } : {}) });
const scanBody = (o: Partial<ScanBody> = {}): ScanBody => ({ scanId: crypto.randomUUID(), trigger: "scan", complete: true, odometer: { status: "unknown" }, modules: [], notRead: [], coding: [], codingUnread: [], ...o });
const add = (h: HistoryStore, kind: HistoryRecord["kind"] = "scan", body: HistoryBody = scanBody()) => h.append(kind, body, { mode: "practice", safety: SAFE });

test("[SR-113] review: taking away the head note of a longer history is reported, and so is a history cut short while it was being put back from a file", () => {
  const a = new Mem();
  const h = mk(a);
  for (let i = 0; i < 4; i++) add(h);
  a.files.delete("head.json");
  const c = h.check();
  assert.equal(c.ok, false);
  assert.match(c.problem ?? "", /head note is missing/);
  assert.throws(() => add(h), HistoryError);

  // A put-back that stops after its first record must not look whole.
  const src = mk(new Mem());
  for (let i = 0; i < 3; i++) add(src);
  const recs = src.load().records;
  const b = new Mem();
  const realWrite = b.writeNew.bind(b);
  b.writeNew = (n: string, t: string) => {
    if (n.startsWith("000002")) throw new Error("power cut");
    return realWrite(n, t);
  };
  assert.throws(() => mk(b).importChain(recs), /power cut/);
  assert.equal(b.files.has("000001-scan.json"), true);
  const after = mk(b).check();
  assert.equal(after.ok, false, "one record of three must not read as a whole history");
  assert.match(after.problem ?? "", /newest records are missing/);
});

test("[SR-113] review: a second writer that takes the same number never overwrites a record, and a fork is shown as damage", () => {
  // Same name taken between the check and the write: refused, the rival file is untouched.
  const m = new Mem();
  const h = mk(m);
  add(h);
  let rival = "";
  m.onNames = (files, call) => {
    if (call === 2) {
      rival = `${JSON.stringify({ rival: true })}\n`;
      files.set("000002-scan.json", rival);
    }
  };
  assert.throws(() => add(h), /already exists/);
  assert.equal(m.files.get("000002-scan.json"), rival, "the other writer's file is as it was");

  // A different kind with the same number: two files for one place in the chain.
  const m2 = new Mem();
  const h2 = mk(m2);
  add(h2);
  m2.onNames = (files, call) => {
    if (call === 2) files.set("000002-note.json", "{}\n");
  };
  assert.throws(() => add(h2), /same number/);
  m2.onNames = undefined;
  assert.equal(h2.check().ok, false);
  assert.throws(() => add(h2), HistoryError);
});

test("[SR-113] review: a record or prune note with a layout the screen cannot read, or a number outside the file names, is refused", () => {
  const h = mk(new Mem());
  for (let i = 0; i < 3; i++) add(h);
  const good = h.load().records;
  const reseal = (r: HistoryRecord): HistoryRecord => ({ ...r, sha: recordSha(r) });
  for (const [name, bad] of [
    ["scan with no module list", (r: HistoryRecord) => ({ ...r, body: { odometer: { status: "unknown" } } as unknown as HistoryBody })],
    ["null body", (r: HistoryRecord) => ({ ...r, body: null as unknown as HistoryBody })],
    ["a module with no fault list", (r: HistoryRecord) => ({ ...r, body: { ...(r.body as ScanBody), modules: [{ address: 1 }] } as unknown as HistoryBody })],
    ["number as a fraction", (r: HistoryRecord) => ({ ...r, seq: 3.5 })],
  ] as const) {
    const recs = structuredClone(good);
    recs[2] = reseal(bad(recs[2] as HistoryRecord));
    // Each is re-sealed with a correct fingerprint, as someone with the passphrase of a file could do.
    assert.equal(verifyRecords(recs, undefined, VIN).ok, false, name);
  }
  const mkAnchor = (o: Partial<Anchor>): Anchor => {
    const a: Anchor = { schema: 1, firstSeq: 4, prevSha: "a".repeat(64), prunedCount: 3, prunedAt: "2026-12-01T00:00:00.000Z", exportHeadSha: "b".repeat(64), sha: "", ...o };
    a.sha = anchorSha(a);
    return a;
  };
  for (const o of [{ firstSeq: 1e21 }, { firstSeq: -4 }, { firstSeq: 4.5 }, { firstSeq: 1_000_000 }, { prunedCount: 0 }, { prevSha: "../../x" }] as Partial<Anchor>[]) {
    assert.equal(verifyRecords([], mkAnchor(o), VIN).ok, false, JSON.stringify(o));
  }
  assert.equal(verifyRecords([], mkAnchor({}), VIN).ok, true);
  // A file that names an odd anchor writes nothing.
  const into = new Mem();
  assert.throws(() => mk(into).importChain([], mkAnchor({ firstSeq: 1e21 })), HistoryError);
  assert.equal(into.files.size, 0);
});

test("[SR-114] review: if the clock went back the screen says so, and records stay in the order they were made", () => {
  const times = ["2026-12-05T10:00:00Z", "2026-12-01T09:00:00Z", "2026-12-06T10:00:00Z"];
  let i = 0;
  const h = new HistoryStore(new Mem(), { vin: VIN, appVersion: "t", now: () => new Date(times[i++] as string) });
  add(h, "scan", scanBody({ odometer: { status: "read", km: 1000 } }));
  add(h, "scan", scanBody({ odometer: { status: "read", km: 1100 } }));
  add(h, "scan", scanBody({ odometer: { status: "read", km: 1200 } }));
  const v = historyView(h.load().records);
  const note = v.events.filter((e) => e.kind === "clock");
  assert.equal(note.length, 1);
  assert.equal(note[0]?.tone, "warn");
  assert.equal(note[0]?.seq, 2);
  assert.deepEqual(v.scans.map((s) => s.seq), [1, 2, 3], "order is by number, not by time");
  assert.equal(h.check().ok, true, "a clock that went back is not a broken chain");
});

test("[SR-112] review: a file made by someone who knows the passphrase cannot place a file outside the vault, whatever it names", async () => {
  const src = new Vault(new MemoryStorage(), tick);
  const payload = { schema_version: 1, txn_id: "t", tool_version: "x", vin: VIN, module_addr: 0x72, identity: {}, adapter: { name: "n" }, dids: [], sha256: "0".repeat(64), created_utc: "2026-12-01T00:00:00Z", verified: true };
  const m = await src.save("checklist", "../../../../etc/passwd", VIN, { note: payload });
  const e = await src.load(m.id);
  const evil = structuredClone(e);
  evil.id = "../../../../tmp/evil";
  evil.label = "../../evil\0name";
  const { sha: _s, ...rest } = evil;
  evil.sha = createHash("sha256").update(JSON.stringify(rest), "utf8").digest("hex");
  const target = new MemoryStorage();
  const into = new Vault(target, tick);
  const { meta } = await collectBundle({ vault: src, vin: VIN, appVersion: "t", now: tick });
  const plan = await planRestore(into, { schema: 1, vin: VIN, entries: [evil] }, meta);
  await applyRestore(into, plan, { schema: 1, vin: VIN, entries: [evil] });
  for (const n of target.names()) assert.match(n, /^\d{6}-[a-z-]+\.json$/, "every file the restore made has a plain generated name");
  assert.equal([...target.files.keys()].some((n) => n.includes("..") || n.includes("/")), false);
  // And a kind that is a path, or a file with a name in its kind, is refused before anything is written.
  const odd = structuredClone(e) as unknown as { kind: string; sha: string };
  odd.kind = "../x";
  await assert.rejects(planRestore(new Vault(new MemoryStorage(), tick), { schema: 1, vin: VIN, entries: [odd as never] }, meta), BundleError);
});

test("[SR-111] review: a header from the future, or a changed key setting, never opens, and a weak passphrase never seals", async () => {
  const src = new Vault(new MemoryStorage(), tick);
  await src.save("checklist", "x", VIN, { a: 1 });
  const { plain, meta } = await collectBundle({ vault: src, vin: VIN, appVersion: "t", now: tick });
  const file = await sealArchive(plain, meta, PASS, { logN: 10 });
  for (const [name, at, to] of [["version", 4, 2], ["version zero", 4, 0], ["key method", 6, 2], ["flags", 5, 3], ["scrypt r", 8, 9], ["scrypt p", 9, 2], ["spare byte", 10, 1]] as const) {
    const f = Buffer.from(file);
    f[at] = to;
    await assert.rejects(openArchive(f, PASS, { minLogN: 10 }), ArchiveError, name);
  }
  // Lowering N changes the key, so the seal fails; the header is also covered by the tag.
  const low = Buffer.from(file);
  low[7] = 9;
  await assert.rejects(openArchive(low, PASS, { minLogN: 9 }), /does not open/);
  // Two files from the same plain content never share salt or nonce.
  const a = await sealArchive(plain, meta, PASS, { logN: 10 });
  const b = await sealArchive(plain, meta, PASS, { logN: 10 });
  assert.notEqual(a.subarray(12, 40).toString("hex"), b.subarray(12, 40).toString("hex"));
  // The text of a wrong passphrase, a flipped ciphertext byte and a flipped tag byte is the same.
  const msgs = new Set<string>();
  for (const f of [(): Buffer => file, (): Buffer => { const x = Buffer.from(file); x[x.length - 20] = (x[x.length - 20] ?? 0) ^ 1; return x; }, (): Buffer => { const x = Buffer.from(file); x[x.length - 1] = (x[x.length - 1] ?? 0) ^ 1; return x; }]) {
    try {
      await openArchive(f(), PASS + "x", { minLogN: 10 });
    } catch (e) {
      msgs.add((e as Error).message);
    }
  }
  assert.equal(msgs.size, 1);
  await assert.rejects(sealArchive(plain, meta, "short"), /at least 12/);
});

test("[SR-115] review: a full history never loses a record to make room, and a record that would not fit is refused whole", () => {
  const m = new Mem();
  const h = mk(m, 6000);
  let n = 0;
  for (;;) {
    try {
      add(h, "scan", scanBody({ modules: [] }));
      n++;
    } catch (e) {
      assert.ok(e instanceof HistoryError);
      assert.equal(e.code, "full");
      break;
    }
    assert.ok(n < 100, "the cap must stop it");
  }
  const files = m.names().filter((x) => /^\d{6}-/.test(x));
  assert.equal(files.length, n);
  assert.equal(files.length > 0, true);
  assert.equal(mk(m, 6000).load().records.length, n);
  assert.equal(mk(m, 6000).check().ok, true);
});

test("[SR-113] review: pruning with an old proof, or twice, never loses a record and the oldest ones stay reachable by name", () => {
  const m = new Mem();
  const h = new HistoryStore(m, { vin: VIN, appVersion: "0.1.0", now: tick });
  for (let i = 0; i < 6; i++) add(h);
  const head1 = h.check().head;
  add(h);
  assert.throws(() => h.prune({ keepLast: 2, proof: { headSha: head1 }, confirm: true }), /not of the history as it is now/);
  const r = h.prune({ keepLast: 2, proof: { headSha: h.check().head }, confirm: true });
  assert.equal(r.moved, 5);
  assert.equal(m.names().filter((x) => x.startsWith("pruned-")).length, 5);
  assert.equal(h.check().ok, true);
  add(h);
  const r2 = h.prune({ keepLast: 1, proof: { headSha: h.check().head }, confirm: true });
  assert.equal(r2.moved, 2);
  assert.equal(m.names().filter((x) => x.startsWith("pruned-")).length, 7);
  assert.equal(h.check().prunedCount, 7);
  assert.equal(h.check().ok, true);
});

test("[SR-113] review: without exclusive create the store still refuses a taken number (the old path)", () => {
  const m = new MemPlain();
  const h = mk(m);
  add(h);
  m.files.set("000002-scan.json", "x");
  assert.throws(() => add(h), HistoryError);
});

test("[SR-119] review: a code that goes from a module the clear was not aimed at is not credited to the clear", () => {
  const h = mk(new Mem());
  const mod = (address: number, codes: string[]) => ({ address, hex: `0x${address.toString(16)}`, name: `M${address}`, answered: true, ident: {}, faults: codes.map((code) => ({ code, raw: code, status: 9, statusHex: "0x09", flags: [], active: true, pending: false, permanent: false, text: code })) });
  add(h, "scan", scanBody({ modules: [mod(0x12, ["P0011"]), mod(0x60, ["C0010"])] }));
  add(h, "scan", scanBody({ trigger: "before-clear", jobId: "job-1", modules: [mod(0x12, ["P0011"]), mod(0x60, ["C0010"])] }));
  add(h, "scan", scanBody({ trigger: "after-clear", jobId: "job-1", modules: [mod(0x12, []), mod(0x60, [])] }));
  h.append("clear", { jobId: "job-1", scope: "engine", reason: "r", state: "done", ok: true, addresses: [0x12], beforeScanId: "b", before: [{ address: 0x12, codes: ["P0011"] }, { address: 0x60, codes: ["C0010"] }] }, { mode: "practice", safety: SAFE });
  const f = historyView(h.load().records).faults;
  assert.equal(f.find((x) => x.code === "P0011")?.state, "cleared-by-us");
  assert.equal(f.find((x) => x.code === "C0010")?.state, "not-seen-now", "the clear was not aimed at that module");
  assert.equal(f.find((x) => x.code === "C0010")?.lastSeen.seq, 2, "it is still listed, with when it was last seen");
});

test("[SR-119] review: a code the clear plan listed is kept in the record even when the look just before the clear could not read that module", async () => {
  const look = scanBody({ modules: [{ address: 0x12, hex: "0x12", name: "DME", answered: true, ident: {}, faults: [{ code: "P0011", raw: "P0011", status: 9, statusHex: "0x09", flags: [], active: true, pending: false, permanent: false, text: "t" }] }, { address: 0x60, hex: "0x60", name: "KOMBI", answered: false, ident: {}, faults: [] }] });
  const plan = [
    { address: 0x12, willClear: true, faults: [{ code: "P0011" }] },
    { address: 0x60, willClear: true, faults: [{ code: "C0010" }, { code: "C0020" }] },
    { address: 0x29, willClear: false, faults: [{ code: "B0001" }] },
  ];
  const before = clearBeforeList(look, plan);
  assert.deepEqual(before.find((m) => m.address === 0x12), { address: 0x12, codes: ["P0011"] });
  assert.deepEqual(before.find((m) => m.address === 0x60), { address: 0x60, codes: ["C0010", "C0020"], source: "plan" });
  assert.equal(before.some((m) => m.address === 0x29), false, "a module the clear leaves alone is not part of its record");
});

test("[SR-119] review: the clear's line on the screen says which codes came from the clear plan", () => {
  const h = mk(new Mem());
  add(h, "scan", scanBody({ trigger: "before-clear", jobId: "j", modules: [] }));
  h.append("clear", { jobId: "j", scope: "car", reason: "r", state: "done", ok: true, beforeScanId: "abcdefgh1234", before: [{ address: 0x60, codes: ["C0010", "C0020"], source: "plan" }, { address: 0x12, codes: ["P0011"] }] }, { mode: "practice", safety: SAFE });
  const e = historyView(h.load().records).events.find((x) => x.kind === "clear");
  assert.match(e?.text ?? "", /3 codes were listed just before/);
  assert.match(e?.text ?? "", /2 of them are from the clear plan/);
});
