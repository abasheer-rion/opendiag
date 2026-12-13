// Backups and the simulated car's settings, kept in this browser. Storage may be missing, full or
// hold junk: then backups stay in memory for this tab and damaged entries are left out.
import { stockValues, validValue, type Values } from "./catalogue.ts";
import { isServiceKey } from "../service/service.ts";

export interface Backup {
  id: string;
  created: string;
  label: string;
  values: Record<string, number>;
  sum: string;
}

export type KV = Pick<Storage, "getItem" | "setItem">;

export const BACKUPS_KEY = "opendiag.coder.backups";
export const CAR_KEY = "opendiag.coder.car";
const KEEP = 20;

/** FNV-1a over the sorted values. Catches damage, it is not a signature. */
export function checksum(values: Values): string {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify(Object.keys(values).sort().map((k) => [k, values[k]]))) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(16).padStart(8, "0");
}

/** Known, in-range settings, or nothing. Settings added since they were saved may be missing. */
function parseValues(x: unknown): Record<string, number> | undefined {
  if (!x || typeof x !== "object") return undefined;
  const o = x as Record<string, unknown>;
  const ids = Object.keys(o);
  if (ids.length === 0 || !ids.every((id) => validValue(id, o[id]))) return undefined;
  return o as Record<string, number>;
}

/** A saved backup, checked as it was stored and then filled out to every coding setting. */
function readBackup(x: unknown): Backup | undefined {
  const b = x as Backup | null;
  if (!b || typeof b.id !== "string" || typeof b.created !== "string" || Number.isNaN(Date.parse(b.created)) || typeof b.label !== "string") return undefined;
  const v = parseValues(b.values);
  if (!v || checksum(v) !== b.sum) return undefined;
  // A service counter the backup never held stays out, so restoring it cannot undo a later reset.
  const values = { ...Object.fromEntries(Object.entries(stockValues()).filter(([id]) => !isServiceKey(id))), ...v };
  return { ...b, values, sum: checksum(values) };
}

export const isBackup = (x: unknown): x is Backup => readBackup(x) !== undefined;

export function makeBackup(values: Values, label: string, now: Date = new Date()): Backup {
  return { id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`, created: now.toISOString(), label, values: { ...values }, sum: checksum(values) };
}

export interface BackupStore {
  /** Newest first. */
  list(): Backup[];
  get(id: string): Backup | undefined;
  add(b: Backup): void;
  /** False when the last save did not reach browser storage. */
  persisted(): boolean;
  /** How many saved entries were unreadable. */
  damaged: number;
}

function parseList(raw: string | null): { items: Backup[]; damaged: number } {
  if (!raw) return { items: [], damaged: 0 };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { items: [], damaged: 1 };
    const items = parsed.map(readBackup).filter((b): b is Backup => b !== undefined);
    return { items, damaged: parsed.length - items.length };
  } catch {
    return { items: [], damaged: 1 };
  }
}

/** One of each id, newest first. Ties keep the order given. */
function merge(...lists: Backup[][]): Backup[] {
  const byId = new Map<string, Backup>();
  for (const b of lists.flat()) if (!byId.has(b.id)) byId.set(b.id, b);
  return [...byId.values()].sort((a, b) => Date.parse(b.created) - Date.parse(a.created));
}

/** Copies an unreadable list aside before it is written over. Throws if the copy does not stick. */
function setAside(kv: KV, raw: string): void {
  let key = `${BACKUPS_KEY}.damaged`;
  const old = kv.getItem(key);
  if (old === raw) return;
  if (old !== null) key = `${key}.${Date.now()}`;
  kv.setItem(key, raw);
  if (kv.getItem(key) !== raw) throw new Error("The copy did not stick.");
}

export function openStore(kv: KV | undefined): BackupStore {
  let items: Backup[] = [];
  let ok = kv !== undefined;

  /** Takes in what is stored now, which another tab may have changed. */
  const read = (): { raw: string | null; damaged: number } => {
    try {
      const raw = kv?.getItem(BACKUPS_KEY) ?? null;
      const found = parseList(raw);
      items = merge(items, found.items);
      return { raw, damaged: found.damaged };
    } catch {
      return { raw: null, damaged: 1 };
    }
  };

  return {
    damaged: read().damaged,
    list: () => (read(), [...items]),
    get: (id) => (read(), items.find((b) => b.id === id)),
    persisted: () => ok,
    add(b) {
      const before = read();
      items = merge([b], items);
      // Keep the newest ones and always the very first, which is the car before any change.
      if (items.length > KEEP) {
        const kept = [...items.slice(0, KEEP - 1), items[items.length - 1]!];
        if (!kept.includes(b)) kept[KEEP - 2] = b;
        items = kept;
      }
      ok = false;
      if (!kv) return;
      try {
        if (before.damaged > 0 && before.raw !== null) setAside(kv, before.raw);
        const next = JSON.stringify(items);
        kv.setItem(BACKUPS_KEY, next);
        ok = kv.getItem(BACKUPS_KEY) === next;
      } catch {
        // Storage is off or full: the backup stays in this tab only.
      }
    },
  };
}

export function loadCar(kv: KV | undefined): Record<string, number> {
  try {
    return { ...stockValues(), ...parseValues(JSON.parse(kv?.getItem(CAR_KEY) ?? "null")) };
  } catch {
    return stockValues();
  }
}

/** False when the settings did not reach browser storage. */
export function saveCar(kv: KV | undefined, values: Values): boolean {
  try {
    kv?.setItem(CAR_KEY, JSON.stringify(values));
    return kv !== undefined;
  } catch {
    // Storage is off or full: the car keeps its settings for this tab only.
    return false;
  }
}

/** localStorage, or nothing when the browser blocks it. */
export function browserStorage(): KV | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}
