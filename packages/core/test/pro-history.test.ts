import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createBackup, SimTransport, DiagClient } from "../src/index.ts";
import {
  ArchiveError, BundleError, HistoryError, HistoryStore, MemoryStorage, Vault, OPEN_FAILED, applyRestore, collectBundle, codingMarkers, compareScans, faultTimeline, faultKindOf, historyView, mileageView, openArchive,
  passphraseCheck, peekArchive, planRestore, proCar, recordSha, sealArchive, vinHash, verifyRecords, PRO_CAR_VIN,
} from "../src/pro/index.ts";
import type { ArchiveMeta, HistoryBody, HistoryRecord, ScanBody, SafetyState, ModuleEntry } from "../src/pro/index.ts";
import type { HistoryStorage } from "../src/pro/index.ts";

const LOGN = { logN: 10 };
const OPEN = { minLogN: 10 };
const PASS = "correct horse battery staple";
const VIN = PRO_CAR_VIN;
const SAFE: SafetyState = { state: "safe", realCarMode: false, writesEnabled: true, link: "read-only", ceiling: "on" };

class Mem extends MemoryStorage implements HistoryStorage {
  rename(from: string, to: string): void {
    const t = this.files.get(from);
    if (t === undefined || this.files.has(to)) throw new Error("cannot move");
    this.files.set(to, t);
    this.files.delete(from);
  }
}
let clock = Date.parse("2026-12-01T10:00:00Z");
const tick = (): Date => new Date((clock += 3_600_000));
const store = (m = new Mem(), o: { cap?: number; vin?: string } = {}) => ({ m, h: new HistoryStore(m, { vin: o.vin ?? VIN, appVersion: "0.1.0", now: tick, ...(o.cap ? { capBytes: o.cap } : {}) }) });

const mod = (address: number, codes: { code: string; status?: number; permanent?: boolean }[], answered = true): ModuleEntry => ({
  address, hex: `0x${address.toString(16)}`, name: `Module ${address.toString(16)}`, answered, ident: { F195: "SW-1" }, faults: codes.map((c) => ({ code: c.code, raw: c.code, status: c.status ?? 0x09, statusHex: "0x09", flags: [], active: true, pending: false, permanent: c.permanent ?? false, text: `text ${c.code}` })),
});
const scan = (o: Partial<ScanBody> & { modules: ModuleEntry[] }): ScanBody => ({ scanId: crypto.randomUUID(), trigger: "scan", complete: true, odometer: { status: "unknown" }, notRead: [], coding: [], codingUnread: [], ...o });
const add = (h: HistoryStore, kind: HistoryRecord["kind"], body: HistoryBody) => h.append(kind, body, { mode: "practice", safety: SAFE });
const km = (n: number) => ({ status: "read" as const, km: n, module: 0x12, source: "std" });

test("[SR-110] a backup file round trips, carries only a label in the clear and the format header is as written", async () => {
  const vault = new Vault(new MemoryStorage(), tick);
  const car = proCar();
  const b = await createBackup(new DiagClient(new SimTransport(car.car)), { target: 0x6b, blocks: [{ did: 0x4a00 }].slice(0, 0).concat([{ did: 0xf187 }]) });
  b.vin = VIN;
  await vault.save("coding-backup", "test", VIN, b);
  const { plain, meta } = await collectBundle({ vault, vin: VIN, appVersion: "0.1.0", now: tick });
  const bytes = await sealArchive(plain, meta, PASS, LOGN);
  assert.equal(bytes.subarray(0, 4).toString("ascii"), "ODBK");
  assert.equal(bytes[4], 1);
  assert.equal(bytes.includes(Buffer.from(VIN)), false, "the car number is not in the file in the clear");
  assert.equal(bytes.includes(Buffer.from("coding-backup")), false);
  assert.deepEqual(peekArchive(bytes).vinHash, vinHash(VIN));
  const back = await openArchive(bytes, PASS, OPEN);
  assert.equal(back.plain.entries.length, 1);
  assert.equal(back.plain.vin, VIN);
  assert.notEqual(await sealArchive(plain, meta, PASS, LOGN).then((x) => x.toString("hex")), bytes.toString("hex"), "salt and nonce are new every time");
});

test("[SR-110] known answer: the same salt and nonce give the same file, with the strong key setting in the header", async () => {
  const meta: ArchiveMeta = { format: "opendiag-backup", version: 1, vinHash: vinHash(VIN), label: "", backups: 0, historyRecords: 0, appVersion: "t", created: "2026-12-01T00:00:00.000Z" };
  const fixed = (n: number) => Buffer.alloc(n, 7);
  const a = await sealArchive({ schema: 1, vin: VIN, entries: [] }, meta, PASS, { random: fixed });
  const b = await sealArchive({ schema: 1, vin: VIN, entries: [] }, meta, PASS, { random: fixed });
  assert.equal(a.toString("hex"), b.toString("hex"));
  assert.deepEqual([...a.subarray(4, 12)], [1, 0, 1, 17, 8, 1, 0, 0], "version, flags, scrypt, 2^17, r 8, p 1");
  assert.deepEqual([...a.subarray(12, 28)], [...fixed(16)]);
  assert.equal((await openArchive(a, PASS)).plain.vin, VIN);
});

async function small(): Promise<{ bytes: Buffer; meta: ArchiveMeta }> {
  const meta: ArchiveMeta = { format: "opendiag-backup", version: 1, vinHash: vinHash(VIN), label: "x", backups: 0, historyRecords: 0, appVersion: "t", created: "2026-12-01T00:00:00.000Z" };
  return { bytes: await sealArchive({ schema: 1, vin: VIN, entries: [] }, meta, PASS, LOGN), meta };
}

test("[SR-111] a wrong passphrase opens nothing and says the one plain thing", async () => {
  const { bytes } = await small();
  for (const p of ["wrong passphrase here", "", PASS + " "]) await assert.rejects(openArchive(bytes, p, OPEN), (e: unknown) => e instanceof ArchiveError && e.message === OPEN_FAILED);
});

test("[SR-111] a flipped bit in any region (header, label, length, ciphertext, tag) fails closed", async () => {
  const { bytes } = await small();
  let tried = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = Buffer.from(bytes);
    b[i] = (b[i] as number) ^ 0x01;
    tried++;
    await assert.rejects(openArchive(b, PASS, OPEN), ArchiveError, `byte ${i}`);
  }
  assert.equal(tried, bytes.length);
});

test("[SR-111] a cut file and a file with extra bytes are refused, whatever the length", async () => {
  const { bytes } = await small();
  for (let n = 0; n < bytes.length; n += Math.max(1, Math.floor(bytes.length / 40))) await assert.rejects(openArchive(bytes.subarray(0, n), PASS, OPEN), ArchiveError, `cut at ${n}`);
  await assert.rejects(openArchive(Buffer.concat([bytes, Buffer.from([0])]), PASS, OPEN), /extra bytes/);
  await assert.rejects(openArchive(Buffer.from("not a backup at all, just some text"), PASS, OPEN), /not an OpenDiag backup/);
});

test("[SR-111] a file that asks for weak key settings is refused before any key work", async () => {
  const { bytes } = await small();
  await assert.rejects(openArchive(bytes, PASS), /weaker key settings/);
});

test("[SR-110] the passphrase rules: a minimum length, a plain hint, and no weak passphrase is ever used to seal", async () => {
  assert.equal(passphraseCheck("short").ok, false);
  assert.equal(passphraseCheck("short").label, "too short");
  assert.equal(passphraseCheck("aaaaaaaaaaaaaaaa").ok, false);
  assert.equal(passphraseCheck(PASS).ok, true);
  assert.equal(passphraseCheck("correct horse battery staple window").label, "strong");
  assert.match(passphraseCheck("passwordpassword1").hint, /Weak|weak/);
  const meta = (await small()).meta;
  await assert.rejects(sealArchive({ schema: 1, vin: VIN, entries: [] }, meta, "short", LOGN), /at least 12/);
});

async function vaultWith(vin = VIN): Promise<{ vault: Vault; id: string }> {
  const vault = new Vault(new MemoryStorage(), tick);
  const car = proCar();
  const b = await createBackup(new DiagClient(new SimTransport(car.car)), { target: 0x6b, blocks: [{ did: 0xf187 }] });
  b.vin = vin;
  const m = await vault.save("coding-backup", "before", vin, b);
  return { vault, id: m.id };
}

test("[SR-112] import checks everything before writing: a wrong car number, a changed copy and a bad coding fingerprint refuse the whole file and write nothing", async () => {
  const { vault } = await vaultWith();
  const { plain, meta } = await collectBundle({ vault, vin: VIN, appVersion: "t", now: tick });
  const target = new Vault(new MemoryStorage(), tick);
  const ok = await planRestore(target, plain, meta);
  assert.equal(ok.toAdd, 1);
  const other = structuredClone(plain);
  other.entries[0]!.vin = "WBA00000000000001";
  await assert.rejects(planRestore(target, other, meta), BundleError);
  const changed = structuredClone(plain);
  (changed.entries[0]!.payload as { module_addr: number }).module_addr = 0x70;
  await assert.rejects(planRestore(target, changed, meta), /failed its check/);
  const badSha = structuredClone(plain);
  (badSha.entries[0]!.payload as { sha256: string }).sha256 = "0".repeat(64);
  await assert.rejects(planRestore(target, badSha, meta), /failed its check/);
  const lie = { ...meta, vinHash: vinHash("WBA00000000000001") };
  await assert.rejects(planRestore(target, plain, lie), /does not match its label/);
  assert.deepEqual(await target.list(), [], "nothing was written by any refused file");
});

test("[SR-112] a second import adds nothing and overwrites nothing; one bad copy among good ones stops all of them", async () => {
  const { vault } = await vaultWith();
  const { plain, meta } = await collectBundle({ vault, vin: VIN, appVersion: "t", now: tick });
  const target = new Vault(new MemoryStorage(), tick);
  const p1 = await planRestore(target, plain, meta);
  const r1 = await applyRestore(target, p1, plain);
  assert.equal(r1.added.length, 1);
  const before = JSON.stringify(await target.list());
  const p2 = await planRestore(target, plain, meta);
  assert.equal(p2.toAdd, 0);
  assert.equal(p2.duplicates, 1);
  const r2 = await applyRestore(target, p2, plain);
  assert.equal(r2.added.length, 0);
  assert.equal(JSON.stringify(await target.list()), before);
  const mixed = structuredClone(plain);
  const bad = structuredClone(plain.entries[0]!);
  bad.id = crypto.randomUUID();
  bad.sha = "1".repeat(64);
  mixed.entries.push(bad);
  const fresh = new Vault(new MemoryStorage(), tick);
  await assert.rejects(planRestore(fresh, mixed, { ...meta, backups: 2 }), BundleError);
  assert.deepEqual(await fresh.list(), []);
});

test("[SR-112] the same copy twice inside one file is added once", async () => {
  const { vault } = await vaultWith();
  const { plain, meta } = await collectBundle({ vault, vin: VIN, appVersion: "t", now: tick });
  const twice = structuredClone(plain);
  const copy = structuredClone(plain.entries[0]!);
  copy.id = crypto.randomUUID();
  const { sha: _old, ...rest } = copy;
  copy.sha = createHash("sha256").update(JSON.stringify(rest)).digest("hex");
  twice.entries.push(copy);
  const target = new Vault(new MemoryStorage(), tick);
  const p = await planRestore(target, twice, { ...meta, backups: 2 });
  assert.equal(p.toAdd, 1);
  assert.equal(p.duplicates, 1);
  assert.equal((await applyRestore(target, p, twice)).added.length, 1);
});

test("[SR-112] a restore is only files: the restore code has no link, no frame and no car", () => {
  for (const f of ["backup-bundle.ts", "backup-archive.ts", "history-store.ts", "history-view.ts"]) {
    const t = readFileSync(join(import.meta.dirname, "..", "src", "pro", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(t, /safe-link|SafeLink|ArmedLink|\.request\(|transport|from "\.\/ceiling|writeDid|Uint8Array\.of\(0x/, f);
  }
});

test("[SR-112] an export refuses a damaged vault or a damaged copy and names the problem", async () => {
  const { vault, id } = await vaultWith();
  const s = (vault as unknown as { store: MemoryStorage }).store;
  const name = s.names()[0] as string;
  s.files.set(name, (s.read(name) as string).replace("before", "after!"));
  await assert.rejects(collectBundle({ vault, vin: VIN, appVersion: "t" }), /failed its check/);
  assert.ok(id);
});

test("[SR-113] history: records chain, read back, and survive a reload", () => {
  const { m, h } = store();
  const a = add(h, "scan", scan({ modules: [mod(0x12, [{ code: "P0011" }])] }));
  const b = add(h, "scan", scan({ modules: [mod(0x12, [])] }));
  assert.equal(a.prev, "0".repeat(64));
  assert.equal(b.prev, a.sha);
  const again = new HistoryStore(m, { vin: VIN, appVersion: "x" }).load();
  assert.equal(again.check.ok, true);
  assert.equal(again.records.length, 2);
  assert.equal(recordSha(again.records[1]!), b.sha);
});

test("[SR-113] history tamper: a changed, dropped, reordered, foreign or missing-newest record is reported and nothing more is added", () => {
  const mk = () => {
    const x = store();
    for (let i = 0; i < 4; i++) add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "P0011" }])] }));
    return x;
  };
  const cases: [string, (m: Mem) => void][] = [
    ["changed", (m) => m.files.set("000002-scan.json", (m.files.get("000002-scan.json") as string).replace("P0011", "P0012"))],
    ["dropped middle", (m) => void m.files.delete("000002-scan.json")],
    ["dropped newest", (m) => void m.files.delete("000004-scan.json")],
    ["swapped", (m) => { const a = m.files.get("000002-scan.json") as string; m.files.set("000002-scan.json", m.files.get("000003-scan.json") as string); m.files.set("000003-scan.json", a); }],
    ["unreadable", (m) => m.files.set("000003-scan.json", "{ half")],
    ["wrong kind name", (m) => { m.files.set("000003-note.json", m.files.get("000003-scan.json") as string); m.files.delete("000003-scan.json"); }],
  ];
  for (const [name, f] of cases) {
    const { m, h } = mk();
    f(m);
    const c = h.check();
    assert.equal(c.ok, false, name);
    assert.ok(c.problem, name);
    assert.throws(() => add(h, "scan", scan({ modules: [] })), HistoryError, name);
    assert.equal(m.names().filter((n) => /^\d{6}-/.test(n)).length >= 0, true);
  }
  const x = mk();
  const other = new HistoryStore(x.m, { vin: "WBA00000000000001", appVersion: "x" });
  assert.equal(other.check().ok, false, "records of another car are not trusted");
});

test("[SR-113] a record rebuilt with a good fingerprint but the wrong place in the chain is still caught", () => {
  const { h } = store();
  for (let i = 0; i < 3; i++) add(h, "scan", scan({ modules: [mod(0x12, [])] }));
  const recs = structuredClone(h.load().records);
  recs[2]!.prev = "0".repeat(64);
  recs[2]!.sha = recordSha(recs[2]!);
  const v = verifyRecords(recs, undefined, VIN);
  assert.equal(v.ok, false);
  assert.equal(v.badSeq, 3);
  assert.match(v.problem ?? "", /does not follow/);
});

test("[SR-113] a crash in the middle of a write leaves the history whole, and the next record takes the next number", () => {
  const x = store();
  add(x.h, "scan", scan({ modules: [] }));
  const real = x.m.write.bind(x.m);
  x.m.write = (n: string, t: string) => {
    if (n.startsWith("000002")) throw new Error("power cut");
    real(n, t);
  };
  assert.throws(() => add(x.h, "scan", scan({ modules: [] })), /power cut/);
  x.m.write = real;
  assert.equal(x.h.check().ok, true);
  assert.equal(x.h.check().count, 1);
  assert.equal(add(x.h, "scan", scan({ modules: [] })).seq, 2);
  // Crash between the record and the head note: the note lags by one and that is not damage.
  x.m.files.set("head.json", `${JSON.stringify({ seq: 1, sha: x.h.load().records[0]!.sha })}\n`);
  assert.equal(x.h.check().ok, true);
});

test("[SR-115] the size cap warns first, then refuses new records with a plain message, and deletes nothing", () => {
  const x = store(new Mem(), { cap: 6000 });
  let last: ReturnType<typeof x.h.check> | undefined;
  let refused = 0;
  for (let i = 0; i < 30; i++) {
    try {
      add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "P0011" }])] }));
    } catch (e) {
      assert.ok(e instanceof HistoryError && e.code === "full");
      assert.match(e.message, /Nothing was deleted/);
      refused++;
    }
    const c = x.h.check();
    if (c.nearFull && !last) last = c;
  }
  assert.ok(last, "a warning came before the limit");
  assert.ok(refused > 0);
  const n = x.h.check().count;
  assert.equal(x.m.names().filter((f) => /^\d{6}-/.test(f)).length, n, "no file was removed");
});

test("[SR-115] pruning needs the owner's yes and a proof of a verified export of exactly this history, and only renames files", () => {
  const x = store();
  for (let i = 0; i < 6; i++) add(x.h, "scan", scan({ modules: [mod(0x12, [])] }));
  const head = x.h.check().head;
  assert.throws(() => x.h.prune({ keepLast: 2, proof: { headSha: head }, confirm: false as unknown as true }), /explicit yes/);
  assert.throws(() => x.h.prune({ keepLast: 2, proof: { headSha: "0".repeat(64) }, confirm: true }), /not of the history as it is now/);
  assert.equal(x.h.check().count, 6);
  const r = x.h.prune({ keepLast: 2, proof: { headSha: head }, confirm: true });
  assert.deepEqual(r, { moved: 4, kept: 2 });
  const c = x.h.check();
  assert.equal(c.ok, true);
  assert.equal(c.count, 2);
  assert.equal(c.prunedCount, 4);
  assert.equal(x.m.names().filter((f) => f.startsWith("pruned-")).length, 4, "the old files are still there");
  assert.equal(add(x.h, "scan", scan({ modules: [] })).seq, 7);
  assert.equal(x.h.check().ok, true);
});

test("[SR-113] a history from a file goes into an empty history and never into one that has records", () => {
  const a = store();
  for (let i = 0; i < 3; i++) add(a.h, "scan", scan({ modules: [] }));
  const recs = a.h.load().records;
  const b = store();
  assert.equal(b.h.importChain(recs).written, 3);
  assert.equal(b.h.check().ok, true);
  assert.throws(() => b.h.importChain(recs), /already has history/);
  const forged = structuredClone(recs);
  (forged[1]!.body as { complete: boolean }).complete = false;
  assert.throws(() => store().h.importChain(forged), /does not check out/);
  assert.equal(verifyRecords(recs, undefined, VIN).ok, true);
});

test("[SR-114] the mileage dropping between scans is a red notice with both numbers, never hidden or changed; unknown stays unknown", () => {
  const x = store();
  add(x.h, "scan", scan({ modules: [mod(0x12, [])], odometer: km(84000) }));
  add(x.h, "scan", scan({ modules: [mod(0x12, [])], odometer: { status: "unknown", why: "none" } }));
  add(x.h, "scan", scan({ modules: [mod(0x12, [])], odometer: km(83000) }));
  const recs = x.h.load().records;
  const v = mileageView(recs);
  assert.equal(v.unknownScans, 1);
  assert.deepEqual(v.points.map((p) => p.km), [84000, 83000], "the unknown scan is not filled in");
  assert.equal(v.notices.length, 1);
  assert.equal(v.notices[0]!.kind, "went-down");
  assert.equal(v.notices[0]!.tone, "alert");
  assert.match(v.notices[0]!.text, /went down/);
  assert.match(v.notices[0]!.text, /84,000\.0 km/);
  assert.match(v.notices[0]!.text, /83,000\.0 km/);
  assert.match(v.notices[0]!.text, /do not change it/);
  const c = compareScans(recs, 1, 3)!;
  assert.equal(c.odometer.tone, "alert");
  assert.equal(c.odometer.delta, -1000);
});

test("[SR-114] mileage rising normally gives no notice, and a huge jump is only a yellow note", () => {
  const x = store();
  add(x.h, "scan", scan({ modules: [], odometer: km(1000) }));
  add(x.h, "scan", scan({ modules: [], odometer: km(1050) }));
  assert.equal(mileageView(x.h.load().records).notices.length, 0);
  add(x.h, "scan", scan({ modules: [], odometer: km(90000) }));
  const n = mileageView(x.h.load().records).notices;
  assert.deepEqual(n.map((q) => [q.kind, q.tone]), [["big-jump", "warn"]]);
});

test("[SR-114] nothing in the history code can ask a car for anything, and the only mileage request is a read of the standard value", () => {
  const t = readFileSync(join(import.meta.dirname, "..", "..", "desktop", "src", "pro", "history-scan.ts"), "utf8");
  assert.match(t, /readPid\(ODOMETER_PID/);
  assert.doesNotMatch(t, /writeDataByIdentifier|0x2e|writeDid|\.request\(|armer|arm\(/i);
});

test("[SR-119] the timeline: first seen, last seen, cleared by us, came back, and a silent module is not 'gone'", () => {
  const x = store();
  add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "P0011" }]), mod(0x18, [{ code: "P1234" }])] }));
  add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "P0011" }]), mod(0x18, [], false)] }));
  const jobId = "job-1";
  add(x.h, "scan", scan({ trigger: "before-clear", modules: [mod(0x12, [{ code: "P0011" }]), mod(0x18, [{ code: "P1234" }])] }));
  add(x.h, "clear", { jobId, scope: "car", reason: "testing", state: "done", ok: true, beforeScanId: "x", before: [{ address: 0x12, codes: ["P0011"] }] });
  add(x.h, "scan", scan({ trigger: "after-clear", jobId, modules: [mod(0x12, []), mod(0x18, [{ code: "P1234" }])] }));
  add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "P0011" }]), mod(0x18, [{ code: "P1234" }])] }));
  const f = faultTimeline(x.h.load().records);
  const p11 = f.find((l) => l.code === "P0011")!;
  assert.equal(p11.state, "present");
  assert.equal(p11.returned, 1);
  assert.deepEqual(p11.events.map((e) => e.kind), ["first-seen", "cleared-by-us", "returned"]);
  const p12 = f.find((l) => l.code === "P1234")!;
  assert.deepEqual(p12.events.map((e) => e.kind), ["first-seen"], "no event for a scan in which the module did not answer");
  assert.equal(p12.seen, 4);
  const v = historyView(x.h.load().records);
  assert.match(v.events.find((e) => e.kind === "clear")!.text, /1 code/);
});

test("[SR-119] compare two scans: new, gone, changed status, version changes and modules that cannot be compared", () => {
  const x = store();
  add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "A", status: 1 }, { code: "B" }]), mod(0x18, [])] }));
  const m2 = mod(0x12, [{ code: "A", status: 9 }, { code: "C" }]);
  m2.ident = { F195: "SW-2" };
  add(x.h, "scan", scan({ modules: [m2, mod(0x18, [], false)] }));
  const c = compareScans(x.h.load().records, 2, 1)!;
  assert.deepEqual([c.a.seq, c.b.seq], [1, 2]);
  assert.deepEqual(c.added.map((q) => q.code), ["C"]);
  assert.deepEqual(c.removed.map((q) => q.code), ["B"]);
  assert.equal(c.changed.length, 1);
  assert.deepEqual(c.identChanged.map((q) => [q.from, q.to]), [["SW-1", "SW-2"]]);
  assert.equal(c.notComparable.length, 1);
  assert.equal(compareScans(x.h.load().records, 1, 9), undefined);
});

test("[SR-119] coding markers: ours, changed elsewhere, and unknown are told apart and never guessed", () => {
  const sha = (c: string) => c.repeat(64).slice(0, 64);
  const x = store();
  const co = (s: string) => ({ address: 0x6b, did: 0x4a00, sha256: sha(s), length: 4 });
  add(x.h, "scan", scan({ modules: [mod(0x6b, [])], coding: [co("a")] }));
  assert.equal(codingMarkers(x.h.load().records)[0]!.state, "unknown");
  add(x.h, "coding", { jobId: "abcdef12-0000", kind: "write", feature: "f", address: 0x6b, did: 0x4a00, ok: true, state: "done", shaBefore: sha("a"), shaAfter: sha("b") });
  let m = codingMarkers(x.h.load().records)[0]!;
  assert.equal(m.state, "ours");
  assert.match(m.text, /Last coded by OpenDiag at 2026-12-\d\d \d\d:\d\d UTC \(job abcdef12\)/);
  add(x.h, "scan", scan({ modules: [mod(0x6b, [])], coding: [co("b")] }));
  assert.equal(codingMarkers(x.h.load().records)[0]!.state, "ours");
  add(x.h, "scan", scan({ modules: [mod(0x6b, [])], coding: [co("c")] }));
  m = codingMarkers(x.h.load().records)[0]!;
  assert.equal(m.state, "elsewhere");
  assert.match(m.text, /Coded elsewhere or unknown/);
  assert.doesNotMatch(m.text, /by (someone|the dealer|a shop)/i);
  const y = store();
  add(y.h, "scan", scan({ modules: [mod(0x6b, [])], coding: [co("a")] }));
  add(y.h, "scan", scan({ modules: [mod(0x6b, [])], coding: [co("d")] }));
  assert.equal(codingMarkers(y.h.load().records)[0]!.state, "elsewhere", "a change with no job of ours between is not ours");
  const z = store();
  add(z.h, "coding", { jobId: "j", kind: "write", feature: "f", address: 0x6b, did: 0x4a00, ok: true, state: "done" });
  assert.equal(codingMarkers(z.h.load().records)[0]!.state, "ours-unverified");
});

test("[SR-111] property: random passphrases and random bit flips never open a file wrongly", async () => {
  const meta: ArchiveMeta = { format: "opendiag-backup", version: 1, vinHash: vinHash(VIN), label: "", backups: 0, historyRecords: 0, appVersion: "t", created: "2026-12-01T00:00:00.000Z" };
  let seed = 12345;
  const rnd = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n);
  for (let i = 0; i < 12; i++) {
    const pass = Array.from({ length: 12 + rnd(20) }, () => String.fromCharCode(33 + rnd(90))).join("");
    if (!passphraseCheck(pass).ok) continue;
    const bytes = await sealArchive({ schema: 1, vin: VIN, entries: [] }, meta, pass, LOGN);
    assert.equal((await openArchive(bytes, pass, OPEN)).plain.vin, VIN);
    const bad = Buffer.from(bytes);
    const at = rnd(bad.length);
    bad[at] = (bad[at] as number) ^ (1 << rnd(8));
    await assert.rejects(openArchive(bad, pass, OPEN), ArchiveError);
    await assert.rejects(openArchive(bytes, pass + "x", OPEN), ArchiveError);
  }
});

test("[SR-119] a code in memory is not called failing unless its status byte says the check is failing (ISO 14229 bits 0, 2, 3, 7)", () => {
  const x = store();
  add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "A", status: 0x09 }, { code: "B", status: 0x08 }, { code: "C", status: 0x04 }, { code: "D", status: 0xaf }, { code: "E", status: 0x00, permanent: true }])] }));
  const by = (c: string) => faultTimeline(x.h.load().records).find((l) => l.code === c)!;
  assert.equal(by("A").kind, "active", "bit 0 testFailed");
  assert.equal(by("B").kind, "stored", "confirmed only: in memory, not failing now");
  assert.equal(by("C").kind, "pending", "pending bit without confirmed");
  assert.equal(by("D").kind, "active");
  assert.equal(by("D").lampRequested, true, "bit 7 warning lamp");
  assert.equal(by("B").lampRequested, false);
  assert.equal(by("A").lastStatusHex, "0x09");
  assert.equal(by("A").raw, "A", "the code bytes as the module gave them travel with the code");
  assert.equal(by("E").kind, "listed", "a status of 0 claims nothing");
  // The latest listing wins: the same code now only stored.
  add(x.h, "scan", scan({ modules: [mod(0x12, [{ code: "A", status: 0x08 }])] }));
  assert.equal(by("A").kind, "stored");
  assert.equal(by("A").state, "present", "still listed, so still in memory");
});

test("[SR-119] property: over all 256 status bytes a failing, lamp or unfinished code is never shown as merely stored", () => {
  for (let st = 0; st < 256; st++) {
    const k = faultKindOf(st);
    if (st & 0x01) assert.equal(k, "active", `0x${st.toString(16)}`);
    else if (st & 0x80) assert.equal(k, "lamp", `0x${st.toString(16)} lamp`);
    if (k === "stored") {
      assert.equal(st & 0x01, 0);
      assert.equal(st & 0x80, 0, "a lamp request is never stored");
      assert.equal(st & 0x02, 0, "failed this cycle is never stored");
      assert.equal(st & 0x50, 0, "an unfinished check is never stored");
      assert.notEqual(st & 0x08, 0, "stored needs the confirmed bit");
    }
    if (st & 0x02 && !(st & 0x81)) assert.equal(k, "intermittent");
    if (st === 0) assert.equal(k, "listed");
    assert.equal(faultKindOf(st | 0x100), k, "only the low byte counts");
  }
  assert.equal(faultKindOf(0x08, 0x00), "listed", "a module that does not report bit 0 cannot show not failing");
  assert.equal(faultKindOf(0x08, 0xff), "stored");
  assert.equal(faultKindOf(0x09, 0x00), "active", "a set bit is evidence whatever the mask says");
});
