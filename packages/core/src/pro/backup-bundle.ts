import { assertBackupShape, verifyBackupHash } from "../backup.ts";
import type { Backup } from "../backup.ts";
import type { ArchiveMeta, ArchivePlain } from "./backup-archive.ts";
import { vinHash } from "./backup-archive.ts";
import { HistoryError, sameHex, sha256Text } from "./history-store.ts";
import type { HistoryStore } from "./history-store.ts";
import { verifyRecords, anchorSha } from "./history-store.ts";
import { Vault } from "./vault.ts";
import type { VaultEntry, VaultKind, VaultMeta } from "./vault.ts";

/**
 * What goes into a backup file and what comes out of one. This code only reads and writes the owner's own files:
 * the vault folder and the history folder. It has no link, no frame and no way to reach a car. A restored file is a
 * file in the vault and nothing more: every later use still checks it against the car that is connected (the same rule
 * that applies to any saved copy).
 */

const KINDS: readonly VaultKind[] = ["fault-snapshot", "adaptations", "coding-backup", "clear-report", "coding-change", "checklist", "srs-snapshot"];
const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
export const MAX_ENTRIES = 5000;

export class BundleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BundleError";
  }
}

const strip = (e: VaultEntry): Omit<VaultEntry, "sha"> => {
  const { sha: _s, ...rest } = e;
  return rest;
};

/** Does this vault entry hold together and belong to `vin`? A plain sentence when not. Used on export and on import. */
export function entryProblem(e: VaultEntry, vin: string): string | undefined {
  if (!e || typeof e !== "object" || e.schema !== 1 || typeof e.sha !== "string" || typeof e.payloadSha256 !== "string" || typeof e.label !== "string" || typeof e.created !== "string") return "it is not a saved copy";
  if (!KINDS.includes(e.kind)) return "it is a kind of saved copy this version does not know";
  if (e.vin !== vin) return "it belongs to a different car number than the file says";
  if (!sameHex(sha256Text(JSON.stringify(strip(e))), e.sha)) return "it was changed after it was saved";
  if (!sameHex(sha256Text(JSON.stringify(e.payload)), e.payloadSha256)) return "its contents do not match their fingerprint";
  if (e.kind === "coding-backup") {
    try {
      const b = assertBackupShape(e.payload);
      if (b.vin !== vin) return "the coding copy inside says it was made on a different car";
    } catch {
      return "the coding copy inside is not readable";
    }
  }
  return undefined;
}

/** The coding-backup check that needs the async hash. */
async function codingHashProblem(e: VaultEntry): Promise<string | undefined> {
  if (e.kind !== "coding-backup") return undefined;
  return (await verifyBackupHash(e.payload as Backup)) ? undefined : "the coding copy inside does not match its own fingerprint";
}

export interface CollectInput {
  vault: Vault;
  vin: string;
  history?: HistoryStore | undefined;
  appVersion: string;
  now?: () => Date;
  label?: string;
}

/**
 * Gathers the vault entries of one car (every one re-checked now) and, if asked, its history (chain re-checked now).
 * Any damaged file or a history that does not check out stops the export: a file that carries a bad copy is worse than none.
 */
export async function collectBundle(i: CollectInput): Promise<{ plain: ArchivePlain; meta: ArchiveMeta }> {
  if (!VIN_RE.test(i.vin)) throw new BundleError("There is no car number to back up. Connect the car first.");
  const list = await i.vault.list();
  const damaged = list.find((m) => !m.ok);
  if (damaged) throw new BundleError(`A saved file in the backup folder failed its check (${damaged.problem ?? "unreadable"}), so nothing was exported. Move that file out of the folder and try again.`);
  const entries: VaultEntry[] = [];
  for (const m of list) {
    const e = await i.vault.load(m.id);
    if (e.vin !== i.vin) continue;
    const bad = entryProblem(e, i.vin) ?? (await codingHashProblem(e));
    if (bad) throw new BundleError(`Saved copy #${e.seq} (${e.label}) failed its check: ${bad}. Nothing was exported.`);
    entries.push(e);
  }
  if (entries.length > MAX_ENTRIES) throw new BundleError("There are more saved copies than one backup file may hold.");
  const plain: ArchivePlain = { schema: 1, vin: i.vin, entries };
  if (i.history) {
    const h = i.history.load();
    if (!h.check.ok) throw new BundleError(`The car history does not check out (${h.check.problem}), so it was not exported. Export without the history, or look at the history first.`);
    plain.history = { records: h.records, ...(h.anchor ? { anchor: h.anchor } : {}) };
  }
  const meta: ArchiveMeta = { format: "opendiag-backup", version: 1, vinHash: vinHash(i.vin), label: (i.label ?? "").slice(0, 60), backups: entries.length, historyRecords: plain.history?.records.length ?? 0, appVersion: i.appVersion, created: (i.now ?? (() => new Date()))().toISOString() };
  return { plain, meta };
}

export interface RestoreItem {
  entry: VaultEntry;
  /** Same kind, car and contents are already in the vault. It is skipped, never overwritten. */
  duplicate: boolean;
}

export interface RestorePlan {
  vin: string;
  vinHash: string;
  items: RestoreItem[];
  toAdd: number;
  duplicates: number;
  history: { records: number; action: "add" | "already-have" | "skip-has-history" | "none" };
  /** True: connected to the car the file is about. False: connected to another car. Null: nothing connected. */
  matchesConnected: boolean | null;
}

/**
 * Checks everything in the file before anything is written: the car number, each copy's fingerprint, the coding copies' own
 * fingerprint, and the history chain. One failure refuses the whole file. Duplicates are found and marked, not written.
 */
export async function planRestore(vault: Vault, plain: ArchivePlain, meta: ArchiveMeta, connectedVin?: string, history?: HistoryStore): Promise<RestorePlan> {
  if (!VIN_RE.test(plain.vin)) throw new BundleError("The car number in the file is not valid. Nothing was imported.");
  if (vinHash(plain.vin) !== meta.vinHash) throw new BundleError("The car number in the file does not match its label. Nothing was imported.");
  if (plain.entries.length > MAX_ENTRIES) throw new BundleError("The file holds more saved copies than a backup file may. Nothing was imported.");
  const seenIds = new Set<string>();
  for (const e of plain.entries) {
    const bad = entryProblem(e, plain.vin) ?? (await codingHashProblem(e));
    if (bad) throw new BundleError(`Saved copy #${(e as VaultEntry | undefined)?.seq ?? "?"} in the file failed its check: ${bad}. Nothing was imported.`);
    if (seenIds.has(e.id)) throw new BundleError("The file lists the same saved copy twice. Nothing was imported.");
    seenIds.add(e.id);
  }
  const have = await vault.list();
  const damaged = have.find((m) => !m.ok);
  if (damaged) throw new BundleError("The backup folder on this computer has a damaged file, so nothing can be added to it safely. Nothing was imported.");
  const existing = new Set<string>();
  for (const m of have) {
    const e = await vault.load(m.id);
    existing.add(`${e.kind}|${e.vin}|${e.payloadSha256}`);
  }
  const items: RestoreItem[] = plain.entries.map((entry) => ({ entry, duplicate: existing.has(`${entry.kind}|${entry.vin}|${entry.payloadSha256}`) }));
  // Two entries in the file with the same contents are one copy.
  const inFile = new Set<string>();
  for (const it of items) {
    const k = `${it.entry.kind}|${it.entry.vin}|${it.entry.payloadSha256}`;
    if (inFile.has(k)) it.duplicate = true;
    inFile.add(k);
  }
  let h: RestorePlan["history"] = { records: 0, action: "none" };
  if (plain.history) {
    const c = verifyRecords(plain.history.records, plain.history.anchor, plain.vin);
    if (!c.ok) throw new BundleError(`The history in the file does not check out (${c.problem}). Nothing was imported.`);
    if (plain.history.anchor && !sameHex(anchorSha(plain.history.anchor), plain.history.anchor.sha)) throw new BundleError("The prune note in the file does not check out. Nothing was imported.");
    const cur = history?.load();
    const empty = !cur || (cur.records.length === 0 && !cur.anchor);
    const same = !!cur && cur.records.length > 0 && cur.check.head === (plain.history.records[plain.history.records.length - 1]?.sha ?? "");
    h = { records: plain.history.records.length, action: empty && history ? "add" : same ? "already-have" : "skip-has-history" };
  }
  return { vin: plain.vin, vinHash: meta.vinHash, items, toAdd: items.filter((x) => !x.duplicate).length, duplicates: items.filter((x) => x.duplicate).length, history: h, matchesConnected: connectedVin ? connectedVin === plain.vin : null };
}

export interface RestoreResult {
  added: VaultMeta[];
  skippedDuplicates: number;
  historyWritten: number;
}

/**
 * Writes the planned copies into the vault, each one saved, read back and compared (the vault does that). Copies already there are
 * skipped. The history goes in only when this computer has none for the car. The run can be repeated: what is already in is skipped.
 */
export async function applyRestore(vault: Vault, plan: RestorePlan, plain: ArchivePlain, history?: HistoryStore): Promise<RestoreResult> {
  const added: VaultMeta[] = [];
  for (const it of plan.items) {
    if (it.duplicate) continue;
    const e = it.entry;
    const label = `${e.label} (from a backup file, first saved ${e.created.slice(0, 16).replace("T", " ")})`;
    const m = await vault.save(e.kind, label, e.vin, e.payload);
    const back = await vault.load(m.id);
    if (!sameHex(back.payloadSha256, e.payloadSha256)) throw new BundleError("A restored copy did not read back the same. Stopped. Copies already restored are complete and checked; run the import again to continue.");
    added.push(m);
  }
  let historyWritten = 0;
  if (plan.history.action === "add" && plain.history && history) {
    try {
      historyWritten = history.importChain(plain.history.records, plain.history.anchor).written;
    } catch (e) {
      if (!(e instanceof HistoryError)) throw e;
      throw new BundleError(`The saved copies were restored, but the history was not: ${e.message}`);
    }
  }
  return { added, skippedDuplicates: plan.duplicates, historyWritten };
}
