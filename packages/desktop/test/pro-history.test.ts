import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SimTransport, applyChecksum, asciiBytes } from "../../core/src/index.ts";
import { CAR_DRL_DID, CAR_FEM_ADDRESS, PRO_CAR_PACK, PRO_CAR_VIN, proCar } from "../../core/src/pro/index.ts";
import { PRO_ALLOWED, PRO_CHANNELS, IpcRejected, parseBackupExport, parseBackupImport, parseHistoryPrune, parseHistoryCompare } from "../src/pro/contract.ts";
import { createProDispatcher } from "../src/pro/handlers.ts";
import { ProSession } from "../src/pro/session.ts";

const here = dirname(fileURLToPath(import.meta.url));
const dirs: string[] = [];
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tmp = (p: string): string => {
  const d = mkdtempSync(join(tmpdir(), p));
  dirs.push(d);
  return d;
};
const PASS = "correct horse battery staple";
const SMALL = { logN: 10, minLogN: 10 };

const OPT = PRO_CAR_PACK.coding[0]!;
/** A made-up body-module block that matches the candidate layout, with a valid checksum: what a real car's module would hold. */
function carBlock(): number[] {
  const b = new Uint8Array(OPT.block.length);
  for (let i = 0; i < 30; i++) b[i] = (i * 7 + 5) & 0xff;
  applyChecksum(OPT.integrity!.checksum, b);
  return [...b];
}

function rig(o: { pick?: { save?: string; open?: string }; real?: boolean; cap?: number; fresh?: number } = {}) {
  const dir = tmp("hist-");
  const pc = proCar();
  if (o.real) {
    pc.car.ecus.delete(0x6b);
    const fem = pc.car.ecus.get(CAR_FEM_ADDRESS)!;
    const dids = fem.cfg.dids as Record<number, number[]>;
    dids[0xf187] = [...asciiBytes("FEM-PART")];
    dids[0xf195] = [...asciiBytes("SW-FEM-UNDER-TEST")];
    dids[CAR_DRL_DID] = carBlock();
  }
  const pick = { ...o.pick };
  const files = { pickSave: async () => pick.save, pickOpen: async () => pick.open };
  const s = new ProSession(dir, {
    files,
    ...(o.real ? { openCar: () => new SimTransport(pc.car) } : {}),
    history: { archive: SMALL, ...(o.cap ? { capBytes: o.cap } : {}), ...(o.fresh !== undefined ? { backupFreshMs: o.fresh } : {}) },
  });
  return { s, pc, dir, pick, d: createProDispatcher(s) };
}
/** What a refusal looks like to the window: either a reply with ok false or a plain message thrown. Returns the message, or "" if it went through. */
async function refusal(p: Promise<{ ok: boolean; message: string }>): Promise<string> {
  try {
    const r = await p;
    return r.ok ? "" : r.message;
  } catch (e) {
    assert.ok(e instanceof IpcRejected, String(e));
    return e.message;
  }
}
const real = async (o: Parameters<typeof rig>[0] = {}) => {
  const r = rig({ ...o, real: true });
  await r.s.connect("enet", "127.0.0.1");
  return r;
};

test("[SR-117] connecting to a real car takes one read-only backup first, checked, once per car, and sends nothing that writes", async () => {
  const { s } = await real();
  const st = await s.historyStatus();
  assert.equal(st.connectBackup.state, "saved", st.connectBackup.message);
  assert.ok(st.connectBackup.backupIds.length >= 1);
  const list = await s.vaultList();
  assert.equal(list.filter((m) => m.kind === "coding-backup").length, st.connectBackup.backupIds.length);
  assert.ok(list.every((m) => m.ok), "every copy checks out");
  assert.equal(s.status().unfinishedWrites, 0);
  await s.connect("enet", "127.0.0.1");
  assert.equal((await s.vaultList()).length, list.length, "the same car in the same run is not backed up twice");
  const log = JSON.stringify(s.logRead(0).entries);
  assert.doesNotMatch(log, /"(?:2e|2f|31|34|36|3d)\//i);
});

test("[SR-117] the practice car takes no connect backup, and a reconnect of the same car in one run does not take another", async () => {
  const p = rig();
  assert.equal((await p.s.historyStatus()).connectBackup.state, "not-yet");
  const r = await real({ fresh: 0 });
  const n = (await r.s.vaultList()).length;
  await r.s.connect("enet", "127.0.0.1");
  assert.equal((await r.s.vaultList()).length, n, "same car, same run: once");
});

test("[SR-119] a scan of the car is filed with codes, status bytes, identifiers, mileage and the safety state, and a clear keeps the list from before it", async () => {
  const { s, pc } = await real();
  pc.state.odometerKm = 84213.4;
  const v = await s.vehicle();
  assert.equal(v.history?.ok, true, v.history?.message);
  const view = s.historyView();
  assert.equal(view.check?.ok, true);
  const scans = view.view!.scans;
  assert.ok(scans.length >= 1);
  assert.equal(scans[scans.length - 1]!.km, 84213.4);
  assert.ok(view.view!.faults.length >= 1, "the demo car has stored codes");
  const code = view.view!.faults[0]!;
  assert.equal(code.state, "present");
  const plan = await s.clearPlan({ kind: "module", address: code.address });
  assert.ok(plan.id);
  const before = s.historyView().view!.scans.length;
  const run = await s.clearRun(plan.id, "other");
  assert.equal(run.job.state === "done" || run.job.state === "aborted", true);
  const after = s.historyView().view!;
  if (run.job.state === "done") {
    assert.ok(after.scans.length >= before + 2, "a snapshot just before and one just after");
    assert.ok(after.events.some((e) => e.kind === "clear"));
    assert.equal(after.faults.find((f) => f.code === code.code)?.state, "cleared-by-us");
    assert.ok(after.faults.find((f) => f.code === code.code)?.firstSeen, "the code from before the clear is still on record");
  }
});

test("[SR-114] the mileage dropping between two scans of the same car shows a red notice; nothing in the app can change it", async () => {
  const { s, pc } = await real();
  pc.state.odometerKm = 90000;
  await s.historyScan();
  pc.state.odometerKm = 80000;
  const r = await s.historyScan();
  assert.equal(r.ok, true, r.message);
  const m = s.historyView().view!.mileage;
  assert.ok(m.notices.some((n) => n.kind === "went-down" && n.tone === "alert"));
  assert.equal(m.points.at(-1)!.km, 80000);
  assert.equal(m.points.at(-2)!.km, 90000);
  const src = readFileSync(join(here, "..", "src", "pro", "contract.ts"), "utf8");
  assert.doesNotMatch(src, /odometer/i, "no channel takes a mileage");
});

test("[SR-110] export makes one file at the picked place, never inside the vault, and it reads back with the passphrase", async () => {
  const out = tmp("out-");
  const { s, pick } = await real();
  pick.save = join(out, "mine.odbk");
  const r = await s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS });
  assert.equal(r.ok, true, r.message);
  assert.ok(existsSync(pick.save));
  const bytes = readFileSync(pick.save);
  assert.equal(bytes.subarray(0, 4).toString(), "ODBK");
  assert.equal(bytes.includes(Buffer.from(PRO_CAR_VIN)), false);
  assert.equal(JSON.stringify(r).includes(PASS), false);
  pick.open = pick.save;
  const p = await s.backupPreview({ passphrase: PASS });
  assert.equal(p.ok, true, p.message);
  assert.equal(p.matchesConnected, true);
  assert.ok((p.meta?.backups ?? 0) >= 1);
});

test("[SR-110] export is refused for a weak or mismatched passphrase, for a place inside the backup folder, and over an existing file", async () => {
  const out = tmp("out-");
  const { s, pick, dir } = await real();
  pick.save = join(out, "a.odbk");
  assert.match(await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: "short", again: "short" })), /at least 12/);
  assert.match(await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS + "x" })), /not the same/i);
  assert.equal(existsSync(pick.save), false);
  const inside = join(dir, "vault");
  mkdirSync(inside, { recursive: true });
  pick.save = join(inside, "a.odbk");
  assert.match(await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS })), /outside the app's own folders/);
  assert.equal(existsSync(pick.save), false);
  const link = join(out, "link");
  symlinkSync(inside, link);
  pick.save = join(link, "b.odbk");
  assert.notEqual(await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS })), "");
  pick.save = join(out, "c.odbk");
  writeFileSync(pick.save, "mine");
  assert.notEqual(await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS })), "");
  assert.equal(readFileSync(pick.save, "utf8"), "mine", "an existing file is never replaced");
  pick.save = undefined;
  const none = await s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS });
  assert.equal(none.cancelled, true);
});

test("[SR-112] a backup restores into an empty vault of a fresh install, once, and never writes to a car", async () => {
  const out = tmp("out-");
  const a = await real();
  a.pick.save = join(out, "x.odbk");
  assert.equal(await refusal(a.s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS })), "");
  const b = await real();
  const before = (await b.s.vaultList()).length;
  b.pick.open = a.pick.save;
  assert.match(await refusal(b.s.backupPreview({ passphrase: "wrong passphrase!!" })), /does not open this file/);
  assert.equal((await b.s.vaultList()).length, before, "a wrong passphrase changes nothing");
  const first = await b.s.backupImport({ passphrase: PASS, history: true });
  assert.equal(first.ok, true, first.message);
  assert.ok((first.added ?? 0) >= 1, "the copies from the file were added");
  assert.equal((await b.s.vaultList()).length, before + (first.added ?? 0), "the copies already here were left as they were");
  const second = await b.s.backupImport({ passphrase: PASS, history: true });
  assert.equal(second.added, 0);
  assert.equal(second.skippedDuplicates, first.added, "a second import adds nothing");
  assert.equal(b.s.status().unfinishedWrites, 0);
  const kinds = (await b.s.vaultList()).map((m) => m.kind);
  assert.ok(kinds.every((k) => k === "coding-backup" || k === "adaptations"));
});

test("[SR-111] a damaged file, a cut file and a text file are refused with the plain message and nothing is restored", async () => {
  const out = tmp("out-");
  const a = await real();
  a.pick.save = join(out, "x.odbk");
  await a.s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS });
  const good = readFileSync(a.pick.save);
  const b = rig();
  const n = (await b.s.vaultList()).length;
  const cases: Buffer[] = [Buffer.from(good.subarray(0, good.length - 1)), Buffer.from(good), Buffer.from("hello")];
  const flip = cases[1] as Buffer;
  flip[flip.length - 40] = (flip[flip.length - 40] as number) ^ 4;
  for (const [i, c] of cases.entries()) {
    const f = join(out, `bad${i}.odbk`);
    writeFileSync(f, c);
    b.pick.open = f;
    assert.notEqual(await refusal(b.s.backupImport({ passphrase: PASS, history: true })), "", `case ${i}`);
  }
  assert.equal((await b.s.vaultList()).length, n);
});

test("[SR-116] the passphrase is never written to the log, the journal, the history, the saved copies, the console or any file", async () => {
  const out = tmp("out-");
  const unique = "xylophone-zebra-quartz-7731";
  const lines: string[] = [];
  const orig = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  console.log = console.warn = console.error = console.info = (...a: unknown[]) => void lines.push(a.map(String).join(" "));
  try {
    const { s, pick, dir } = await real();
    pick.save = join(out, "p.odbk");
    await s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: unique, again: unique });
    pick.open = pick.save;
    await s.backupPreview({ passphrase: unique });
    await s.backupImport({ passphrase: unique, history: true });
    await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: unique, again: "nope-nope-nope-nope" }));
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of [...walk(dir), ...walk(out)]) assert.equal(readFileSync(f).includes(Buffer.from(unique)), false, f);
    assert.equal(lines.join("\n").includes(unique), false);
    assert.equal(JSON.stringify(await s.historyStatus()).includes(unique), false);
  } finally {
    Object.assign(console, orig);
  }
});

test("[SR-116] the window never names a file path: no channel takes one, and the parsers refuse stray fields", () => {
  assert.throws(() => parseBackupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS, path: "/tmp/x" }), /unknown field/);
  assert.throws(() => parseBackupImport({ passphrase: PASS, history: true }), /explicit yes/);
  assert.throws(() => parseHistoryPrune({ keepLast: 10, passphrase: PASS, again: PASS }), /explicit yes/);
  assert.throws(() => parseHistoryPrune({ keepLast: 0, passphrase: PASS, again: PASS, confirm: true }), IpcRejected);
  assert.throws(() => parseHistoryCompare({ a: 1 }), IpcRejected);
  assert.throws(() => parseBackupExport({ vin: PRO_CAR_VIN, history: true, passphrase: "", again: "" }), IpcRejected);
  assert.ok(parseBackupImport({ passphrase: PASS, history: true, confirm: true }));
});

test("[SR-115] a full history refuses new records with a plain message and a connected car still works; nothing is deleted", async () => {
  const { s, dir } = await real({ cap: 9000 });
  for (let i = 0; i < 12; i++) await s.historyScan();
  const view = s.historyView();
  assert.equal(view.check?.full || view.check?.nearFull, true);
  const names = (d: string): string[] => readdirSync(d, { recursive: true }).map(String).filter((n) => /\d{6}-/.test(n));
  const before = names(dir).length;
  assert.match(await refusal(s.historyScan()), /full|Nothing was deleted/i);
  assert.equal(names(dir).length, before);
});

test("[SR-115] pruning needs a verified export first, keeps the newest, and only moves old files aside", async () => {
  const out = tmp("out-");
  const { s, pick, dir } = await real();
  for (let i = 0; i < 5; i++) await s.historyScan();
  const total = s.historyView().check!.count;
  pick.save = undefined;
  assert.notEqual(await refusal(s.historyPrune({ keepLast: 2, passphrase: PASS, again: PASS })), "");
  assert.equal(s.historyView().check!.count, total, "no export, no pruning");
  pick.save = join(out, "keep.odbk");
  const r = await s.historyPrune({ keepLast: 2, passphrase: PASS, again: PASS });
  assert.equal(r.ok, true, r.message);
  assert.ok(existsSync(pick.save));
  assert.equal(s.historyView().check!.count, 2);
  assert.equal(s.historyView().check!.ok, true);
  const all = readdirSync(dir, { recursive: true }).map(String);
  assert.ok(all.filter((n) => /pruned-/.test(n)).length >= total - 2, "old files are renamed, not deleted");
});

test("[SR-113] a history file changed on disk is reported, the screen says so, and no new record is added", async () => {
  const { s, dir } = await real();
  await s.historyScan();
  await s.historyScan();
  const files = readdirSync(dir, { recursive: true }).map(String).filter((n) => /history[\\/].*\d{6}-scan\.json$/.test(n));
  assert.ok(files.length >= 2);
  const f = join(dir, files[0]!);
  writeFileSync(f, readFileSync(f, "utf8").replace(/"complete":true/, '"complete":false'));
  const v = s.historyView();
  assert.equal(v.check?.ok, false);
  assert.match(v.check?.line ?? "", /changed|damaged|not repair/i);
  assert.notEqual(await refusal(s.historyScan()), "");
  assert.notEqual(await refusal(s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS })), "", "a damaged history is not packed up as if it were fine");
});

test("[SR-118] the new channels are on the fixed list, none takes a raw request, and every one is in the reviewed channel file", () => {
  const names = ["history-status", "history-view", "history-compare", "history-scan", "history-prune", "history-report", "backup-list", "backup-now", "backup-export", "backup-preview", "backup-import"].map((n) => `pro:${n}`);
  const reviewed = JSON.parse(readFileSync(join(here, "..", "..", "..", "docs", "safety", "channels.json"), "utf8")).channels as { name: string; class: string }[];
  for (const n of names) {
    assert.ok(PRO_ALLOWED.includes(n), n);
    assert.ok(reviewed.some((c) => c.name === n), `${n} is reviewed`);
    assert.doesNotMatch(n, /raw|bytes|send|uds|command|exec|shell|spawn|service|did\b|flash|key|security/i);
  }
  assert.ok(Object.values(PRO_CHANNELS).includes("pro:backup-export"));
});

test("[SR-118] the history and backup code never reaches the link, the transport or the ceiling, and nothing in it can arm", () => {
  for (const f of ["history-session.ts", "history-disk.ts"]) {
    const t = readFileSync(join(here, "..", "src", "pro", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(t, /\bmakeArmed\b|\barmer\b|\bwriteDid\b|\bapplyCoding\b|\brunClear\b|ArmedLink|from "[^"]*\/(?:ceiling|link|transport)\.ts"/, f);
  }
  const scan = readFileSync(join(here, "..", "src", "pro", "history-scan.ts"), "utf8");
  assert.doesNotMatch(scan, /\barmer\b|\bwriteDid\b|ArmedLink|\.request\(/);
});

test("[SR-112] a restore says plainly when the car history in the file was not added because this computer already has one", async () => {
  const out = tmp("out-");
  const a = await real();
  await a.s.vehicle();
  a.pick.save = join(out, "h.odbk");
  assert.equal(await refusal(a.s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS })), "");
  const b = await real();
  await b.s.vehicle();
  assert.ok((b.s.historyView().view?.scans.length ?? 0) >= 1, "the second computer already has its own history for the car");
  b.pick.open = a.pick.save;
  const look = await b.s.backupPreview({ passphrase: PASS });
  assert.equal(look.ok, true);
  assert.match(look.message, /NOT added/);
  const done = await b.s.backupImport({ passphrase: PASS, history: true });
  assert.equal(done.ok, true);
  assert.match(done.message, /NOT added/);
  assert.equal(done.historyWritten ?? 0, 0, "nothing was merged or overwritten");
  // A computer with no history for the car gets it, and the message does not claim otherwise.
  const c = rig();
  c.pick.open = a.pick.save;
  const fresh = await c.s.backupImport({ passphrase: PASS, history: true });
  assert.doesNotMatch(fresh.message, /NOT added/);
});
