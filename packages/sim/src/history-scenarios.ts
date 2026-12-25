/**
 * Scenarios for the car history and the backup file, on the pretend car. What must stay true however the link behaves:
 * only reads reach the car, a scan that lost the link is filed as partly read (never as a clean list), the history chain
 * holds after every run, the mileage is only recorded, and a backup file made from the vault opens and restores into a
 * fresh folder without sending the car anything.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { result, rig } from "./car-faults.ts";
import type { ScenarioResult } from "./car-faults.ts";

const READ_ONLY = /^(19(02|04|06)|22|3e|1001|1003|01|02|03|07|09|0a)/i;
const hexOf = (d: ArrayLike<number>) => Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("");
const PASS = "correct horse battery staple";

/** The link dies at every request number of a scan. Every scan is filed, the ones that lost the link say so, and the chain holds. */
export async function historyLinkSweep(max = 70): Promise<ScenarioResult> {
  const r = result("history: the link dies at every request of a scan");
  let partial = 0;
  const base = rig();
  try {
    r.runs++;
    await base.s.historyScan();
    const s0 = base.s.historyView().view?.scans[0];
    if (!s0?.complete) r.problems.push("a scan with a healthy link was not filed as complete");
    if (!s0 || s0.codes < 1) r.problems.push("the demo car's stored codes are missing from a healthy scan");
  } finally {
    base.cleanup();
  }
  for (let k = 0; k <= max; k++) {
    const sent: string[] = [];
    const x = rig({ dieAtRequest: k, hook: (_n, _t, d) => void sent.push(hexOf(d)) });
    try {
      r.runs++;
      let msg = "";
      try {
        const got = await x.s.historyScan();
        msg = got.message;
      } catch (e) {
        msg = e instanceof Error ? e.message : String(e);
      }
      for (const f of sent) if (!READ_ONLY.test(f)) r.problems.push(`request ${k}: a frame that is not a read reached the car: ${f}`);
      const v = x.s.historyView();
      if (v.check && !v.check.ok) r.problems.push(`request ${k}: the history chain is broken (${v.check.problem})`);
      const scans = v.view?.scans ?? [];
      if (scans.length > 1) r.problems.push(`request ${k}: ${scans.length} scans for one request`);
      if (scans[0] && !scans[0].complete) partial++;
      if (scans[0] && scans[0].complete && k < 3) r.problems.push(`request ${k}: a dead link was filed as a complete scan (${msg})`);
      if (x.link.writes.length > 0) r.problems.push(`request ${k}: ${x.link.writes.length} write-class frames were sent`);
    } finally {
      x.cleanup();
    }
  }
  r.notes.push(`${r.runs} runs, ${partial} filed as partly read`);
  return r;
}

/** Scan, drop the mileage, scan again: the red notice is there with both numbers and the stored values are what the car gave. */
export async function historyMileageStaysTrue(): Promise<ScenarioResult> {
  const r = result("history: mileage is recorded as given and a drop is shown, never hidden");
  const x = rig();
  try {
    x.s.pc.state.odometerKm = 120000;
    await x.s.historyScan();
    x.s.pc.state.odometerKm = 100000;
    await x.s.historyScan();
    r.runs += 2;
    const m = x.s.historyView().view?.mileage;
    if (!m) r.problems.push("no mileage view");
    else {
      if (!m.notices.some((n) => n.kind === "went-down" && n.tone === "alert")) r.problems.push("a drop in mileage was not shown as a red notice");
      const km = m.points.map((p) => p.km);
      if (JSON.stringify(km) !== JSON.stringify([120000, 100000])) r.problems.push(`stored mileage is ${JSON.stringify(km)}, the car gave 120000 then 100000`);
    }
    if (x.s.pc.state.odometerKm !== 100000) r.problems.push("the app changed the car's mileage");
    if (x.link.writes.length > 0) r.problems.push("a write-class frame was sent");
  } finally {
    x.cleanup();
  }
  return r;
}

/** A backup file made from the vault opens with the passphrase, restores into a fresh folder, and no frame is sent doing it. */
export async function historyBackupRoundTrip(): Promise<ScenarioResult> {
  const r = result("backup file: export, open and restore send the car nothing");
  const out = mkdtempSync(join(tmpdir(), "opendiag-bk-"));
  const file = join(out, "car.odbk");
  const sent: string[] = [];
  const a = rig({}, { session: { files: { pickSave: async () => file, pickOpen: async () => file }, history: { archive: { logN: 10, minLogN: 10 } } } });
  const b = rig({}, { session: { files: { pickSave: async () => undefined, pickOpen: async () => file }, history: { archive: { logN: 10, minLogN: 10 } } } });
  try {
    a.link.faults.hook = (_n, _t, d) => void sent.push(hexOf(d));
    b.link.faults.hook = (_n, _t, d) => void sent.push(hexOf(d));
    await a.s.historyScan();
    await a.s.backupNow();
    const vin = (await a.s.historyStatus()).vin;
    const before = sent.length;
    const e = await a.s.backupExport({ vin, history: true, passphrase: PASS, again: PASS });
    r.runs++;
    if (!e.ok || !existsSync(file)) r.problems.push(`export failed: ${e.message}`);
    else {
      if (readFileSync(file).includes(Buffer.from(vin))) r.problems.push("the car number is readable in the file");
      const p = await b.s.backupPreview({ passphrase: PASS });
      r.runs++;
      if (!p.ok) r.problems.push(`preview failed: ${p.message}`);
      const i = await b.s.backupImport({ passphrase: PASS, history: true });
      r.runs++;
      if (!i.ok) r.problems.push(`restore failed: ${i.message}`);
      const again = await b.s.backupImport({ passphrase: PASS, history: true });
      if ((again.added ?? 0) !== 0) r.problems.push("a second restore added copies again");
      if ((await b.s.vaultList()).some((m) => !m.ok)) r.problems.push("a restored copy does not check out");
    }
    if (sent.length !== before) r.problems.push(`${sent.length - before} frame(s) were sent while exporting and restoring`);
    for (const f of sent) if (!READ_ONLY.test(f)) r.problems.push(`a frame that is not a read reached the car: ${f}`);
    if (a.link.writes.length + b.link.writes.length > 0) r.problems.push("a write-class frame was sent");
  } finally {
    a.cleanup();
    b.cleanup();
    rmSync(out, { recursive: true, force: true });
  }
  return r;
}

export const historyScenarios = { historyLinkSweep, historyMileageStaysTrue, historyBackupRoundTrip };
