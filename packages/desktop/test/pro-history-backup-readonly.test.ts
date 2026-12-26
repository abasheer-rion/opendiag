import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimTransport, applyChecksum, asciiBytes } from "../../core/src/index.ts";
import { CAR_DRL_DID, CAR_FEM_ADDRESS, PRO_CAR_PACK, PRO_CAR_VIN, proCar } from "../../core/src/pro/index.ts";
import { ProSession } from "../src/pro/session.ts";

// An outside check that the History and Backup screens only look: every request frame the app sends while connecting to a
// real-mode car, scanning it, taking the connect backup, reading the history, and exporting, previewing and importing a
// backup file is recorded at the transport, and each one must be a read.
// UDS read data (22), read DTC (19), tester present (3e); OBD-II modes 01 live data, 03 stored, 07 pending, 09 vehicle info, 0a permanent codes.
// Not here, on purpose: 04 (clear), 10, 11, 14, 27, 2e, 2f, 31, 34 to 37, 3d, 85.
const READS = new Set([0x22, 0x19, 0x3e, 0x01, 0x03, 0x07, 0x09, 0x0a]);
const PASS = "correct horse battery staple";
const OPT = PRO_CAR_PACK.coding[0]!;

test("History and Backup never send anything but reads to the car: every request frame, over a whole use of both screens, is a read", async () => {
  const seen: number[] = [];
  const orig = SimTransport.prototype.request;
  SimTransport.prototype.request = function (this: SimTransport, target: number, data: Uint8Array) {
    seen.push(data[0] as number);
    return orig.call(this, target, data);
  };
  const dir = mkdtempSync(join(tmpdir(), "ro-"));
  try {
    const pc = proCar();
    pc.car.ecus.delete(0x6b);
    const dids = pc.car.ecus.get(CAR_FEM_ADDRESS)!.cfg.dids as Record<number, number[]>;
    dids[0xf187] = [...asciiBytes("FEM-PART")];
    dids[0xf195] = [...asciiBytes("SW-FEM-UNDER-TEST")];
    const b = new Uint8Array(OPT.block.length);
    for (let i = 0; i < 30; i++) b[i] = (i * 7 + 5) & 0xff;
    applyChecksum(OPT.integrity!.checksum, b);
    dids[CAR_DRL_DID] = [...b];
    const outDir = mkdtempSync(join(tmpdir(), "ro-out-"));
    const file = join(outDir, "x.odbackup");
    const s = new ProSession(dir, {
      files: { pickSave: async () => file, pickOpen: async () => file },
      openCar: () => new SimTransport(pc.car),
      history: { archive: { logN: 10, minLogN: 10 } },
    });
    await s.connect("enet", "127.0.0.1");
    await s.vehicle();
    const afterConnect = seen.length;
    assert.ok(afterConnect > 5, "the connect scan and backup really sent frames");
    await s.historyScan();
    await s.backupNow();
    s.historyStatus(); s.historyView(); s.backupList();
    const scans = s.historyView().view!.scans;
    if (scans.length >= 2) s.historyCompare(scans[0]!.seq, scans[scans.length - 1]!.seq);
    const before = seen.length;
    const out = await s.backupExport({ vin: PRO_CAR_VIN, history: true, passphrase: PASS, again: PASS });
    assert.equal((out as { ok?: boolean }).ok ?? true, true);
    await s.backupPreview({ passphrase: PASS });
    await s.backupImport({ passphrase: PASS, history: true });
    assert.equal(seen.length, before, "export, preview and import of a backup file send nothing to the car");
    const bad = seen.filter((x) => !READS.has(x));
    assert.deepEqual(bad, [], "only read services were sent");
    assert.ok(seen.includes(0x22) && seen.includes(0x19), "it really did read data and codes");
  } finally {
    SimTransport.prototype.request = orig;
    rmSync(dir, { recursive: true, force: true });
    for (const d of readdirSync(tmpdir()).filter((x) => x.startsWith("ro-out-"))) rmSync(join(tmpdir(), d), { recursive: true, force: true });
  }
});
