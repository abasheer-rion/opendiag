import { renameSync } from "node:fs";
import { join } from "node:path";
import { NegativeResponse, TimeoutError, createBackup, verifyBackupHash } from "../../../core/src/index.ts";
import type { Backup, DiagClient } from "../../../core/src/index.ts";
import { ArchiveError, BundleError, HistoryError, HistoryStore, applyRestore, collectBundle, compareScans, historyView, openArchive, passphraseCheck, peekArchive, planRestore, sealArchive, sha256Text, vinHash } from "../../../core/src/pro/index.ts";
import type { ArchiveMeta, BackupBody, BackupMirror, ClearBody, CodingBody, CompareReply, HistoryBody, HistoryCheck, HistoryKind, HistoryRecord, HistoryView, SafetyState, ScanBody, ScanTrigger, Vault } from "../../../core/src/pro/index.ts";
import { DiskHistoryStorage, readCapped, refusedPlace, writeNewFile } from "./history-disk.ts";
import { MAX_REPORT_NOTES, buildCarReport, carReportFileName, carReportFromScan, carReportHtml } from "../../../core/src/car-report.ts";
import { readScan, sha256Bytes } from "./history-scan.ts";
import { IpcRejected } from "./contract.ts";

/**
 * Car history and the encrypted backup file, for one Pro session. Everything here is local: files in the app's own folders and the one file the
 * owner picks in a save or open dialog. Nothing reaches the network. Car reads go through the read-only reader the session hands in, and the
 * only things asked of the car are fault lists, identity blocks, one mileage value and the coding blocks the app already knows.
 * The restore path writes files into the vault and the history folder. It has no link and sends nothing to a car.
 */

/** The two file dialogs. Main supplies the real ones (Electron). The window never names a path: it can only ask main to ask the owner. */
export interface FileDialogs {
  pickSave(suggestedName: string): Promise<string | undefined>;
  pickOpen(): Promise<string | undefined>;
  /** The save dialog for a spreadsheet file of one sensor recording. */
  pickSaveCsv?(suggestedName: string): Promise<string | undefined>;
}

export interface BlockTarget {
  address: number;
  did: number;
  length?: number;
  pack?: string;
  name: string;
}

export interface HistoryDeps {
  dir: string;
  vin(): string;
  isCar(): boolean;
  reader(): DiagClient;
  addresses(): number[];
  nameOf(address: number): string;
  engine: number;
  /** The coding blocks this app knows how to read, for the markers and the backup at connect. */
  blocks(): BlockTarget[];
  safety(): SafetyState;
  vault: Vault;
  mirror: BackupMirror;
  now(): Date;
  appVersion(): string;
  files?: FileDialogs | undefined;
  /** Folders a backup file may not be placed in. */
  protectedDirs(): string[];
  capBytes?: number | undefined;
  /** A saved copy newer than this counts as fresh, so the connect backup is skipped. */
  freshMs: number;
  /** Test only: cheaper key settings. The app never sets them. */
  archive?: { logN?: number; minLogN?: number } | undefined;
}

export interface ConnectBackup {
  state: BackupBody["state"] | "not-yet";
  at: string;
  message: string;
  backupIds: string[];
}

export interface RecordReply {
  ok: boolean;
  seq?: number;
  scanId?: string;
  message: string;
}

const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/** The earlier of two ISO times. A time that cannot be read counts as the oldest possible, so it never makes a copy look fresh. */
/** One plain sentence on what a restore does with the car history in the file. Empty when the file has none. */
export function historyNote(h: { records: number; action: string }, restored = false): string {
  if (h.records === 0 && h.action === "none") return "";
  if (h.action === "add") return restored ? "" : ` The car history in the file (${h.records} records) would be added.`;
  if (h.action === "already-have") return " This computer already holds the same car history, so it was left alone.";
  if (h.action === "skip-has-history") return ` The car history in the file (${h.records} records) was NOT added, because this computer already has a different history for this car. Nothing was merged or overwritten. To bring the history back, restore on a computer where this car has not been connected yet.`;
  return "";
}

export function olderOf(a: string, b: unknown): string {
  const ta = Date.parse(a);
  const tb = typeof b === "string" ? Date.parse(b) : Number.NaN;
  if (Number.isNaN(ta) || Number.isNaN(tb)) return new Date(0).toISOString();
  return ta <= tb ? a : (b as string);
}
const plain = (e: unknown): string => (e instanceof Error ? e.message : "Something went wrong.");

export class HistoryService {
  private readonly d: HistoryDeps;
  private readonly stores = new Map<string, HistoryStore>();
  /** The first backup of a car in this run of the app has been taken or judged unnecessary. */
  private readonly backedUp = new Set<string>();
  private identCache = new Map<number, Record<string, string>>();
  connectBackup: ConnectBackup = { state: "not-yet", at: "", message: "", backupIds: [] };

  constructor(d: HistoryDeps) {
    this.d = d;
  }

  /** A new connection: the identity texts read earlier belong to another car or another run. */
  reset(): void {
    this.identCache = new Map();
  }

  private store(vin: string): HistoryStore {
    let s = this.stores.get(vin);
    if (!s) {
      s = new HistoryStore(new DiskHistoryStorage(join(this.d.dir, "history", sha256Text(`opendiag-history-v1\0${vin}`).slice(0, 16))), { vin, appVersion: this.d.appVersion(), now: this.d.now, ...(this.d.capBytes === undefined ? {} : { capBytes: this.d.capBytes }) });
      this.stores.set(vin, s);
    }
    return s;
  }

  private append(kind: HistoryKind, body: HistoryBody, vin = this.d.vin()): HistoryRecord {
    if (!VIN_RE.test(vin)) throw new HistoryError("There is no car number yet, so there is nothing to file this under.");
    return this.store(vin).append(kind, body, { mode: this.d.isCar() ? "real-car" : "practice", safety: this.d.safety() });
  }

  /** Adds a record and never throws: the answer says whether it was saved and why not. Used where history must not stop the main job. */
  tryRecord(kind: HistoryKind, body: HistoryBody): RecordReply {
    try {
      const r = this.append(kind, body);
      return { ok: true, seq: r.seq, message: "Saved to the car history." };
    } catch (e) {
      return { ok: false, message: `Not saved to the car history: ${plain(e)}` };
    }
  }

  /** Reads the car and saves one scan record. Throws when the record cannot be saved (the caller decides whether that stops its job). */
  async scan(trigger: ScanTrigger, o: { jobId?: string; records?: boolean; fresh?: boolean; only?: readonly number[]; have?: Parameters<typeof readScan>[0]["have"] } = {}): Promise<{ record: HistoryRecord; body: ScanBody }> {
    const vin = this.d.vin();
    const body = await readScan({ reader: this.d.reader(), addresses: o.only ? this.d.addresses().filter((a) => o.only!.includes(a)) : this.d.addresses(), nameOf: (a) => this.d.nameOf(a), trigger, engine: this.d.engine, coding: this.d.blocks().filter((b) => !o.only || o.only.includes(b.address)).map((b) => ({ address: b.address, did: b.did })), records: o.records ?? false, light: o.only !== undefined, ...(o.jobId ? { jobId: o.jobId } : {}), ...(o.have ? { have: o.have } : {}) });
    // Identity texts do not change between two looks in one connection. A quick refresh reuses them; an owner's scan reads them again.
    for (const m of body.modules) {
      if (!m.answered) continue;
      if (!o.fresh && Object.keys(m.ident).length === 0 && this.identCache.has(m.address)) m.ident = { ...(this.identCache.get(m.address) as Record<string, string>) };
      else if (Object.keys(m.ident).length > 0) this.identCache.set(m.address, { ...m.ident });
    }
    // The car can change while it is being read (an adapter swap, a new connection). A scan is filed under the car it was read from, or not at all.
    if (this.d.vin() !== vin) throw new HistoryError("The car changed while it was being read, so this scan was not filed. Nothing was saved to either car's history.", "other");
    return { record: this.append("scan", body, vin), body };
  }

  async manualScan(): Promise<RecordReply> {
    if (!VIN_RE.test(this.d.vin())) return { ok: false, message: "Connect a car first. There is no car number to file the scan under." };
    try {
      const { record, body } = await this.scan("manual", { records: true, fresh: true });
      return { ok: true, seq: record.seq, scanId: body.scanId, message: body.complete ? "Scan saved to the car history." : "Scan saved, but part of it could not be read. The gaps are marked as unknown." };
    } catch (e) {
      return { ok: false, message: plain(e) };
    }
  }

  /** A scan from the Car page: whatever it just read is filed. Never throws. */
  async recordVehicleScan(have: Parameters<typeof readScan>[0]["have"]): Promise<RecordReply> {
    try {
      const { record, body } = await this.scan("scan", { have });
      return { ok: true, seq: record.seq, scanId: body.scanId, message: "Saved to the car history." };
    } catch (e) {
      return { ok: false, message: `Not saved to the car history: ${plain(e)}` };
    }
  }

  /** Before a clear or a coding job. The record has to be saved: if it cannot be, the job does not start. */
  /** `only` limits the look to the modules the job touches, so a coding job does not read the whole car twice. */
  async snapshotBefore(trigger: "before-clear" | "before-job", only?: readonly number[]): Promise<ScanBody> {
    try {
      return (await this.scan(trigger, { records: trigger === "before-clear", fresh: !only, ...(only ? { only } : {}) })).body;
    } catch (e) {
      throw new IpcRejected(`The car history could not be saved before this job, so the job did not start. Nothing was changed on the car. ${plain(e)}`);
    }
  }

  /** After the job. A failure here is reported, never thrown: the job already happened and its result must reach the owner. */
  async snapshotAfter(trigger: "after-clear" | "after-job", jobId: string, only?: readonly number[]): Promise<{ body?: ScanBody; note?: string }> {
    try {
      return { body: (await this.scan(trigger, { jobId, records: trigger === "after-clear", fresh: !only, ...(only ? { only } : {}) })).body };
    } catch (e) {
      return { note: `The car history could not be saved after the job: ${plain(e)}` };
    }
  }

  recordClear(b: ClearBody): RecordReply {
    return this.tryRecord("clear", b);
  }
  recordCoding(b: CodingBody): RecordReply {
    return this.tryRecord("coding", b);
  }

  /** The fingerprint of one coding block as the module holds it now, or undefined. Read only. */
  async blockSha(address: number, did: number): Promise<string | undefined> {
    try {
      return sha256Bytes(await this.d.reader().readDataByIdentifier(address, did));
    } catch {
      return undefined;
    }
  }

  /* ------------------------------------------------------------------ reading the history */

  status(): { vin: string; connected: boolean; check?: HistoryCheck; lastScan?: { seq: number; t: string }; connectBackup: ConnectBackup } {
    const vin = this.d.vin();
    if (!VIN_RE.test(vin)) return { vin: "", connected: false, connectBackup: this.connectBackup };
    const l = this.store(vin).load();
    const last = [...l.records].reverse().find((r) => r.kind === "scan");
    return { vin, connected: true, check: l.check, ...(last ? { lastScan: { seq: last.seq, t: last.t } } : {}), connectBackup: this.connectBackup };
  }

  view(): { vin: string; connected: boolean; check?: HistoryCheck; view?: HistoryView; mode: "practice" | "real-car" } {
    const mode = this.d.isCar() ? "real-car" : "practice";
    const vin = this.d.vin();
    if (!VIN_RE.test(vin)) return { vin: "", connected: false, mode };
    const l = this.store(vin).load();
    return { vin, connected: true, check: l.check, view: historyView(l.records), mode };
  }

  /**
   * The printable car report: the newest finished whole-car scan in this car's history, as one web page, saved where the owner picks.
   * It reads this car's saved history and writes one file. It sends nothing to the car and nothing to the network. A history that
   * fails its own check, or a scan that did not finish, makes no report.
   */
  async carReport(a: { notes: string }): Promise<{ ok: boolean; cancelled?: boolean; message: string; path?: string; bytes?: number; scanned?: string }> {
    const vin = this.d.vin();
    if (!VIN_RE.test(vin)) throw new IpcRejected("Connect a car first.");
    if (a.notes.length > MAX_REPORT_NOTES) throw new IpcRejected(`The notes are longer than ${MAX_REPORT_NOTES} characters.`);
    const files = this.dialogs();
    const l = this.store(vin).load();
    if (!l.check.ok) throw new IpcRejected(`The history for this car did not pass its own check, so no report is made. ${l.check.problem ?? ""}`.trim());
    const scans = l.records.filter((r): r is HistoryRecord<ScanBody> => r.kind === "scan" && ["connect", "scan", "manual"].includes((r.body as ScanBody).trigger));
    const last = scans[scans.length - 1];
    if (!last) throw new IpcRejected("There is no whole-car scan of this car yet. Run a scan first, then make the report.");
    const done = [...scans].reverse().find((r) => r.body.complete);
    if (!done) throw new IpcRejected("The scans of this car did not finish, so there is nothing complete to report. Run the scan again.");
    const made = this.d.now().toISOString();
    const html = carReportHtml(buildCarReport(carReportFromScan(done, { made, notes: a.notes })));
    const target = await files.pickSave(carReportFileName(made));
    if (!target) return { ok: false, cancelled: true, message: "Cancelled. Nothing was written." };
    const refusal = refusedPlace(target, this.d.protectedDirs());
    if (refusal) throw new IpcRejected(refusal);
    const bytes = Buffer.from(html, "utf8");
    try {
      writeNewFile(target, bytes);
      if (!readCapped(target).equals(bytes)) throw new Error("The file was written but does not read back the same. Do not rely on it.");
    } catch (e) {
      throw new IpcRejected(`The report was not saved: ${plain(e)}`);
    }
    const note = done === last ? "" : " A newer scan did not finish, so this is the newest one that did.";
    return { ok: true, message: `Saved the report of the scan from ${done.t.slice(0, 16).replace("T", " ")} UTC. Open the file in a browser and print it, or choose Save as PDF.${note} It lists only what that scan read.`, path: target, bytes: bytes.length, scanned: done.t };
  }

  compare(a: number, b: number): CompareReply {
    const vin = this.d.vin();
    if (!VIN_RE.test(vin)) throw new IpcRejected("Connect a car first.");
    const r = compareScans(this.store(vin).load().records, a, b);
    if (!r) throw new IpcRejected("One of those scans is not in the history.");
    return r;
  }

  /* ------------------------------------------------------------------ the backup at connect */

  /**
   * Right after a real car answers: a read-only backup of the coding data we know how to read, before anything else is done.
   * Each block is read twice and must match; the copy is saved, read back, and copied outside the vault. Once per car per run of
   * the app, and not at all when a verified copy of the same block newer than the threshold already exists. It sends reads only.
   */
  async backupNow(at: "connect" | "manual"): Promise<ConnectBackup> {
    const vin = this.d.vin();
    const out = (state: ConnectBackup["state"], message: string, ids: string[]): ConnectBackup => {
      this.connectBackup = { state, at: this.d.now().toISOString(), message, backupIds: ids };
      return this.connectBackup;
    };
    if (!VIN_RE.test(vin)) return out("failed", "There is no car number, so no backup was taken.", []);
    if (at === "connect" && this.backedUp.has(vin)) return this.connectBackup;
    const ids: string[] = [];
    let fresh = 0;
    let unreadable = 0;
    const seen = new Set<string>();
    try {
      const have = await this.d.vault.list();
      const copies: { module: number; dids: number[]; created: string }[] = [];
      for (const m of have) {
        if (m.kind !== "coding-backup" || !m.ok) continue;
        const e = await this.d.vault.load(m.id);
        const b = e.payload as Backup;
        // A copy put back from a backup file is dated when it was restored, not when the car was read. Fresh means the car was read recently, so the older of the two dates counts.
        if (e.vin === vin && b.vin === vin) copies.push({ module: b.module_addr, dids: b.dids.map((x) => x.did), created: olderOf(e.created, b.created_utc) });
      }
      for (const t of this.d.blocks()) {
        const key = `${t.address}:${t.did}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const newest = copies.filter((c) => c.module === t.address && c.dids.includes(t.did)).map((c) => c.created).sort().pop();
        if (at === "connect" && newest && this.d.now().getTime() - Date.parse(newest) < this.d.freshMs) {
          fresh++;
          continue;
        }
        let b: Backup;
        try {
          b = await createBackup(this.d.reader(), { target: t.address, blocks: [{ did: t.did, ...(t.length === undefined ? {} : { length: t.length }) }], ...(t.pack ? { pack: t.pack } : {}), now: this.d.now() });
        } catch (e) {
          if (e instanceof NegativeResponse || e instanceof TimeoutError) {
            unreadable++;
            continue;
          }
          throw e;
        }
        if (!b.verified || !(await verifyBackupHash(b))) throw new Error("Two reads of the same block did not match.");
        const meta = await this.d.vault.save("coding-backup", `${t.name}, taken when connected`, vin, b);
        const back = (await this.d.vault.load(meta.id)).payload as Backup;
        if (back.sha256 !== b.sha256) throw new Error("The saved copy did not read back the same.");
        await this.d.mirror.save("coding-backup", `${t.name}, taken when connected`, vin, back);
        ids.push(meta.id);
      }
    } catch (e) {
      this.backedUp.add(vin);
      const r = out("failed", `The backup of the coding data could not be saved: ${plain(e)} Nothing was changed on the car.`, ids);
      this.tryRecord("backup", { at, state: "failed", message: r.message, backupIds: ids });
      return r;
    }
    this.backedUp.add(vin);
    const state: BackupBody["state"] = ids.length > 0 ? "saved" : fresh > 0 ? "fresh-exists" : "nothing-readable";
    const message =
      state === "saved"
        ? `Backed up ${ids.length} coding block${ids.length === 1 ? "" : "s"} read from the car${unreadable ? `, ${unreadable} could not be read` : ""}. Read only: nothing was changed on the car.`
        : state === "fresh-exists"
          ? "A recent verified backup of this car's coding data is already saved, so no new one was taken."
          : "No coding data could be read from this car, so there was nothing to back up yet.";
    const r = out(state, message, ids);
    this.tryRecord("backup", { at, state, message, backupIds: ids });
    return r;
  }

  /* ------------------------------------------------------------------ the encrypted file */

  private dialogs(): FileDialogs {
    if (!this.d.files) throw new IpcRejected("File dialogs are not available in this window. Use the Pro app.");
    return this.d.files;
  }

  private checkPass(passphrase: string, again: string): void {
    const c = passphraseCheck(passphrase);
    if (!c.ok) throw new IpcRejected(c.problems[0] ?? "Choose a longer passphrase.");
    if (passphrase !== again) throw new IpcRejected("The two passphrases are not the same. Nothing was saved.");
  }

  /** Cars with saved copies on this computer, and how much each has. */
  async backupList(): Promise<{ cars: { vin: string; vinHash: string; copies: number; historyRecords: number | null; connected: boolean }[]; problem?: string }> {
    const list = await this.d.vault.list();
    const bad = list.find((m) => !m.ok);
    const counts = new Map<string, number>();
    for (const m of list) {
      if (!m.ok) continue;
      const e = await this.d.vault.load(m.id);
      if (e.vin && VIN_RE.test(e.vin)) counts.set(e.vin, (counts.get(e.vin) ?? 0) + 1);
    }
    const cur = this.d.vin();
    if (VIN_RE.test(cur) && !counts.has(cur)) counts.set(cur, 0);
    const cars = [...counts].map(([vin, copies]) => {
      const l = this.store(vin).load();
      return { vin, vinHash: vinHash(vin), copies, historyRecords: l.check.ok || l.records.length > 0 ? l.records.length : null, connected: vin === cur };
    });
    return { cars, ...(bad ? { problem: `A saved file in the backup folder failed its check (${bad.problem ?? "unreadable"}). Exporting is stopped until it is moved out.` } : {}) };
  }

  /** Writes the file to the place the owner picks, then reads it back and opens it again to prove it. */
  async export(a: { vin: string; history: boolean; passphrase: string; again: string }): Promise<{ ok: boolean; cancelled?: boolean; message: string; path?: string; backups?: number; historyRecords?: number; bytes?: number }> {
    this.checkPass(a.passphrase, a.again);
    if (!VIN_RE.test(a.vin)) throw new IpcRejected("Pick a car.");
    const files = this.dialogs();
    try {
      const { plain: content, meta } = await collectBundle({ vault: this.d.vault, vin: a.vin, ...(a.history ? { history: this.store(a.vin) } : {}), appVersion: this.d.appVersion(), now: this.d.now });
      if (content.entries.length === 0 && !content.history) throw new BundleError("There is nothing saved for that car yet, so there is nothing to back up.");
      const day = this.d.now().toISOString().slice(0, 10);
      const target = await files.pickSave(`OpenDiag-backup-${day}.odbk`);
      if (!target) return { ok: false, cancelled: true, message: "Cancelled. Nothing was written." };
      const refusal = refusedPlace(target, this.d.protectedDirs());
      if (refusal) throw new IpcRejected(refusal);
      const bytes = await sealArchive(content, meta, a.passphrase, this.d.archive?.logN === undefined ? {} : { logN: this.d.archive.logN });
      writeNewFile(target, bytes);
      // Prove it: read it back from disk, open it with the same passphrase, and compare what is inside to what went in.
      try {
        const back = readCapped(target);
        const opened = await openArchive(back, a.passphrase, this.d.archive?.minLogN === undefined ? {} : { minLogN: this.d.archive.minLogN });
        if (opened.plain.entries.length !== content.entries.length || opened.plain.entries.some((e, i) => e.sha !== content.entries[i]?.sha) || (opened.plain.history?.records.length ?? 0) !== (content.history?.records.length ?? 0)) throw new BundleError("The file was written but does not read back the same. Do not rely on it.");
      } catch (e) {
        // A file that failed its own check must not sit there looking like a backup. It is renamed, not deleted.
        try {
          renameSync(target, `${target}.failed-check`);
        } catch {
          // If it cannot be renamed the message below still says not to rely on it.
        }
        throw e;
      }
      return { ok: true, message: `Saved ${meta.backups} backup${meta.backups === 1 ? "" : "s"}${meta.historyRecords ? ` and ${meta.historyRecords} history record${meta.historyRecords === 1 ? "" : "s"}` : ""}. The file was read back and opened again to check it. Keep the passphrase: without it nobody can open the file, and there is no recovery.`, path: target, backups: meta.backups, historyRecords: meta.historyRecords, bytes: bytes.length };
    } catch (e) {
      if (e instanceof IpcRejected) throw e;
      if (e instanceof BundleError || e instanceof ArchiveError || e instanceof HistoryError) throw new IpcRejected(e.message);
      throw new IpcRejected(`The backup file was not made: ${plain(e)}`);
    }
  }

  private async openChosen(passphrase: string): Promise<{ cancelled: true } | { cancelled?: false; path: string; meta: ArchiveMeta; plain: Awaited<ReturnType<typeof openArchive>>["plain"] }> {
    const files = this.dialogs();
    if (typeof passphrase !== "string" || passphrase.length === 0) throw new IpcRejected("Enter the passphrase for the file.");
    const path = await files.pickOpen();
    if (!path) return { cancelled: true };
    let bytes: Buffer;
    try {
      bytes = readCapped(path);
    } catch (e) {
      throw new IpcRejected(`That file could not be read: ${plain(e)}`);
    }
    try {
      peekArchive(bytes);
      const o = await openArchive(bytes, passphrase, this.d.archive?.minLogN === undefined ? {} : { minLogN: this.d.archive.minLogN });
      return { path, meta: o.meta, plain: o.plain };
    } catch (e) {
      if (e instanceof ArchiveError) throw new IpcRejected(e.message);
      throw e;
    }
  }

  /** Decrypts the chosen file and says what is in it and what an import would do. Writes nothing anywhere. */
  async preview(a: { passphrase: string }): Promise<{ ok: boolean; cancelled?: boolean; message: string; meta?: ArchiveMeta; vin?: string; matchesConnected?: boolean | null; items?: { seq: number; kind: string; label: string; created: string; duplicate: boolean }[]; toAdd?: number; duplicates?: number; history?: { records: number; action: string } }> {
    const o = await this.openChosen(a.passphrase);
    if (o.cancelled) return { ok: false, cancelled: true, message: "Cancelled." };
    try {
      const plan = await planRestore(this.d.vault, o.plain, o.meta, this.d.vin() || undefined, VIN_RE.test(o.plain.vin) ? this.store(o.plain.vin) : undefined);
      return { ok: true, message: `This file opens and every copy in it checks out. ${plan.toAdd} would be added and ${plan.duplicates} are already here.${historyNote(plan.history)} Nothing was written.`, meta: o.meta, vin: plan.vin, matchesConnected: plan.matchesConnected, items: plan.items.map((x) => ({ seq: x.entry.seq, kind: x.entry.kind, label: x.entry.label, created: x.entry.created, duplicate: x.duplicate })), toAdd: plan.toAdd, duplicates: plan.duplicates, history: plan.history };
    } catch (e) {
      if (e instanceof BundleError) throw new IpcRejected(e.message);
      throw e;
    }
  }

  /** Restores copies into the vault. Checks all of it first; one bad copy refuses the file. Never writes to a car. */
  async restoreFile(a: { passphrase: string; history: boolean }): Promise<{ ok: boolean; cancelled?: boolean; message: string; added?: number; skippedDuplicates?: number; historyWritten?: number; matchesConnected?: boolean | null }> {
    const o = await this.openChosen(a.passphrase);
    if (o.cancelled) return { ok: false, cancelled: true, message: "Cancelled. Nothing was imported." };
    try {
      const hist = a.history && VIN_RE.test(o.plain.vin) ? this.store(o.plain.vin) : undefined;
      const plan = await planRestore(this.d.vault, o.plain, o.meta, this.d.vin() || undefined, hist);
      const r = await applyRestore(this.d.vault, plan, o.plain, hist);
      const other = plan.matchesConnected === false ? " These copies are for a different car than the one connected. They sit in the vault and are checked against the connected car before any use, so they will not be used here." : "";
      return { ok: true, message: `Restored ${r.added.length} backup${r.added.length === 1 ? "" : "s"}; ${r.skippedDuplicates} were already here and were left alone.${r.historyWritten ? ` ${r.historyWritten} history records were added.` : hist ? historyNote(plan.history, true) : ""} Nothing was sent to any car.${other}`, added: r.added.length, skippedDuplicates: r.skippedDuplicates, historyWritten: r.historyWritten, matchesConnected: plan.matchesConnected };
    } catch (e) {
      if (e instanceof BundleError || e instanceof HistoryError) throw new IpcRejected(e.message);
      throw e;
    }
  }

  /**
   * Moves the older records aside, only after the whole history was exported to a file the owner picked, read back and opened.
   * Nothing is deleted: the old files stay in the history folder under a new name.
   */
  async prune(a: { keepLast: number; passphrase: string; again: string }): Promise<{ ok: boolean; cancelled?: boolean; message: string; moved?: number; kept?: number; path?: string }> {
    const vin = this.d.vin();
    if (!VIN_RE.test(vin)) throw new IpcRejected("Connect a car first.");
    const st = this.store(vin);
    const before = st.load();
    if (!before.check.ok) throw new IpcRejected(`The history does not check out (${before.check.problem}). Export it without moving anything, and look at it first.`);
    if (before.records.length <= a.keepLast) return { ok: true, message: "There is nothing older than that to move aside.", moved: 0, kept: before.records.length };
    const ex = await this.export({ vin, history: true, passphrase: a.passphrase, again: a.again });
    if (!ex.ok || !ex.path) return { ok: false, cancelled: true, message: "Cancelled. Nothing was moved." };
    // The proof is the export as it is on disk now, opened again, ending at the same newest record the history has.
    const opened = await openArchive(readCapped(ex.path), a.passphrase, this.d.archive?.minLogN === undefined ? {} : { minLogN: this.d.archive.minLogN });
    const recs = opened.plain.history?.records ?? [];
    const head = recs[recs.length - 1]?.sha;
    if (!head || recs.length !== before.records.length || head !== before.check.head) throw new IpcRejected("The export does not hold the whole history as it is now, so nothing was moved.");
    try {
      const r = st.prune({ keepLast: a.keepLast, proof: { headSha: head }, confirm: true });
      return { ok: true, message: `Moved ${r.moved} older record${r.moved === 1 ? "" : "s"} aside. They are still in the history folder, renamed, and in the export you just saved. ${r.kept} stay in the live history.`, moved: r.moved, kept: r.kept, path: ex.path };
    } catch (e) {
      if (e instanceof HistoryError) throw new IpcRejected(e.message);
      throw e;
    }
  }
}
