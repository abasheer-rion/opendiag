import { sha256Hex } from "../backup.ts";

/** Where vault files live. The desktop gives a folder on disk; tests give a map. */
export interface VaultStorage {
  names(): string[];
  read(name: string): string | undefined;
  /** Must not leave a half-written file. */
  write(name: string, text: string): void;
  /** Can a file be written now, and how much room is left (bytes, when known)? Throws if it cannot tell. */
  probe?(): { writable: boolean; freeBytes?: number };
}

export class MemoryStorage implements VaultStorage {
  readonly files = new Map<string, string>();
  /** Tests set these to pretend the disk is full or read-only. */
  free: number | undefined = undefined;
  writable = true;
  probe(): { writable: boolean; freeBytes?: number } {
    return { writable: this.writable, ...(this.free === undefined ? {} : { freeBytes: this.free }) };
  }
  names(): string[] {
    return [...this.files.keys()].sort();
  }
  read(name: string): string | undefined {
    return this.files.get(name);
  }
  write(name: string, text: string): void {
    this.files.set(name, text);
  }
}

export type VaultKind = "fault-snapshot" | "adaptations" | "coding-backup" | "clear-report" | "coding-change" | "checklist" | "srs-snapshot";

export interface VaultEntry {
  schema: 1;
  id: string;
  seq: number;
  kind: VaultKind;
  label: string;
  vin: string | null;
  created: string;
  payload: unknown;
  payloadSha256: string;
  /** Hash of the entry before this one. The first one has all zeros. */
  prev: string;
  /** Hash of this entry without this field. */
  sha: string;
}

export interface VaultMeta {
  id: string;
  seq: number;
  kind: VaultKind;
  label: string;
  created: string;
  ok: boolean;
  problem?: string;
}

export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

const ZERO = "0".repeat(64);
const strip = (e: VaultEntry): Omit<VaultEntry, "sha"> => {
  const { sha: _sha, ...rest } = e;
  return rest;
};
const hashOf = (e: VaultEntry): Promise<string> => sha256Hex(new TextEncoder().encode(JSON.stringify(strip(e))));
const fileOf = (seq: number, kind: string): string => `${String(seq).padStart(6, "0")}-${kind}.json`;

/**
 * The backup vault. Files are plain JSON, hash-chained, never overwritten and never deleted by the
 * app. `save` writes, then reads the file back and compares, so a bad disk is found before it matters.
 */
export class Vault {
  private readonly store: VaultStorage;
  private readonly now: () => Date;

  constructor(store: VaultStorage, now: () => Date = () => new Date()) {
    this.store = store;
    this.now = now;
  }

  private async entries(): Promise<{ name: string; entry?: VaultEntry; problem?: string }[]> {
    const out: { name: string; entry?: VaultEntry; problem?: string }[] = [];
    let prev = ZERO;
    for (const name of this.store.names().filter((n) => /^\d{6}-.*\.json$/.test(n))) {
      try {
        const e = JSON.parse(this.store.read(name) ?? "") as VaultEntry;
        let problem: string | undefined;
        if ((await hashOf(e)) !== e.sha) problem = "file was changed after it was saved";
        else if (e.prev !== prev) problem = "does not follow the file before it";
        else if ((await sha256Hex(new TextEncoder().encode(JSON.stringify(e.payload)))) !== e.payloadSha256) problem = "contents do not match their hash";
        prev = e.sha;
        out.push(problem ? { name, entry: e, problem } : { name, entry: e });
      } catch {
        out.push({ name, problem: "file cannot be read" });
      }
    }
    return out;
  }

  /** Save, then read back from storage and compare. Throws if the saved copy differs. */
  async save(kind: VaultKind, label: string, vin: string | null, payload: unknown): Promise<VaultMeta> {
    const all = await this.entries();
    if (all.some((x) => x.problem)) throw new VaultError("The backup folder has a damaged file, so no new copy can be trusted. Nothing was changed on the car. Move the damaged file out and try again.");
    const last = all[all.length - 1]?.entry;
    // Next number comes from the file names, so an unreadable last file is never overwritten.
    const seq = Math.max(last?.seq ?? 0, ...all.map((x) => Number(/^(\d{6})-/.exec(x.name)?.[1] ?? 0))) + 1;
    const body: Omit<VaultEntry, "sha"> = {
      schema: 1,
      id: crypto.randomUUID(),
      seq,
      kind,
      label,
      vin,
      created: this.now().toISOString(),
      payload,
      payloadSha256: await sha256Hex(new TextEncoder().encode(JSON.stringify(payload))),
      prev: last?.sha ?? ZERO,
    };
    const entry: VaultEntry = { ...body, sha: await hashOf({ ...body, sha: "" }) };
    const name = fileOf(seq, kind);
    const text = JSON.stringify(entry, null, 2);
    if (this.store.read(name) !== undefined) throw new VaultError("A saved file with that number already exists. Nothing was changed on the car.");
    this.store.write(name, text);
    const back = this.store.read(name);
    if (back !== text) throw new VaultError("The saved backup did not read back the same. Nothing was changed on the car.");
    const again = await this.load(entry.id);
    if (again.sha !== entry.sha) throw new VaultError("The saved backup failed its own check. Nothing was changed on the car.");
    return { id: entry.id, seq, kind, label, created: entry.created, ok: true };
  }

  /** Is the folder fit to save into? Damaged files, a read-only disk and a nearly full disk all show up here. */
  async health(): Promise<{ damaged: number; writable: boolean; freeBytes?: number; newest?: string }> {
    const all = await this.entries();
    const damaged = all.filter((x) => x.problem).length;
    const p = this.store.probe?.() ?? { writable: true };
    const newest = all.reduce<string | undefined>((m, x) => (x.entry && (!m || x.entry.created > m) ? x.entry.created : m), undefined);
    return { damaged, writable: p.writable, ...(p.freeBytes === undefined ? {} : { freeBytes: p.freeBytes }), ...(newest ? { newest } : {}) };
  }

  /** Load one entry, checking its hashes. A bad file throws, it is never returned as good. */
  async load(id: string): Promise<VaultEntry> {
    const hit = (await this.entries()).find((x) => x.entry?.id === id);
    if (!hit?.entry) throw new VaultError("No saved backup with that id.");
    if (hit.problem) throw new VaultError(`That backup cannot be trusted: ${hit.problem}.`);
    return hit.entry;
  }

  /** Every file, with a flag. A bad file is shown, not hidden. */
  async list(): Promise<VaultMeta[]> {
    const all = await this.entries();
    return all.map((x) => {
      if (!x.entry) return { id: x.name, seq: 0, kind: "fault-snapshot" as const, label: x.name, created: "", ok: false, problem: x.problem ?? "unreadable" };
      const m: VaultMeta = { id: x.entry.id, seq: x.entry.seq, kind: x.entry.kind, label: x.entry.label, created: x.entry.created, ok: !x.problem };
      if (x.problem) m.problem = x.problem;
      return m;
    });
  }
}
