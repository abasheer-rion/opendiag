import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DiagClient, SimTransport, applyChecksum, asciiBytes } from "../../core/src/index.ts";
import type { DiagTransport } from "../../core/src/index.ts";
import { CAR_DRL_DID, CAR_FEM_ADDRESS, PRO_CAR_PACK, PRO_CAR_VIN, proCar, Vault, MemoryStorage } from "../../core/src/pro/index.ts";
import { IpcRejected } from "../src/pro/contract.ts";
import { ProSession } from "../src/pro/session.ts";
import { HistoryService, olderOf } from "../src/pro/history-session.ts";
import type { HistoryDeps } from "../src/pro/history-session.ts";
import { MAX_FILE_BYTES, readCapped, refusedPlace, writeNewFile, DiskHistoryStorage } from "../src/pro/history-disk.ts";
import { readOdometer } from "../src/pro/history-scan.ts";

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
function carBlock(): number[] {
  const b = new Uint8Array(OPT.block.length);
  for (let i = 0; i < 30; i++) b[i] = (i * 7 + 5) & 0xff;
  applyChecksum(OPT.integrity!.checksum, b);
  return [...b];
}
function rig(o: { now?: () => Date; fresh?: number } = {}) {
  const dir = tmp("hrev-");
  const pc = proCar();
  pc.car.ecus.delete(0x6b);
  const fem = pc.car.ecus.get(CAR_FEM_ADDRESS)!;
  const dids = fem.cfg.dids as Record<number, number[]>;
  dids[0xf187] = [...asciiBytes("FEM-PART")];
  dids[0xf195] = [...asciiBytes("SW-FEM-UNDER-TEST")];
  dids[CAR_DRL_DID] = carBlock();
  const pick: { save?: string; open?: string } = {};
  const s = new ProSession(dir, { files: { pickSave: async () => pick.save, pickOpen: async () => pick.open }, openCar: () => new SimTransport(pc.car), history: { archive: SMALL, ...(o.fresh !== undefined ? { backupFreshMs: o.fresh } : {}) }, ...(o.now ? { now: o.now } : {}) });
  return { s, pc, dir, pick };
}
const reason = async (p: Promise<unknown>): Promise<string> => {
  try {
    await p;
    return "";
  } catch (e) {
    assert.ok(e instanceof IpcRejected, String(e));
    return e.message;
  }
};

test("[SR-114] review: mileage readings the car gives in odd shapes are unknown, never zero, never a guess", async () => {
  const reply = (bytes: number[]): DiagClient => new DiagClient({ request: async () => Uint8Array.from([0x41, ...bytes]) } as unknown as DiagTransport);
  // Right shape: value A6, four bytes, tenths of a kilometre.
  const ok = await readOdometer(reply([0xa6, 0x00, 0x0d, 0x0b, 0xe0]), 0x12);
  assert.equal(ok.status, "read");
  assert.equal(ok.km, 85500.8);
  // The usual "not available" word is over the limit, so unknown.
  const na = await readOdometer(reply([0xa6, 0xff, 0xff, 0xff, 0xff]), 0x12);
  assert.equal(na.status, "unknown");
  assert.equal(na.km, undefined);
  // Too short: unknown, not a small number.
  for (const short of [[0xa6], [0xa6, 0x01], [0xa6, 0x01, 0x02, 0x03]]) assert.equal((await readOdometer(reply(short), 0x12)).status, "unknown", String(short));
  // An answer that is really for another value (engine speed, 0x0C) is not read as the mileage.
  const stray = await readOdometer(reply([0x0c, 0x00, 0x0d, 0x0b, 0xe0]), 0x12);
  assert.equal(stray.status, "unknown");
  assert.equal(stray.km, undefined);
  assert.equal((await readOdometer(new DiagClient({ request: async () => Uint8Array.from([0x41]) } as unknown as DiagTransport), 0x12)).status, "unknown");
  // Zero is a reading, and is kept as zero: the history then shows the drop.
  const zero = await readOdometer(reply([0xa6, 0, 0, 0, 0]), 0x12);
  assert.equal(zero.status, "read");
  assert.equal(zero.km, 0);
});

test("[SR-119] review: a scan is filed under the car it was read from, or not at all, even if the connection changes while it is read", async () => {
  const dir = tmp("hrev-scan-");
  const box = { vin: PRO_CAR_VIN };
  const deps: HistoryDeps = {
    dir,
    vin: () => box.vin,
    isCar: () => false,
    reader: () => new DiagClient({ request: async () => { box.vin = "WBA00000000000001"; return Uint8Array.from([0x41, 0xa6, 0, 0, 0, 1]); } } as unknown as DiagTransport),
    addresses: () => [],
    nameOf: () => "x",
    engine: 0x12,
    blocks: () => [],
    safety: () => ({ state: "safe", realCarMode: false, writesEnabled: true, link: "read-only", ceiling: "on" }),
    vault: new Vault(new MemoryStorage()),
    mirror: { save: async () => undefined } as unknown as HistoryDeps["mirror"],
    now: () => new Date("2026-12-01T00:00:00Z"),
    appVersion: () => "t",
    protectedDirs: () => [dir],
    freshMs: 1,
  };
  const h = new HistoryService(deps);
  const r = await h.manualScan();
  assert.equal(r.ok, false);
  assert.match(r.message, /car changed while it was being read/);
  for (const v of [PRO_CAR_VIN, "WBA00000000000001"]) {
    box.vin = v;
    assert.equal(h.status().check?.count, 0, "nothing was filed for either car");
  }
});

test("[SR-117] review: a copy put back from a backup file is not taken for a recent look at the car", async () => {
  assert.equal(olderOf("2026-12-02T00:00:00Z", "2026-01-01T00:00:00Z"), "2026-01-01T00:00:00Z");
  assert.equal(olderOf("2026-01-01T00:00:00Z", "2026-12-02T00:00:00Z"), "2026-01-01T00:00:00Z");
  assert.equal(Date.parse(olderOf("2026-12-02T00:00:00Z", undefined)), 0);
  assert.equal(Date.parse(olderOf("2026-12-02T00:00:00Z", "not a time")), 0);
  const out = tmp("hrev-out-");
  // A computer whose clock says January takes the backup and exports it.
  const a = rig({ now: () => new Date("2026-01-01T00:00:00Z"), fresh: 24 * 3600_000 });
  await a.s.connect("enet", "127.0.0.1");
  assert.equal((await a.s.historyStatus()).connectBackup.state, "saved");
  a.pick.save = join(out, "old.odbk");
  assert.equal((await a.s.backupExport({ vin: PRO_CAR_VIN, history: false, passphrase: PASS, again: PASS })).ok, true);
  // A new install restores it today, then connects to the car: the restored copy is old, so a fresh one is taken.
  const b = rig({ fresh: 24 * 3600_000 });
  b.pick.open = a.pick.save;
  assert.equal((await b.s.backupImport({ passphrase: PASS, history: false })).ok, true);
  await b.s.connect("enet", "127.0.0.1");
  const st = await b.s.historyStatus();
  assert.equal(st.connectBackup.state, "saved", st.connectBackup.message);
});

test("[SR-110] review: a backup file that fails its own read-back is set aside under another name and the owner is told", async () => {
  const out = tmp("hrev-out-");
  const dir = tmp("hrev-");
  const pc = proCar();
  const pick = { save: join(out, "bad.odbk") };
  // The file is made with a key setting the check then refuses: its read-back fails.
  const s = new ProSession(dir, { files: { pickSave: async () => pick.save, pickOpen: async () => undefined }, openCar: () => new SimTransport(pc.car), history: { archive: { logN: 10, minLogN: 15 } } });
  await s.connect("sim");
  await s.historyScan();
  const msg = await reason(s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS }));
  assert.notEqual(msg, "");
  assert.equal(existsSync(pick.save), false, "nothing that failed its check is left under the name of a backup");
  assert.equal(existsSync(`${pick.save}.failed-check`), true);
  assert.deepEqual(readdirSync(out).filter((n) => n.includes(".part-")), []);
});

test("[SR-113] review: restoring a backup file waits while a scan or a job holds the car", async () => {
  const { s, pick } = rig();
  await s.connect("enet", "127.0.0.1");
  pick.open = join(tmp("hrev-x-"), "none.odbk");
  const running = s.historyScan();
  assert.match(await reason(Promise.resolve().then(() => s.backupImport({ passphrase: PASS, history: false }))), /running/);
  await running;
});

test("[SR-110] review: the file is written whole, never over a name that appeared meanwhile, and no half file stays", () => {
  const d = tmp("hrev-w-");
  const big = Buffer.alloc(3 * 1024 * 1024, 7);
  writeNewFile(join(d, "a.odbk"), big);
  assert.equal(readFileSync(join(d, "a.odbk")).equals(big), true);
  assert.equal(lstatSync(join(d, "a.odbk")).mode & 0o777, 0o600);
  // A name that is already a file, or a shortcut to nowhere, is not replaced.
  assert.throws(() => writeNewFile(join(d, "a.odbk"), Buffer.from("new")), /already there/);
  symlinkSync(join(d, "nowhere"), join(d, "link.odbk"));
  assert.throws(() => writeNewFile(join(d, "link.odbk"), Buffer.from("new")), /already there|EEXIST/);
  assert.equal(lstatSync(join(d, "link.odbk")).isSymbolicLink(), true, "the shortcut is still a shortcut");
  assert.equal(existsSync(join(d, "nowhere")), false, "nothing was written through it");
  assert.deepEqual(readdirSync(d).filter((n) => n.includes(".part-")), [], "no temporary file is left");
});

test("[SR-110] review: a place inside the app's own folders is refused whatever the letter case, and a shortcut to one is refused", () => {
  const base = tmp("hrev-p-");
  const vault = join(base, "Vault");
  mkdirSync(vault);
  mkdirSync(join(base, "out"));
  assert.match(refusedPlace(join(vault, "x.odbk"), [vault]) ?? "", /outside the app's own folders/);
  assert.match(refusedPlace(join(base, "vault", "x.odbk").replace("/vault/", "/Vault/"), [join(base, "vault")]) ?? "", /outside the app's own folders/, "a different spelling of the same folder");
  symlinkSync(vault, join(base, "out", "sneak"));
  assert.match(refusedPlace(join(base, "out", "sneak", "x.odbk"), [vault]) ?? "", /outside the app's own folders/);
  symlinkSync(join(base, "out", "elsewhere"), join(base, "out", "name.odbk"));
  assert.match(refusedPlace(join(base, "out", "name.odbk"), [vault]) ?? "", /shortcut/);
  assert.equal(refusedPlace(join(base, "out", "ok.odbk"), [vault]), undefined);
  assert.notEqual(refusedPlace("", [vault]), undefined);
  assert.notEqual(refusedPlace(`${join(base, "out")}/a\0b`, [vault]), undefined);
});

test("[SR-111] review: a file larger than a backup file may be is refused without being read into memory, and a folder is not a file", () => {
  const d = tmp("hrev-r-");
  const f = join(d, "huge.odbk");
  writeFileSync(f, "");
  truncateSync(f, MAX_FILE_BYTES + 1);
  assert.throws(() => readCapped(f), /larger than a backup file can be/);
  assert.throws(() => readCapped(d), /not a file/);
  writeFileSync(join(d, "ok.odbk"), "abc");
  assert.equal(readCapped(join(d, "ok.odbk")).toString(), "abc");
  writeFileSync(join(d, "empty.odbk"), "");
  assert.equal(readCapped(join(d, "empty.odbk")).length, 0);
});

test("[SR-113] review: a history record is created whole and never over a name already there", () => {
  const d = tmp("hrev-h-");
  const s = new DiskHistoryStorage(d);
  assert.equal(s.writeNew("000001-scan.json", "one\n"), true);
  assert.equal(s.writeNew("000001-scan.json", "two\n"), false);
  assert.equal(s.read("000001-scan.json"), "one\n");
  assert.throws(() => s.writeNew("../x.json", "x"), /bad history file name/);
  assert.deepEqual(readdirSync(d).filter((n) => n.includes(".new-")), []);
});
